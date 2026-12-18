import { dateDaysAgo, missingSpecies } from './core.js';

const API_BASE = 'https://api.inaturalist.org/v1';
const BIRDS_TAXON_ID = '3';
const PAGE_SIZE = 500;
const OBSERVATION_PAGE_SIZE = 200;
const MAX_OBSERVATIONS = 10000;
const DISPLAY_BATCH = 24;
const STORAGE_KEY = 'birds-near-me-settings-v1';
const API_REQUEST_INTERVAL_MS = 1100;

const form = document.querySelector('#search-form');
const locationButton = document.querySelector('#use-location');
const mapButton = document.querySelector('#open-map');
const closeMapButton = document.querySelector('#close-map');
const mapPicker = document.querySelector('#map-picker');
const locationStatus = document.querySelector('#location-status');
const resultsSection = document.querySelector('#results-section');
const resultsContainer = document.querySelector('#results');
const resultSummary = document.querySelector('#result-summary');
const status = document.querySelector('#status');
const showMoreButton = document.querySelector('#show-more');

let currentResults = [];
let displayedCount = 0;
let activeSearch = null;
let activeNearbyParams = null;
let detailsLoaded = false;
let detailsLoading = false;
let lastApiRequestAt = 0;
let locationMap = null;
let locationMarker = null;
let radiusCircle = null;

async function apiFetch(url) {
  const wait = Math.max(0, API_REQUEST_INTERVAL_MS - (Date.now() - lastApiRequestAt));
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  lastApiRequestAt = Date.now();
  return fetch(url);
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!saved) return;
    for (const name of ['username', 'latitude', 'longitude', 'radius', 'period', 'ranking']) {
      if (saved[name] !== undefined && form.elements[name]) form.elements[name].value = saved[name];
    }
    if (typeof saved.researchOnly === 'boolean') form.researchOnly.checked = saved.researchOnly;
  } catch { /* Storage can be unavailable in privacy-focused browsers. */ }
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      username:form.username.value, latitude:form.latitude.value, longitude:form.longitude.value,
      radius:form.radius.value, period:form.period.value, ranking:form.ranking.value,
      researchOnly:form.researchOnly.checked
    }));
  } catch { /* The app remains usable without persistence. */ }
}

function validCoordinates() {
  const latitude = Number(form.latitude.value);
  const longitude = Number(form.longitude.value);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && form.latitude.value !== '' && form.longitude.value !== ''
    ? { latitude, longitude }
    : null;
}

function setMapLocation(latitude, longitude, { recenter = false } = {}) {
  if (!locationMap) return;
  const point = [latitude, longitude];
  if (!locationMarker) {
    const icon = window.L.divIcon({ className:'', html:'<div class="location-pin"></div>', iconSize:[22, 22], iconAnchor:[11, 22] });
    locationMarker = window.L.marker(point, { draggable:true, icon, title:'Selected search location', alt:'Selected search location' }).addTo(locationMap);
    locationMarker.on('dragend', () => selectMapLocation(locationMarker.getLatLng()));
    radiusCircle = window.L.circle(point, { radius:Number(form.radius.value) * 1000, color:'#17382b', weight:2, fillColor:'#d9ed75', fillOpacity:.16, interactive:false }).addTo(locationMap);
  } else {
    locationMarker.setLatLng(point);
    radiusCircle.setLatLng(point).setRadius(Number(form.radius.value) * 1000);
  }
  if (recenter) locationMap.setView(point, Math.max(locationMap.getZoom(), 10));
}

function selectMapLocation({ lat, lng }) {
  form.latitude.value = lat.toFixed(6);
  form.longitude.value = lng.toFixed(6);
  locationStatus.textContent = 'Location selected on the map.';
  setMapLocation(lat, lng);
  saveSettings();
}

