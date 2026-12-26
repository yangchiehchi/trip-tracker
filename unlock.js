// The unlocked map: fog over everywhere, cleared along the roads you've driven. No page
// code in here: app.js draws the Map tab, and google_maps.js puts the fog on a map.
//
// The iOS and Android apps use the same numbers, so keep them in step:
// - A drive clears a strip REVEAL_M metres to each side of its route.
// - Area is counted on a grid of CELL_M by CELL_M squares: a square is unlocked once a
//   route passes through it. Routes are looked at every SAMPLE_M metres.
// - A stretch where GPS was lost (a point with a fourth value of 1) clears nothing, since
//   where the car went is unknown.
// - Months are local time, by when a drive started.
window.Unlock = (function () {
  "use strict";

  const REVEAL_M = 250;
  const CELL_M = 500;
  const SAMPLE_M = 100;
  const CELL_KM2 = (CELL_M / 1000) ** 2;
  const MIN_STRIP_PX = 3; // zoomed far out, a route still shows

  const EARTH_M = 40075016.686; // round the equator
  const CELL_DEG = CELL_M / 111320; // a degree of latitude is about 111.32 km

  // ---------------------------------------------------------------- Months

  // A month is { year, month } with month 0 to 11.
  const monthOf = (ms) => {
    const date = new Date(ms);
    return { year: date.getFullYear(), month: date.getMonth() };
  };
  const keyOf = ({ year, month }) => `${year}-${String(month + 1).padStart(2, "0")}`;
  const startOf = ({ year, month }) => new Date(year, month, 1).getTime();
  const shift = ({ year, month }, by) => monthOf(new Date(year, month + by, 1).getTime());
  const same = (a, b) => a.year === b.year && a.month === b.month;
  const before = (a, b) => a.year < b.year || (a.year === b.year && a.month < b.month);

  // ---------------------------------------------------------------- Routes

  // The parts of a route where GPS was working: lists of [latitude, longitude].
  function runs(drive) {
    const result = [];
    let run = [];
    drive.points.forEach((point, i) => {
      if (i && point[3] === 1) {
        if (run.length > 1) {
          result.push(run);
        }
        run = [];
      }
      run.push([point[0], point[1]]);
    });
    if (run.length > 1) {
      result.push(run);
    }
    return result;
  }

  // Web Mercator, as Google and Apple maps use: the whole world is 0 to 1 each way.
  function world([lat, lng]) {
    const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin(lat * Math.PI / 180)));
    return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
  }

  // [smallest x, smallest y, largest x, largest y], or null for no points.
  function boxOf(points) {
    if (!points.length) {
      return null;
    }
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [a, b] of points) {
      box[0] = Math.min(box[0], a);
      box[1] = Math.min(box[1], b);
      box[2] = Math.max(box[2], a);
      box[3] = Math.max(box[3], b);
    }
    return box;
  }

  // Each drive's runs in world coordinates, with their bounding box, worked out once.
  const shapes = new Map();
  function shape(drive) {
    const known = shapes.get(drive.id);
    if (known && known.points === drive.points) {
      return known;
    }
    const lines = runs(drive).map((run) => run.map(world));
    const made = {
      points: drive.points,
      lines,
      lat: drive.points.reduce((sum, point) => sum + point[0], 0) / drive.points.length,
      box: boxOf(lines.flat())
    };
    shapes.set(drive.id, made);
    return made;
  }

  // ---------------------------------------------------------------- Area

  function cellAt(lat, lng) {
    const row = Math.floor(lat / CELL_DEG);
    const across = Math.cos((row + 0.5) * CELL_DEG * Math.PI / 180);
    return `${row}:${Math.floor(lng * across / CELL_DEG)}`;
  }

  function metres(a, b) {
    const rad = Math.PI / 180;
    const x = Math.sin((b[0] - a[0]) * rad / 2) ** 2 +
      Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin((b[1] - a[1]) * rad / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(x)));
  }

  // The grid squares a drive passed through, worked out once per drive.
  const cellCache = new Map();
  function cells(drive) {
    const known = cellCache.get(drive.id);
    if (known && known.points === drive.points) {
      return known.cells;
    }
    const found = new Set();
    for (const run of runs(drive)) {
      found.add(cellAt(...run[0]));
      for (let i = 1; i < run.length; i += 1) {
        const [a, b] = [run[i - 1], run[i]];
        const steps = Math.ceil(metres(a, b) / SAMPLE_M);
        for (let s = 1; s <= steps; s += 1) {
          found.add(cellAt(a[0] + (b[0] - a[0]) * s / steps, a[1] + (b[1] - a[1]) * s / steps));
        }
      }
    }
    cellCache.set(drive.id, { points: drive.points, cells: found });
    return found;
  }

  // Everything by month, oldest first: for each month its drives, distance, time driving,
  // the area first unlocked in it and the area unlocked by its end. For each drive, the
  // area it unlocked first. Distance is given by the caller, so it's measured one way.
  function history(drives, distance) {
    const ordered = [...drives].sort((a, b) => a.started - b.started);
    const seen = new Set();
    const months = new Map();
    const firsts = new Map();
    for (const drive of ordered) {
      const key = keyOf(monthOf(drive.started));
      if (!months.has(key)) {
        months.set(key, { ...monthOf(drive.started), drives: [], metres: 0, ms: 0, newKm2: 0, totalKm2: 0 });
      }
      const month = months.get(key);
      let fresh = 0;
      for (const cell of cells(drive)) {
        if (!seen.has(cell)) {
          seen.add(cell);
          fresh += 1;
        }
      }
      month.drives.push(drive);
      month.metres += distance(drive);
      month.ms += Math.max(0, drive.ended - drive.started);
      month.newKm2 += fresh * CELL_KM2;
      month.totalKm2 = seen.size * CELL_KM2;
      firsts.set(drive.id, fresh * CELL_KM2);
    }
    return { months, firsts };
  }

  // What a month shows, from history(). A month with no drives has the total from before it.
  function monthSummary({ months }, month) {
    const found = months.get(keyOf(month));
    if (found) {
      return found;
    }
    let total = 0;
    for (const other of months.values()) {
      if (before(other, month)) {
        total = other.totalKm2;
      }
    }
    return { ...month, drives: [], metres: 0, ms: 0, newKm2: 0, totalKm2: total };
  }

  // ---------------------------------------------------------------- Drawing

  // Paints fog over a canvas, then clears it along the routes. View says where the canvas
  // is: { scale, x, y }, so a point in world coordinates is at
  // (world * scale - x, world * scale - y) on it. Layers are { drives, clear }, painted in
  // order: clear 1 takes the fog away completely, 0.5 halfway. Line, if given, draws
  // the routes of one layer as a thin line on top: { drives, color, width }.
  function paint(ctx, width, height, view, { fog, layers, line = null }) {
    const { scale, x, y } = view;
    const left = x / scale;
    const top = y / scale;
    const right = (x + width) / scale;
    const bottom = (y + height) / scale;
    // Metres to pixels at a latitude, at this scale.
    const perMetre = (lat) => scale / (EARTH_M * Math.cos(lat * Math.PI / 180));

    const trace = (target, drives, widthFor) => {
      for (const drive of drives) {
        const { lines, box, lat } = shape(drive);
        const strip = widthFor(lat);
        const margin = strip / scale;
        if (!box || box[0] > right + margin || box[2] < left - margin || box[1] > bottom + margin || box[3] < top - margin) {
          continue;
        }
        target.lineWidth = strip;
        target.beginPath();
        for (const run of lines) {
          run.forEach(([wx, wy], i) => {
            const px = wx * scale - x;
            const py = wy * scale - y;
            if (i) {
              target.lineTo(px, py);
            } else {
              target.moveTo(px, py);
            }
          });
        }
        target.stroke();
      }
    };

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = fog;
    ctx.fillRect(0, 0, width, height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalCompositeOperation = "destination-out";
    // Each layer goes onto a sheet of its own first, so where its routes cross they don't
    // clear twice as much.
    const sheet = document.createElement("canvas");
    sheet.width = ctx.canvas.width;
    sheet.height = ctx.canvas.height;
    const sheetCtx = sheet.getContext("2d");
    for (const { drives, clear } of layers) {
      if (!drives.length || clear <= 0) {
        continue;
      }
      sheetCtx.setTransform(1, 0, 0, 1, 0, 0);
      sheetCtx.clearRect(0, 0, sheet.width, sheet.height);
      sheetCtx.setTransform(ctx.getTransform());
      sheetCtx.lineCap = "round";
      sheetCtx.lineJoin = "round";
      sheetCtx.strokeStyle = "#000";
      trace(sheetCtx, drives, (lat) => Math.max(MIN_STRIP_PX, REVEAL_M * 2 * perMetre(lat)));
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = clear;
      ctx.drawImage(sheet, 0, 0);
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
    if (line && line.drives.length) {
      ctx.strokeStyle = line.color;
      trace(ctx, line.drives, () => line.width);
    }
    ctx.restore();
  }

  // A view that fits the drives in a canvas of this size, with some room around them.
  // At least about 3 km across, so a short drive isn't drawn huge.
  function fit(drives, width, height, padding = 16) {
    const boxes = drives.map((drive) => shape(drive).box).filter(Boolean);
    if (!boxes.length) {
      return null;
    }
    let [x0, y0, x1, y1] = boxOf(boxes.flatMap((b) => [[b[0], b[1]], [b[2], b[3]]]));
    const lat = drives.reduce((sum, drive) => sum + shape(drive).lat, 0) / drives.length;
    const least = 3000 / (EARTH_M * Math.cos(lat * Math.PI / 180));
    const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    const spanX = Math.max(x1 - x0, least);
    const spanY = Math.max(y1 - y0, least);
    [x0, x1, y0, y1] = [cx - spanX / 2, cx + spanX / 2, cy - spanY / 2, cy + spanY / 2];
    const scale = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
    return { scale, x: cx * scale - width / 2, y: cy * scale - height / 2 };
  }

  // The drives' area, as { south, west, north, east }, or null without any route.
  function bounds(drives) {
    const box = boxOf(drives.flatMap((drive) => runs(drive).flat()));
    return box && { south: box[0], west: box[1], north: box[2], east: box[3] };
  }

  return {
    REVEAL_M, CELL_M, CELL_KM2,
    monthOf, keyOf, startOf, shift, same, before,
    runs, cells, history, monthSummary, paint, fit, bounds
  };
})();
