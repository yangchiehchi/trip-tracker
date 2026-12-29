(function () {
  "use strict";

  // ---------------------------------------------------------------- Saved data

  // Shown under Settings > About. Raise it with each change to the live page. Keep it
  // on one line like this: Settings finds the live version by reading it from app.js.
  const APP_VERSION = "3.2.0";

  const MAP_VIEW_KEY = "tripTracker.mapView.v1"; // month or total: what the Map tab shows (year, until 3.2.0, is month)

  // Until version 2.10.0 these names started with evGas, not tripTracker. Move anything
  // saved under the old names before it's read. drives.js moves the drives.
  for (const storage of [localStorage, sessionStorage]) {
    try {
      for (const key of Object.keys(storage).filter((name) => name.startsWith("evGas."))) {
        const renamed = `tripTracker.${key.slice("evGas.".length)}`;
        if (storage.getItem(renamed) === null) {
          storage.setItem(renamed, storage.getItem(key));
        }
        storage.removeItem(key); // only once it's copied: setItem throws if it can't
      }
    } catch (_error) {
      // Storage is blocked or full: what's left is moved next time.
    }
  }

  // Until version 3.1.0 the maps were Google's, and each person entered their own key.
  // It's no longer used: delete it from this browser.
  try {
    localStorage.removeItem("tripTracker.googleMapsKey.v1");
  } catch (_error) {
    // Storage is blocked: there's nothing saved to delete.
  }

  // Until version 3.0.0 the app also kept cars, chargers and a gas price, under
  // tripTracker.garage.v1, .chargers.v1, .gasPrice.v1 and .trip.v1. They're no longer
  // read, and Reset App deletes them with everything else.

  const memory = {};

  function read(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? (memory[key] ?? null) : JSON.parse(raw);
    } catch (_error) {
      return memory[key] ?? null;
    }
  }

  // Returns false if the browser refused to keep it.
  function write(key, value) {
    memory[key] = value;
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_error) {
      // Storage is blocked or full: keep working from memory for this visit.
      return false;
    }
  }

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------------------------------------------------------------- Backup file

  const BACKUP_APP = "trip-tracker";
  const OLD_BACKUP_APP = "ev-gas-calculator"; // in files exported before version 2.11.0: keep it, so they still import

  function backupText() {
    return JSON.stringify({
      app: BACKUP_APP,
      version: 1,
      saved: new Date().toISOString(),
      drives: Drives.list()
    });
  }

  const DRIVE_NAME_LENGTH = 60;
  const isId = (id) => typeof id === "string" && /^[a-z0-9]{8,40}$/.test(id);

  // Takes only the known fields, so a damaged or edited file can't add anything odd.
  // Files from before version 3.0.0 also have cars, chargers, a gas price and quotes, and
  // their drives have cost details: all of that is left out.
  function readBackup(text) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch (_error) {
      // Handled by the check below.
    }
    if (!data || ![BACKUP_APP, OLD_BACKUP_APP].includes(data.app)) {
      return { error: "That file wasn’t exported from this app, or it’s damaged." };
    }
    if (data.version !== 1) {
      return { error: "That file was made by a newer version. Refresh this page and try again." };
    }
    // Files exported before drives existed don't have this list.
    const saved = Array.isArray(data.drives) ? data.drives : [];
    const drives = saved.map((item) => ({
      id: isId(item?.id) ? item.id : newId(),
      started: item?.started,
      ended: item?.ended,
      points: Array.isArray(item?.points) ? item.points.map((point) => Array.isArray(point) ? point.slice(0, 4) : null) : null,
      ...(typeof item?.name === "string" && item.name.trim() ? { name: item.name.trim().slice(0, DRIVE_NAME_LENGTH) } : {}),
      ...(DriveStats.clean(item?.stats) ? { stats: DriveStats.finish(item.stats) } : {})
    })).filter(Drives.isDrive);
    if (!drives.length) {
      return { error: saved.length ? "None of the drives in that file could be read." : "There are no drives in that file." };
    }
    return { drives, skipped: saved.length - drives.length, saved: new Date(data.saved) };
  }

  // ---------------------------------------------------------------- Formatting

  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  function timeText(hours) {
    const minutes = Math.round(hours * 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
  }

  const distanceText = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
  const speedText = (ms) => `${Math.round(ms * 3.6)} km/h`;
  // Kilometres alone, for the big numbers on the Map tab.
  const kmNumber = (m) => m >= 100000 ? String(Math.round(m / 1000)) : (m / 1000).toFixed(1);
  const areaNumber = (km2) => km2 >= 100 ? String(Math.round(km2)) : km2.toFixed(1);
  const areaText = (km2) => `${areaNumber(km2)} km²`;

  const monthName = ({ year, month }) => new Date(year, month, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  // ---------------------------------------------------------------- Page helpers

  const app = document.getElementById("app");
  const navBar = document.getElementById("navBar");
  const navLeft = document.getElementById("navLeft");
  const navRight = document.getElementById("navRight");
  const navTitle = document.getElementById("navTitle");
  const tabs = document.querySelectorAll(".tab-bar a");
  const liveDot = document.getElementById("liveDot");
  let titleWatch = null; // shows the title in the navigation bar once the large one scrolls away
  const installBar = document.getElementById("installBar");
  let cameFrom = "settings"; // where Back goes from the install instructions
  let updateTrack = null; // refreshes the numbers while recording
  let ticking = 0;
  let notice = ""; // shown once, on the next screen that has a place for it

  function h(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) {
        continue;
      }
      if (key === "class") {
        node.className = value;
      } else if (key.startsWith("on")) {
        node.addEventListener(key.slice(2), value);
      } else {
        node.setAttribute(key, value === true ? "" : value);
      }
    }
    node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
    return node;
  }

  const go = (path) => { location.hash = `#/${path}`; };

  function title(text) {
    return h("h1", { tabindex: "-1" }, text);
  }

  // Shown in the navigation bar by render(), as a round button with a chevron.
  function backLink(path, label) {
    return h("a", { class: "back", href: `#/${path}` }, h("span", { class: "visually-hidden" }, `Back to ${label}`));
  }

  // A button for the right of the navigation bar.
  const navAction = (text, onclick) => h("button", { type: "button", class: "nav-action", onclick }, text);

  // An inset grouped list, as in the Settings app: a header, rounded rows, and notes under
  // them. Footer is one paragraph, or a list of them; a paragraph can be a list of nodes.
  function group({ header, footer, cls } = {}, ...rows) {
    const paragraphs = Array.isArray(footer) ? footer : [footer];
    return h("section", { class: cls ? `list ${cls}` : "list" },
      header ? h("h2", { class: "list-header" }, header) : null,
      h("div", { class: "list-body" }, rows),
      paragraphs.filter(Boolean).map((text) => h("p", { class: "list-footer" }, text)));
  }

  // A row that leads to another screen: a label, and its value in grey.
  const linkRow = (href, label, value, props = {}) => h("a", { class: "row", href, ...props },
    h("span", {}, label), value ? h("span", { class: "value" }, value) : null);

  // Two lines: a title, and smaller grey ones under it.
  const stack = (main, ...lines) => h("span", { class: "stack" },
    h("strong", {}, main), lines.filter(Boolean).map((line) => h("span", {}, line)));

  const plusRow = (href, text) => h("a", { class: "row add plain", href }, h("span", { class: "plus", "aria-hidden": "true" }), text);

  // A notice: a rounded card with a symbol. Warning makes the symbol a triangle.
  const noticeCard = (props, ...text) => h("div", { ...props, class: props.class ? `notice ${props.class}` : "notice" }, h("div", {}, text));

  const fact = (label, value) => h("div", { class: "row" }, h("dt", {}, label), h("dd", {}, value));

  // Big numbers side by side, each with its name above and its unit below.
  const readout = (cls, ...tiles) => h("div", { class: `readout ${cls}` },
    tiles.map(([label, value, unit]) => h("div", {}, h("span", {}, label), h("strong", {}, value), h("span", {}, unit))));

  // A tap anywhere on a field's row goes to its box, as in iOS.
  function focusInput(event) {
    if (!event.target.closest("input, select, a, button, label")) {
      event.currentTarget.querySelector("input, select")?.focus();
    }
  }

  function textField({ key, label, hint, value, longest = "40", placeholder = "Required" }) {
    const describedBy = [hint ? `${key}-hint` : "", `${key}-error`].filter(Boolean).join(" ");
    return h("div", { class: "row field text", onclick: focusInput },
      h("label", { for: key }, label),
      h("div", { class: "entry" },
        h("input", { id: key, name: key, autocomplete: "off", maxlength: longest, placeholder, value: value ?? "", "aria-describedby": describedBy })),
      hint ? h("small", { id: `${key}-hint` }, hint) : null,
      h("p", { class: "error", id: `${key}-error` }));
  }

  // A red row of its own, set apart at the end, as iOS does for deleting.
  const destroyRow = (button) => h("div", { class: "list destroy" }, h("div", { class: "list-body" }, button));

  // A colour from styles.css, so drawings follow light and dark mode.
  const cssColor = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // Drawn again where it was, not back at the top.
  function renderInPlace() {
    const y = window.scrollY;
    render();
    window.scrollTo(0, y);
  }

  // ---------------------------------------------------------------- Track

  const driveTime = (drive) => drive.ended - drive.started < 60000
    ? "under 1 min"
    : timeText((drive.ended - drive.started) / 3600000);

  function driveDate(drive) {
    const date = new Date(drive.started);
    const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
    return date.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", year, hour: "numeric", minute: "2-digit" });
  }

  const driveTitle = (drive) => drive.name || driveDate(drive);

  function clockText(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const two = (n) => String(n).padStart(2, "0");
    return `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  }

  const TRACK_PROBLEMS = {
    denied: "Location is turned off for this page. Allow it in your browser’s site settings, then press Start again.",
    insecure: "Browsers only share your location with secure (https) pages. Open the published page instead.",
    unsupported: "This browser can’t share your location.",
    elsewhere: "A drive is already being recorded in another tab."
  };

  function signalText({ status, accuracy }) {
    if (status === "good") {
      return "GPS is working.";
    }
    if (status === "weak") {
      return accuracy > 500
        ? `Your location is only known to about ${distanceText(accuracy)}, too rough to record. Use a phone, and allow precise location.`
        : "The GPS signal is weak. Waiting for a better one.";
    }
    return "Looking for GPS…";
  }

  async function stopDrive() {
    const drive = await Drives.stop();
    const { state, problem } = Drives.status();
    if (drive) {
      const fresh = Unlock.history(Drives.list(), Drives.distance).firsts.get(drive.id) || 0;
      notice = fresh > 0 ? `Drive saved. It unlocked ${areaText(fresh)} of new map.` : "Drive saved. It stayed on roads you’d already unlocked.";
      go(`drives/${drive.id}`);
    } else {
      if (state === "idle" && !problem) {
        notice = "Nothing was saved, because no movement was picked up.";
      }
      render();
    }
  }

  // Most browsers let a recording keep the screen awake (see keepScreenOn in drives.js).
  const KEEPS_SCREEN_ON = "wakeLock" in navigator;

  function trackScreen() {
    const { state, problem, started, travelled, current } = Drives.status();
    const warning = problem ? noticeCard({ class: "warning", role: "alert" }, TRACK_PROBLEMS[problem]) : null;

    if (state === "interrupted") {
      const until = new Date(started + current.points.at(-1)[2] * 1000)
        .toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      return [
        title("Your last drive was cut off"),
        warning,
        h("p", { class: "subtitle" }, `The page closed while it was recording. It has ${distanceText(Drives.distance(current))}, up to ${until}.`),
        h("div", { class: "actions" },
          h("button", { type: "button", onclick: stopDrive }, "Save it"),
          h("button", { type: "button", class: "quiet", onclick: () => { Drives.start(); } }, "Keep recording"))
      ];
    }
    if (state === "unsaved") {
      return [
        title("This drive isn’t saved yet"),
        noticeCard({ class: "warning", role: "alert" }, "Your browser couldn’t save it. Keep this page open, free up some space, then try again."),
        h("div", { class: "actions" }, h("button", { type: "button", onclick: stopDrive }, "Try again"))
      ];
    }
    if (state === "recording") {
      const far = h("strong", {}, distanceText(travelled));
      const time = h("strong", {}, clockText(Date.now() - started));
      const signal = h("p", { class: "signal", role: "status" }, signalText(Drives.status().signal));
      const speedNow = h("strong", {});
      const top = h("strong", {});
      const stops = h("strong", {});
      const live = () => {
        const { speed, stats } = Drives.status();
        speedNow.textContent = speed === null ? "–" : String(Math.round(speed * 3.6));
        top.textContent = stats ? String(Math.round(stats.topSpeed * 3.6)) : "–";
        stops.textContent = stats ? String(stats.stops) : "–";
      };
      live();
      updateTrack = () => {
        const now = Drives.status();
        far.textContent = distanceText(now.travelled);
        time.textContent = clockText(Date.now() - started);
        live();
        const text = signalText(now.signal);
        if (signal.textContent !== text) {
          signal.textContent = text;
        }
      };
      ticking = setInterval(() => updateTrack(), 1000);
      return [
        title("Recording your drive"),
        h("div", { class: "readout clock" },
          h("div", {}, h("span", {}, "Distance"), far),
          h("div", {}, h("span", {}, "Time"), time)),
        h("div", { class: "readout three small" },
          h("div", {}, h("span", {}, "Speed"), speedNow, h("span", {}, "km/h")),
          h("div", {}, h("span", {}, "Top speed"), top, h("span", {}, "km/h")),
          h("div", {}, h("span", {}, "Stops"), stops, h("span", {}, "so far"))),
        h("button", { type: "button", class: "round stop", onclick: stopDrive }, "Stop"),
        signal,
        h("p", { class: "hint" }, KEEPS_SCREEN_ON
          ? "The screen stays on by itself. Locking the phone or switching apps pauses GPS."
          : "Keep this page open with the screen on.")
      ];
    }
    return [
      title("Track a drive"),
      warning,
      notice ? noticeCard({ role: "status" }, notice) : null,
      h("button", { type: "button", class: "round", onclick: () => { Drives.start(); } }, "Start"),
      h("p", { class: "hint" }, KEEPS_SCREEN_ON
        ? "While it records, the screen stays on by itself until you press Stop. Locking the phone or switching apps pauses GPS until you come back."
        : "Keep this page open with the screen on until you press Stop. Phones pause GPS when you lock them or switch apps."),
      h("p", { class: "hint" }, "Every drive clears the fog along its roads on the Map tab. Your drives are saved only in this browser.")
    ];
  }

  // Examples stand in until there's a real drive. They are never saved or exported.
  const examples = () => Drives.list().length ? [] : (window.EXAMPLE_DRIVES || []);
  const findDrive = (id) => Drives.find(id) || examples().find((drive) => drive.id === id) || null;
  const shownDrives = () => Drives.list().length ? Drives.list() : examples();

  const examplesNotice = () => noticeCard({}, "These are made up, to show how your drives will look. They disappear once you ",
    h("a", { href: "#/track" }, "record one"), ".");

  // ---------------------------------------------------------------- Map

  // Two ways to look at it. Month (the first time): that month's drives clear the fog,
  // and earlier months' only halfway. So far: everything up to the end of that month.
  const MAP_VIEWS = [["month", "Month"], ["total", "So far"]];
  const FAINT = 0.5; // how far earlier months clear the fog, in Month view
  let mapView = null; // read from storage when the Map tab first opens
  let mapMonth = null; // { year, month }: the newest drive's month at first

  function savedMapView() {
    const saved = read(MAP_VIEW_KEY);
    return MAP_VIEWS.some(([view]) => view === saved) ? saved : "month";
  }

  // The fog for a month, as Unlock.paint takes it. These: the month's drives.
  function fogFor(drives, month, view) {
    const start = Unlock.startOf(month);
    const end = Unlock.startOf(Unlock.shift(month, 1));
    const these = drives.filter((drive) => drive.started >= start && drive.started < end);
    const earlier = drives.filter((drive) => drive.started < start);
    const layers = view === "total"
      ? [{ drives: [...earlier, ...these], clear: 1 }]
      : [{ drives: earlier, clear: FAINT }, { drives: these, clear: 1 }];
    return { these, earlier, layers, line: { drives: these, color: cssColor("--route"), width: 2.5 } };
  }

  // The fog drawn on its own, without a map under it, when the browser can't show maps.
  // Framed: the drives to fit in.
  function sketch(fog, framed, width, height, label = null) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const canvas = h("canvas", label
      ? { class: "sketch", width: width * ratio, height: height * ratio, role: "img", "aria-label": label }
      : { class: "sketch", width: width * ratio, height: height * ratio, "aria-hidden": "true" });
    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);
    const view = Unlock.fit(framed, width, height) || { scale: 1, x: 0, y: 0 };
    Unlock.paint(ctx, width, height, view, { fog: cssColor("--fog-sketch"), layers: fog.layers, line: fog.line });
    return canvas;
  }

  // ‹ December 2026 ›
  const stepper = (text, back, forward, onstep) => h("div", { class: "month-step" },
    h("button", { type: "button", class: "step back-step", "aria-label": "Earlier", disabled: !back, onclick: () => onstep(-1) }),
    h("h2", { "aria-live": "polite" }, text),
    h("button", { type: "button", class: "step", "aria-label": "Later", disabled: !forward, onclick: () => onstep(1) }));

  const HOW_IT_WORKS = `A drive clears the fog ${Unlock.REVEAL_M} m to each side of its route. New area counts the ${Unlock.CELL_M} m squares it passed through for the first time.`;

  function mapScreen() {
    const drives = shownDrives();
    const now = Unlock.monthOf(Date.now());
    const oldest = drives.length ? Unlock.monthOf(drives.at(-1).started) : now;
    mapView ??= savedMapView();
    mapMonth ??= drives.length ? Unlock.monthOf(drives[0].started) : now;
    if (Unlock.before(now, mapMonth)) {
      mapMonth = now;
    }
    if (Unlock.before(mapMonth, oldest)) {
      mapMonth = oldest;
    }
    const past = Unlock.history(drives, Drives.distance);
    const notices = [
      drives.length && drives[0].route ? examplesNotice() : null,
      drives.length ? null : noticeCard({}, "The whole map is under fog until you drive. ", h("a", { href: "#/track" }, "Track a drive"), " to start unlocking it.")
    ];

    // Switching between Month and So far keeps the same map.
    const radios = MAP_VIEWS.map(([value, label]) => {
      const input = h("input", { type: "radio", name: "mapView", value, checked: value === mapView, onchange: () => setView(value) });
      return [input, h("label", {}, input, h("span", {}, label))];
    });
    const switcher = h("fieldset", { class: "segmented map-switch" }, h("legend", { class: "visually-hidden" }, "Show"),
      h("div", { class: "segments" }, radios.map(([, label]) => label)));
    let redraw = () => {};
    function setView(value) {
      mapView = value;
      write(MAP_VIEW_KEY, value);
      radios.forEach(([input]) => { input.checked = input.value === value; });
      redraw();
    }
    return fullMap({ drives, now, oldest, past, notices, switcher, onredraw: (draw) => { redraw = draw; } });
  }

  // The map fills the screen, with the controls on a card at the top
  // and the month's numbers on one at the bottom. The drives are framed between them.
  function fullMap({ drives, now, oldest, past, notices, switcher, onredraw }) {
    document.body.classList.add("full-map");
    const usable = Maps.available();
    const fogMap = usable ? Maps.fogMap() : null;
    const area = h("div", { class: "full-map-area", role: "region", "aria-label": "Map of where you’ve driven, with fog where you haven’t" },
      fogMap ? fogMap.node : null);
    const step = h("div");
    const numbers = h("div");
    const summaryLine = h("p", { class: "hint" });
    const more = h("p", { class: "hint", id: "mapMore", hidden: true });
    const located = h("p", { class: "hint", role: "status" });
    const info = h("button", {
      type: "button", class: "info", "aria-label": "How the map works", "aria-expanded": "false", "aria-controls": "mapMore",
      onclick: () => {
        more.hidden = !more.hidden;
        info.setAttribute("aria-expanded", String(!more.hidden));
        measure();
      }
    });
    const locate = h("button", {
      type: "button", class: "locate", "aria-label": "Show where you are", hidden: !fogMap,
      onclick: async () => {
        locate.classList.add("busy");
        const found = await fogMap.locate();
        locate.classList.remove("busy");
        located.textContent = found ? "" : "Your location isn’t available. Check that this site may use it.";
        measure();
      }
    });
    const topCard = h("div", { class: "map-card map-top" }, switcher, step, notices);
    const bottomCard = h("div", { class: "map-card map-bottom" }, numbers, h("div", { class: "map-line" }, summaryLine, info), more, located);
    let covered = { top: 0, bottom: 0 };
    let shown = null; // { fog, framed }

    // How much of the map the cards cover, for framing the drives between them.
    function measure() {
      if (!area.isConnected) {
        return;
      }
      const height = area.clientHeight;
      const next = {
        top: Math.round(topCard.getBoundingClientRect().bottom),
        bottom: Math.round(height - bottomCard.getBoundingClientRect().top)
      };
      document.body.style.setProperty("--covered-bottom", `${next.bottom}px`);
      if (next.top !== covered.top || next.bottom !== covered.bottom) {
        covered = next;
        fogMap?.cover(covered);
        if (shown && !fogMap) {
          paintSketch();
        }
      }
    }
    const watcher = "ResizeObserver" in window ? new ResizeObserver(measure) : null;

    function paintSketch() {
      const { fog, framed } = shown;
      const width = area.clientWidth;
      const height = area.clientHeight;
      if (!width || !height) {
        return;
      }
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const canvas = h("canvas", { class: "sketch", width: width * ratio, height: height * ratio, "aria-hidden": "true" });
      const ctx = canvas.getContext("2d");
      ctx.scale(ratio, ratio);
      const view = Unlock.fit(framed, width, Math.max(1, height - covered.top - covered.bottom)) || { scale: 1, x: 0, y: 0 };
      Unlock.paint(ctx, width, height, { ...view, y: view.y - covered.top }, { fog: cssColor("--fog-sketch"), layers: fog.layers, line: fog.line });
      area.replaceChildren(canvas);
    }

    function redraw() {
      step.replaceChildren(stepper(monthName(mapMonth), Unlock.before(oldest, mapMonth), Unlock.before(mapMonth, now), (by) => {
        mapMonth = Unlock.shift(mapMonth, by);
        redraw();
      }));
      const summary = Unlock.monthSummary(past, mapMonth);
      const name = monthName(mapMonth);
      if (mapView === "total") {
        const before = [...past.months.values()].filter((other) => !Unlock.before(mapMonth, other));
        numbers.replaceChildren(readout("three",
          ["Drives", String(before.reduce((total, month) => total + month.drives.length, 0)), "in all"],
          ["Distance", kmNumber(before.reduce((total, month) => total + month.metres, 0)), "km"],
          ["Unlocked", areaNumber(summary.totalKm2), "km²"]));
        summaryLine.textContent = `Everything you’d unlocked by the end of ${name}. The line shows that month’s drives.`;
        more.textContent = HOW_IT_WORKS;
      } else {
        numbers.replaceChildren(readout("three",
          ["Drives", String(summary.drives.length), "this month"],
          ["Distance", kmNumber(summary.metres), "km"],
          ["New area", areaNumber(summary.newKm2), "km²"]));
        summaryLine.textContent = `${summary.drives.length ? "" : "No drives this month. "}${areaText(summary.totalKm2)} unlocked in all by the end of ${name}.`;
        more.textContent = `The faded parts were unlocked in earlier months. ${HOW_IT_WORKS}`;
      }
      const fog = fogFor(drives, mapMonth, mapView);
      const framed = fog.these.length ? fog.these : fog.layers.flatMap((layer) => layer.drives);
      shown = { fog, framed };
      requestAnimationFrame(() => {
        measure();
        if (fogMap) {
          const color = cssColor("--fog");
          fogMap.show({
            paint: (ctx, width, height, view) => Unlock.paint(ctx, width, height, view, { fog: color, layers: fog.layers, line: fog.line }),
            bounds: Unlock.bounds(framed),
            padding: covered
          });
        } else {
          paintSketch();
        }
      });
    }

    onredraw(redraw);
    redraw();
    requestAnimationFrame(() => {
      watcher?.observe(topCard);
      watcher?.observe(bottomCard);
      watcher?.observe(area);
    });
    const heading = title("Map");
    heading.classList.add("visually-hidden");
    return [heading, area, topCard, locate, bottomCard];
  }

  // ---------------------------------------------------------------- Drives

  // One drive in a list: its name or date, and its distance, time and the area it unlocked.
  const driveStack = (drive, firsts) => {
    const fresh = firsts.get(drive.id) || 0;
    return stack(driveTitle(drive),
      drive.name ? driveDate(drive) : null,
      [distanceText(Drives.distance(drive)), driveTime(drive), fresh > 0 ? `${areaText(fresh)} new` : ""].filter(Boolean).join(", "));
  };

  // Every drive, newest first, by month. Select picks several, to delete them together.
  // The made-up examples can only be looked at.
  let selecting = false;
  const selected = new Set();

  function drivesScreen() {
    const real = Drives.list();
    const drives = real.length ? real : examples();
    if (!real.length) {
      selecting = false;
    }
    for (const id of [...selected]) {
      if (!real.some((drive) => drive.id === id)) selected.delete(id); // deleted elsewhere
    }
    document.body.classList.toggle("selecting", selecting);
    if (!drives.length) {
      return [
        title("Drives"),
        group({}, h("p", { class: "row empty" }, "No drives recorded yet."), plusRow("#/track", "Track a drive"))
      ];
    }
    const { firsts } = Unlock.history(drives, Drives.distance);
    const footer = h("p", { class: "hint", role: "status" });
    const all = h("button", { type: "button" });
    const remove = h("button", { type: "button", class: "danger", onclick: removeSelected }, "Delete");
    const update = () => {
      const count = selected.size;
      footer.textContent = count ? `${plural(count, "drive")} selected.` : "Tap drives to select them.";
      all.textContent = count === real.length ? "Deselect All" : "Select All";
      remove.disabled = !count;
    };
    const row = (drive) => {
      if (selecting) {
        return h("li", {}, h("button", {
          type: "button", class: "row select-row", "aria-pressed": String(selected.has(drive.id)),
          onclick: (event) => {
            const on = !selected.has(drive.id);
            if (on) selected.add(drive.id); else selected.delete(drive.id);
            event.currentTarget.setAttribute("aria-pressed", String(on));
            update();
          }
        }, h("span", { class: "select-mark", "aria-hidden": "true" }), driveStack(drive, firsts)));
      }
      const link = h("a", { class: "row", href: `#/drives/${drive.id}` }, driveStack(drive, firsts));
      return drive.route ? h("li", {}, link) : swipeToDelete(drive, driveTitle(drive), link);
    };
    // Newest month first, as the drives are.
    const months = [];
    for (const drive of drives) {
      const month = Unlock.monthOf(drive.started);
      if (!months.length || !Unlock.same(months.at(-1).month, month)) {
        months.push({ month, drives: [] });
      }
      months.at(-1).drives.push(drive);
    }
    const lists = h("div", {}, months.map(({ month, drives: these }) => group({
      header: `${monthName(month)} · ${distanceText(these.reduce((total, drive) => total + Drives.distance(drive), 0))}`
    }, h("ul", {}, these.map(row)))));
    all.addEventListener("click", () => {
      const every = selected.size === real.length;
      selected.clear();
      if (!every) real.forEach((drive) => selected.add(drive.id));
      lists.querySelectorAll("[aria-pressed]").forEach((button) => button.setAttribute("aria-pressed", String(!every)));
      update();
    });
    update();
    return [
      real.length ? navAction(selecting ? "Done" : "Select", () => {
        selecting = !selecting;
        selected.clear();
        renderInPlace();
      }) : null,
      title(real.length ? "Drives" : "Example drives"),
      notice ? noticeCard({ role: "status" }, notice) : null,
      real.length ? null : examplesNotice(),
      selecting ? footer : null,
      lists,
      selecting ? h("div", { class: "select-bar glass", role: "toolbar", "aria-label": "Selected drives" }, all, remove) : null
    ];
  }

  async function removeSelected() {
    const ids = [...selected];
    if (!ids.length || !confirm(`Delete ${plural(ids.length, "drive")}?\nThis can’t be undone.`)) {
      return;
    }
    try {
      await Drives.removeMany(ids);
      selected.clear();
      selecting = false;
      notice = `${plural(ids.length, "drive")} deleted.`;
      render();
    } catch (_error) {
      alert("Your browser couldn’t delete them. Please try again.");
    }
  }

  // One drive: its route, its numbers, and the area it was first to unlock.
  function driveScreen(id) {
    const drive = findDrive(id);
    if (!drive) {
      return null;
    }
    const metres = Drives.distance(drive);
    const fresh = Unlock.history(shownDrives(), Drives.distance).firsts.get(drive.id) || 0;
    const month = Unlock.monthOf(drive.started);
    return [
      backLink("drives", "Drives"),
      drive.route ? null : h("a", { class: "nav-action", href: `#/drives/${id}/edit` }, "Edit"),
      title(driveTitle(drive)),
      drive.name ? h("p", { class: "subtitle" }, driveDate(drive)) : null,
      notice ? noticeCard({ role: "status" }, notice) : null,
      drive.route ? noticeCard({}, `This is an example, not a real drive: ${drive.route}.`) : null,
      routeMap(drive, drive.name ? `Map of ${drive.name}` : `Map of your drive on ${driveDate(drive)}`),
      driveCards(drive, metres, fresh),
      group({}, h("button", { type: "button", class: "row tinted plain", onclick: () => {
        mapMonth = month;
        go("map");
      } }, `See ${monthName(month)} on the map`)),
      drive.route ? null : deleteButton(drive)
    ];
  }

  // The drive's numbers on cards: how far, how long, how fast and what it unlocked, then
  // stops, top speed, braking and more, for drives recorded from version 3.1.0 on.
  function driveCards(drive, metres, fresh) {
    const seconds = (drive.ended - drive.started) / 1000;
    const gaps = drive.points.some((point) => point[3]);
    const cards = [statCard({},
      h("div", { class: "readings two" },
        reading("Distance", metres < 1000 ? [[String(Math.round(metres / 10) * 10), "m"]] : [[(metres / 1000).toFixed(1), "km"]]),
        reading("Time", timeParts(seconds)),
        reading("Average speed", [[seconds > 0 ? speedNumber(metres / seconds) : "–", "km/h"]]),
        reading("New area", [[fresh > 0 ? areaNumber(fresh) : "0", "km²"]])),
      gaps ? cardNote("GPS was lost along the dashed part, so it’s drawn and measured as a straight line, and clears no fog.") : null)];
    const stats = drive.stats;
    if (!DriveStats.clean(stats)) {
      return h("section", { class: "stat-cards" }, cards);
    }
    const total = stats.movingS + stats.stoppedS;
    const smooth = !stats.hardBrakes && !stats.hardStarts;
    cards.push(
      statCard({ title: "Speed", icon: "speed", colour: "orange" },
        h("div", { class: "readings" },
          reading("Top speed", [[speedNumber(stats.topSpeed), "km/h"]], { accent: true }),
          stats.movingS > 0 ? reading("Average while moving", [[speedNumber(metres / stats.movingS), "km/h"]]) : null)),
      statCard({ title: "Moving and stopped", icon: "clock", colour: "green" },
        h("div", { class: "readings" },
          reading("Moving", timeParts(stats.movingS), { colour: "green" }),
          reading("Stopped", timeParts(stats.stoppedS), { colour: "red" }),
          reading(stats.stops === 1 ? "Stop" : "Stops", [[String(stats.stops), ""]])),
        total > 0 ? h("div", { class: "split", "aria-hidden": "true" },
          h("span", { class: "moving", style: `flex-grow: ${stats.movingS}` }),
          stats.stoppedS > 0 ? h("span", { class: "stopped", style: `flex-grow: ${stats.stoppedS}` }) : null) : null),
      statCard({ title: "Braking to a stop", icon: "brake", colour: "red" },
        stats.brakes ? [
          h("div", { class: "readings" },
            reading("Average", [[String(Math.round(stats.brakeM / stats.brakes)), "m"]]),
            stats.shortestBrake ? reading("Shortest", [[String(Math.round(stats.shortestBrake[0])), "m"]],
              { accent: true, note: `from ${speedText(stats.shortestBrake[1])}` }) : null),
          cardNote("Each stop from 20 km/h or faster, from where you began slowing down.")
        ] : cardNote("No stops from 20 km/h or faster.")),
      statCard({ title: "Smoothness", icon: "wheel", colour: "purple" },
        h("div", { class: "readings" },
          reading("Hard brakes", [[String(stats.hardBrakes), ""]], { accent: stats.hardBrakes > 0 }),
          reading("Hard starts", [[String(stats.hardStarts), ""]], { accent: stats.hardStarts > 0 }),
          stats.hardestBrake > 0.5 ? reading("Hardest braking", [[(stats.hardestBrake / DriveStats.G).toFixed(2), "g"]]) : null),
        cardNote(smooth ? "A smooth drive: you never sped up or slowed down by more than 0.3 g."
          : "Each time you sped up or slowed down by more than 0.3 g.")));
    return h("section", { class: "stat-cards" }, cards, h("p", { class: "list-footer" }, "Measured with the GPS while recording."));
  }

  // Simple line drawings for the cards' titles, in the card's colour.
  const CARD_ICONS = {
    speed: "M4 16a8 8 0 1 1 16 0 M12 16l4-5",
    clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v5l3 2",
    brake: "M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10 M5 5a10 10 0 0 0 0 14 M19 5a10 10 0 0 1 0 14",
    wheel: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M3.5 11h6 M14.5 11h6 M12 14v7 M12 10a2 2 0 1 0 0 4a2 2 0 1 0 0-4"
  };

  function cardIcon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", CARD_ICONS[name]);
    svg.append(path);
    return svg;
  }

  // One of a drive's cards: a coloured title over its numbers.
  const statCard = ({ title, icon, colour }, ...content) => h("div", { class: colour ? `stat-card ${colour}` : "stat-card" },
    title ? h("h2", {}, cardIcon(icon), title) : null, content);

  // A big number with its unit after it in small type, under a label: 1 h 5 min. Accent
  // draws the number in the card's colour; colour, in another.
  const reading = (label, parts, { accent, colour, note } = {}) => h("div", { class: "reading" },
    h("span", {}, label),
    h("p", { class: accent ? "accent" : colour || null },
      parts.map(([value, unit]) => [h("strong", {}, value), unit ? h("small", {}, unit) : null])),
    note ? h("span", {}, note) : null);

  const cardNote = (text) => h("p", { class: "card-note" }, text);

  // "40" s, "12" min, or "1" h "5" min. None at all is "0" min.
  function timeParts(seconds) {
    if (seconds < 0.5) {
      return [["0", "min"]];
    }
    if (seconds < 60) {
      return [[String(Math.round(seconds)), "s"]];
    }
    const minutes = Math.round(seconds / 60);
    return minutes < 60 ? [[String(minutes), "min"]]
      : [[String(Math.floor(minutes / 60)), "h"], ...(minutes % 60 ? [[String(minutes % 60), "min"]] : [])];
  }

  const speedNumber = (ms) => String(Math.round(ms * 3.6));

  // The route on the map, or sketched under its fog if the browser can't show maps.
  function routeMap(drive, label) {
    const box = h("div", { class: "map", role: "region", "aria-label": label });
    if (!Maps.available()) {
      box.classList.add("sketched");
      box.replaceChildren(sketch({
        layers: [{ drives: [drive], clear: 1 }],
        line: { drives: [drive], color: cssColor("--route"), width: 3 }
      }, [drive], 600, 420, label));
      return h("div", { class: "map-block" }, box,
        h("p", { class: "hint" }, "Your browser can’t show maps, so here’s a sketch of the route."));
    }
    // Cut where GPS was lost, so those parts can be dashed.
    const parts = [];
    for (let i = 1; i < drive.points.length; i += 1) {
      const gap = drive.points[i][3] === 1;
      const to = drive.points[i].slice(0, 2);
      const last = parts.at(-1);
      if (last && last.gap === gap) {
        last.spots.push(to);
      } else {
        parts.push({ gap, spots: [drive.points[i - 1].slice(0, 2), to] });
      }
    }
    const color = cssColor("--route");
    const lines = [
      ...parts.filter((part) => !part.gap).map(({ spots }) => ({ spots, color: "#ffffff", width: 8 })),
      ...parts.map(({ spots, gap }) => ({ spots, color, width: 4.5, dashed: gap }))
    ];
    const marks = [
      { spot: drive.points[0], text: "Start", color: "#ffffff" },
      { spot: drive.points.at(-1), text: "Stop", color: "#f0c040" }
    ];
    const map = Maps.routeMap();
    box.append(map.node);
    map.show({ lines, marks, bounds: Unlock.bounds([drive]) });
    return h("div", { class: "map-block" }, box);
  }

  // A recorded drive's name and times. The GPS route, and the distance measured from it,
  // stay as recorded.
  function driveEditScreen(id) {
    const drive = Drives.find(id);
    if (!drive) {
      return null;
    }
    const page = `drives/${id}`;
    // When the first and last GPS positions were taken: the start can't be after the
    // first, nor the end before the last.
    const firstFix = drive.started + drive.points[0][2] * 1000;
    const lastFix = drive.started + drive.points.at(-1)[2] * 1000;
    const local = (ms) => {
      const date = new Date(ms);
      const two = (n) => String(n).padStart(2, "0");
      return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
    };
    const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const timeField = (key, label, value, limits) => h("div", { class: "row field", onclick: focusInput },
      h("label", { for: key }, label),
      h("div", { class: "entry" }, h("input", { type: "datetime-local", id: key, name: key, value, step: "60", ...limits, "aria-describedby": `${key}-error` })),
      h("p", { class: "error", id: `${key}-error` }));
    const startText = local(drive.started);
    const endText = local(drive.ended);

    const form = h("form", { novalidate: true, onsubmit: async (event) => {
      event.preventDefault();
      const fail = (key, text) => {
        form.querySelector(`#${key}-error`).textContent = text;
        form.elements[key].setAttribute("aria-invalid", "true");
        form.elements[key].focus();
      };
      ["started", "ended"].forEach((key) => {
        form.querySelector(`#${key}-error`).textContent = "";
        form.elements[key].setAttribute("aria-invalid", "false");
      });
      // Unchanged times stay exact; changed ones are to the minute.
      const startTyped = form.elements.started.value;
      const endTyped = form.elements.ended.value;
      const started = startTyped === startText ? drive.started : new Date(startTyped).getTime();
      const ended = endTyped === endText ? drive.ended : new Date(endTyped).getTime();
      if (!Number.isFinite(started) || started > firstFix) {
        fail("started", `It can’t start after the first GPS position, at ${clock(firstFix)}.`);
        return;
      }
      if (!Number.isFinite(ended) || ended < lastFix) {
        fail("ended", `It can’t end before the last GPS position, at ${clock(lastFix)}.`);
        return;
      }
      // A new start moves each GPS position's seconds the other way, so they stay at
      // the times they were taken.
      const shift = Math.round((drive.started - started) / 1000);
      const name = form.elements.name.value.trim().slice(0, DRIVE_NAME_LENGTH);
      try {
        await Drives.update(id, ({ name: _old, ...rest }) => ({
          ...rest,
          ...(name ? { name } : {}),
          started: drive.started - shift * 1000,
          ended: Math.max(ended, drive.started - shift * 1000),
          points: shift ? rest.points.map(([lat, lng, t, ...flag]) => [lat, lng, t + shift, ...flag]) : rest.points
        }));
        go(page);
      } catch (_error) {
        alert("Your browser couldn’t save it. Please try again.");
      }
    } },
    group({
      header: "Drive",
      footer: `The route and its distance come from the GPS, so they stay as recorded. The start can’t be after the first GPS position, at ${clock(firstFix)}, nor the end before the last, at ${clock(lastFix)}. A drive counts in the month it started.`
    },
    textField({ key: "name", label: "Name", value: drive.name, longest: String(DRIVE_NAME_LENGTH), placeholder: "Optional" }),
    timeField("started", "Started", startText, { max: local(firstFix) }),
    timeField("ended", "Ended", endText, { min: local(Math.ceil(lastFix / 60000) * 60000) }),
    h("dl", {}, fact("Distance", distanceText(Drives.distance(drive))))),
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Save")));
    return [
      backLink(page, "Drive"),
      title("Change this drive"),
      h("p", { class: "subtitle" }, driveDate(drive)),
      form
    ];
  }

  // Swipe a drive row left for Delete, as on iPhone: the row slides over a red
  // button, which asks before deleting. Swiping most of the way across asks at once.
  // Tabbing to the button opens the row too. Example drives aren't passed in.
  let openSwipe = null; // the row slid open, to close when another is touched
  const SWIPE_BUTTON = 88;
  function swipeToDelete(record, label, row) {
    const word = "drive";
    const item = h("li", { class: "swipe" }, row);
    let offset = 0;
    const slide = (to) => {
      offset = to;
      row.style.transform = to ? `translateX(${to}px)` : "";
      if (to) {
        if (openSwipe && openSwipe !== close) openSwipe();
        openSwipe = close;
      } else if (openSwipe === close) {
        openSwipe = null;
      }
    };
    function close() { slide(0); }
    const ask = async () => {
      slide(-SWIPE_BUTTON);
      if (!confirm(`Delete this ${word}?\n${label}`)) {
        close();
        return;
      }
      try {
        await Drives.remove(record.id);
        render();
      } catch (_error) {
        close();
        alert("Your browser couldn’t delete it. Please try again.");
      }
    };
    const button = h("button", { type: "button", class: "swipe-delete", "aria-label": `Delete this ${word}: ${label}`,
      onclick: ask, onfocus: () => slide(-SWIPE_BUTTON), onblur: (event) => {
        if (!item.contains(event.relatedTarget)) close();
      } }, "Delete");
    item.append(button);
    // A mouse dragging a link would start dragging the link instead.
    row.setAttribute("draggable", "false");
    row.addEventListener("dragstart", (event) => event.preventDefault());
    let start = null;
    let sideways = null;
    let swiped = false;
    row.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      if (openSwipe && openSwipe !== close) openSwipe();
      start = { x: event.clientX, y: event.clientY, from: offset };
      sideways = null;
    });
    row.addEventListener("pointermove", (event) => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (sideways === null && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
        sideways = Math.abs(dx) > Math.abs(dy);
        if (sideways) {
          item.classList.add("dragging");
          row.setPointerCapture(event.pointerId);
        }
      }
      if (sideways) {
        row.style.transform = `translateX(${Math.min(0, Math.max(-item.offsetWidth, start.from + dx))}px)`;
      }
    });
    const end = (event) => {
      if (!start) return;
      if (sideways) {
        swiped = true;
        item.classList.remove("dragging");
        const moved = Math.min(0, start.from + event.clientX - start.x);
        if (event.type === "pointercancel") slide(start.from);
        else if (moved < -item.offsetWidth * 0.6) ask();
        else slide(moved < -SWIPE_BUTTON / 2 ? -SWIPE_BUTTON : 0);
      }
      start = null;
    };
    row.addEventListener("pointerup", end);
    row.addEventListener("pointercancel", end);
    // A swipe isn't a tap, and a tap on an open row closes it instead of opening it.
    row.addEventListener("click", (event) => {
      if (swiped) {
        event.preventDefault(); // the click a swipe ends with
        swiped = false;
      } else if (offset) {
        event.preventDefault();
        close();
      }
    });
    return item;
  }
  document.addEventListener("pointerdown", (event) => {
    if (openSwipe && !event.target.closest?.(".swipe")) openSwipe();
  });


  function deleteButton(drive) {
    return destroyRow(h("button", { type: "button", class: "row danger", onclick: async () => {
      if (!confirm("Delete this drive?")) {
        return;
      }
      try {
        await Drives.remove(drive.id);
        go("drives");
      } catch (_error) {
        alert("Your browser couldn’t delete it. Please try again.");
      }
    } }, "Delete this drive"));
  }



  // ---------------------------------------------------------------- Settings

  function settingsScreen() {
    const drives = Drives.list();
    const outcome = h("div", { role: "status" });

    const saveFile = () => {
      // The local date and time to the second, such as 2026-12-16-14-30-05, so exports on
      // one day don't clash.
      const now = new Date();
      const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()]
        .map((n) => String(n).padStart(2, "0")).join("-");
      const url = URL.createObjectURL(new Blob([backupText()], { type: "application/json" }));
      const link = h("a", { href: url, download: `trip-tracker-backup-${stamp}.json` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    const openFile = async (event) => {
      const input = event.target;
      const file = input.files[0];
      if (!file) {
        return;
      }
      let backup;
      try {
        backup = file.size > 50000000
          ? { error: "That file is too big to be from this app." }
          : readBackup(await file.text());
      } catch (_error) {
        backup = { error: "That file couldn’t be opened." };
      }
      input.value = ""; // so the same file can be picked again
      outcome.replaceChildren(backup.error ? noticeCard({ class: "warning" }, backup.error) : confirmRestore(backup));
    };

    const confirmRestore = (backup) => {
      const when = Number.isNaN(backup.saved.getTime())
        ? ""
        : ` from ${backup.saved.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })}`;
      return noticeCard({},
        h("p", {}, `This file${when} has ${plural(backup.drives.length, "drive")}.`),
        backup.skipped ? h("p", {}, `${backup.skipped} damaged ${backup.skipped === 1 ? "drive" : "drives"} will be left out.`) : null,
        drives.length ? h("p", {}, "They’ll be added to the ones already here.") : null,
        h("div", { class: "actions" },
          h("button", { type: "button", class: "quiet", onclick: () => outcome.replaceChildren() }, "Cancel"),
          h("button", { type: "button", onclick: () => restore(backup) }, "Import")));
    };

    return [
      title("Settings"),
      updatedNotice(),
      notice ? noticeCard({ role: "status" }, notice) : null,
      group({
        header: "Export",
        footer: drives.length
          ? [`Save your ${plural(drives.length, "drive")} to a file. Keep it somewhere safe, or open it on another device.`,
            "The file shows everywhere you recorded driving, so be careful who you share it with."]
          : "There’s nothing to export yet. Drives you record will be saved to the file, with their routes."
      }, h("button", { type: "button", class: "row", disabled: !drives.length, onclick: saveFile }, "Export to a file")),
      group({
        header: "Import",
        footer: "Lost your drives, or moved to a new device? Open a file you exported to get them back. Files from older versions work too: only their drives are used."
      },
      h("label", { class: "row file" },
        h("input", { type: "file", id: "backupFile", accept: ".json,application/json", onchange: openFile }),
        "Import from a file")),
      outcome,
      group({
        header: "Maps",
        footer: "The maps come from OpenFreeMap, with data from OpenStreetMap. They see which area a map shows, but not your drives or where you are."
      }, h("a", { class: "row", href: "https://openfreemap.org", target: "_blank", rel: "noopener" }, h("span", {}, "OpenFreeMap"))),
      aboutGroup(),
      group({
        cls: "destroy",
        footer: "Deletes everything this app saved on this device: your drives and settings. It then starts again as new. Export first to keep a copy."
      }, h("button", { type: "button", class: "row danger", onclick: resetApp }, "Reset App"))
    ];
  }

  // Adds the file's drives. Ones already here, with the same ID, are left as they are.
  async function restore(backup) {
    try {
      const added = await Drives.add(backup.drives);
      const already = backup.drives.length - added;
      notice = `Imported ${plural(added, "drive")}.` +
        (already ? ` ${plural(already, "drive")} ${already === 1 ? "was" : "were"} already here.` : "");
    } catch (_error) {
      notice = "Your browser couldn’t save the drives. Please try again.";
    }
    renderInPlace();
  }

  // ---------------------------------------------------------------- Reset

  const RESET_KEY = "tripTracker.wasReset"; // in sessionStorage, across the reload

  async function resetApp() {
    if (Drives.status().state !== "idle") {
      alert("A drive is being recorded. Stop it on the Track tab first.");
      return;
    }
    if (!confirm("Reset the app? This deletes all your drives on this device. It can’t be undone.")) {
      return;
    }
    try {
      await Drives.eraseAll();
    } catch (_error) {
      alert("Your browser couldn’t delete the drives, so nothing was reset. Please try again.");
      return;
    }
    try {
      for (const storage of [localStorage, sessionStorage]) {
        Object.keys(storage).filter((key) => key.startsWith("tripTracker") || key.startsWith("evGas")).forEach((key) => storage.removeItem(key));
      }
      sessionStorage.setItem(RESET_KEY, "1");
    } catch (_error) {
      // Storage is blocked, so nothing else was kept anyway.
    }
    Object.keys(memory).forEach((key) => delete memory[key]);
    location.replace(location.pathname); // starts again from the beginning, like a first visit
  }

  // Once, after a reset: say that it worked.
  function wasReset() {
    try {
      const reset = sessionStorage.getItem(RESET_KEY) === "1";
      sessionStorage.removeItem(RESET_KEY);
      return reset;
    } catch (_error) {
      return false;
    }
  }

  function aboutGroup() {
    const update = updateRow();
    return group({ header: "About", footer: [[update.note]] },
        h("div", { class: "row" }, h("span", {}, "Name"), h("span", { class: "value" }, "Trip Tracker")),
        h("div", { class: "row" }, h("span", {}, "Version"), h("span", { class: "value" }, APP_VERSION)),
        update.row,
        installed()
          ? h("div", { class: "row" }, h("span", {}, "Installed"), h("span", { class: "value" }, "Yes"))
          : linkRow("#/install", "Install App", "Not installed"));
  }

  // ---------------------------------------------------------------- Updates

  // An installed app can keep running an old copy for days, or open one saved for
  // offline use. Settings checks the live version, and offers to load it.
  const UPDATED_KEY = "tripTracker.updatedFrom"; // in sessionStorage, across the reload

  // Whether version a ("2.1.0") is later than version b.
  function isLater(a, b) {
    const [x, y] = [a, b].map((version) => version.split(".").map(Number));
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
      const gap = (x[i] || 0) - (y[i] || 0);
      if (gap) {
        return gap > 0;
      }
    }
    return false;
  }

  // The version on the website now. The check= part keeps it out of the offline copy.
  async function liveVersion() {
    const response = await fetch(`app.js?check=${Date.now()}`, { cache: "no-store" });
    const match = response.ok && (await response.text()).match(/const APP_VERSION = "(\d+(?:\.\d+)*)";/);
    if (!match) {
      throw new Error("No version found");
    }
    return match[1];
  }

  // Throws away the saved copy of the app, not the data, and loads it again.
  async function loadLatest() {
    try {
      sessionStorage.setItem(UPDATED_KEY, APP_VERSION);
    } catch (_error) {
      // Only the message after the reload is lost.
    }
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.update();
      await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
    } catch (_error) {
      // The reload still asks the network first.
    }
    location.reload();
  }

  // Checks when Settings opens. Tap it to check again, or to update once there's one.
  function updateRow() {
    const label = h("span", {}, "Software Update");
    const value = h("span", { class: "value" });
    const note = h("span", { role: "status" });
    let found = null;
    const row = h("button", { type: "button", class: "row setting", onclick: () => (found ? update() : check()) }, label, value);
    const update = () => {
      row.disabled = true;
      value.textContent = "Updating…";
      loadLatest();
    };
    const check = async () => {
      row.disabled = true;
      value.textContent = "Checking…";
      note.textContent = "";
      try {
        const live = await liveVersion();
        if (isLater(live, APP_VERSION)) {
          found = live;
          row.classList.add("tinted");
          label.textContent = `Update to Version ${live}`;
          value.textContent = "";
          note.textContent = `Version ${live} is out. Updating reloads the app. Your drives and settings stay.`;
        } else {
          value.textContent = "Up to date";
        }
      } catch (_error) {
        value.textContent = "Couldn’t check";
        note.textContent = "Check your connection, then tap Software Update to try again.";
      }
      row.disabled = false;
    };
    check();
    return { row, note };
  }

  // After an update, once: whether it worked.
  function updatedNotice() {
    let from = null;
    try {
      from = sessionStorage.getItem(UPDATED_KEY);
      sessionStorage.removeItem(UPDATED_KEY);
    } catch (_error) {
      return null;
    }
    if (!from) {
      return null;
    }
    return from === APP_VERSION
      ? noticeCard({ class: "warning", role: "status" }, `Still on version ${APP_VERSION}. A new version can take a few minutes to reach every phone, so try again soon.`)
      : noticeCard({ role: "status" }, `Updated to version ${APP_VERSION}.`);
  }


  // ---------------------------------------------------------------- Installing

  // Opened from the Home Screen, not in a browser tab.
  const installed = () => matchMedia("(display-mode: standalone)").matches ||
    matchMedia("(display-mode: fullscreen)").matches || navigator.standalone === true;
  const isAndroid = /android/i.test(navigator.userAgent);
  const BAR_CLOSED_KEY = "tripTracker.installBarClosed"; // for this visit only, in sessionStorage
  let installPrompt = null; // Chrome and Edge on Android offer their own install dialog

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault(); // the bar at the top asks instead
    installPrompt = event;
    if (location.hash === "#/install") {
      render();
    }
  });

  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    showInstallBar();
  });

  // Shown at the top, like a Smart App Banner, unless it's installed or was closed.
  function showInstallBar() {
    let closed = false;
    try {
      closed = sessionStorage.getItem(BAR_CLOSED_KEY) === "1";
    } catch (_error) {
      // Storage is blocked: show it.
    }
    installBar.hidden = installed() || closed || location.hash === "#/install";
  }

  document.getElementById("installClose").addEventListener("click", () => {
    try {
      sessionStorage.setItem(BAR_CLOSED_KEY, "1");
    } catch (_error) {
      // Hidden until the page is opened again anyway.
    }
    installBar.hidden = true;
  });

  const b = (text) => h("strong", {}, text);

  // The steps for each kind of phone, around simplified pictures of the screens.
  const INSTALL_GUIDES = {
    ios: {
      label: "iPhone",
      note: ["On iPhone, the installed app keeps its own copy of your data, apart from Safari. If you’ve recorded drives here, ",
        h("a", { href: "#/settings" }, "export them"), " first, then import the file in the app."],
      pictures: [
        {
          src: "install/ios-1.svg", alt: "Safari, with the More button at the bottom right ringed, and Share ringed in the menu it opens",
          steps: [
            ["In Safari, tap ", b("⋯"), " at the bottom right. On iOS 18 and earlier, tap ", b("Share"), " (the square with an arrow) in the bar at the bottom, and go on from step 3."],
            ["Tap ", b("Share"), "."]
          ]
        },
        {
          src: "install/ios-2.svg", alt: "The share sheet, with Add to Home Screen ringed near the bottom",
          steps: [["Scroll down and tap ", b("Add to Home Screen"), ". If it isn’t in the list, tap ", b("View More"), " first."]]
        },
        {
          src: "install/ios-3.svg", alt: "The Add to Home Screen screen, with the Open as Web App switch on and the Add button ringed",
          steps: [
            ["Leave ", b("Open as Web App"), " on, so it opens full screen."],
            ["Tap ", b("Add"), ". From now on, open it from its icon on the Home Screen."]
          ]
        }
      ],
      footer: "Chrome and Edge on iPhone can add it too, from their Share button."
    },
    android: {
      label: "Android",
      note: null,
      pictures: [
        {
          src: "install/android-1.svg", alt: "Chrome, with the menu button at the top right ringed",
          steps: [["In Chrome, tap ", b("⋮"), " at the top right."]]
        },
        {
          src: "install/android-2.svg", alt: "Chrome’s menu, with Add to Home screen ringed",
          steps: [["Tap ", b("Add to Home screen"), ". In some versions it’s called ", b("Install app"), "."]]
        },
        {
          src: "install/android-3.svg", alt: "The Install app dialog, with the Install button ringed",
          steps: [["Tap ", b("Install"), ". The app appears on your Home screen and in your list of apps."]]
        }
      ],
      footer: "Other browsers, such as Samsung Internet, have a similar choice in their menu."
    }
  };

  function installGuide(kind) {
    const guide = INSTALL_GUIDES[kind];
    let number = 0;
    return [
      guide.note ? noticeCard({}, guide.note) : null,
      guide.pictures.map(({ src, alt, steps }) => group({},
        h("div", { class: "guide-card" },
          h("img", { class: "guide-picture", src, alt, width: "300", height: "400" }),
          h("ol", { class: "steps" }, steps.map((text) => {
            number += 1;
            return h("li", {}, h("span", { class: "step-number", "aria-hidden": "true" }, String(number)),
              h("span", {}, h("span", { class: "visually-hidden" }, `Step ${number}: `), text));
          }))))),
      h("p", { class: "hint" }, guide.footer)
    ];
  }

  function installScreen() {
    let kind = isAndroid ? "android" : "ios";
    const shown = h("div", {}, installGuide(kind));
    const radio = (value) => h("label", {},
      h("input", { type: "radio", name: "platform", value, checked: value === kind, onchange: () => {
        kind = value;
        shown.replaceChildren(...installGuide(kind).flat(Infinity).filter(Boolean));
      } }),
      h("span", {}, INSTALL_GUIDES[value].label));
    return [
      backLink(cameFrom, "Back"),
      title("Install the app"),
      h("p", { class: "subtitle" }, "Add Trip Tracker to your Home Screen. It opens full screen like any other app, and works without a connection."),
      installed() ? noticeCard({ role: "status" }, "It’s installed: you opened it from your Home Screen.") : null,
      installPrompt
        ? h("div", { class: "actions install-now" }, h("button", { type: "button", onclick: async () => {
          const offer = installPrompt;
          installPrompt = null;
          await offer.prompt();
          render();
        } }, "Install now"))
        : null,
      h("fieldset", { class: "segmented guide-switch" }, h("legend", { class: "visually-hidden" }, "Your phone"),
        h("div", { class: "segments" }, radio("ios"), radio("android"))),
      shown
    ];
  }

  // ---------------------------------------------------------------- Routing

  function screenFor(path) {
    const [area, id, action] = path.split("/");
    if (area === "track") {
      return trackScreen();
    }
    if (area === "map") {
      return mapScreen();
    }
    if (area === "drives") {
      return !id ? drivesScreen() : action === "edit" ? driveEditScreen(id) : action ? null : driveScreen(id);
    }
    if (area === "settings") {
      return settingsScreen();
    }
    return area === "install" ? installScreen() : null;
  }

  function markTab(path) {
    const area = path.split("/")[0];
    const tab = area === "install" ? "settings" : area;
    for (const link of tabs) {
      if (link.dataset.tab === tab) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    }
    liveDot.hidden = Drives.status().state !== "recording";
  }

  // The back button and any action go up into the navigation bar, and the title shows
  // there too once the large one has scrolled under it, as in iOS.
  function showScreen(nodes) {
    const items = nodes.flat(Infinity).filter(Boolean);
    const inBar = (name) => items.find((node) => node.classList?.contains(name)) || null;
    const back = inBar("back");
    const action = inBar("nav-action");
    navLeft.replaceChildren(...[back].filter(Boolean));
    navRight.replaceChildren(...[action].filter(Boolean));
    app.replaceChildren(...items.filter((node) => node !== back && node !== action));
    const heading = app.querySelector("h1");
    navTitle.textContent = heading ? heading.dataset.nav || heading.textContent : "";
    titleWatch?.disconnect();
    navBar.classList.remove("scrolled");
    if (heading && "IntersectionObserver" in window) {
      titleWatch = new IntersectionObserver(([entry]) => {
        navBar.classList.toggle("scrolled", entry.boundingClientRect.top < navBar.offsetHeight && !entry.isIntersecting);
      }, { rootMargin: `-${navBar.offsetHeight}px 0px 0px 0px` });
      titleWatch.observe(heading);
    }
  }

  function render() {
    clearInterval(ticking);
    updateTrack = null;
    document.body.classList.remove("selecting"); // the list's Select puts it back
    document.body.classList.remove("full-map"); // the Map tab puts it back
    let path = location.hash.replace(/^#\/?/, "");
    let screen = path ? screenFor(path) : null;
    if (!screen) {
      // Opening the app with no page asked for, or a page that's gone, such as the
      // Garage and Quote tabs before version 3.0.0: start on Track.
      path = "track";
      history.replaceState(null, "", "#/track");
      screen = trackScreen();
    }
    if (path !== "drives") {
      selecting = false; // Select ends on leaving the list
      selected.clear();
    }
    markTab(path);
    showInstallBar();
    if (path !== "install") {
      cameFrom = path;
    }
    showScreen(screen);
    window.scrollTo(0, 0);
    app.querySelector("h1").focus({ preventScroll: true });
    notice = "";
    if (path !== "track") {
      Drives.clearProblem();
    }
  }

  Drives.listen((what) => {
    if (what === "progress") {
      updateTrack?.();
    } else if (location.hash === "#/track") {
      render();
    } else {
      liveDot.hidden = Drives.status().state !== "recording";
    }
  });

  window.addEventListener("hashchange", render);
  // Safari only shows a pressed row as pressed if something listens for touches.
  document.addEventListener("touchstart", () => {}, { passive: true });

  Drives.load().catch(() => {}).then(() => {
    if (wasReset()) {
      notice = "The app was reset.";
    }
    if (Drives.status().state === "interrupted") {
      history.replaceState(null, "", "#/track");
    }
    render();
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("service-worker.js").catch(() => {});
  }
})();