function initializeMap() {
  if (locationMap || !window.L) return;
  const saved = validCoordinates();
  const center = saved ? [saved.latitude, saved.longitude] : [20, 0];
  locationMap = window.L.map('location-map', { scrollWheelZoom:true }).setView(center, saved ? 10 : 2);
  window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom:19,
    attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(locationMap);
  locationMap.on('click', event => selectMapLocation(event.latlng));
  if (saved) setMapLocation(saved.latitude, saved.longitude);
}

async function getAllSpecies(params, onProgress) {
  let page = 1;
  let rows = [];
  let total = Infinity;

  while (rows.length < total) {
    const query = new URLSearchParams({ ...params, page: String(page), per_page: String(PAGE_SIZE) });
    const response = await apiFetch(`${API_BASE}/observations/species_counts?${query}`);
    if (!response.ok) throw new Error(response.status === 422 ? 'Please check the username and search values.' : `iNaturalist returned ${response.status}. Please try again.`);
    const data = await response.json();
    total = data.total_results;
    rows = rows.concat(data.results);
    onProgress?.(Math.min(rows.length, total), total);
    if (!data.results.length) break;
    page += 1;
  }
  return rows;
}

async function resolveUser(username) {
  const response = await apiFetch(`${API_BASE}/users/${encodeURIComponent(username)}`);
  if (!response.ok) throw new Error('Could not look up that iNaturalist username.');
  const data = await response.json();
  const user = data.results?.find(candidate => candidate.login.toLowerCase() === username.toLowerCase());
  if (!user) throw new Error(`No iNaturalist user named “${username}” was found.`);
  return user;
}

