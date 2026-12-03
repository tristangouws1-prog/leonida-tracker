# Leonida Tracker

A phone-friendly web app for ticking off GTA 6 collectibles on a map of Leonida, with filters by type and region and an A–T × 1–29 grid. With the grid on, tap a square to show only its items, with a count per type.

## Run it

Serve the folder over HTTP, for example `python3 -m http.server 8000`, then open http://localhost:8000.

To put it on your phone, push the folder to a GitHub repository, turn on GitHub Pages for it, open the Pages link in your phone's browser and choose **Add to Home screen** (or **Install app**).

## Data

`data/collectibles.json` holds every item: `type`, `name`, `x`/`y` in map units, `region` (county), `square` (grid square), plus `area` and `note` when known. The grid is defined in its `grid` block.

## Credits

Map tiles and location data: [Open GTA 6 Map](https://github.com/fbritoferreira/gta6) by fbritoferreira, licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changes: kept the trackable categories, assigned each item to a county using the dataset's own county-named locations, and added grid squares.

Map library: [Leaflet](https://leafletjs.com) (BSD-2-Clause). Font: [Overpass](https://github.com/RedHatOfficial/Overpass) (SIL OFL 1.1).

Fan project, not affiliated with or endorsed by Rockstar Games or Take-Two Interactive. Grand Theft Auto and related names belong to their owners.
