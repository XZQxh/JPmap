(function (root) {
  'use strict';
  function isDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  }
  function days(trip) {
    if (!trip) return [];
    if (!isDate(trip.startDate) || !isDate(trip.endDate) || trip.endDate < trip.startDate) throw new Error('请选择有效的出发和结束日期');
    const count = Math.round((Date.parse(trip.endDate) - Date.parse(trip.startDate)) / 86400000) + 1;
    if (count > 366) throw new Error('一次行程最多设置 366 天');
    return Array.from({ length: count }, (_, i) => new Date(Date.parse(trip.startDate) + i * 86400000).toISOString().slice(0, 10));
  }
  function infer(snapshot) {
    if (snapshot && Object.hasOwn(snapshot, 'trip')) { days(snapshot.trip); return snapshot.trip; }
    const dates = [...(snapshot?.places || []), ...(snapshot?.flights || [])]
      .flatMap(item => [item.date, item.endDate]).filter(isDate).sort();
    if (!dates.length) return null;
    const trip = { startDate: dates[0], endDate: dates[dates.length - 1] }; days(trip); return trip;
  }
  function empty() { return { places: [], flights: [], works: [], trip: null, accommodationRevision: 3 }; }
  const api = { isDate, days, infer, empty };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JP_TRIP_DATA = api;
})(typeof window === 'undefined' ? globalThis : window);
