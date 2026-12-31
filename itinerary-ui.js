    function refreshTripDates() {
      const weatherDate = document.getElementById('weatherDate');
      const previous = weatherDate.value;
      weatherDate.innerHTML = DAYS.map(d => `<option value="${d}">${d.slice(0, 4)} · ${dateLabel(d, true)}</option>`).join('');
      weatherDate.value = DAYS.includes(previous) ? previous : (DAYS[0] || '');
    }
    function openTripSettings() {
      const form = document.getElementById('tripSettingsForm');
      const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      form.elements.startDate.value = trip?.startDate || today;
      form.elements.endDate.value = trip?.endDate || today;
      document.getElementById('tripSettingsError').textContent = '';
      document.getElementById('tripSettingsDialog').showModal();
    }
    document.getElementById('cancelTripSettingsBtn').addEventListener('click', () => document.getElementById('tripSettingsDialog').close());
    document.getElementById('closeTripSettingsBtn').addEventListener('click', () => document.getElementById('tripSettingsDialog').close());
    document.getElementById('tripSettingsForm').addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      try {
        const next = { startDate: form.elements.startDate.value, endDate: form.elements.endDate.value };
        const nextDays = window.JP_TRIP_DATA.days(next);
        trip = next; DAYS = nextDays;
        selectedDay = DAYS.includes(selectedDay) ? selectedDay : DAYS[0];
        setupFormOptions(); saveState(); renderAll();
        document.getElementById('tripSettingsDialog').close();
      } catch (error) { document.getElementById('tripSettingsError').textContent = error.message; }
    });
    function renderDates() {
      const bar = document.getElementById('datebar');
      bar.innerHTML = DAYS.map((day, index) => {
        const [month, number] = dateLabel(day).split('/');
        const heading = !index || number === '1' ? `<span class="month-label">${month}月</span>` : '';
        const hasFlight = Boolean(getFlight(day));
        const date = itineraryDate(day);
        const plane = hasFlight ? '<svg class="date-flight-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-plane"></use></svg>' : '';
        return `${heading}<button type="button" class="date-chip ${day === selectedDay ? 'active' : ''} ${hasFlight ? 'flight-day' : ''}" data-day="${day}" aria-label="${date}${hasFlight ? '，含航班' : ''}" aria-pressed="${day === selectedDay}"><span>${date.slice(-1)}${plane}</span><strong>${number}</strong></button>`;
      }).join('') + `<button type="button" class="date-chip unscheduled ${selectedDay === 'unscheduled' ? 'active' : ''}" data-day="unscheduled" aria-pressed="${selectedDay === 'unscheduled'}">未排期</button>
        <button type="button" class="date-chip" id="calendarSettingsBtn" aria-label="设置行程日期" title="设置行程日期">${DAYS.length ? '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-calendar-cog"></use></svg>' : '设置行程日期'}</button>`;
      bar.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      document.getElementById('calendarSettingsBtn').addEventListener('click', openTripSettings);
      bar.querySelectorAll('[data-day]').forEach(btn => btn.addEventListener('click', () => {
        if (maiView.active) closeMai(false);
        if (pilgrimView.active) closePilgrims(false);
        document.querySelector('.content-scroll').scrollTop = 0;
        selectedDay = btn.dataset.day; activeFilter = 'all'; renderAll(); map?.resize();
      }));
      document.getElementById('mapDateOptions').innerHTML = [...DAYS, 'unscheduled'].map(day => {
        const label = itineraryDate(day);
        return `<button type="button" class="map-date-option" data-map-day="${day}"${day === selectedDay ? ' aria-current="date"' : ''}><span>${label}</span><strong>· ${placesForDay(day).length} 个地点</strong></button>`;
      }).join('');
    }
    function renderFilters() {
      const categories = new Set(placesForDay(selectedDay).map(place => place.category));
      if (categories.size < 2 || !categories.has(activeFilter)) activeFilter = 'all';
      const items = [['all', '全部'], ...Object.entries(CATS).filter(([key]) => categories.has(key)).map(([key, c]) => [key, c.label])];
      const node = document.getElementById('filters');
      node.hidden = categories.size < 2;
      node.innerHTML = items.map(([key, label]) => `<button type="button" class="filter-chip ${activeFilter === key ? 'active' : ''}" data-filter="${key}">${key === 'all' ? '' : key === 'food' ? '<span class="filter-food-icon" aria-hidden="true"></span>' : CATS[key].icon}${label}</button>`).join('');
      node.querySelectorAll('[data-filter]').forEach(btn => btn.addEventListener('click', () => { activeFilter = btn.dataset.filter; renderAll(); }));
    }
    function visiblePlaces() {
      const all = placesForDay(selectedDay);
      return activeFilter === 'all' ? all : all.filter(p => p.category === activeFilter);
    }
    function placesForDay(day) {
      return day === 'unscheduled' ? places.filter(p => !p.date || !DAYS.some(d => isPlaceOnDay(p, d))) : places.filter(p => isPlaceOnDay(p, day));
    }
    function placeRow(place, index, total) {
      const cat = CATS[place.category] || CATS.sight;
      const stay = place.category === 'stay';
      const details = [mealLabel(place), place.workName, place.category === 'anime' && place.episode && `第 ${place.episode} 集`,
        stay && place.date && place.endDate && place.endDate !== place.date && `${dateLabel(place.date)}–${dateLabel(place.endDate)}`,
        stay && place.address].filter(Boolean).map(escapeHtml).join(' · ');
      const isAi = place.source === 'ai';
      const aiBadge = isAi ? '<em class="ai-badge" aria-label="AI 推荐">AI</em>' : '';
      return `<div class="place-row${isAi ? ' ai-recommended' : ''}" style="--place-soft:${cat.soft};--place-color:${cat.color}">
        <div class="place-icon" role="img" aria-label="${cat.label}" title="${cat.label}">${cat.icon}</div>
        <div><button type="button" class="place-open" data-open="${escapeHtml(place.id)}"><span class="place-main"><strong>${escapeHtml(place.name)}</strong>${details ? `<span>${details}</span>` : ''}</span>${placePilgrimThumb(place)}</button>${bookingLink(place)}</div>
        <div class="place-actions">${placeDetailsLink(place, 'place-map')}<button class="sort-handle" type="button" data-sort-handle="${escapeHtml(place.id)}" aria-label="调整${escapeHtml(place.name)}的顺序" aria-describedby="sortInstructions" title="长按拖动调整顺序；键盘上下方向键移动" ${total < 2 ? 'disabled' : ''}><svg viewBox="0 0 18 24" fill="currentColor" aria-hidden="true"><circle cx="6" cy="6" r="1.5"/><circle cx="12" cy="6" r="1.5"/><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="6" cy="18" r="1.5"/><circle cx="12" cy="18" r="1.5"/></svg></button></div>${aiBadge}
      </div>`;
    }
    function placePilgrimThumb(place) {
      const image = place.category === 'anime' && typeof pilgrimage !== 'undefined' && pilgrimage?.thumbnail(place.image);
      return image ? `<img class="place-pilgrim-thumb" src="${escapeHtml(image)}" alt="${escapeHtml(place.name)} 参考机位" loading="lazy" referrerpolicy="no-referrer">` : '';
    }
    function itineraryList(list) {
      return `<div class="itinerary-list" role="list" aria-label="行程地点">${list.map((place, index) => {
        const next = list[index + 1];
        const route = next ? `<div class="route-between">${navLink('导航', next, place, 'route-link', `从${place.name}到${next.name}的 Google 地图导航`, '<span class="route-direction" aria-hidden="true"></span>')}</div>` : '';
        return `<div class="itinerary-stop" role="listitem" data-place-id="${escapeHtml(place.id)}">${placeRow(place, index, list.length)}${route}</div>`;
      }).join('')}</div>`;
    }
    function renderContent() {
      itinerarySort.cancel();
      const content = document.getElementById('dayContent');
      const flights = getFlights(selectedDay);
      const list = visiblePlaces();
      let html = '';
      html += flights.map(item => {
        const date = selectedDay === 'unscheduled' ? `<p class="nav-note">出发 · ${escapeHtml(item.date)}</p>` : '';
        const entryLink = window.JP_FLIGHT_DATA.isJapanArrival(item)
          ? '<a class="flight-entry-link" href="https://www.vjw.digital.go.jp/" target="_blank" rel="noopener noreferrer">日本入境申报 · Visit Japan Web <span aria-hidden="true">↗</span></a>'
          : '';
        return `<div class="itinerary-flight">${date}${flightCard(item)}${entryLink}</div>`;
      }).join('');
      html += list.length ? itineraryList(list) : `<div class="empty">${selectedDay === 'unscheduled' ? '暂无收藏' : '暂无安排'}</div>`;
      content.innerHTML = html;
      content.querySelectorAll('[data-flight]').forEach(btn => btn.addEventListener('click', () => openFlightDetails(btn.dataset.flight)));
      content.querySelectorAll('[data-open]').forEach(btn => btn.addEventListener('click', () => openEditor(places.find(p => p.id === btn.dataset.open))));
    }
    function renderAll() {
      refreshTripDates(); renderDates(); renderFilters();
      document.getElementById('dayTitle').textContent = itineraryDate();
      document.getElementById('dayCount').textContent = `${placesForDay(selectedDay).length} 个地点`;
      document.getElementById('weatherBtn').hidden = selectedDay === 'unscheduled';
      updateWeatherSummary();
      renderContent(); renderMap();
      weatherPanel?.render();
      updateMobileSheetSummary();
    }
    function reorderPlaces(ids) {
      const list = visiblePlaces(), byId = new Map(list.map(place => [place.id, place]));
      if (ids.length !== list.length || new Set(ids).size !== list.length || ids.some(id => !byId.has(id))) return false;
      if (ids.every((id, index) => id === list[index].id)) return true;
      const previous = places;
      let index = 0;
      // Refill only visible slots, retaining hidden dates/categories and all place fields.
      places = places.map(place => byId.has(place.id) ? byId.get(ids[index++]) : place);
      try { saveState(); }
      catch (_) { places = previous; renderAll(); showToast('顺序未能保存，请检查浏览器存储空间'); return false; }
      renderAll();
      return true;
    }
    const dialog = document.getElementById('placeDialog');
    const form = document.getElementById('placeForm');
    const dateSelect = document.getElementById('dateSelect');
    const endDateSelect = document.getElementById('endDateSelect');
    function updateEditorLocation() {
      const locationDetails = document.getElementById('editorLocationDetails');
      locationDetails.hidden = !editorCoords;
      if (!editorCoords) locationDetails.open = false;
      document.getElementById('coordCaption').textContent = editorCoords ? `${editorCoords.lat.toFixed(5)}, ${editorCoords.lng.toFixed(5)}` : '';
      const details = document.getElementById('editorMapDetails');
      details.hidden = !editorCoords;
      if (editorCoords) details.href = googlePlaceUrl({ ...editorCoords, address: form.elements.address.value });
    }
    const placeSearch = window.JP_PLACE_SEARCH_UI.create({
      input: form.elements.name, button: document.getElementById('placeSearchBtn'),
      pinButton: document.getElementById('placePinBtn'), getCoords: () => editorCoords,
      status: document.getElementById('placeSearchStatus'), list: document.getElementById('placeSearchResults'),
      mapHost: document.getElementById('placeSearchMap'), mapMessage: document.getElementById('placeSearchMapMessage'),
      sourceNote: document.getElementById('placeSearchSource'),
      client: window.JP_PLACE_SEARCH.createClient(),
      getBias: () => { const center = map?.getCenter(); return center ? { lat: center.lat, lng: center.lng } : null; },
      onInvalidate: () => { editorCoords = null; updateEditorLocation(); },
      onSelect: row => {
        editorCoords = { lat: row.lat, lng: row.lng, locationAccuracy: row.locationAccuracy };
        if (row.manualPin || row.source === 'direct') {
          if (row.address) form.elements.address.value = row.address.slice(0, 240);
        } else {
          form.elements.address.value = [...new Set([row.address, row.name].filter(Boolean))].join(' ').slice(0, 240);
        }
        updateEditorLocation();
      }
    });
    dialog.addEventListener('close', () => placeSearch.close());
    function setupFormOptions() {
      document.getElementById('categorySelect').innerHTML = Object.entries(CATS).filter(([k]) => k !== 'flight').map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      dateSelect.innerHTML = `<option value="">未排期</option>` + DAYS.map(d => `<option value="${d}">${d.slice(0, 4)} · ${dateLabel(d, true)}</option>`).join('');
      endDateSelect.innerHTML = `<option value="">同一天</option>` + DAYS.map(d => `<option value="${d}">${d.slice(0, 4)} · ${dateLabel(d, true)}</option>`).join('');
    }
    function openEditor(place = null, coords = null) {
      editingId = place?.id || null;
      document.getElementById('editorLocationDetails').open = false;
      editorCoords = place ? { lat: Number(place.lat), lng: Number(place.lng), locationAccuracy: place.locationAccuracy } : coords;
      document.getElementById('dialogTitle').textContent = place ? '编辑地点' : '添加地点';
      document.getElementById('deleteBtn').hidden = !place;
      form.elements.name.value = place?.name || '';
      form.elements.address.value = place?.address || '';
      form.elements.bookingProvider.value = place?.bookingProvider || window.JP_APP_LINKS?.detectProvider(place?.bookingUrl) || '';
      form.elements.bookingUrl.value = place?.bookingUrl || '';
      form.elements.meal.value = place?.meal || '';
      form.elements.category.value = place?.category || 'sight';
      form.elements.date.value = place ? (place.date || '') : (selectedDay === 'unscheduled' ? '' : selectedDay);
      form.elements.note.value = place?.note || '';
      endDateSelect.value = place?.endDate || '';
      const details = document.getElementById('editorMapDetails');
      details.hidden = !editorCoords;
      if (editorCoords) details.href = googlePlaceUrl(place || editorCoords);
      updateEditorLocation();
      placeSearch.reset(editorCoords);
      document.getElementById('endDateField').hidden = form.elements.category.value !== 'stay';
      document.getElementById('mealField').hidden = form.elements.category.value !== 'food';
      updateBookingPreview();
      if (!dialog.open) dialog.showModal();
      setTimeout(() => form.elements.name.focus(), 80);
    }
    window.jpmapEdit = id => { const place = places.find(p => p.id === id); if (place) openEditor(place); };
    document.getElementById('categorySelect').addEventListener('change', e => {
      document.getElementById('endDateField').hidden = e.target.value !== 'stay';
      document.getElementById('mealField').hidden = e.target.value !== 'food';
    });
    const changeProvider = document.getElementById('changeProviderBtn');
    changeProvider.addEventListener('click', () => {
      changeProvider.hidden = true;
      form.elements.bookingProvider.closest('label').hidden = false;
      form.elements.bookingProvider.focus();
    });
    function updateBookingPreview() {
      const url = safeBookingUrl(form.elements.bookingUrl.value.trim());
      const provider = form.elements.bookingProvider.value;
      const link = document.getElementById('editorBookingLink');
      link.hidden = !url;
      if (url) {
        const markup = bookingLink({ bookingUrl: url, bookingProvider: provider });
        const template = document.createElement('template'); template.innerHTML = markup;
        const source = template.content.firstElementChild;
        link.href = url; link.dataset.appLink = provider; link.innerHTML = source.innerHTML;
      }
      const launch = url ? window.JP_APP_LINKS?.presetLaunch(provider, url, navigator) : null;
      const detected = window.JP_APP_LINKS?.detectProvider(url);
      changeProvider.hidden = !url || !provider || !detected;
      changeProvider.textContent = `${provider === detected ? '已识别' : '已选择'}：${provider} · 更改`;
      form.elements.bookingProvider.closest('label').hidden = !form.elements.bookingUrl.value.trim() || !changeProvider.hidden;
      document.getElementById('bookingLinkHint').textContent = url && !detected && !provider ? '未识别平台，可手动选择。'
        : launch?.kind === 'wechat-code' ? '手机点击后显示小程序口令，可复制并打开微信使用；保留原餐厅网页，暂不保证直达原餐厅。'
        : launch?.home ? '此链接会先打开 App 首页；原房源或订单链接保留在“打开网页版”中。'
        : provider && detected && provider !== detected ? `链接属于 ${detected}，请核对所选平台。`
        : url && !launch && window.JP_APP_LINKS?.PRESETS[provider] && window.JP_APP_LINKS.mobilePlatform(navigator) ? '暂不能转换此分享短链或页面；请改用平台的完整页面链接，或打开网页版。'
        : '粘贴链接后自动识别平台；手机优先打开 App。';
    }
    form.elements.bookingUrl.addEventListener('input', () => {
      const detected = window.JP_APP_LINKS?.detectProvider(form.elements.bookingUrl.value.trim());
      form.elements.bookingProvider.value = detected || '';
      updateBookingPreview();
    });
    form.elements.bookingProvider.addEventListener('change', updateBookingPreview);
    form.elements.address.addEventListener('input', () => {
      if (editorCoords) document.getElementById('editorMapDetails').href = googlePlaceUrl({ ...editorCoords, address: form.elements.address.value });
    });
    document.getElementById('closeDialog').addEventListener('click', () => dialog.close());
    document.getElementById('cancelBtn').addEventListener('click', () => dialog.close());
    document.getElementById('deleteBtn').addEventListener('click', () => {
      if (!editingId) return;
      const place = places.find(p => p.id === editingId);
      places = places.filter(p => p.id !== editingId); saveState(); dialog.close(); renderAll();
      showToast(`已删除「${place?.name || '地点'}」`);
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (!editorCoords || placeSearch.needsSelection()) { showToast('请先选择一个候选地址，或关闭窗口在主地图上点选位置'); return; }
      if (!form.elements.name.value.trim()) { form.elements.name.focus(); showToast('请输入地点名称'); return; }
      const bookingUrl = form.elements.bookingUrl.value.trim();
      if (bookingUrl && !safeBookingUrl(bookingUrl)) { showToast('预订页面链接需要以 https:// 或 http:// 开头'); return; }
      const previous = places.find(place => place.id === editingId);
      const data = {
        ...previous,
        id: editingId || (crypto.randomUUID ? crypto.randomUUID() : 'place-' + Date.now()),
        name: form.elements.name.value.trim(), category: form.elements.category.value,
        address: form.elements.address.value.trim(),
        bookingProvider: form.elements.bookingProvider.value || window.JP_APP_LINKS?.detectProvider(bookingUrl) || '',
        bookingUrl: safeBookingUrl(bookingUrl),
        meal: form.elements.category.value === 'food' && ['lunch', 'dinner'].includes(form.elements.meal.value) ? form.elements.meal.value : '',
        date: form.elements.date.value || null,
        endDate: form.elements.category.value === 'stay' ? (endDateSelect.value || form.elements.date.value || null) : null,
        note: form.elements.note.value.trim(), lat: editorCoords.lat, lng: editorCoords.lng,
        locationAccuracy: editorCoords.locationAccuracy
      };
      if (data.source === 'ai') delete data.source;
      if (data.endDate && data.date && data.endDate < data.date) { showToast('住宿结束日期不能早于开始日期'); return; }
      if (editingId) places = places.map(p => p.id === editingId ? data : p); else places.push(data);
      selectedDay = data.date || 'unscheduled'; activeFilter = 'all'; saveState(); dialog.close(); renderAll(); showToast(editingId ? '地点已更新' : '地点已添加');
    });
    map?.on('click', e => {
      if (document.querySelector('.search-menu[open]') || !document.getElementById('mapDateOptions').hidden || document.querySelector('.map-card').classList.contains('map-settings-open')) {
        closeSearchMenus(); setMobileMapOptionsOpen(false); setMapDatePickerOpen(false); return;
      }
      if (e.originalEvent.target.closest('.pin-button, .maplibregl-popup')) return;
      // MapLibre closes open popups later in this same click event.
      if (map.getContainer().querySelector('.maplibregl-popup')) return;
      const coords = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      openEditor(null, coords);
    });
    document.getElementById('mapAddBtn').addEventListener('click', () => openEditor());
    document.getElementById('quickAddBtn').addEventListener('click', () => openEditor());
