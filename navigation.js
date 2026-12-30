    // Maps URLs open normally on desktop; app-links.js handles mobile taps without a web redirect.
    // Transit links select public transport and let the traveller choose a departure time there.
    function googleDirections(destination, origin = null) {
      const point = value => googlePlaceQuery(value);
      const url = new URL('https://www.google.com/maps/dir/');
      url.searchParams.set('api', '1');
      url.searchParams.set('destination', point(destination));
      url.searchParams.set('travelmode', 'transit');
      if (origin) url.searchParams.set('origin', point(origin));
      return url.href;
    }
    function navLink(label, destination, origin = null, className = 'nav-link', accessibleLabel = '', icon = appIcon('google')) {
      return `<a class="${className} app-link" data-app-link="google" ${accessibleLabel ? `aria-label="${escapeHtml(accessibleLabel)}"` : ''} href="${escapeHtml(googleDirections(destination, origin))}" target="_blank" rel="noopener noreferrer">${icon}<span>${escapeHtml(label)}</span></a>`;
    }
    function appIcon(app) {
      const file = { google: 'google-maps.png', Airbnb: 'airbnb.ico', '携程': 'ctrip.ico', Agoda: 'agoda.png', Klook: 'klook.png', HopeGoo: 'hopegoo.jpg', Tabelog: 'tabelog.ico', maimai: 'maimai.ico' }[app];
      return file ? `<img class="app-icon" src="assets/${file}" alt="" aria-hidden="true">` : '';
    }
    function googlePlaceUrl(place) {
      const url = new URL('https://www.google.com/maps/search/');
      url.searchParams.set('api', '1');
      url.searchParams.set('query', googlePlaceQuery(place));
      return url.href;
    }
    function googlePlaceQuery(place) {
      if (typeof place === 'string') return place;
      if (place.locationAccuracy === 'user-provided' && Number.isFinite(place.lat) && Number.isFinite(place.lng)) return `${place.lat},${place.lng}`;
      return place.address?.trim() || `${place.lat},${place.lng}`;
    }
    function placeDetailsLink(place, className = 'place-nav') {
      const compact = className === 'place-map';
      const label = compact ? `aria-label="在 Google 地图查看${escapeHtml(place.name)}"` : '';
      return `<a class="${className} app-link" data-app-link="google" ${label} href="${escapeHtml(googlePlaceUrl(place))}" target="_blank" rel="noopener noreferrer" title="查看地点信息；可在 Google 地图中选择路线">${appIcon('google')}${compact ? '' : '<span>在 Google 地图查看</span>'}</a>`;
    }
    function safeBookingUrl(value) {
      try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; }
      catch (_) { return ''; }
    }
    function stayDetails(place) {
      const bookingUrl = safeBookingUrl(place.bookingUrl);
      const stay = place.category === 'stay';
      if (!stay && !bookingUrl) return '';
      return `<div class="stay-details">${place.bookingProvider && !bookingUrl ? `<span class="booking-tag">${escapeHtml(place.bookingProvider)}${stay ? ' 预订' : ''}</span>` : ''}
        ${stay && place.address ? `<p>${escapeHtml(place.address)}</p>` : ''}
        ${bookingUrl ? bookingLink(place) : ''}
        ${stay && place.locationAccuracy === 'area' ? '<p>地图标记为区域示意；Google 地图使用完整地址。</p>' : ''}</div>`;
    }
    function bookingLink(place) {
      const url = safeBookingUrl(place.bookingUrl);
      if (!url) return '';
      const api = typeof window !== 'undefined' ? window.JP_APP_LINKS : null;
      const selectedProvider = place.bookingProvider || '';
      const provider = !selectedProvider || selectedProvider === '其他' ? api?.detectProvider(url) || selectedProvider : selectedProvider;
      const launch = api && typeof navigator !== 'undefined' ? api.presetLaunch(provider, url, navigator) : null;
      const label = launch?.kind === 'wechat-code' ? 'Tabelog 微信小程序' : launch?.home ? `打开 ${provider} App 首页` : provider === 'Airbnb' ? '查看 Airbnb 行程' : provider === '携程' ? '打开携程' : provider && provider !== '其他' ? `在 ${provider} 查看` : '打开关联页面';
      return `<a class="place-nav app-link" data-app-link="${escapeHtml(provider)}" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${appIcon(provider)}<span>${escapeHtml(label)}</span></a>`;
    }
    function mealLabel(place) {
      return place.category === 'food' ? ({ lunch: '午餐', dinner: '晚餐' }[place.meal] || '') : '';
    }
    function airportQuery(code, terminal = '', name = '') {
      const airport = knownAirport(code)?.query || name || code;
      return airport + (terminal ? (/^T\d+$/i.test(terminal) ? ` 第${terminal.slice(1)}ターミナル` : ` ${terminal}`) : '');
    }
    function flightConnections(flight) {
      let links = legacyConnections(flight);
      if (!links && flight.fromName && flight.toName) {
        links = navLink('前往出发机场', airportQuery(flight.from, flight.fromTerminal, flight.fromName)) +
          `<a class="nav-link app-link" data-app-link="google" href="${escapeHtml(googlePlaceUrl(airportQuery(flight.to, flight.toTerminal, flight.toName)))}" target="_blank" rel="noopener noreferrer">${appIcon('google')}<span>查看到达机场</span></a>`;
      }
      return `<div class="nav-links">${links}</div>`;
    }
