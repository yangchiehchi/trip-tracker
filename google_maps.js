// Everything that talks to Google Maps. No page code in here.
//
// Google's terms (https://cloud.google.com/maps-platform/terms/maps-service-terms):
// - Its routes and addresses may not be kept, only place IDs. The app no longer asks
//   for either: the routes it shows are the ones recorded with the phone's GPS.
// - Google's map may not be shown alongside another company's map. The fog, and the
//   sketches the Map tab draws without a key, are the app's own drawings, not maps.
window.GoogleMaps = (function () {
  "use strict";

  // The key is never part of this website. Each person enters their own, and it stays
  // in their browser. It must not be added to any file here, or to exported files.
  const KEY = "tripTracker.googleMapsKey.v1";

  function key() {
    try {
      return localStorage.getItem(KEY) || "";
    } catch (_error) {
      return "";
    }
  }

  // An empty key removes it. Returns false if the browser wouldn't save it.
  function setKey(value) {
    try {
      if (value) {
        localStorage.setItem(KEY, value);
      } else {
        localStorage.removeItem(KEY);
      }
      return true;
    } catch (_error) {
      return false;
    }
  }

  // An error whose message can be shown as it is. aboutKey: entering a key may fix it.
  class MapsError extends Error {
    constructor(message, aboutKey = false) {
      super(message);
      this.aboutKey = aboutKey;
    }
  }

  const OFFLINE = "Couldn’t reach Google Maps. Check your connection and try again.";
  const NO_KEY = "Maps need a Google Maps key on this device.";
  const REFUSED = "Google Maps refused the key saved on this device.";

  let loading = null;
  let refused = false;
  let onrefused = () => {};
  window.gm_authFailure = () => {
    refused = true;
    onrefused(new MapsError(REFUSED, true));
  };

  function load() {
    if (window.google?.maps?.importLibrary) {
      return Promise.resolve();
    }
    if (!key()) {
      return Promise.reject(new MapsError(NO_KEY, true));
    }
    loading ??= new Promise((resolve, reject) => {
      window.googleMapsLoaded = resolve;
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({
        key: key(), v: "weekly", loading: "async", callback: "googleMapsLoaded"
      })}`;
      script.onerror = () => {
        script.remove();
        loading = null; // so it can be tried again
        reject(new MapsError(OFFLINE));
      };
      document.head.append(script);
    });
    return loading;
  }

  async function library(name) {
    await load();
    if (refused) {
      throw new MapsError(REFUSED, true);
    }
    return window.google.maps.importLibrary(name);
  }

  // Google's errors have a code, such as REQUEST_DENIED or OVER_QUERY_LIMIT.
  function explain(error) {
    if (error instanceof MapsError) {
      return error;
    }
    const code = `${error?.code ?? ""} ${error?.message ?? ""}`;
    if (/DENIED|API.?KEY|not authorized/i.test(code)) {
      return new MapsError(REFUSED, true);
    }
    if (/EXHAUSTED|OVER_|QUOTA/i.test(code)) {
      return new MapsError("This key has used up its Google Maps requests for now. Please try again tomorrow.");
    }
    return new MapsError(navigator.onLine ? "Google Maps couldn’t answer that. Please try again in a minute." : OFFLINE);
  }

  // ---------------------------------------------------------------- Maps

  // lines: { spots, color, width, dashed, casing, onclick }. marks: { spot, text, color }.
  async function draw(box, lines, marks) {
    const { Map, Polyline, OverlayView } = await library("maps");
    const { LatLngBounds } = await library("core");
    if (!box.isConnected) {
      return; // moved to another screen before the map was ready
    }
    const map = new Map(box, {
      mapTypeControl: false, streetViewControl: false, fullscreenControl: false, cameraControl: false,
      zoomControl: true, clickableIcons: false, gestureHandling: "cooperative", maxZoom: 19
    });
    const bounds = new LatLngBounds();
    lines.forEach(({ spots, color, width, dashed, onclick }, i) => {
      const path = spots.map(([lat, lng]) => ({ lat, lng }));
      path.forEach((spot) => bounds.extend(spot));
      const line = new Polyline({
        map, path, strokeColor: color, strokeWeight: width, zIndex: i, clickable: Boolean(onclick),
        strokeOpacity: dashed ? 0 : 1,
        icons: dashed
          ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 1, strokeColor: color, scale: width / 2 }, offset: "0", repeat: "13px" }]
          : []
      });
      if (onclick) {
        line.addListener("click", onclick);
      }
    });

    class Mark extends OverlayView {
      constructor({ spot: [lat, lng], text, color }) {
        super();
        this.spot = new window.google.maps.LatLng(lat, lng);
        this.node = document.createElement("div");
        this.node.className = "map-mark";
        this.node.style.setProperty("--mark", color);
        this.node.textContent = text;
      }

      onAdd() { this.getPanes().markerLayer.append(this.node); }

      draw() {
        const { x, y } = this.getProjection().fromLatLngToDivPixel(this.spot);
        this.node.style.left = `${x}px`;
        this.node.style.top = `${y}px`;
      }

      onRemove() { this.node.remove(); }
    }
    marks.forEach((mark) => new Mark(mark).setMap(map));
    map.fitBounds(bounds, 40);
  }

  // A map with fog over it, for the Map tab. Returns { show }, or null if the box left the
  // page while Google was loading. show({ paint, bounds }) puts a new fog on the same map,
  // so moving between months doesn't load another map. Paint is Unlock.paint with its
  // layers filled in; bounds, if given, is where to look.
  async function fogMap(box) {
    const { Map } = await library("maps");
    const { Size } = await library("core");
    if (!box.isConnected) {
      return null;
    }
    const map = new Map(box, {
      mapTypeControl: false, streetViewControl: false, fullscreenControl: false, cameraControl: false,
      zoomControl: true, clickableIcons: false, gestureHandling: "cooperative", maxZoom: 18,
      center: { lat: 20, lng: 0 }, zoom: 2
    });
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    return {
      show({ paint, bounds }) {
        map.overlayMapTypes.clear();
        map.overlayMapTypes.push({
          tileSize: new Size(256, 256),
          maxZoom: 22,
          name: "Fog",
          getTile(coord, zoom, doc) {
            const canvas = doc.createElement("canvas");
            canvas.width = canvas.height = 256 * ratio;
            canvas.style.width = canvas.style.height = "256px";
            const ctx = canvas.getContext("2d");
            ctx.scale(ratio, ratio);
            const count = 2 ** zoom;
            const x = ((coord.x % count) + count) % count; // the map repeats round the world
            paint(ctx, 256, 256, { scale: 256 * count, x: x * 256, y: coord.y * 256 });
            return canvas;
          },
          releaseTile() {}
        });
        if (bounds) {
          map.fitBounds(bounds, 32);
        }
      }
    };
  }

  return {
    key, setKey, draw, fogMap, MapsError, explain,
    whenRefused: (callback) => { onrefused = callback; }
  };
})();
