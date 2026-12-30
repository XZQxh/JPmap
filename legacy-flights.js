    // Expand legacy saved flight IDs only; no flights are added to a new itinerary.
    const FLIGHTS = [
      { id: 'ho1337', date: '2027-02-12', airline: '吉祥航空', code: 'HO1337', from: 'PVG', fromName: '上海浦东', fromTerminal: 'T2', fromTime: '17:50', to: 'KIX', toName: '大阪关西', toTerminal: 'T1', toTime: '20:55', duration: '2h 05m', aircraft: '波音 787-9', meal: '有餐食', confirmed: true },
      { id: 'mm309', date: '2027-02-17', airline: 'Peach 日本乐桃航空', code: 'MM309', from: 'KIX', fromName: '大阪关西', fromTerminal: 'T2', fromTime: '15:00', to: 'NRT', toName: '东京成田', toTerminal: 'T1', toTime: '16:25', duration: '1h 25m', aircraft: '空客 A320-NEO', meal: '无餐食', confirmed: true },
      { id: 'ho1380', date: '2027-02-22', airline: '吉祥航空', code: 'HO1380', from: 'NRT', fromName: '东京成田', fromTerminal: 'T2', fromTime: '13:15', to: 'PVG', toName: '上海浦东', toTerminal: 'T2', toTime: '15:40', duration: '3h 25m', aircraft: '波音 787-9', meal: '有餐食', confirmed: true }
    ];
    function updateSavedFlights(list) {
      return (Array.isArray(list) ? list : []).map(flight => ({ ...FLIGHTS.find(item => item.id === flight.id), ...flight }));
    }

    function legacyFlight(flight) {
      return FLIGHTS.find(item => item.id === flight?.id &&
        ['date', 'from', 'to', 'fromTerminal', 'toTerminal'].every(key => flight[key] == null || flight[key] === item[key]));
    }
    function legacyTransfer(flight) { return legacyFlight(flight)?.id === 'mm309'; }
    function legacyConnections(flight) {
      if (!legacyFlight(flight)) return '';
      const stay = id => places.find(p => p.id === id);
      const osaka = stay('stay-osaka');
      const kyoto = stay('stay-kyoto');
      const tokyo = stay('stay-tokyo');
      let links = '';
      if (osaka && flight.id === 'ho1337') links = navLink(`KIX T1 至 ${osaka.name}`, osaka, airportQuery('KIX', 'T1'));
      if (kyoto && tokyo && flight.id === 'mm309') links = navLink(`${kyoto.name} 至 KIX T2`, airportQuery('KIX', 'T2'), kyoto) + navLink(`NRT T1 至 ${tokyo.name}`, tokyo, airportQuery('NRT', 'T1'));
      if (tokyo && flight.id === 'ho1380') links = navLink(`${tokyo.name} 至 NRT T2`, airportQuery('NRT', 'T2'), tokyo);
      return links;
    }
