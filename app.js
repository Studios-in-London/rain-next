import { HOUR, parseHourly, modelSeries, combine, totalRange, headline, snapHours, stepFor, span } from './logic.js';

// `ids` are tried in order. KNMI, DMI and MET Norway use their own regional
// models only: the "seamless" versions are padded with ECMWF outside their area,
// which would count ECMWF twice in the combined forecast.
const MODELS = [
  { key: 'ukmo', name: 'UK Met Office', short: 'UKMO', about: 'UK, 2 km over the UK and Ireland, 10 km elsewhere', ids: ['ukmo_seamless'], on: true },
  { key: 'ecmwf', name: 'ECMWF', short: 'ECMWF', about: 'European Centre, global', ids: ['ecmwf_ifs', 'ecmwf_ifs025'], on: true },
  { key: 'icon', name: 'DWD ICON', short: 'ICON', about: 'Germany, finest over Europe', ids: ['icon_seamless'], on: true },
  { key: 'mf', name: 'Météo-France', short: 'M-France', about: 'France, finest over western Europe', ids: ['meteofrance_seamless'], on: true },
  { key: 'gfs', name: 'NOAA GFS', short: 'GFS', about: 'United States, global', ids: ['gfs_seamless'], on: true },
  { key: 'knmi', name: 'KNMI Harmonie', short: 'KNMI', about: 'Netherlands, Europe only', ids: ['knmi_harmonie_arome_europe'], on: true },
  { key: 'dmi', name: 'DMI Harmonie', short: 'DMI', about: 'Denmark, Europe only', ids: ['dmi_harmonie_arome_europe'], on: true },
  { key: 'gem', name: 'Canada GEM', short: 'GEM', about: 'Canada, global, finest over North America', ids: ['gem_seamless'], on: false },
  { key: 'metno', name: 'MET Norway', short: 'MET Nor', about: 'Nordic countries only', ids: ['metno_nordic'], on: false },
];
const PRESETS = [3, 6, 12, 24, 48, 72, 120];
const STALE = 15 * 60; // seconds before returning to the app refreshes it
const LONDON = { name: 'London', lat: 51.51, lon: -0.13, tz: 'Europe/London' };

const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or off */ } },
};
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const svg = (tag, attrs, text) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text != null) n.textContent = text;
  return n;
};
const nowSec = () => Date.now() / 1000;
const placeKey = p => `${p.lat},${p.lon}`;

const state = {
  place: store.get('place', LONDON),
  hours: 12, // rain for the next 12 hours is always the opening view
  view: store.get('view', 'all'),
  blend: store.get('blend', MODELS.filter(m => m.on).map(m => m.key)),
  data: {}, fetched: 0, failed: {}, pick: null, busy: false,
};
let series = [];
let request = null;

/* Formatting */
const mm = v => (v === null ? '–' : v < 0.05 ? '0' : v < 10 ? v.toFixed(1) : String(Math.round(v)));
const dateFmt = (t, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: state.place.tz, ...opts }).format(t * 1000);
const clock = t => dateFmt(t, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const day = t => dateFmt(t, { weekday: 'short' });
const when = t => (day(t) === day(nowSec()) && t - nowSec() < 24 * HOUR ? clock(t) : `${day(t)} ${clock(t)}`);
const deg = v => (v === null ? '–' : `${Math.round(v)}°`);
const num = v => (v === null ? '–' : String(Math.round(v)));

/* Data */
async function fetchModel(model, place, signal) {
  let error;
  for (const id of model.ids) {
    const q = new URLSearchParams({
      latitude: place.lat, longitude: place.lon, models: id,
      hourly: 'precipitation,temperature_2m,wind_speed_10m,wind_gusts_10m,weather_code',
      wind_speed_unit: 'mph', timeformat: 'unixtime', timezone: 'GMT', forecast_days: 7,
    });
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { signal });
    if (r.ok) {
      const at = parseHourly((await r.json()).hourly);
      if (at) return at;
      error = 'Not available for this place';
    } else if (r.status === 400) error = 'Not available for this place';
    else throw new Error(r.status === 429 ? 'Request limit reached, try later' : `Service error ${r.status}`);
  }
  throw new Error(error);
}

