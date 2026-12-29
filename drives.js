// Records drives with the phone's GPS and keeps them in this browser (IndexedDB).
// No page code in here: app.js draws the Track and Results screens.
window.Drives = (function () {
  "use strict";

  const GOOD_ACCURACY_M = 50; // rougher fixes than this are ignored
  const MIN_MOVE_M = 10; // smaller moves are usually GPS wobble, not driving
  const MAX_SPEED_MS = 70; // about 250 km/h: anything faster is a bad fix
  const GAP_S = 30; // no fix for this long, and moved, means part of the route is missing
  const GAP_MOVE_M = 200;
  const SAVE_EVERY_MS = 5000;
  const LOCK_NAME = "tripTracker.recording";
  const DATABASE = "tripTracker";
  const OLD_DATABASE = "evGas"; // the name until version 2.10.0
  const MOVED_KEY = "tripTracker.drivesMoved"; // set once the old database's drives are copied

  // A drive is { id, started, ended, points }. Times are in ms, and ended is null
  // while recording. Each point is [latitude, longitude, seconds since the start],
  // with a fourth value of 1 if the route before it is missing.
  // A drive has a name only if it was given one, and stats (stats.js: stops, top speed,
  // braking) if it was recorded from version 3.1.0 on.
  // Until version 3.0.0 the app also worked out costs: drives recorded then can have a
  // trip (the car, prices and gauge readings), and the database can hold quotes, which
  // have a quote. Neither is read or exported any more. A trip goes for good once its
  // drive is changed, and quotes once the app is reset.

  // ---------------------------------------------------------------- Storage

  let opening = null;
  let counter = null; // DriveStats.tracker, while recording
  let speed = null; // m/s, at the last fix
  let finished = [];

  function database() {
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("drives", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).then(async (db) => {
      await moveOldDrives(db);
      return db;
    }).catch((error) => {
      opening = null;
      throw error;
    });
    return opening;
  }

  // Copies the drives saved under the old database name, once, then deletes that database.
  // If it can't be read this time, it's tried again the next time the page opens.
  async function moveOldDrives(db) {
    try {
      if (localStorage.getItem(MOVED_KEY)) {
        return;
      }
    } catch (_error) {
      // Storage is blocked: look for the old database each time.
    }
    try {
      const old = await new Promise((resolve, reject) => {
        let missing = false;
        const request = indexedDB.open(OLD_DATABASE, 1);
        request.onupgradeneeded = () => { // there's none: don't make one
          missing = true;
          request.transaction.abort();
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => (missing ? resolve(null) : reject(request.error));
      });
      if (old) {
        const drives = old.objectStoreNames.contains("drives")
          ? await new Promise((resolve, reject) => {
            const request = old.transaction("drives").objectStore("drives").getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          })
          : [];
        old.close();
        await new Promise((resolve, reject) => {
          const transaction = db.transaction("drives", "readwrite");
          const store = transaction.objectStore("drives");
          drives.forEach((drive) => store.put(drive));
          transaction.oncomplete = resolve;
          transaction.onabort = () => reject(transaction.error);
          transaction.onerror = () => reject(transaction.error);
        });
        indexedDB.deleteDatabase(OLD_DATABASE);
      }
      try {
        localStorage.setItem(MOVED_KEY, "1");
      } catch (_error) {
        // Then the old database, now deleted, is looked for again next time.
      }
    } catch (_error) {
      // Left as it is, to try again next time. The old drives are still there.
    }
  }

  async function inStore(mode, work) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("drives", mode);
      const request = work(transaction.objectStore("drives"));
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  const put = (drive) => inStore("readwrite", (store) => store.put(drive));
  const erase = (id) => inStore("readwrite", (store) => store.delete(id));

  // Every drive, and any quote from before 3.0.0, for resetting the app. Not while one
  // is being recorded.
  async function eraseAll() {
    await inStore("readwrite", (store) => store.clear());
    indexedDB.deleteDatabase(OLD_DATABASE); // in case it couldn't be deleted when it was moved
    finished = [];
  }

  function isPoint(point) {
    return Array.isArray(point) && point.slice(0, 3).length === 3 && point.every(Number.isFinite) &&
      Math.abs(point[0]) <= 90 && Math.abs(point[1]) <= 180 && point[2] >= 0;
  }

  function isDrive(drive) {
    return Boolean(drive) && typeof drive.id === "string" && Number.isFinite(drive.started) &&
      Number.isFinite(drive.ended) && drive.ended >= drive.started &&
      Array.isArray(drive.points) && drive.points.length >= 2 && drive.points.every(isPoint);
  }

  // An empty name takes it away again.
  const setName = (id, name) => update(id, ({ name: _old, ...drive }) => name ? { ...drive, name } : drive);

  async function update(id, change) {
    await updateMany([id], change);
  }

  // The same change to several drives, saved together: all of them, or none if the
  // browser can't. Kept newest first, in case a start time changed.
  async function updateMany(ids, change) {
    const changed = finished.filter((drive) => ids.includes(drive.id)).map(change);
    await inStore("readwrite", (store) => { changed.forEach((drive) => store.put(drive)); });
    const byId = new Map(changed.map((drive) => [drive.id, drive]));
    finished = finished.map((drive) => byId.get(drive.id) ?? drive).sort(newestFirst);
  }

  const newestFirst = (a, b) => b.started - a.started;

  async function load() {
    const all = await inStore("readonly", (store) => store.getAll());
    finished = all.filter((record) => !record.quote && isDrive(record)).map(slim).sort(newestFirst);
    const open = all.find((drive) => !drive.quote && drive.ended === null && Array.isArray(drive.points) && drive.points.every(isPoint));
    if (!open || await recordingElsewhere()) {
      return;
    }
    if (open.points.length < 2) {
      await erase(open.id);
      return;
    }
    current = open;
    state = "interrupted";
  }

  // Only what's used now, whatever else a drive was saved with.
  const slim = ({ id, started, ended, points, name, stats }) => ({
    id, started, ended, points, ...(name ? { name } : {}), ...(DriveStats.clean(stats) ? { stats } : {})
  });

  async function remove(id) {
    await removeMany([id]);
  }

  // Several at once, together: all of them go, or none.
  async function removeMany(ids) {
    await inStore("readwrite", (store) => { ids.forEach((id) => store.delete(id)); });
    finished = finished.filter((drive) => !ids.includes(drive.id));
  }

  // Adds drives from an exported file. Ones already here are left alone.
  async function add(drives) {
    const fresh = drives.filter((drive) => !finished.some((other) => other.id === drive.id));
    if (fresh.length) {
      await inStore("readwrite", (store) => { fresh.forEach((drive) => store.put(drive)); });
      finished = [...finished, ...fresh].sort(newestFirst);
    }
    return fresh.length;
  }

  // ---------------------------------------------------------------- Distance

  function metres(a, b) {
    const rad = Math.PI / 180;
    const x = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
      Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }

  const distance = (drive) => drive.points.reduce((sum, point, i) => i ? sum + metres(drive.points[i - 1], point) : sum, 0);

  // ---------------------------------------------------------------- Recording

  // idle, starting, recording, interrupted (the page closed mid-drive), unsaved
  let state = "idle";
  let current = null;
  let travelled = 0;
  let problem = ""; // "", denied, unsupported, insecure, elsewhere
  let signal = { status: "waiting", accuracy: null }; // waiting, weak, good
  let watch = null;
  let lastFix = null; // latest usable position, even if too close to keep as a point
  let mayHaveGap = false;
  let lastSaved = 0;
  let wakeLock = null;
  let releaseTab = null;
  let onchange = () => {};

  async function recordingElsewhere() {
    if (!navigator.locks || releaseTab) {
      return false;
    }
    return (await navigator.locks.query()).held.some((lock) => lock.name === LOCK_NAME);
  }

  // Only one tab records at a time.
  function claimTab() {
    if (!navigator.locks) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      navigator.locks.request(LOCK_NAME, { ifAvailable: true }, (lock) => {
        resolve(Boolean(lock));
        return lock ? new Promise((release) => { releaseTab = release; }) : null;
      }).catch(() => resolve(true));
    });
  }

  async function keepScreenOn() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible" || (wakeLock && !wakeLock.released)) {
      return;
    }
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (watch === null) {
        lock.release(); // stopped while we were asking
      } else {
        wakeLock = lock;
      }
    } catch (_error) {
      // Battery saver can refuse this, and then the screen locks as usual.
    }
  }

  async function start() {
    if (state !== "idle" && state !== "interrupted") {
      return;
    }
    const before = state;
    problem = !window.isSecureContext ? "insecure" : !("geolocation" in navigator) ? "unsupported" : "";
    if (problem) {
      onchange();
      return;
    }
    state = "starting";
    if (!await claimTab()) {
      state = before;
      problem = "elsewhere";
      onchange();
      return;
    }
    if (before === "interrupted") {
      travelled = distance(current);
      mayHaveGap = true;
    } else {
      current = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), started: Date.now(), ended: null, points: [] };
      travelled = 0;
      mayHaveGap = false;
    }
    counter = DriveStats.tracker(current.stats);
    current.stats = counter.stats;
    lastFix = null;
    lastSaved = 0;
    signal = { status: "waiting", accuracy: null };
    state = "recording";
    watch = navigator.geolocation.watchPosition(onFix, onFixError, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
    keepScreenOn();
    onchange();
  }

  function onFix({ coords, timestamp }) {
    if (state !== "recording") {
      return;
    }
    if (coords.accuracy > GOOD_ACCURACY_M) {
      signal = { status: "weak", accuracy: coords.accuracy };
      onchange("progress");
      return;
    }
    signal = { status: "good", accuracy: coords.accuracy };
    const now = Date.now();
    const time = timestamp > current.started && timestamp <= now ? timestamp : now;
    counter?.add({
      t: (time - current.started) / 1000, lat: coords.latitude, lng: coords.longitude,
      speed: Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed : null
    });
    speed = counter?.speed() ?? null;
    const point = [
      Number(coords.latitude.toFixed(5)),
      Number(coords.longitude.toFixed(5)),
      Math.round((time - current.started) / 1000)
    ];
    const previous = current.points.at(-1);
    if (!previous) {
      keep(point);
    } else {
      const moved = metres(previous, point);
      if (moved / Math.max(1, point[2] - previous[2]) > MAX_SPEED_MS) {
        return;
      }
      if (mayHaveGap || (lastFix && point[2] - lastFix[2] > GAP_S)) {
        mayHaveGap = false;
        if (moved > GAP_MOVE_M) {
          point.push(1);
        }
      }
      if (moved >= Math.max(MIN_MOVE_M, coords.accuracy)) {
        keep(point);
      }
    }
    lastFix = point;
    onchange("progress");
  }

  function keep(point) {
    const previous = current.points.at(-1);
    travelled += previous ? metres(previous, point) : 0;
    current.points.push(point);
    if (Date.now() - lastSaved > SAVE_EVERY_MS) {
      saveProgress();
    }
  }

  // So a closed tab or a flat battery only loses the last few seconds.
  function saveProgress() {
    if (state === "recording" && current.points.length) {
      lastSaved = Date.now();
      put(current).catch(() => {}); // stop() reports it if saving really doesn't work
    }
  }

  function onFixError(error) {
    if (state !== "recording") {
      return;
    }
    if (error.code === error.PERMISSION_DENIED) {
      stop().then(() => {
        problem = "denied";
        onchange();
      });
      return;
    }
    signal = { status: "waiting", accuracy: null };
    onchange("progress");
  }

  function stopWatching() {
    if (watch !== null) {
      navigator.geolocation.clearWatch(watch);
      watch = null;
    }
    wakeLock?.release().catch(() => {});
    wakeLock = null;
  }

  // Returns the saved drive, or null if there was no route to save.
  async function stop() {
    if (!["recording", "interrupted", "unsaved"].includes(state)) {
      return null;
    }
    const drive = current;
    if (state === "recording") {
      stopWatching();
      const previous = drive.points.at(-1);
      if (lastFix && previous && lastFix !== previous && metres(previous, lastFix) >= MIN_MOVE_M) {
        drive.points.push(lastFix);
      }
      drive.ended = Math.max(Date.now(), drive.started);
    } else if (state === "interrupted") {
      drive.ended = drive.started + drive.points.at(-1)[2] * 1000;
    }
    const stats = DriveStats.finish(drive.stats);
    if (stats) {
      drive.stats = stats;
    } else {
      delete drive.stats;
    }
    counter = null;
    speed = null;
    state = "unsaved";
    const worthKeeping = drive.points.length >= 2;
    try {
      await (worthKeeping ? put(drive) : erase(drive.id));
    } catch (_error) {
      if (worthKeeping) {
        onchange(); // still here in memory: the page offers to try again
        return null;
      }
    }
    if (worthKeeping) {
      finished = [slim(drive), ...finished].sort(newestFirst);
      navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear it
    }
    current = null;
    state = "idle";
    releaseTab?.();
    releaseTab = null;
    return worthKeeping ? drive : null;
  }

  document.addEventListener("visibilitychange", () => {
    if (state !== "recording") {
      return;
    }
    if (document.visibilityState === "visible") {
      keepScreenOn();
    } else {
      saveProgress();
    }
  });
  window.addEventListener("pagehide", saveProgress);

  return {
    load, remove, removeMany, update, updateMany, eraseAll, add, start, stop, setName, isDrive, distance,
    list: () => finished,
    find: (id) => finished.find((drive) => drive.id === id) || null,
    status: () => ({ state, problem, signal, started: current?.started ?? null, travelled, current, speed, stats: current?.stats ?? null }),
    clearProblem: () => { problem = ""; },
    // Called with "progress" for a new position, and with nothing when the state changes.
    listen: (callback) => { onchange = callback; }
  };
})();
