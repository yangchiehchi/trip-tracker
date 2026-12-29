# Repository Guidelines

## Project Structure & Module Organization

Trip Tracker (formerly EV_GAS_COMPARE): a web page that records drives with the phone's GPS and draws an unlocked map: fog over everywhere, cleared along the roads you've driven, month by month. Until version 3.0.0 it also worked out fuel and electricity costs for a plug-in hybrid. That was dropped, along with the Garage and Quote tabs and the Bash calculator, which stay in git history.

Storage names start with `tripTracker`. Until version 2.10.0 they started with `evGas`, and `app.js` and `drives.js` move anything still saved under those names when the page opens: keep that code, or people who haven't opened the page since would lose their data. Export files are tagged `trip-tracker`. Files from before version 2.11.0 are tagged `ev-gas-calculator`, and import must keep accepting that too, along with the cars, chargers, quotes and cost details in files from before 3.0.0, which it skips.

- `index.html`, `app.js` and `styles.css` are the page: the Track, Map, Drives and Settings tabs.
- `drives.js` records and stores GPS drives, with no page code in it.
- `stats.js` works out the driving numbers while a drive records: stops, top speed, time moving and stopped, braking distances to each stop, and hard brakes and starts. They're saved with the drive as `stats`. The iOS and Android apps use the same numbers and steps, so change them in all three.
- `unlock.js` has the unlocked map's numbers and drawing, with no page code in it: how wide a strip each drive clears, the grid that area is counted on, and the fog painter. The iOS and Android apps use the same numbers, so change them in all three.
- `maps.js` has the maps: MapLibre (`maplibre/`, open source, BSD licence, kept as downloaded) with OpenFreeMap's tiles, from OpenStreetMap data. They need no key. Keep the attribution MapLibre shows on the map. The Map tab's map fills the screen, with the fog drawn over it on a canvas of its own, and a button that shows where you are. Browsers allow a page only a few WebGL maps, so `maps.js` keeps one for the Map tab and one for a drive's page, and moves them between screens. A browser without WebGL gets the fog as a sketch, with no map under it. Until version 3.1.0 the maps were Google's, with a key each person entered: the page deletes any key still saved.
- `examples.js` has made-up drives for the Map and Drives tabs, shown only until a real one is recorded.
- `service-worker.js` keeps copies for offline use. If you add or rename a file or change its `?v=` number, update `APP_SHELL` there too. To update MapLibre, replace the files in `maplibre/` with a newer 5.x `dist/maplibre-gl.js` and `.css` (6.x has no classic script) and change their `?v=` numbers.
- `install/` has the pictures for the install instructions: simplified drawings of Safari and Chrome, not real screenshots.
- `APP_VERSION` at the top of `app.js` is shown under Settings > About. Raise it with each change that goes to `main`: phones only offer an update when the live number is higher. Settings reads it from the live `app.js`, so keep it on one line as `const APP_VERSION = "x.y.z";`.

Keep the project flat: no build step and no package manager.

## Build, Test, and Development Commands

- `python3 -m http.server 8000` serves the page at `http://localhost:8000/`. Location needs `https` or `localhost`.
- `node --check app.js` (and the other `.js` files) checks syntax.

## Coding Style & Naming Conventions

Plain JavaScript in an IIFE per file, two-space indentation, double quotes, and `const` where possible. Page text follows Apple's style: short, plain sentences, curly quotes and apostrophes.

## Testing Guidelines

There is no formal test framework. For every behaviour change, check syntax, then open the page and go through the tabs that were touched, in light and dark mode. When recording matters, a browser's location override (Chrome DevTools > Sensors) can move the position. Test import with a file from an older version too. For the maps, the headless browser needs WebGL: in Chrome, `--enable-unsafe-swiftshader`.

## Commit & Pull Request Guidelines

Use short imperative commit messages, such as `Add the unlocked map`. Work on the `dev` branch: `main` is published as the live page.

Pull requests should summarize the user-visible change, list what was tested and how, and mention any changes to saved data or the export file.
