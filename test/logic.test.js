import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, parseHourly, modelSeries, combine, totalRange, headline, snapHours } from '../logic.js';

const T0 = 1_800_000_000 - (1_800_000_000 % HOUR);
const model = (rain, code = 61) => parseHourly({
  time: rain.map((_, i) => T0 + i * HOUR), precipitation: rain,
  temperature_2m: rain.map(() => 10), wind_speed_10m: rain.map(() => 5),
  wind_gusts_10m: rain.map(() => 9), weather_code: rain.map(() => code),
});
const run = (models, hours) => combine(models.map(m => modelSeries(m, T0 + 600, hours)));
const fmt = t => `+${(t - T0) / HOUR}h`;

test('rain stamped at the end of an hour is shown at its start', () => {
  assert.deepEqual(run([model([9, 0, 2, 0])], 3).map(s => s.rain), [0, 2, 0]);
});
test('combining averages the models and records spread and agreement', () => {
  const [s] = run([model([0, 0, 0, 0]), model([0, 3, 0, 0])], 3);
  assert.deepEqual([s.rain, s.min, s.max, s.wet, s.n], [1.5, 0, 3, 1, 2]);
});
test('missing data is neither dry nor averaged in', () => {
  const s = run([model([0, 2, null, null]), model([0, 4, 4, null])], 3);
  assert.deepEqual(s.map(x => x.rain), [3, 4, null]);
  assert.deepEqual(s.map(x => x.n), [2, 1, 0]);
});
test('a model with no rain values is rejected', () => {
  assert.equal(parseHourly({ time: [T0], precipitation: [null] }), null);
});
test('long views group hours without losing rain', () => {
  const s = run([model(Array(130).fill(1))], 120);
  assert.equal(s.length, 20);
  assert.equal(s[0].rain, 6);
});
test('range of totals ignores models that end early', () => {
  const list = [[0, 1, 1, 1], [0, 2, 2, 2], [0, 9, null, null]].map(r => modelSeries(model(r), T0, 3));
  assert.deepEqual(totalRange(list), [3, 6]);
});
test('headlines', () => {
  const h = (...m) => headline(run(m, 3), 3, fmt);
  const dry = model([0, 0, 0, 0]);
  assert.equal(h(dry).title, 'Dry for the next 3 hours');
  assert.equal(h(model([0, 0, 1, 0])).title, 'Rain from +1h');
  assert.equal(h(model([0, 1, 1, 0])).title, 'Rain until +2h');
  assert.equal(h(model([0, 1, 1, 1])).title, 'Rain for the next 3 hours');
  assert.equal(h(model([0, 1, 1, 1], 73)).title, 'Snow for the next 3 hours');
  assert.equal(h(model([0, 0, null, null])).title, 'Dry until +1h');
  const odd = h(dry, dry, model([0, 0, 1, 0]));
  assert.equal(odd.title, 'Probably dry for the next 3 hours');
  assert.match(odd.note, /1 of 3 models shows rain around \+1h/);
});
test('pinched ranges stay within limits and on whole groups', () => {
  assert.deepEqual([1, 17.4, 71, 100, 900].map(snapHours), [3, 17, 72, 102, 120]);
});