async function load() {
  request?.abort();
  const ctl = request = new AbortController();
  const place = state.place;
  const timer = setTimeout(() => ctl.abort(), 20000);
  state.busy = true;
  render();
  const got = await Promise.allSettled(MODELS.map(m => fetchModel(m, place, ctl.signal)));
  clearTimeout(timer);
  if (request !== ctl) return; // a newer request has taken over
  state.busy = false;
  const data = {}, failed = {};
  got.forEach((r, i) => {
    if (r.status === 'fulfilled') data[MODELS[i].key] = r.value;
    else failed[MODELS[i].key] = /available|limit|Service/.test(r.reason?.message) ? r.reason.message : 'Could not load';
  });
  if (Object.keys(data).length) {
    Object.assign(state, { data, failed, fetched: nowSec(), offline: false });
    store.set('cache', { key: placeKey(place), data, failed, fetched: state.fetched });
  } else {
    state.offline = true;
    state.limited = got.some(r => /limit/.test(r.reason?.message));
    if (!Object.keys(state.data).length) state.failed = failed;
  }
  render();
}

function setPlace(place) {
  Object.assign(state, { place, data: {}, failed: {}, fetched: 0, pick: null, offline: false });
  store.set('place', place);
  const recent = store.get('recent', []).filter(p => placeKey(p) !== placeKey(place));
  store.set('recent', [place, ...recent].slice(0, 6));
  $('places').close();
  load();
}

/* Drawing */
function render() {
  const has = k => Boolean(state.data[k]);
  const all = Object.fromEntries(MODELS.filter(m => has(m.key))
    .map(m => [m.key, modelSeries(state.data[m.key], nowSec(), state.hours)]));
  const single = MODELS.find(m => m.key === state.view);
  const keys = single ? [single.key].filter(has) : state.blend.filter(has);
  const list = keys.map(k => all[k]);
  series = combine(list);
  if (state.pick >= series.length) state.pick = null;

  $('place').textContent = state.place.name;
  document.body.classList.toggle('busy', state.busy);
  $('refresh').setAttribute('aria-label', state.busy ? 'Updating' : 'Refresh');

  let title, note;
  if (series.length) {
    ({ title, note } = headline(
      // Always worked out hour by hour, so grouped bars cannot blur the timing.
      combine(keys.map(k => modelSeries(state.data[k], nowSec(), state.hours, 1))), state.hours, when));
    const total = series.reduce((s, x) => s + (x.rain ?? 0), 0);
    const range = totalRange(list);
    const parts = [`${mm(total)} mm in total`];
    if (range && range[1] >= 0.1) parts.push(`models range from ${mm(range[0])} to ${mm(range[1])}`);
    note = `${parts.join(', ')}. ${note}`;
  } else if (state.busy) [title, note] = ['Loading forecast', ''];
  else if (state.offline && state.limited) [title, note] = ['Too many requests', 'The free weather service has reached its limit for this connection. Try again later.'];
  else if (state.offline) [title, note] = ['No connection', 'The forecast could not be loaded. Check your signal and refresh.'];
  else if (single) [title, note] = ['No forecast here', `${single.name}: ${(state.failed[single.key] || 'no data').toLowerCase()}.`];
  else [title, note] = ['No models selected', 'Tick at least one model under “Combined forecast”.'];
  $('title').textContent = title;
  $('note').textContent = note;

  drawViews(has, single);
  drawRanges();
  drawChart(!single && keys.length > 1);
  drawReadout(!single && keys.length > 1);
  drawGrid(all, single);
  drawTable();
  drawBlend(has);
  $('updated').textContent = state.fetched
    ? `${state.offline ? 'Could not update. Showing the forecast from' : 'Updated'} ${when(state.fetched)}` : '';
}