async function getObservationDetails(params, onProgress) {
  let page = 1;
  let rows = [];
  let total = Infinity;
  while (rows.length < total && rows.length < MAX_OBSERVATIONS) {
    const query = new URLSearchParams({ ...params, page:String(page), per_page:String(OBSERVATION_PAGE_SIZE), order_by:'observed_on', order:'desc' });
    const response = await apiFetch(`${API_BASE}/observations?${query}`);
    if (!response.ok) throw new Error(`iNaturalist returned ${response.status} while loading observation details.`);
    const data = await response.json();
    total = data.total_results;
    rows = rows.concat(data.results);
    onProgress?.(Math.min(rows.length, total, MAX_OBSERVATIONS), total);
    if (!data.results.length) break;
    page += 1;
  }
  return { rows, truncated:total > rows.length };
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function enrichSpecies(species, observations, search) {
  const speciesById = new Map(species.map(row => [row.taxon.id, row]));
  for (const row of species) {
    row.nearestKm = Infinity;
    row.lastSeen = '';
  }
  for (const observation of observations) {
    const ids = [observation.taxon?.id, ...(observation.taxon?.ancestor_ids || [])];
    const speciesId = ids.find(id => speciesById.has(id));
    if (!speciesId) continue;
    const row = speciesById.get(speciesId);
    if (observation.observed_on && observation.observed_on > row.lastSeen) row.lastSeen = observation.observed_on;
    const coordinates = observation.geojson?.coordinates;
    if (coordinates?.length >= 2) {
      row.nearestKm = Math.min(row.nearestKm, distanceKm(search.latitude, search.longitude, coordinates[1], coordinates[0]));
    }
  }
  return species;
}

function sortResults(rows, ranking) {
  const name = row => row.taxon.preferred_common_name || row.taxon.name;
  return [...rows].sort((a, b) => {
    if (ranking === 'distance') return a.nearestKm - b.nearestKm || b.count - a.count || name(a).localeCompare(name(b));
    if (ranking === 'recent') return b.lastSeen.localeCompare(a.lastSeen) || b.count - a.count || name(a).localeCompare(name(b));
    return b.count - a.count || name(a).localeCompare(name(b));
  });
}

async function loadDetailsIfNeeded() {
  if (detailsLoaded || detailsLoading || !activeNearbyParams || !currentResults.length) return;
  detailsLoading = true;
  try {
    status.className = 'status';
    status.textContent = 'Loading dates and distances…';
    const details = await getObservationDetails(activeNearbyParams, (done, total) => {
      status.textContent = `Loading dates and distances… ${done} of ${Math.min(total, MAX_OBSERVATIONS)} observations`;
    });
    enrichSpecies(currentResults, details.rows, activeSearch);
    detailsLoaded = true;
    status.textContent = details.truncated ? `Ranking uses the ${MAX_OBSERVATIONS.toLocaleString()} most recent matching observations because this search is unusually large.` : '';
  } finally {
    detailsLoading = false;
  }
}

function observationUrl(taxonId, search) {
  const query = new URLSearchParams({ taxon_id:String(taxonId), lat:String(search.latitude), lng:String(search.longitude), radius:String(search.radius), d1:search.startDate, verifiable:'true' });
  if (search.researchOnly) query.set('quality_grade', 'research');
  return `https://www.inaturalist.org/observations?${query}`;
}

function birdCard(row) {
  const { taxon, count } = row;
  const article = document.createElement('article');
  article.className = 'bird-card';
  const photo = taxon.default_photo?.medium_url || taxon.default_photo?.url;
  const image = photo
    ? `<img class="bird-photo" src="${escapeHtml(photo)}" alt="" loading="lazy" />`
    : '<div class="bird-photo bird-photo-placeholder" aria-hidden="true">◌</div>';
  const distance = Number.isFinite(row.nearestKm) ? `${row.nearestKm < 10 ? row.nearestKm.toFixed(1) : Math.round(row.nearestKm)} km away` : 'Distance unavailable';
  const lastSeen = row.lastSeen ? `Seen ${new Date(`${row.lastSeen}T00:00:00`).toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' })}` : 'Date unavailable';
  article.innerHTML = `${image}<div class="bird-body"><div class="bird-meta"><span>${count} ${count === 1 ? 'observation' : 'observations'}</span><span>${distance}</span><span>${lastSeen}</span></div><h3>${escapeHtml(taxon.preferred_common_name || taxon.name)}</h3><p class="scientific-name">${escapeHtml(taxon.name)}</p><a class="bird-link" href="${observationUrl(taxon.id, activeSearch)}" target="_blank" rel="noreferrer">View recent observations ↗</a></div>`;
  return article;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' })[char]);
}

function renderMore() {
  const next = currentResults.slice(displayedCount, displayedCount + DISPLAY_BATCH);
  const fragment = document.createDocumentFragment();
  next.forEach(row => fragment.append(birdCard(row)));
  resultsContainer.append(fragment);
  displayedCount += next.length;
  showMoreButton.hidden = displayedCount >= currentResults.length;
}

locationButton.addEventListener('click', () => {
  if (!navigator.geolocation) {
    locationStatus.textContent = 'Location is unavailable in this browser. Enter coordinates manually.';
    return;
  }
  locationButton.disabled = true;
  locationStatus.textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(
    position => {
      form.latitude.value = position.coords.latitude.toFixed(6);
      form.longitude.value = position.coords.longitude.toFixed(6);
      setMapLocation(position.coords.latitude, position.coords.longitude, { recenter:true });
      saveSettings();
      locationStatus.textContent = `Location found (accuracy about ${Math.round(position.coords.accuracy)} m).`;
      locationButton.disabled = false;
    },
    error => {
      locationStatus.textContent = error.code === 1 ? 'Location permission was denied. Enter coordinates manually.' : 'Could not get your location. Enter coordinates manually.';
      locationButton.disabled = false;
    },
    { enableHighAccuracy:true, timeout:12000, maximumAge:300000 }
  );
});

mapButton.addEventListener('click', () => {
  mapPicker.hidden = false;
  initializeMap();
  setTimeout(() => locationMap?.invalidateSize(), 0);
  mapButton.setAttribute('aria-expanded', 'true');
});

closeMapButton.addEventListener('click', () => {
  mapPicker.hidden = true;
  mapButton.setAttribute('aria-expanded', 'false');
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  const submit = form.querySelector('[type="submit"]');
  activeSearch = {
    username:form.username.value.trim(), latitude:Number(form.latitude.value), longitude:Number(form.longitude.value),
    radius:Number(form.radius.value), days:Number(form.period.value), researchOnly:form.researchOnly.checked,
    startDate:dateDaysAgo(form.period.value), ranking:form.ranking.value
  };
  saveSettings();
  resultsSection.hidden = false;
  resultsContainer.replaceChildren();
  detailsLoaded = false;
  activeNearbyParams = null;
  showMoreButton.hidden = true;
  resultSummary.textContent = '';
  status.className = 'status';
  status.textContent = 'Reading your bird life list…';
  submit.disabled = true;
  resultsSection.scrollIntoView({ behavior:'smooth', block:'start' });

  try {
    const user = await resolveUser(activeSearch.username);
    status.textContent = `Reading ${user.login}’s complete public bird list…`;
    // Deliberately do not apply `verifiable` or quality-grade filters here. A bird
    // counts as seen even when the user's observation is casual or needs ID.
    const observed = await getAllSpecies({ user_id:String(user.id), taxon_id:BIRDS_TAXON_ID }, (done, total) => {
      status.textContent = `Reading your bird life list… ${done} of ${total} species`;
    });
    status.textContent = 'Scanning recent bird sightings nearby…';
    const nearbyParams = { taxon_id:BIRDS_TAXON_ID, lat:String(activeSearch.latitude), lng:String(activeSearch.longitude), radius:String(activeSearch.radius), d1:activeSearch.startDate, verifiable:'true' };
    if (activeSearch.researchOnly) nearbyParams.quality_grade = 'research';
    activeNearbyParams = nearbyParams;
    const nearby = await getAllSpecies(nearbyParams, (done, total) => {
      status.textContent = `Scanning recent bird sightings nearby… ${done} of ${total} species`;
    });
    const missing = missingSpecies(nearby, observed);
    currentResults = enrichSpecies(missing, [], activeSearch);
    if (activeSearch.ranking !== 'count') await loadDetailsIfNeeded();
    currentResults = sortResults(currentResults, activeSearch.ranking);
    displayedCount = 0;
    if (!currentResults.length) status.textContent = 'No missing bird species were found for these filters. Try a larger radius or longer period.';
    resultSummary.textContent = `${currentResults.length} of ${nearby.length} nearby species are new to you (${observed.length} on your bird list)`;
    renderMore();
  } catch (error) {
    status.className = 'status error';
    status.textContent = error instanceof TypeError ? 'Could not reach iNaturalist. Check your connection and try again.' : error.message;
  } finally {
    submit.disabled = false;
  }
});

showMoreButton.addEventListener('click', renderMore);

form.addEventListener('input', saveSettings);
form.addEventListener('change', saveSettings);
form.latitude.addEventListener('change', () => {
  const coordinates = validCoordinates();
  if (coordinates) setMapLocation(coordinates.latitude, coordinates.longitude, { recenter:true });
});
form.longitude.addEventListener('change', () => {
  const coordinates = validCoordinates();
  if (coordinates) setMapLocation(coordinates.latitude, coordinates.longitude, { recenter:true });
});
form.radius.addEventListener('change', () => {
  if (radiusCircle) radiusCircle.setRadius(Number(form.radius.value) * 1000);
});
form.ranking.addEventListener('change', async () => {
  if (!currentResults.length) return;
  form.ranking.disabled = true;
  if (form.ranking.value !== 'count') {
    try {
      await loadDetailsIfNeeded();
    } catch (error) {
      status.className = 'status error';
      status.textContent = error instanceof TypeError ? 'Could not reach iNaturalist. Check your connection and try again.' : error.message;
      form.ranking.disabled = false;
      return;
    }
  }
  currentResults = sortResults(currentResults, form.ranking.value);
  activeSearch.ranking = form.ranking.value;
  displayedCount = 0;
  resultsContainer.replaceChildren();
  renderMore();
  form.ranking.disabled = false;
});

loadSettings();
