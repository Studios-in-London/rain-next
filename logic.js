// Pure forecast maths: no DOM and no network, so it can be tested in Node.

export const HOUR = 3600;
export const WET = 0.1; // mm; anything less counts as dry
export const MIN_HOURS = 3;
export const MAX_HOURS = 120;

// Longer views group hours together so the bars stay readable on a phone.
export const stepFor = hours => (hours <= 48 ? 1 : hours <= 72 ? 3 : 6);

export function snapHours(hours) {
  const h = Math.min(MAX_HOURS, Math.max(MIN_HOURS, hours));
  const step = stepFor(h);
  return Math.round(h / step) * step;
}

const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const SNOW = new Set([71, 73, 75, 77, 85, 86]);

// Turn an Open-Meteo hourly block into a lookup keyed by unix time.
// Returns null when the model has no rain data for the location.
export function parseHourly(hourly) {
  if (!hourly?.time || !hourly.precipitation?.some(isNum)) return null;
  const at = {};
  hourly.time.forEach((t, i) => {
    at[t] = [hourly.precipitation, hourly.temperature_2m, hourly.wind_speed_10m,
      hourly.wind_gusts_10m, hourly.weather_code].map(a => (isNum(a?.[i]) ? a[i] : null));
  });
  return at;
}

// One model over the window. Precipitation stamped T is the total for the hour
// ENDING at T, so the hour starting at H takes its rain from H + 1.
export function modelSeries(at, now, hours, step = stepFor(hours)) {
  const first = Math.floor(now / HOUR) * HOUR;
  const out = [];
  for (let h = 0; h < hours; h += step) {
    const start = first + h * HOUR;
    const hrs = Array.from({ length: step }, (_, i) => start + i * HOUR);
    const rain = hrs.map(t => at[t + HOUR]?.[0] ?? null);
    const col = k => hrs.map(t => at[t]?.[k]).filter(isNum);
    const gusts = col(3);
    out.push({
      start, step,
      rain: rain.every(isNum) ? rain.reduce((s, v) => s + v, 0) : null,
      temp: mean(col(1)),
      wind: mean(col(2)),
      gust: gusts.length ? Math.max(...gusts) : null,
      snow: hrs.some(t => SNOW.has(at[t + HOUR]?.[4])),
    });
  }
  return out;
}

// Equal-weight average of several models, with their spread and agreement.
// Also used for a single model, where the spread is simply zero.
export function combine(list) {
  if (!list.length) return [];
  return list[0].map((slot, i) => {
    const have = list.map(s => s[i]).filter(s => s.rain !== null);
    const rains = have.map(s => s.rain);
    const wet = have.filter(s => s.rain >= WET);
    const avg = k => mean(have.map(s => s[k]).filter(isNum));
    return {
      start: slot.start, step: slot.step, n: have.length, wet: wet.length,
      rain: mean(rains),
      min: rains.length ? Math.min(...rains) : null,
      max: rains.length ? Math.max(...rains) : null,
      temp: avg('temp'), wind: avg('wind'), gust: avg('gust'),
      snow: wet.length > 0 && wet.filter(s => s.snow).length * 2 >= wet.length,
    };
  });
}

// Lowest and highest window total among models that cover the whole window.
export function totalRange(list) {
  const totals = list.filter(s => s.every(x => x.rain !== null))
    .map(s => s.reduce((a, x) => a + x.rain, 0));
  return totals.length > 1 ? [Math.min(...totals), Math.max(...totals)] : null;
}

export const span = hours =>
  hours > 48 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hours`;

// The one-line answer. A slot is wet when at least half the models say so.
export function headline(series, hours, fmt) {
  const known = series.filter(s => s.n > 0);
  if (!known.length) return { title: 'No forecast for this period', note: '' };
  const isWet = s => s.wet * 2 >= s.n && s.wet > 0;
  const last = known.at(-1);
  const end = last.start + last.step * HOUR;
  const full = known.length === series.length;
  const whole = full ? `for the next ${span(hours)}` : `until ${fmt(end)}`;
  const note = full ? '' : `Forecast ends at ${fmt(end)}.`;
  const i = known.findIndex(isWet);
  if (i < 0) {
    const odd = known.reduce((a, b) => (b.wet / b.n > a.wet / a.n ? b : a));
    if (!odd.wet) return { title: `Dry ${whole}`, note };
    return {
      title: `Probably dry ${whole}`,
      note: `${odd.wet} of ${odd.n} models ${odd.wet === 1 ? 'shows' : 'show'} ${odd.snow ? 'snow' : 'rain'} around ${fmt(odd.start)}. ${note}`.trim(),
    };
  }
  const what = known[i].snow ? 'Snow' : 'Rain';
  if (i > 0) return { title: `${what} from ${fmt(known[i].start)}`, note };
  const dry = known.find(s => !isWet(s));
  return { title: dry ? `${what} until ${fmt(dry.start)}` : `${what} ${whole}`, note };
}