function drawViews(has, single) {
  const btn = (key, name, off) => {
    const b = el('button', { type: 'button', textContent: name, onclick: () => setView(key) });
    b.dataset.key = key;
    b.setAttribute('aria-pressed', String(key === (single?.key ?? 'all')));
    b.classList.toggle('off', off);
    return b;
  };
  const focus = document.activeElement?.dataset?.key;
  const loaded = state.fetched > 0;
  $('views').replaceChildren(btn('all', 'Combined', false), ...MODELS.map(m => btn(m.key, m.name, loaded && !has(m.key))));
  if (focus) $('views').querySelector(`[data-key="${focus}"]`)?.focus({ preventScroll: true });
}

function setView(key) {
  state.view = key;
  store.set('view', key);
  render();
}

function drawRanges() {
  for (const b of $('ranges').children) b.setAttribute('aria-pressed', String(+b.value === state.hours));
  $('window').textContent = `Next ${span(state.hours)}`;
}

function setHours(h) {
  h = snapHours(h);
  if (h === state.hours) return;
  state.hours = h;
  state.pick = null;
  render();
}

function drawChart(blended) {
  const box = $('chart');
  const W = box.clientWidth, H = box.clientHeight, L = 26, B = 24, T = 10;
  box.replaceChildren();
  $('key').hidden = !blended;
  if (!series.length || !W) return;
  const step = stepFor(state.hours);
  // The scale never drops below a moderate shower, so drizzle looks like drizzle.
  const peak = Math.max(2 * step, ...series.map(s => s.max ?? 0));
  const tick = [1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 100].find(v => v * 2 >= peak) ?? Math.ceil(peak / 2);
  const top = tick * 2;
  const y = v => H - B - (v / top) * (H - B - T);
  const slot = (W - L) / series.length;
  const bw = Math.min(24, Math.max(1.5, slot - 2));
  for (const v of [0, tick, top]) {
    box.append(svg('line', { x1: L, x2: W, y1: y(v), y2: y(v), class: 'rule' }),
      svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, v));
  }
  const bar = (i, v, cls) => {
    const h = y(0) - y(v), r = Math.min(4, bw / 2, h), x = L + slot * i + (slot - bw) / 2;
    box.append(svg('path', { class: cls, d: `M${x} ${y(0)}v${r - h}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` }));
  };
  let lastX = -99;
  series.forEach((s, i) => {
    if (i === state.pick) box.append(svg('rect', { x: L + slot * i, y: T, width: slot, height: H - B - T, class: 'pick' }));
    if (s.rain !== null) {
      if (blended && s.max >= 0.05) bar(i, s.max, 'most');
      if (s.rain >= 0.05) bar(i, s.rain, 'rain');
    } else box.append(svg('text', { x: L + slot * (i + 0.5), y: y(0) - 6, 'text-anchor': 'middle' }, '–'));
    // Beyond two days, label the days; otherwise the hours, as space allows.
    const x = L + slot * (i + 0.5);
    const newDay = i > 0 && day(s.start) !== day(series[i - 1].start);
    const label = state.hours > 48 ? (newDay ? day(s.start) : '') : i === 0 ? 'Now' : newDay ? day(s.start) : clock(s.start).slice(0, slot > 40 ? 5 : clock(s.start).endsWith('00') ? 2 : 5);
    const gap = label.length > 2 ? 36 : 27;
    if (label && x - lastX >= gap && x < W - 9) {
      box.append(svg('text', { x, y: H - 6, 'text-anchor': 'middle' }, label));
      lastX = x;
    }
  });
  box.setAttribute('aria-label', `${$('title').textContent}. ${$('note').textContent} Use left and right arrow keys to read each period.`);
}

function drawReadout(blended) {
  const s = series[state.pick];
  const out = $('readout');
  if (!s) {
    const step = stepFor(state.hours);
    out.replaceChildren(el('b', { textContent: step === 1 ? 'mm each hour' : `mm every ${step} hours` }),
      el('span', { textContent: 'Touch the chart for detail, pinch to stretch' }));
    return;
  }
  const bits = [];
  if (!s.n) bits.push('no data');
  else if (blended) bits.push(`${s.wet} of ${s.n} models wet`, `${mm(s.min)} to ${mm(s.max)} mm`);
  if (s.temp !== null) bits.push(deg(s.temp));
  if (s.wind !== null) bits.push(`${num(s.wind)} mph`);
  out.replaceChildren(el('b', { textContent: `${when(s.start)}  ${mm(s.rain)} mm` }), el('span', { textContent: bits.join(' · ') }));
}

