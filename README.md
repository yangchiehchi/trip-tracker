# Trip Tracker

Live page: https://yangchiehchi.github.io/trip-tracker/

Record your drives with the phone's GPS, and unlock the map as you go: it starts under fog, and every drive clears the roads it took. Look at it month by month, everything so far, or a whole year at once. It's a static PWA, hosted on GitHub Pages.

## Run it locally

Serve the folder with any static web server:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`.

## What it does

The page is laid out like an iOS app: a floating tab bar (Track, Map, Drives, Settings), large titles, inset grouped lists and Apple's system colours, in light and dark mode. On iPhone the text follows the size chosen in Settings. It opens on the Track tab.

**Track** records a drive between Start and Stop. Nothing is asked first. Location needs `https` or `localhost`, and phones pause it when the screen is locked or another app is in front. While it records, most browsers keep the screen on. If the page closes mid-drive, it offers to save what it has or carry on.

**Map** shows fog over the map, cleared along every recorded route: 250 m to each side of it. Along a stretch where GPS was lost, nothing is cleared, since where the car went is unknown. There are three views, and the one last chosen is remembered:

- **Month** (the first time): the month's drives clear the fog completely, and earlier months' only halfway, so what's new stands out. Arrows step from month to month. Under the map are the month's drives, distance and new area.
- **So far**: everything unlocked by the end of the month, with that month's drives drawn as a line.
- **Year**: a small sketch for each month of the year, with the area it unlocked. Tap one to open it in Month.

Area is counted on a grid of 500 m squares: a square is unlocked the first time a route passes through it, so new area is the squares a month, or a drive, was first to reach. A drive counts in the month it started, in local time.

**Drives** lists every drive by month, with its distance, time and the area it unlocked. A drive's page has its route on a map, its numbers, and a link to its month on the Map tab. Edit changes its name and its start and end times, not its GPS route: the start can't be moved after the first GPS position, nor the end before the last. Swipe a drive left for Delete, which asks first, or use Select to delete several. Until there's a real drive, made-up examples are shown, a month apart.

**Settings** exports the drives to a `.json` file and imports them back. Importing adds the file's drives to the ones already there. Files from older versions import too: only their drives are used. It also has the Google Maps key, the version (with a check for a newer one: Update reloads the app without its saved offline copy, and the data isn't touched), install steps, and Reset App, which deletes everything saved on that device (local storage keys starting `tripTracker` and the `tripTracker` database) after asking.

Drives are stored in the browser's IndexedDB (database `tripTracker`), not sent anywhere.

Versions before 3.0.0 also worked out what a drive cost in a plug-in hybrid or gas car, from battery and fuel gauge readings, and had Garage and Quote tabs. That's gone: readings before every drive weren't realistic, and the numbers weren't accurate. Drives recorded then keep their routes. Their cost details stay in the database until the drive is changed, but aren't shown or exported.

## Google Maps

The roads under the fog come from Google Maps, which needs a key. **The key is never part of this website or repository.** Each person enters their own under Settings, and it stays in that browser. Without one, the Map tab draws the fog on its own, as a sketch with no roads, and everything else still works. The fog and the sketches are the app's own drawings, not another company's map. Google sees which area is being viewed.

To make a key:

1. In Google Cloud, make a project with billing turned on, and enable the Maps JavaScript API.
2. Make an API key. Limit it to that API, and to the websites `https://yangchiehchi.github.io/*` and `http://localhost:8000/*`.
3. On a paid account, give the API a daily limit that stays inside the free monthly amount, and set a budget alert.

Each map shown uses one map load. Moving between months and views on the Map tab keeps the same map.

## Install

Opened in a browser tab, the page shows a bar at the top with an Install App button, which leads to steps for iPhone and Android, with pictures. Opened from the Home Screen, it doesn't. On iPhone, an installed web app keeps its own storage, apart from Safari, so the steps say to export and import the drives.

## Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open `Settings > Pages`.
3. Choose `Deploy from a branch`.
4. Select the branch and the repository root.
5. Save the Pages settings.

GitHub Pages will serve `index.html` directly. The included `.nojekyll` file keeps the static assets unchanged.
