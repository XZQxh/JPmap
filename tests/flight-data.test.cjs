const { test } = require('node:test');
const assert = require('node:assert/strict');
const F = require('../flight-data.js');
const trip = { startDate: '2028-12-30', endDate: '2029-01-03' };
const input = { code: 'ho1337', airline: '自选航司', date: '2028-12-31', endDate: '2029-01-01',
  from: 'pvg', fromName: '上海浦东', fromTerminal: 'T2', fromTime: '23:50', fromUtcOffset: '+08:00',
  to: 'kix', toName: '大阪关西', toTerminal: 'T1', toTime: '02:55', toUtcOffset: '+09:00', confirmed: true };

test('custom flights retain local dates, calculate elapsed time across timezones and year boundaries, and do not change trip dates', () => {
  const flight = F.create(input, trip, 'custom-1');
  assert.equal(flight.code, 'HO1337');
  assert.equal(flight.date, '2028-12-31'); assert.equal(flight.endDate, '2029-01-01');
  assert.equal(flight.duration, '2h 05m');
  assert.equal(flight.from, 'PVG'); assert.equal(flight.to, 'KIX');
  assert.deepEqual(trip, { startDate: '2028-12-30', endDate: '2029-01-03' });
  assert.equal(input.code, 'ho1337');
});

test('arrival on the previous local date is allowed when crossing the date line', () => {
  const flight = F.create({ ...input, date: '2029-01-01', endDate: '2028-12-31', fromTime: '00:30', toTime: '17:30', fromUtcOffset: '+09:00', toUtcOffset: '-08:00' }, trip, 'date-line');
  assert.equal(flight.duration, '10h 00m');
});

test('invalid and out-of-range inputs are rejected without changing the input itinerary', () => {
  for (const patch of [ { date: '2029-01-04' }, { endDate: '2029-02-29' }, { fromName: '' }, { toName: '' },
    { code: '<script>' }, { toTime: '25:00' }, { fromUtcOffset: '+15:00' }, { toUtcOffset: 'Japan' },
    { from: 'AB12' }, { date: '2028-12-31', endDate: '2028-12-31', toTime: '01:00' } ]) {
    assert.throws(() => F.create({ ...input, ...patch }, trip, 'invalid'));
  }
  assert.throws(() => F.create(input, null, 'missing-trip'), /设置行程日期/);
});

test('optional airport codes, terminals and extras may stay empty, and draft status stays draft', () => {
  const flight = F.create({ ...input, from: '', to: '', fromTerminal: '', toTerminal: '', confirmed: false, personalNote: '我的行李额度' }, trip, 'draft');
  assert.equal(flight.confirmed, false); assert.equal(flight.from, '');
  assert.equal(flight.personalNote, '我的行李额度');
  assert.equal(flight.checkInCounter, '');
  assert.equal(flight.gate, '');
  assert.equal(flight.baggage, '');
});

test('boarding fields trim values, allow partial entry, and enforce max lengths', () => {
  const full = F.create({ ...input, checkInCounter: '  H 岛 ', gate: ' D18 ', baggage: ' 3 号 ' }, trip, 'b1');
  assert.equal(full.checkInCounter, 'H 岛');
  assert.equal(full.gate, 'D18');
  assert.equal(full.baggage, '3 号');
  const partial = F.create({ ...input, gate: 'G5' }, trip, 'b2');
  assert.equal(partial.gate, 'G5');
  assert.equal(partial.checkInCounter, '');
  assert.equal(partial.baggage, '');
  assert.throws(() => F.create({ ...input, gate: 'X'.repeat(21) }, trip, 'b3'));
  assert.throws(() => F.create({ ...input, checkInCounter: 'X'.repeat(31) }, trip, 'b4'));
  assert.throws(() => F.create({ ...input, baggage: 'X'.repeat(31) }, trip, 'b5'));
});
