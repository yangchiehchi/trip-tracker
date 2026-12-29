// The driving numbers worked out while a drive records: stops, top speed, braking and
// more. No page code in here. The iOS and Android apps use the same numbers and steps,
// so change them in all three.
//
// Every good GPS fix (about one a second) is a sample: its time in seconds from the
// start, where it was, and the speed the GPS measured. Without that speed, it's worked
// out from how far the car moved since the last sample.
window.DriveStats = (function () {
  "use strict";

  const STOP_SPEED = 1; // m/s: slower than this is standing still
  const MOVE_SPEED = 2.5; // m/s: faster than this is moving again, after a stop
  const STOP_S = 3; // standing still this long, after moving, is a stop
  const BRAKE_FROM = 20 / 3.6; // m/s: braking to a stop counts from 20 km/h
  const SPEED_UP = 1.5; // m/s: picking up this much again starts a new slowdown
  const STEADY = 0.5; // m/s: this close to the peak, it hasn't started slowing down yet
  const HARD = 3; // m/s², about 0.3 g: a hard brake or a hard start
  const EASED = 1; // m/s²: a hard brake or start is over once it's gentler than this
  const LONGEST_STEP_S = 10; // further apart than this, two samples aren't compared
  const STEADY_STEP_S = 2; // further apart than this, their speeds aren't compared
  const FASTEST = 70; // m/s, about 250 km/h: anything faster is a bad fix
  const G = 9.80665;

  // What's saved with a drive. Speeds in m/s, times in s, distances in m.
  const empty = () => ({
    v: 1,
    topSpeed: 0,
    movingS: 0,
    stoppedS: 0,
    stops: 0,
    brakes: 0, // stops braked into from BRAKE_FROM or faster
    brakeM: 0, // their braking distances, added up
    shortestBrake: null, // [metres, from m/s]
    hardBrakes: 0,
    hardStarts: 0,
    hardestBrake: 0, // m/s²
    ongoing: 0 // how long the car has been stopped, if it is: an arrival isn't a stop
  });

  function metres(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLng = (b.lng - a.lng) * rad;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
  }

  // Counts a drive's samples into stats, which it changes as it goes. Stats from before,
  // for a drive carried on after the app was closed, go on from where they were.
  function tracker(saved) {
    const stats = saved && clean(saved) ? saved : empty();
    stats.ongoing = 0; // time has passed: whatever stop it was in is over
    let previous = null; // the last sample
    let moved = stats.movingS > 0; // stops count only once the car has moved
    let distance = 0; // m, while moving
    let slowSince = null; // when it last went slower than STOP_SPEED, and how far it had gone
    let slowAt = 0;
    let stopped = false; // in a stop that's been counted
    let peak = null; // { speed, at }: the speed it last slowed from, and where
    let low = Infinity; // the slowest since then
    let braking = false;
    let speeding = false;

    function add({ t, lat, lng, speed }) {
      const sample = { t, lat, lng, speed: null, measured: false };
      if (!previous) {
        sample.speed = Number.isFinite(speed) && speed >= 0 ? speed : 0;
        sample.measured = Number.isFinite(speed) && speed >= 0;
        previous = sample;
        peak = { speed: sample.speed, at: 0 };
        low = sample.speed;
        return;
      }
      const dt = t - previous.t;
      if (!(dt > 0)) {
        return;
      }
      const step = metres(previous, sample);
      sample.measured = Number.isFinite(speed) && speed >= 0;
      sample.speed = sample.measured ? speed : step / dt;
      if (sample.speed > FASTEST) {
        return; // a bad fix: wait for the next
      }
      // No fixes for a while, and it's barely moved: it stood still. Some phones and
      // browsers send no fixes while the position doesn't change.
      const still = moved && dt > STEADY_STEP_S && step / dt < STOP_SPEED;
      if (dt > LONGEST_STEP_S && !still) {
        // GPS was lost: start again from here, without guessing what happened.
        previous = sample;
        peak = { speed: sample.speed, at: distance };
        low = sample.speed;
        slowSince = null;
        braking = speeding = false;
        return;
      }
      const v = still ? step / dt : sample.speed;
      stats.topSpeed = Math.max(stats.topSpeed, v);

      if (v >= STOP_SPEED) {
        distance += step;
        stats.movingS += dt;
        moved = true;
      } else if (moved) {
        stats.stoppedS += dt;
      }

      // Where it started slowing down: the last time it was at its peak speed, until it
      // picks up speed again.
      if (v > low + SPEED_UP) {
        peak = { speed: v, at: distance };
        low = v;
      } else if (v >= peak.speed - STEADY) {
        peak = { speed: Math.max(peak.speed, v), at: distance };
        low = v;
      } else {
        low = Math.min(low, v);
      }

      // Stops.
      if (v < STOP_SPEED) {
        if (slowSince === null) {
          slowSince = previous.t;
          slowAt = distance;
        }
        if (stopped) {
          stats.ongoing += dt;
        } else if (moved && t - slowSince >= STOP_S) {
          stopped = true;
          stats.stops += 1;
          stats.ongoing = t - slowSince;
          const length = Math.max(0, slowAt - peak.at);
          // After a while with no fixes, only if the GPS saw it slow down.
          if (peak.speed >= BRAKE_FROM && !(still && length === 0)) {
            stats.brakes += 1;
            stats.brakeM += length;
            if (!stats.shortestBrake || length < stats.shortestBrake[0]) {
              stats.shortestBrake = [Math.round(length), Math.round(peak.speed * 10) / 10];
            }
          }
          peak = { speed: 0, at: distance };
          low = 0;
        }
      } else if (v >= MOVE_SPEED) {
        slowSince = null;
        stopped = false;
        stats.ongoing = 0;
      }

      // Hard brakes and starts, from speeds the GPS measured a moment apart.
      if (sample.measured && previous.measured && dt <= STEADY_STEP_S) {
        const change = (v - previous.speed) / dt;
        if (change <= -HARD && !braking) {
          braking = true;
          stats.hardBrakes += 1;
        } else if (change > -EASED) {
          braking = false;
        }
        if (change >= HARD && !speeding) {
          speeding = true;
          stats.hardStarts += 1;
        } else if (change < EASED) {
          speeding = false;
        }
        stats.hardestBrake = Math.max(stats.hardestBrake, -change);
      }
      previous = sample;
    }

    // The speed now, in m/s: as measured, or worked out from the last two samples.
    const speed = () => previous ? previous.speed : null;

    return { add, stats, speed };
  }

  // When the drive ends: arriving and parking isn't a stop on the way.
  function finish(stats) {
    if (!clean(stats)) {
      return null;
    }
    const done = { ...stats };
    if (done.ongoing > 0) {
      done.stops = Math.max(0, done.stops - 1);
      done.stoppedS = Math.max(0, done.stoppedS - done.ongoing);
    }
    done.ongoing = 0;
    for (const key of ["topSpeed", "movingS", "stoppedS", "brakeM", "hardestBrake"]) {
      done[key] = Math.round(done[key] * 10) / 10;
    }
    return done;
  }

  // Stats from a file or an older version: kept only if they look right.
  function clean(stats) {
    if (!stats || typeof stats !== "object" || stats.v !== 1) {
      return null;
    }
    const counts = ["stops", "brakes", "hardBrakes", "hardStarts"];
    const amounts = ["topSpeed", "movingS", "stoppedS", "brakeM", "hardestBrake", "ongoing"];
    if (!counts.every((key) => Number.isInteger(stats[key]) && stats[key] >= 0) ||
        !amounts.every((key) => Number.isFinite(stats[key]) && stats[key] >= 0)) {
      return null;
    }
    const shortest = stats.shortestBrake;
    if (shortest !== null && !(Array.isArray(shortest) && shortest.length === 2 && shortest.every((n) => Number.isFinite(n) && n >= 0))) {
      return null;
    }
    return stats;
  }

  return { tracker, finish, clean, G };
})();
