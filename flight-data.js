(function (root) {
  'use strict';
  const tripData = root.JP_TRIP_DATA || (typeof require === 'function' ? require('./trip-data.js') : null);
  // Scheduled Japanese airports, including domestic connections.
  // Source: OurAirports via https://databrighten.com/reference/airport-codes/japan/
  const japanAirports = new Set(`AGJ AKJ AOJ ASJ AXJ AXT CTS FKS FSZ FUJ FUK GAJ HAC HIJ HKD HNA HND HSG IBR IKI ISG
    ITM IWJ IWK IZO KCZ KIJ KIX KKJ KKX KMI KMJ KMQ KOJ KTD KUH KUM MBE MMB MMD MMJ MMY
    MSJ MYE MYJ NGO NGS NKM NRT NTQ OBO OGN OIM OIR OIT OKA OKD OKE OKI OKJ ONJ RIS RNJ
    SDJ SDS SHB SHI SHM SYO TAK TJH TKN TKS TNE TOY TRA TSJ TTJ UBJ UEO UKB WKJ YGJ`.split(/\s+/));

  function isJapanArrival(flight) {
    const from = String(flight.from || '').trim().toUpperCase();
    const to = String(flight.to || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(from) && japanAirports.has(to) && !japanAirports.has(from);
  }
  function offsetMinutes(value) {
    const match = /^([+-])(\d{2}):(\d{2})$/.exec(value || '');
    if (!match || Number(match[3]) > 59) throw new Error('时区请填写为 +08:00、+09:00 或 -05:00');
    const minutes = Number(match[2]) * 60 + Number(match[3]);
    if (minutes > (match[1] === '-' ? 720 : 840)) throw new Error('时区须在 UTC-12:00 至 UTC+14:00 之间');
    return (match[1] === '-' ? -1 : 1) * minutes;
  }
  function create(values, trip, id) {
    tripData.days(trip);
    if (!trip) throw new Error('请先设置行程日期');
    const text = (key, max, required = false) => {
      const value = String(values[key] || '').trim();
      if (required && !value) throw new Error('请填写航班号、出发机场和到达机场');
      if (value.length > max) throw new Error('填写的航班信息过长');
      return value;
    };
    const code = text('code', 12, true).toUpperCase().replace(/\s/g, '');
    if (!/^[A-Z0-9]{2,12}$/.test(code)) throw new Error('航班号请使用英文字母和数字，例如 HO1337');
    const date = text('date', 10), endDate = text('endDate', 10);
    if (!tripData.isDate(date) || !tripData.isDate(endDate)) throw new Error('请填写有效的出发与到达日期');
    if (date < trip.startDate || date > trip.endDate) throw new Error('出发日期不在行程范围内，请先调整行程日期');
    const fromTime = text('fromTime', 5), toTime = text('toTime', 5);
    if (![fromTime, toTime].every(value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value))) throw new Error('请填写有效的起飞与到达时间');
    const fromUtcOffset = text('fromUtcOffset', 6), toUtcOffset = text('toUtcOffset', 6);
    const elapsed = (Date.parse(`${endDate}T${toTime}:00Z`) - offsetMinutes(toUtcOffset) * 60000 -
      (Date.parse(`${date}T${fromTime}:00Z`) - offsetMinutes(fromUtcOffset) * 60000)) / 60000;
    if (elapsed <= 0 || elapsed > 48 * 60) throw new Error('请检查当地日期、时间和时区，飞行时长须大于 0 且不超过 48 小时');
    const airportCode = key => {
      const value = text(key, 3).toUpperCase();
      if (value && !/^[A-Z]{3}$/.test(value)) throw new Error('机场代码请填写三位英文字母，例如 PVG；也可以留空');
      return value;
    };
    return { id, date, endDate, code, airline: text('airline', 80),
      from: airportCode('from'), fromName: text('fromName', 100, true), fromTerminal: text('fromTerminal', 30), fromTime, fromUtcOffset,
      to: airportCode('to'), toName: text('toName', 100, true), toTerminal: text('toTerminal', 30), toTime, toUtcOffset,
      duration: `${Math.floor(elapsed / 60)}h ${String(elapsed % 60).padStart(2, '0')}m`,
      checkInCounter: text('checkInCounter', 30), gate: text('gate', 20), baggage: text('baggage', 30),
      aircraft: text('aircraft', 80), meal: text('meal', 80), confirmed: values.confirmed === true, personalNote: text('personalNote', 500) };
  }
  const api = { create, offsetMinutes, isJapanArrival };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JP_FLIGHT_DATA = api;
})(typeof window === 'undefined' ? globalThis : window);
