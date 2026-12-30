    // New coordinates from OurAirports (RJTT, RJCC, RJFF, RJGG, ROAH).
    const airports = {
      PVG: { name: '上海浦东', query: '上海浦東国際空港', offset: '+08:00', coords: [31.1443, 121.8083] },
      KIX: { name: '大阪关西', query: '関西国際空港', offset: '+09:00', coords: [34.4347, 135.2440] },
      NRT: { name: '东京成田', query: '成田国際空港', offset: '+09:00', coords: [35.7720, 140.3929] },
      HND: { name: '东京羽田', query: '羽田空港', offset: '+09:00', coords: [35.549678, 139.786958] },
      CTS: { name: '札幌新千岁', query: '新千歳空港', offset: '+09:00', coords: [42.774753, 141.690414] },
      FUK: { name: '福冈', query: '福岡空港', offset: '+09:00', coords: [33.585899, 130.451004] },
      NGO: { name: '中部国际', query: '中部国際空港', offset: '+09:00', coords: [34.858398, 136.804993] },
      OKA: { name: '冲绳那霸', query: '那覇空港', offset: '+09:00', coords: [26.192437, 127.639804] }
    };
    function knownAirport(code) {
      return typeof code === 'string' && Object.hasOwn(airports, code) ? airports[code] : null;
    }
