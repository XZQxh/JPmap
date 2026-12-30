    const fallbackStyle = {
      version: 8, sources: { gsi: { type: 'raster', tileSize: 256, minzoom: 5, maxzoom: 18,
        tiles: ['https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png'],
        attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">国土地理院（淡色地図）</a>' } },
      layers: [{ id: 'gsi-pale', type: 'raster', source: 'gsi' }]
    };
    let map = null;
    let styleReady = false;
    const markers = [];
    const nearby = window.JP_NEARBY;
    const arcadeMarkers = [];
    let myLocationMarker = null, queryLocationMarker = null, livePosition = null;
    let locationTracker = null, centerOnNextFix = false;
    let maiJob = 0, maiController = null;
    const maiView = { active: false, origin: null, rows: [], fromMapCenter: false };
    const pilgrimage = window.JP_PILGRIMAGE;
    const pilgrimClient = pilgrimage?.createClient();
    const WORKS_KEY = 'jpmap-anitabi-works-v1';
    let followedWorks;
    try {
      const saved = JSON.parse(localStorage.getItem(WORKS_KEY));
      followedWorks = Array.isArray(saved) ? [...new Map(saved.filter(work => pilgrimage?.workId(work.id)).map(work => [Number(work.id), { id: Number(work.id), name: String(work.name || `作品 ${work.id}`), enabled: work.enabled !== false }])).values()].slice(0, 20) : null;
    } catch (_) {}
    followedWorks ||= [];
    let pilgrimJob = 0, pilgrimController = null;
    const pilgrimMarkers = [];
    let pilgrimOriginMarker = null;
    const pilgrimView = { active: false, radiusKm: pilgrimage?.RADIUS_KM ?? 5, origin: null, rows: [], works: [], fromMapCenter: false, filter: '', shown: 30 };
    const mapNotice = document.getElementById('mapNotice');
    const mapNoticeText = document.getElementById('mapNoticeText');
    function mapError(message) { mapNoticeText.textContent = message; mapNotice.hidden = false; }
    function setRailVisibility() {
      if (!map || !styleReady) return;
      const visible = document.getElementById('railToggle').checked;
      for (const layer of map.getStyle().layers) {
        if (/^(railway|tunnel-railway|bridge-railway|travel-station)/.test(layer.id)) {
          const removedDetail = /dashline|service/.test(layer.id);
          map.setLayoutProperty(layer.id, 'visibility', visible && !removedDetail ? 'visible' : 'none');
        }
      }
    }
    function drawFlightLine() {
      if (!map || !styleReady) return;
      const segments = [];
      for (const item of selectedDay === 'unscheduled' ? [] : getFlights(selectedDay)) {
        const from = knownAirport(item.from), to = knownAirport(item.to);
        if (from && to) segments.push([from.coords, to.coords]);
      }
      drawLines('trip-flight', segments, '#d17b5e', .8);
    }
    function drawLines(id, segments, color, opacity) {
      const features = segments.map(points => ({ type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: points.map(([lat, lng]) => [lng, lat]) } }));
      const data = { type: 'FeatureCollection', features };
      const source = map.getSource(id);
      if (source) source.setData(data);
      else {
        map.addSource(id, { type: 'geojson', data });
        map.addLayer({ id, type: 'line', source: id,
          paint: { 'line-color': color, 'line-width': 3, 'line-opacity': opacity, 'line-dasharray': [2, 3] } });
      }
    }
    function orderedTrip(current) {
      return selectedDay !== 'unscheduled' && activeFilter === 'all' && !maiView.active && !pilgrimView.active && current.length >= 2;
    }
    function validMapPoint(place) {
      const valid = (value, limit) => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Math.abs(value) <= limit;
      return valid(place?.lat, 90) && valid(place?.lng, 180);
    }
    function routeColor() {
      return typeof getComputedStyle === 'function' ? getComputedStyle(document.documentElement).getPropertyValue('--green').trim() || '#285a86' : '#285a86';
    }
    function drawTripRoute(current) {
      if (!map || !styleReady) return;
      current ??= visiblePlaces();
      const enabled = document.getElementById('routeToggle')?.checked !== false;
      const points = enabled && orderedTrip(current) ? current.filter(validMapPoint).map(p => [Number(p.lat), Number(p.lng)]) : [];
      drawLines('trip-route', points.length >= 2 ? [points] : [], routeColor(), .55);
    }
    function loadBasemap() {
      if (!map) { location.reload(); return; }
      mapNotice.hidden = true;
      styleReady = false;
      const selectedStyle = document.getElementById('basemapSelect').value;
      const vector = selectedStyle !== 'fallback';
      document.getElementById('railToggle').disabled = !vector;
      map.setStyle(selectedStyle === 'color' ? window.JP_COLOR_MAP_STYLE : selectedStyle === 'vector' ? window.JP_MAP_STYLE : fallbackStyle, { diff: false });
    }
    try {
      if (!window.JP_COLOR_MAP_STYLE) throw new Error('Missing color map style');
      map = new maplibregl.Map({ container: 'map', style: window.JP_COLOR_MAP_STYLE,
        center: [135.50, 34.69], zoom: 11, minZoom: 5, maxZoom: 19,
        dragRotate: false, pitchWithRotate: false, attributionControl: false });
      map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
      const compass = document.getElementById('compassBtn');
      const needle = compass.querySelector('svg');
      map.on('rotate', () => { needle.style.transform = `rotate(${-map.getBearing()}deg)`; });
      compass.addEventListener('click', () => map.resetNorth());
      map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-left');
      map.on('error', () => mapError('地图资源加载失败。请重试或切换淡色备用地图；行程与 Google 导航入口仍可使用。'));
      map.on('style.load', () => { styleReady = true; setRailVisibility(); drawFlightLine(); drawTripRoute(); drawLocationAccuracy(); });
    } catch (error) {
      mapError('地图未能启动。请通过 start.cmd 打开，并确认浏览器支持 WebGL；行程和 Google 导航入口仍可使用。');
    }
    document.getElementById('basemapSelect').addEventListener('change', loadBasemap);
    document.getElementById('railToggle').addEventListener('change', setRailVisibility);
    document.getElementById('routeToggle')?.addEventListener?.('change', () => drawTripRoute());
    document.getElementById('retryTiles').addEventListener('click', loadBasemap);

    function drawLocationAccuracy() {
      if (!map || !styleReady) return;
      const features = [];
      if (livePosition && Number.isFinite(livePosition.accuracy) && livePosition.accuracy > 0) {
        const ring = [], lat = livePosition.lat * Math.PI / 180, lng = livePosition.lng * Math.PI / 180;
        const distance = Math.min(livePosition.accuracy, 100000) / 6371008.8;
        for (let i = 0; i <= 48; i++) {
          const bearing = i / 48 * Math.PI * 2;
          const nextLat = Math.asin(Math.sin(lat) * Math.cos(distance) + Math.cos(lat) * Math.sin(distance) * Math.cos(bearing));
          const nextLng = lng + Math.atan2(Math.sin(bearing) * Math.sin(distance) * Math.cos(lat), Math.cos(distance) - Math.sin(lat) * Math.sin(nextLat));
          ring.push([nextLng * 180 / Math.PI, nextLat * 180 / Math.PI]);
        }
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
      }
      const data = { type: 'FeatureCollection', features };
      if (map.getSource('my-location-accuracy')) map.getSource('my-location-accuracy').setData(data);
      else {
        map.addSource('my-location-accuracy', { type: 'geojson', data });
        map.addLayer({ id: 'my-location-accuracy', type: 'fill', source: 'my-location-accuracy',
          paint: { 'fill-color': '#267bdb', 'fill-opacity': .12, 'fill-outline-color': '#267bdb' } });
      }
    }
    function updateLivePosition(position) {
      livePosition = position;
      if (map) {
        if (!myLocationMarker) {
          const dot = document.createElement('div'); dot.className = 'my-location-dot';
          myLocationMarker = new maplibregl.Marker({ element: dot }).setLngLat([position.lng, position.lat]).addTo(map);
        }
        myLocationMarker.setLngLat([position.lng, position.lat]);
        myLocationMarker.getElement().style.opacity = '1';
        myLocationMarker.getElement().title = `我的位置 · 精度约 ${Math.round(position.accuracy)} 米`;
        drawLocationAccuracy();
        if (centerOnNextFix && !maiView.active && !pilgrimView.active) map.jumpTo({ center: [position.lng, position.lat], zoom: 14 });
      }
      centerOnNextFix = false;
      document.getElementById('positionStatus').textContent = `位置更新 ${new Date(position.timestamp).toLocaleTimeString('zh-CN')} · 精度约 ${Math.round(position.accuracy)} 米`;
    }
    function updateLocationState(state, message) {
      const button = document.getElementById('liveLocationBtn');
      const active = locationTracker?.isActive() || false;
      button.setAttribute('aria-pressed', String(active));
      button.querySelector('.location-label').textContent = active ? '关闭位置显示' : '显示我的位置';
      button.setAttribute('aria-label', active ? '关闭位置显示' : '显示我的位置');
      button.title = active ? '关闭位置显示' : '显示我的位置';
      const status = document.getElementById('positionStatus');
      if (state === 'off') {
        livePosition = null; myLocationMarker?.remove(); myLocationMarker = null; drawLocationAccuracy();
        status.textContent = '';
      } else if (state === 'requesting') status.textContent = '正在获取位置，请允许浏览器定位…';
      else if (state === 'error') {
        status.textContent = message;
        if (myLocationMarker) { myLocationMarker.getElement().style.opacity = '.45'; myLocationMarker.getElement().title = '定位暂不可用，这是最后一次获得的位置'; }
      }
    }
    if (nearby) {
      locationTracker = nearby.createLocationTracker({ geolocation: navigator.geolocation,
        secureContext: window.isSecureContext, onPosition: updateLivePosition, onState: updateLocationState });
    } else {
      document.getElementById('positionStatus').textContent = '附近查询组件未加载，请重启 start.cmd 后刷新。';
      ['liveLocationBtn', 'maiBtn', 'maiMapBtn'].forEach(id => { document.getElementById(id).disabled = true; });
    }
    document.getElementById('liveLocationBtn').addEventListener('click', () => {
      if (!locationTracker) return;
      try {
        if (locationTracker.isActive()) locationTracker.stop();
        else { centerOnNextFix = true; locationTracker.start(); }
      } catch (error) { updateLocationState('error', error.message); }
    });
    function pinIcon(category, airport = false, label = '查看地点', workColor = null, order = null) {
      const cat = airport ? CATS.flight : (CATS[category] || CATS.sight);
      const el = document.createElement('button');
      el.className = airport ? 'pin-button airport-pin' : 'pin-button'; el.type = 'button'; el.setAttribute('aria-label', label);
      const markerColor = airport ? '#274c6b' : category === 'anime' && workColor ? (pilgrimage?.color(workColor, 0) || cat.color) : cat.color;
      const badge = Number.isInteger(order) && order > 0 && !airport ? `<b class="marker-order">${order}</b>` : '';
      el.innerHTML = `<div class="marker ${airport ? 'airport' : ''}" style="background:${markerColor}"><span>${cat.icon}</span></div>${badge}`;
      return el;
    }
    function addPlaceMarker(place, bounds, order = null) {
      if (!validMapPoint(place)) return;
      const cat = CATS[place.category] || CATS.sight;
      const popupNode = document.createElement('div');
      popupNode.innerHTML = `<div class="popup-title">${escapeHtml(place.name)}</div><div class="popup-sub">${cat.label}${mealLabel(place) ? ' · ' + mealLabel(place) : ''}${place.workName ? ' · ' + escapeHtml(place.workName) : ''}${place.date ? ' · ' + dateLabel(place.date) : ' · 未排期'}</div>${placePilgrimThumb(place)}${stayDetails(place)}<div class="nav-links">${placeDetailsLink(place, 'nav-link')}${place.workId && pilgrimage?.workId(place.workId) ? `<a class="nav-link" href="${pilgrimage.subjectUrl(place.workId)}" target="_blank" rel="noopener noreferrer">Anitabi 来源</a>` : ''}<button type="button" class="button secondary">编辑地点</button></div>`;
      popupNode.querySelector('button').addEventListener('click', () => openEditor(place));
      const popup = new maplibregl.Popup({ offset: 30 }).setDOMContent(popupNode);
      const m = new maplibregl.Marker({ element: pinIcon(place.category, false, place.name, place.workColor, order), anchor: 'bottom' })
        .setLngLat([Number(place.lng), Number(place.lat)]).setPopup(popup).addTo(map);
      markers.push(m);
      bounds.push([Number(place.lat), Number(place.lng)]);
    }
    function addAirport(code, terminal, bounds) {
      const airport = knownAirport(code);
      if (!airport) return;
      const { name, coords: pos } = airport;
      const popup = new maplibregl.Popup({ offset: 30 }).setHTML(`<div class="popup-title"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-plane"></use></svg> ${escapeHtml(name)} ${escapeHtml(code)} ${escapeHtml(terminal || '')}</div><div class="popup-sub">机场 · 航站楼以航班方案为准</div>${placeDetailsLink(airportQuery(code, terminal), 'nav-link')}`);
      markers.push(new maplibregl.Marker({ element: pinIcon('flight', true, `${name} ${terminal}`), anchor: 'center' })
        .setLngLat([pos[1], pos[0]]).setPopup(popup).addTo(map));
      bounds.push(pos);
    }
    function renderMap() {
      if (!map) return;
      markers.splice(0).forEach(marker => marker.remove());
      const bounds = [];
      const current = visiblePlaces();
      const ordered = orderedTrip(current);
      current.forEach((p, index) => addPlaceMarker(p, bounds, ordered ? index + 1 : null));
      drawTripRoute(current);
      const flights = selectedDay === 'unscheduled' ? [] : getFlights(selectedDay), flight = flights[0];
      for (const item of flights) {
        addAirport(item.from, item.fromTerminal, bounds);
        addAirport(item.to, item.toTerminal, bounds);
      }
      const loc = selectedDay === 'unscheduled' ? ['自由收集', '巡礼灵感'] : [dayLocation(selectedDay), '行程地图'];
      document.getElementById('map-kicker').textContent = selectedDay === 'unscheduled' ? '自由收集' : dateLabel(selectedDay, true);
      document.getElementById('map-heading').textContent = selectedDay === 'unscheduled' ? '日本旅行地图' : loc[0].split(' · ')[0];
      const legendKeys = [...new Set(current.map(p => p.category))];
      if (flight) legendKeys.push('flight');
      const uniqueLegend = [...new Set(legendKeys)].filter(k => CATS[k]);
      document.getElementById('mapLegend').innerHTML = uniqueLegend.map(key => `<span class="legend-item">${`<span class="legend-symbol" style="--legend-color:${CATS[key].color}">${CATS[key].icon}</span>`}${CATS[key].label}</span>`).join('') || '<span class="legend-item"><i class="legend-dot" style="--dot:#557565"></i>待添加地点</span>';
      if (maiView.active) { updateMaiMapLabels(); drawFlightLine(); return; }
      if (pilgrimView.active) { updatePilgrimMapLabels(); drawFlightLine(); return; }
      if (selectedDay === 'unscheduled') {
        if (bounds.length > 1) fitMapBounds(bounds, 8);
        else if (bounds.length === 1) map.jumpTo({ center: [bounds[0][1], bounds[0][0]], zoom: 11 });
        else map.jumpTo({ center: [137.3, 35.4], zoom: 6 });
      } else if (bounds.length > 1) {
        fitMapBounds(bounds, flights.some(item => knownAirport(item.from) && knownAirport(item.to)) ? 7 : 12);
      } else if (bounds.length === 1) map.jumpTo({ center: [bounds[0][1], bounds[0][0]], zoom: 13 });
      else {
        map.jumpTo({ center: [137.3, 35.4], zoom: 6 });
      }
      drawFlightLine();
    }
    function fitMapBounds(points, maxZoom) {
      const bounds = new maplibregl.LngLatBounds();
      points.forEach(p => bounds.extend([p[1], p[0]]));
      const mobile = window.matchMedia('(max-width: 850px)').matches;
      const sheet = document.querySelector('.side-card');
      const sheetHeight = Math.min(window.innerHeight * .56, 480);
      const obscured = mobile && !document.body.classList.contains('map-fullscreen') && sheet.classList.contains('sheet-open') && !sheet.classList.contains('sheet-full') ? Math.max(44, sheetHeight - 58 + 24) : 44;
      const top = document.body.classList.contains('map-fullscreen') ? 82 : 151;
      const padding = mobile ? { top, bottom: Math.min(obscured, Math.max(44, map.getContainer().clientHeight - top - 58)), left: 25, right: 25 } : { top: 135, bottom: 60, left: 45, right: 45 };
      map.fitBounds(bounds, { padding, maxZoom, duration: 0 });
    }
