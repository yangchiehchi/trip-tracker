// The maps: MapLibre (maplibre/maplibre-gl.js, open source), with OpenFreeMap's tiles
// (https://openfreemap.org: free, with no key or sign-up) from OpenStreetMap data. No page
// code in here.
//
// The attribution OpenFreeMap asks for comes with its styles, and MapLibre shows it on
// the map: keep it visible. OpenFreeMap sees which area a map shows, as any map would.
// Nothing else is sent: not your drives, nor where you are.
//
// Browsers allow a page only a few WebGL maps, so there are just two, each kept and
// moved to whichever screen needs it: the Map tab's, with the fog over it, and a
// drive's, with its route.
window.Maps = (function () {
  "use strict";

  const STYLES = {
    light: "https://tiles.openfreemap.org/styles/positron",
    dark: "https://tiles.openfreemap.org/styles/dark"
  };
  const darkMode = window.matchMedia("(prefers-color-scheme: dark)");
  const styleNow = () => STYLES[darkMode.matches ? "dark" : "light"];

  // Whether this browser can show the maps at all: it needs WebGL.
  let usable = null;
  function available() {
    if (usable === null) {
      try {
        const canvas = document.createElement("canvas");
        usable = Boolean(window.maplibregl && (canvas.getContext("webgl2") || canvas.getContext("webgl")));
      } catch (_error) {
        usable = false;
      }
    }
    return usable;
  }

  function make(node, options) {
    const map = new window.maplibregl.Map({
      container: node,
      style: styleNow(),
      center: [0, 20],
      zoom: 1,
      maxZoom: 18,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      ...options
    });
    // Bottom left, clear of the button for where you are.
    map.addControl(new window.maplibregl.AttributionControl({ compact: true }), "bottom-left");
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    darkMode.addEventListener("change", () => map.setStyle(styleNow()));
    return map;
  }

  // [[west, south], [east, north]], from Unlock.bounds.
  const corners = ({ south, west, north, east }) => [[west, south], [east, north]];

  // The blue dot for where you are, as in Maps.
  function hereMark() {
    const dot = document.createElement("div");
    dot.className = "here-dot";
    dot.setAttribute("role", "img");
    dot.setAttribute("aria-label", "You are here");
    return new window.maplibregl.Marker({ element: dot });
  }

  // ---------------------------------------------------------------- The Map tab

  // The map with fog over it. The fog is drawn by Unlock.paint on a canvas of its own
  // over the map, again each time the map moves, so it stays on the roads.
  let fog = null;

  function fogMap() {
    if (fog) {
      return fog;
    }
    const node = document.createElement("div");
    node.className = "map-area";
    const map = make(node, {});
    const canvas = document.createElement("canvas");
    canvas.className = "fog-layer";
    canvas.setAttribute("aria-hidden", "true");
    let paint = null; // (ctx, width, height, view) => draws the fog
    let here = null;
    let framedOnce = false;

    const world = ({ lng, lat }) => {
      const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin(lat * Math.PI / 180)));
      return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
    };

    function draw() {
      const width = node.clientWidth;
      const height = node.clientHeight;
      if (!width || !height || !paint) {
        return;
      }
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      // MapLibre's world is 512 pixels across at zoom 0.
      const scale = 512 * 2 ** map.getZoom();
      const [cx, cy] = world(map.getCenter());
      paint(ctx, width, height, { scale, x: cx * scale - width / 2, y: cy * scale - height / 2 });
    }

    map.getCanvasContainer().after(canvas);
    map.on("move", draw);
    map.on("resize", draw);

    fog = {
      node,
      // A new fog. Bounds, if given, is where to look; padding is how much of each edge
      // is covered by the cards over the map, so the drives fit between them.
      show({ paint: painter, bounds, padding }) {
        paint = painter;
        requestAnimationFrame(() => {
          map.resize();
          if (bounds) {
            map.fitBounds(corners(bounds), {
              padding: { top: padding.top + 24, bottom: padding.bottom + 24, left: 24, right: 24 },
              maxZoom: 15,
              animate: framedOnce
            });
            framedOnce = true;
          }
          draw();
        });
      },
      // The cards' heights changed: the attribution moves above the bottom one.
      cover(padding) {
        node.style.setProperty("--covered-top", `${padding.top}px`);
        node.style.setProperty("--covered-bottom", `${padding.bottom}px`);
      },
      // Where you are: the blue dot, and the map moves to it. Resolves to false if the
      // browser won't say.
      locate() {
        return new Promise((resolve) => {
          if (!("geolocation" in navigator)) {
            resolve(false);
            return;
          }
          navigator.geolocation.getCurrentPosition(({ coords }) => {
            const spot = [coords.longitude, coords.latitude];
            here ??= hereMark();
            here.setLngLat(spot).addTo(map);
            map.flyTo({ center: spot, zoom: Math.max(map.getZoom(), 14) });
            resolve(true);
          }, () => resolve(false), { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
        });
      },
      redraw: draw
    };
    return fog;
  }

  // ---------------------------------------------------------------- A drive's route

  let route = null;

  // lines: { spots: [[lat, lng], …], color, width, dashed }. marks: { spot, text, color }.
  function routeMap() {
    if (route) {
      return route;
    }
    const node = document.createElement("div");
    node.className = "map-area";
    const map = make(node, { cooperativeGestures: true });
    let shown = null; // { lines, marks }, put back after the style changes
    let markers = [];
    let ready = false;

    function addLines() {
      if (!shown || !ready) {
        return;
      }
      for (const id of map.getStyle().layers.map((layer) => layer.id).filter((id) => id.startsWith("route-"))) {
        map.removeLayer(id);
      }
      for (const id of Object.keys(map.getStyle().sources).filter((id) => id.startsWith("route-"))) {
        map.removeSource(id);
      }
      shown.lines.forEach(({ spots, color, width, dashed }, i) => {
        map.addSource(`route-${i}`, {
          type: "geojson",
          data: { type: "Feature", geometry: { type: "LineString", coordinates: spots.map(([lat, lng]) => [lng, lat]) } }
        });
        map.addLayer({
          id: `route-${i}`, type: "line", source: `route-${i}`,
          layout: { "line-cap": dashed ? "butt" : "round", "line-join": "round" },
          paint: { "line-color": color, "line-width": width, ...(dashed ? { "line-dasharray": [1.4, 1.2] } : {}) }
        });
      });
    }

    map.on("style.load", () => {
      ready = true;
      addLines();
    });

    route = {
      node,
      show({ lines, marks, bounds }) {
        shown = { lines, marks };
        markers.forEach((marker) => marker.remove());
        markers = marks.map(({ spot: [lat, lng], text, color }) => {
          const label = document.createElement("div");
          label.className = "map-mark";
          label.style.setProperty("--mark", color);
          label.textContent = text;
          return new window.maplibregl.Marker({ element: label, anchor: "bottom", offset: [0, -14] }).setLngLat([lng, lat]).addTo(map);
        });
        addLines();
        requestAnimationFrame(() => {
          map.resize();
          map.fitBounds(corners(bounds), { padding: 40, maxZoom: 16, animate: false });
        });
      }
    };
    return route;
  }

  return { available, fogMap, routeMap };
})();
