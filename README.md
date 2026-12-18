# Birds Near Me

A small, dependency-free web app that finds recently observed bird species near a location and removes species already present in an iNaturalist user's public observation list.

## Run locally

```bash
npm start
```

Then open <http://localhost:4173>. Browser geolocation works on localhost or HTTPS. You can always enter coordinates manually.

## How it works

The app calls iNaturalist's public `observations/species_counts` endpoint twice: once for the user's bird species and once for recent species near the selected coordinates. It compares taxon IDs in the browser. No credentials or location data are stored by this app.

Search settings are saved in the browser's local storage and restored after a refresh. Results can be ranked by observation count, nearest matching observation, or most recently seen. Location is stored only in that browser and is never sent anywhere except iNaturalist as part of a search.

Location can be entered manually, retrieved from browser geolocation, or selected by clicking or dragging a marker on the interactive OpenStreetMap map. The map also previews the selected search radius.

The public iNaturalist API is rate-limited. This app fetches 500 species per request and performs requests sequentially. Observation-detail pages are fetched only when the user requests closest or last-seen ranking; count ranking does not load them.
