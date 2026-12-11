const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../trip-data.js');
test('new users have no itinerary, flights, works or fixed dates', () => {
  assert.deepEqual(T.empty(), { places: [], flights: [], works: [], trip: null, accommodationRevision: 3 });
  assert.deepEqual(T.days(null), []);
});
test('date ranges include both endpoints and handle leap years and year boundaries', () => {
  assert.deepEqual(T.days({ startDate: '2028-02-28', endDate: '2028-03-01' }), ['2028-02-28', '2028-02-29', '2028-03-01']);
  assert.deepEqual(T.days({ startDate: '2027-12-31', endDate: '2028-01-01' }), ['2027-12-31', '2028-01-01']);
  for (const trip of [{ startDate: '2027-02-29', endDate: '2027-03-01' }, { startDate: '2028-01-02', endDate: '2028-01-01' }]) assert.throws(() => T.days(trip));
});
test('legacy saved itinerary dates are inferred, while an explicit empty trip stays empty', () => {
  assert.deepEqual(T.infer({ places: [{ date: '2027-02-14', endDate: '2027-02-16' }], flights: [{ date: '2027-02-12' }, { date: '2027-02-22' }] }), { startDate: '2027-02-12', endDate: '2027-02-22' });
  assert.equal(T.infer({ trip: null, places: [{ date: '2027-02-14' }] }), null);
});
