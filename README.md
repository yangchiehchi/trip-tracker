# Trip Tracker

Live page: https://yangchiehchi.github.io/trip-tracker/

Record your drives with the phone's GPS, and unlock the map as you go: it starts under fog, and every drive clears the roads it took. Look at it month by month, or everything so far. It's a static PWA, hosted on GitHub Pages.

## Run it locally

Serve the folder with any static web server:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`.

## What it does

The page is laid out like an iOS app: a floating tab bar (Track, Map, Drives, Settings), large titles, inset grouped lists and Apple's system colours, in light and dark mode. On iPhone the text follows the size chosen in Settings. It opens on the Track tab.

**Track** records a drive between Start and Stop. Nothing is asked first. Location needs `https` or `localhost`, and phones pause it when the screen is locked or another app is in front. While it records, most browsers keep the screen on, and it shows the speed, the top speed and the stops so far. If the page closes mid-drive, it offers to save what it has or carry on.

**Map** shows fog over the map, which fills the screen, cleared along every recorded route: 250 m to each side of it. The controls and numbers float on cards over it, and a button, as in Maps, moves the map to where you are, with a blue dot. Along a stretch where GPS was lost, nothing is cleared, since where the car went is unknown. There are two views, and the one last chosen is remembered:

- **Month** (the first time): the month's drives clear the fog completely, and earlier months' only halfway, so what's new stands out. Arrows step from month to month. The card at the bottom has the month's drives, distance and new area.
- **So far**: everything unlocked by the end of the month, with that month's drives drawn as a line.

Until version 3.2.0 there was also Year, a small sketch for each month. A page last left on it opens in Month.

Area is counted on a grid of 500 m squares: a square is unlocked the first time a route passes through it, so new area is the squares a month, or a drive, was first to reach. A drive counts in the month it started, in local time.

**Drives** lists every drive by month, with its distance, time and the area it unlocked. A drive's page has its route on a map, its numbers on cards, and a link to its month on the Map tab. The first card has the distance, time, average speed and new area. Drives recorded from version 3.1.0 also have cards for Speed (top and average while moving), Moving and stopped (with a bar for the split, and the stops), Braking to a stop (the average and shortest braking distance) and Smoothness (the hard brakes and starts, and the hardest braking). A stop is standing still for 3 seconds or more, once the car has moved, and arriving at the end isn't one. Braking counts each stop from 20 km/h or faster, measured from the speed the car slowed down from to standing still. A hard brake or start changes speed by more than 0.3 g, and needs the speed the GPS measures, which not every browser gives. Edit changes its name and its start and end times, not its GPS route: the start can't be moved after the first GPS position, nor the end before the last. Swipe a drive left for Delete, which asks first, or use Select to delete several. Until there's a real drive, made-up examples are shown, a month apart.

**Settings** exports the drives to a `.json` file and imports them back. Importing adds the file's drives to the ones already there. Files from older versions import too: only their drives are used. It also has where the maps come from, the version (with a check for a newer one: Update reloads the app without its saved offline copy, and the data isn't touched), install steps, and Reset App, which deletes everything saved on that device (local storage keys starting `tripTracker` and the `tripTracker` database) after asking.

Drives are stored in the browser's IndexedDB (database `tripTracker`), not sent anywhere.

Versions before 3.0.0 also worked out what a drive cost in a plug-in hybrid or gas car, from battery and fuel gauge readings, and had Garage and Quote tabs. That's gone: readings before every drive weren't realistic, and the numbers weren't accurate. Drives recorded then keep their routes. Their cost details stay in the database until the drive is changed, but aren't shown or exported.

## Maps

The maps are [MapLibre](https://maplibre.org) (open source, in `maplibre/`), with tiles from [OpenFreeMap](https://openfreemap.org), made from OpenStreetMap data. They need no key or account. OpenFreeMap sees which area a map shows, but not the drives or where you are. Without WebGL, the Map tab draws the fog on its own, as a sketch with no roads, and everything else still works. Until version 3.1.0 the maps were Google's, with a key each person entered: the page deletes any key still saved.

## Install

Opened in a browser tab, the page shows a bar at the top with an Install App button, which leads to steps for iPhone and Android, with pictures. Opened from the Home Screen, it doesn't. On iPhone, an installed web app keeps its own storage, apart from Safari, so the steps say to export and import the drives.

## Host on GitHub Pages

1. Push this folder to a GitHub repository.
2. In the repository, open `Settings > Pages`.
3. Choose `Deploy from a branch`.
4. Select the branch and the repository root.
5. Save the Pages settings.

GitHub Pages will serve `index.html` directly. The included `.nojekyll` file keeps the static assets unchanged.