// Colour by hourly rate so grouped and single hours mean the same thing.
const shade = s => {
  if (s.rain === null) return 'x';
  if (s.rain < 0.1) return 0;
  const r = s.rain / s.step;
  return r < 0.5 ? 1 : r < 1 ? 2 : r < 2 ? 3 : r < 4 ? 4 : 5;
};

function drawGrid(all, single) {
  const rows = MODELS.filter(m => all[m.key]).map(m => {
    const s = all[m.key];
    const known = s.filter(x => x.rain !== null);
    const total = known.reduce((a, x) => a + x.rain, 0);
    const full = known.length === s.length;
    const cells = el('span', { className: 'cells' }, ...s.map(x => el('i', { className: `s${shade(x)}` })));
    const b = el('button', { type: 'button', onclick: () => { setView(m.key); scrollTo({ top: 0 }); } },
      el('span', { textContent: m.short }), cells, el('span', { textContent: known.length ? `${mm(total)}${full ? '' : '*'}` : '–' }));
    b.setAttribute('aria-label', `${m.name}: ${mm(total)} mm${full ? '' : ', forecast ends early'}. Show this model`);
    b.classList.toggle('sel', m === single);
    return b;
  });
  const partial = Object.values(all).some(s => s.some(x => x.rain === null));
  $('grid').replaceChildren(...rows);
  $('compare').hidden = !rows.length;
  $('axis').replaceChildren(el('span', { textContent: 'Now' }),
    el('span', { textContent: when((Math.floor(nowSec() / HOUR) + state.hours) * HOUR) }));
  $('partial').hidden = !partial;
}

function drawTable() {
  $('hourly').hidden = !series.length;
  $('step').textContent = stepFor(state.hours) === 1 ? 'Hour by hour' : `Every ${stepFor(state.hours)} hours`;
  $('rows').replaceChildren(...series.map((s, i) => el('tr', {},
    el('th', { scope: 'row', textContent: i === 0 ? 'Now' : when(s.start) }),
    el('td', { textContent: s.rain === null ? '–' : `${mm(s.rain)}${s.snow && s.rain >= 0.1 ? ' snow' : ''}` }),
    el('td', { textContent: s.n ? `${s.wet}/${s.n}` : '–' }),
    el('td', { textContent: deg(s.temp) }),
    el('td', { textContent: s.wind === null ? '–' : `${num(s.wind)}${s.gust === null ? '' : ` (${num(s.gust)})`}` }))));
}

function drawBlend(has) {
  for (const m of MODELS) {
    const box = $(`use-${m.key}`);
    box.checked = state.blend.includes(m.key);
    const off = state.fetched > 0 && !has(m.key);
    box.closest('label').classList.toggle('off', off);
    $(`about-${m.key}`).textContent = off ? state.failed[m.key] || 'No data' : m.about;
  }
}

/* Controls */
$('ranges').append(...PRESETS.map(h => el('button', {
  type: 'button', value: h, textContent: h <= 48 ? `${h}h` : `${h / 24}d`, ariaLabel: span(h), onclick: () => setHours(h),
})));
$('blend').append(...MODELS.map(m => el('label', {},
  el('input', {
    type: 'checkbox', id: `use-${m.key}`, onchange: e => {
      state.blend = MODELS.map(x => x.key).filter(k => (k === m.key ? e.target.checked : state.blend.includes(k)));
      store.set('blend', state.blend);
      render();
    },
  }), el('span', {}, el('b', { textContent: m.name }), el('small', { id: `about-${m.key}` })))));
$('refresh').onclick = load;

const chart = $('chart');
const touches = new Map();
let pinch = null;
const spread = () => { const [a, b] = [...touches.values()]; return Math.max(20, Math.abs(a - b)); };
const choose = i => {
  state.pick = i;
  const blended = !$('key').hidden;
  drawChart(blended);
  drawReadout(blended);
};
const pickAt = x => {
  if (!series.length) return;
  const r = chart.getBoundingClientRect();
  const i = Math.floor((x - r.left - 26) / ((r.width - 26) / series.length));
  choose(Math.min(series.length - 1, Math.max(0, i)));
};
chart.addEventListener('pointerdown', e => {
  touches.set(e.pointerId, e.clientX);
  chart.setPointerCapture(e.pointerId);
  if (touches.size === 2) pinch = { d: spread(), hours: state.hours };
  else if (touches.size === 1) pickAt(e.clientX);
});
chart.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, e.clientX);
  if (pinch && touches.size === 2) setHours(pinch.hours * pinch.d / spread());
  else if (!pinch && (touches.size === 1 || e.pointerType === 'mouse')) pickAt(e.clientX);
});
for (const t of ['pointerup', 'pointercancel']) chart.addEventListener(t, e => {
  touches.delete(e.pointerId);
  if (!touches.size) pinch = null;
});
chart.addEventListener('keydown', e => {
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!d || !series.length) return;
  e.preventDefault();
  choose(Math.min(series.length - 1, Math.max(0, (state.pick ?? (d > 0 ? -1 : series.length)) + d)));
});

/* Places */
const placeButton = (p, detail) => el('button', { type: 'button', onclick: () => setPlace(p) },
  el('b', { textContent: p.name }), el('small', { textContent: detail || '' }));
const showRecent = () => {
  $('found').replaceChildren(...store.get('recent', []).map(p => placeButton(p, 'Recent')));
  $('status').textContent = '';
};
$('place').onclick = () => { $('query').value = ''; showRecent(); $('places').showModal(); };
$('close').onclick = () => $('places').close();

let typing, searchNo = 0;
async function search() {
  const q = $('query').value.trim(), mine = ++searchNo;
  if (q.length < 2) return showRecent();
  $('status').textContent = 'Searching';
  try {
    const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: q, count: 8, language: 'en', format: 'json' })}`);
    if (!r.ok) throw new Error(r.status);
    const { results = [] } = await r.json();
    if (mine !== searchNo) return;
    $('found').replaceChildren(...results.map(p => placeButton(
      { name: p.name, lat: +p.latitude.toFixed(2), lon: +p.longitude.toFixed(2), tz: p.timezone || 'UTC' },
      [p.admin2, p.admin1, p.country].filter((v, i, a) => v && v !== p.name && a.indexOf(v) === i).join(', '))));
    $('status').textContent = results.length ? '' : 'No places found. Try the nearest town.';
  } catch {
    if (mine === searchNo) $('status').textContent = 'Search is unavailable. Check your connection.';
  }
}
$('query').oninput = () => { clearTimeout(typing); searchNo++; typing = setTimeout(search, 300); };
$('find').onsubmit = e => { e.preventDefault(); clearTimeout(typing); search(); };
$('locate').onclick = () => {
  if (!navigator.geolocation) return void ($('status').textContent = 'Location is not available in this browser.');
  $('status').textContent = 'Finding you';
  navigator.geolocation.getCurrentPosition(
    // Two decimals is about 1 km: enough for a forecast, without sending an exact address.
    ({ coords: c }) => setPlace({ name: 'My location', lat: +c.latitude.toFixed(2), lon: +c.longitude.toFixed(2), tz: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    e => { $('status').textContent = e.code === 1 ? 'Location is blocked. Allow it in your browser settings, or search.' : 'Could not find your location. Try searching.'; },
    { timeout: 10000, maximumAge: 300000 });
};

/* Start */
const cache = store.get('cache', null);
if (cache?.key === placeKey(state.place)) Object.assign(state, { data: cache.data, failed: cache.failed, fetched: cache.fetched });
let lastWidth = 0;
new ResizeObserver(() => { if (chart.clientWidth !== lastWidth) { lastWidth = chart.clientWidth; render(); } }).observe(chart);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (nowSec() - state.fetched > STALE) load(); else render();
});
addEventListener('online', load);
setInterval(() => { if (!document.hidden && !touches.size) render(); }, 60000);
if (nowSec() - state.fetched > STALE) load(); else render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
