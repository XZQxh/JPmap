    function flightCard(flight) {
      const hints = boardingFields().flatMap(({ key, hint }) => {
        const value = String(flight[key] || '').trim();
        return value ? [escapeHtml(hint + ' ' + value)] : [];
      });
      const confirmed = flight.confirmed !== false;
      const dayOffset = flight.endDate ? Math.round((Date.parse(flight.endDate) - Date.parse(flight.date)) / 86400000) : 0;
      const arrivalDay = dayOffset ? ` (${dayOffset > 0 ? '+' : ''}${dayOffset}天)` : '';
      const isAi = flight.source === 'ai';
      const aiBadge = isAi ? '<em class="ai-badge" aria-hidden="true">AI</em>' : '';
      return `<button type="button" class="flight-card${isAi ? ' ai-recommended' : ''}" data-flight="${escapeHtml(flight.id)}" aria-haspopup="dialog" aria-controls="flightDialog" aria-label="${isAi ? 'AI 推荐，' : ''}${escapeHtml(flight.code)} ${escapeHtml(flight.airline)}，${escapeHtml(flight.fromTime)} ${escapeHtml(flight.fromTerminal)} 至 ${escapeHtml(flight.toTime)} ${escapeHtml(flight.toTerminal)}${arrivalDay}，${confirmed ? '已订' : '待订'}${hints.length ? '，' + hints.join('，') : ''}，查看详情">
        <span class="flight-top"><span class="flight-label"><svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-plane"></use></svg><strong>${escapeHtml(flight.code)}</strong><span class="flight-airline">${escapeHtml(flight.airline)}</span></span><span class="flight-status ${confirmed ? 'confirmed' : ''}">${confirmed ? '已订' : '待订'}</span></span>
        <span class="flight-compact-route"><span><strong>${escapeHtml(flight.fromTime)}</strong> ${escapeHtml(flight.from || flight.fromName)} ${escapeHtml(flight.fromTerminal)}</span><span class="route-arrow" aria-hidden="true">→</span><span><strong>${escapeHtml(flight.toTime)}</strong> ${escapeHtml(flight.to || flight.toName)} ${escapeHtml(flight.toTerminal)}${arrivalDay}</span></span>
        ${hints.length ? `<span class="flight-boarding-hints">${hints.map(hint => `<span>${hint}</span>`).join('')}</span>` : ''}${aiBadge}
      </button>`;
    }
    function boardingFields() {
      return [
        { key: 'checkInCounter', hint: '柜台', label: '值机柜台', max: 30 },
        { key: 'gate', hint: '登机口', label: '登机口', max: 20 },
        { key: 'baggage', hint: '转盘', label: '行李转盘', max: 30 }
      ];
    }
    function flightLookupLinks(flight) {
      const airportUrl = (code, departure) => ({
        PVG: 'https://www.shanghaiairport.com/flights/index.html',
        KIX: 'https://www.kansai-airport.or.jp/en/flight/search',
        HND: `https://tokyo-haneda.com/flight/flightInfo_${departure ? 'dep' : 'arr'}.html`,
        CTS: 'https://www.hokkaido-airports.com/en/new-chitose/flight/',
        FUK: 'https://www.fukuoka-airport.jp/en/flight/',
        NGO: 'https://www.centrair.jp/en/flight/',
        OKA: 'https://www.naha-airport.co.jp/en/flight/',
        NRT: `https://www.narita-airport.jp/en/flight/${departure ? 'dep' : 'arr'}-search/`
      })[code];
      const link = (url, label) => url ? `<a class="nav-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>` : '';
      let links = link(airportUrl(flight.from, true), `${flight.fromName}出发动态`) + link(airportUrl(flight.to, false), `${flight.toName}到达动态`) + (legacyTransfer(flight) ? link('https://www.flypeach.com/en/lm/flightStatus', 'Peach 航班动态') : '');
      if (typeof flight.code === 'string' && /^[A-Z0-9]{2,12}$/i.test(flight.code)) {
        links += link(`https://www.flightaware.com/live/flight/${encodeURIComponent(flight.code)}`, 'FlightAware 实时动态');
      }
      return links ? `<div class="nav-links">${links}</div>` : '';
    }
    function flightDetails(flight) {
      const zone = (code, offset) => offset ? `UTC${escapeHtml(offset)}` : code === 'PVG' ? '中国时间 UTC+8' : knownAirport(code)?.offset === '+09:00' ? '日本时间 UTC+9' : '当地时间';
      const saved = flightState.find(item => item.id === flight.id) || flight;
      const personalNote = saved.personalNote || '';
      const lookup = flightLookupLinks(flight);
      return `<div class="flight-detail-meta"><span>${escapeHtml(flight.airline)} · ${escapeHtml(flight.code)}</span><span class="flight-status ${flight.confirmed !== false ? 'confirmed' : ''}">${flight.confirmed !== false ? '机票已订' : '待订'}</span><button class="flight-edit-action" type="button" data-edit-flight="${escapeHtml(flight.id)}">编辑航班</button></div>
        <p class="flight-note">${escapeHtml(flight.date)} · ${dateLabel(flight.date, true).split(' ')[1]} · 飞行 ${escapeHtml(flight.duration)}</p>
        <div class="flight-route"><div class="airport"><strong>${escapeHtml(flight.fromTime)}</strong><span>${escapeHtml(flight.fromName)} ${escapeHtml(flight.from)} ${escapeHtml(flight.fromTerminal)}</span><small>${escapeHtml(flight.date)} · ${zone(flight.from, flight.fromUtcOffset)}</small></div><div class="route-arrow" aria-hidden="true">→</div><div class="airport"><strong>${escapeHtml(flight.toTime)}</strong><span>${escapeHtml(flight.toName)} ${escapeHtml(flight.to)} ${escapeHtml(flight.toTerminal)}</span><small>${escapeHtml(flight.endDate || flight.date)} · ${zone(flight.to, flight.toUtcOffset)}</small></div></div>
        <h3 class="flight-detail-heading">机场接驳导航</h3>
        ${flightConnections(flight)}
        ${flight.aircraft || flight.meal ? `<p class="nav-note">${[flight.aircraft, flight.meal].filter(Boolean).map(escapeHtml).join(' · ')}</p>` : ''}
        <form class="flight-memo" id="flightNoteForm" data-flight="${escapeHtml(flight.id)}">
          <div class="flight-boarding-fields">${boardingFields().map(({ key, label, max }) =>
            `<label class="field"><span>${label}</span><input name="${key}" maxlength="${max}" value="${escapeHtml(saved[key] ?? flight[key] ?? '')}"></label>`).join('')}</div>
          <label class="field"><span>航班备注（可选）</span><textarea name="personalNote" rows="2" maxlength="500" placeholder="如行李额度">${escapeHtml(personalNote)}</textarea></label>
          <div class="flight-memo-footer"><span class="nav-note" id="flightNoteStatus" role="status"></span><button class="button secondary" type="button" data-cancel-note>取消</button><button class="button primary" type="submit">保存</button></div>
        </form>
        ${lookup ? `<details class="flight-lookup"><summary>备用 · 航班动态查询</summary><p class="nav-note">在官网选择出行日期并搜索 ${escapeHtml(flight.code)}。时间与航站楼以实际出行信息为准。</p>${lookup}</details>` : ''}`;
    }
    function openFlightDetails(id) {
      const flight = updateSavedFlights(flightState).find(item => item.id === id);
      if (!flight) return;
      const modal = document.getElementById('flightDialog');
      document.getElementById('flightDialogTitle').textContent = `${flight.code} · 航班详情`;
      const content = document.getElementById('flightDetailContent');
      content.innerHTML = flightDetails(flight);
      if (!modal.open) modal.showModal();
      content.scrollTop = 0;
    }
    function saveFlightNote(id, note, extras) {
      if (!flightState.some(flight => flight.id === id) || typeof note !== 'string') return;
      const changes = { personalNote: note.trim().slice(0, 500) };
      for (const { key, max } of boardingFields()) {
        if (typeof extras?.[key] === 'string') changes[key] = extras[key].trim().slice(0, max);
      }
      flightState = flightState.map(flight => flight.id === id ? { ...flight, ...changes } : flight);
      try { saveState(); }
      catch (_) { return '本次已保留，设备存储不可用'; }
      if (typeof renderContent === 'function') renderContent();
      return '航班信息已保存在本机，云端状态见“行程同步”';
    }
    function openFlightEditor(id = null) {
      if (!trip) {
        openTripSettings();
        document.getElementById('tripSettingsError').textContent = '请先设置行程日期，再添加航班';
        return;
      }
      const flight = id ? updateSavedFlights(flightState).find(item => item.id === id) : null;
      if (id && !flight) return;
      const form = document.getElementById('flightEditorForm');
      form.reset(); form.querySelector('details').open = false;
      editingFlightId = id; flightEditorGeneration = flightWorkspaceGeneration;
      const day = DAYS.includes(selectedDay) ? selectedDay : DAYS[0];
      const defaults = { date: day, endDate: day, fromUtcOffset: '+08:00', toUtcOffset: '+09:00', confirmed: 'true' };
      for (const input of form.elements) {
        if (!input.name) continue;
        const value = flight ? input.name === 'endDate' ? flight.endDate || flight.date : input.name === 'confirmed' ? String(flight.confirmed !== false) :
          input.name === 'fromUtcOffset' ? flight.fromUtcOffset || knownAirport(flight.from)?.offset :
          input.name === 'toUtcOffset' ? flight.toUtcOffset || knownAirport(flight.to)?.offset : flight[input.name] : defaults[input.name];
        input.value = value ?? '';
      }
      for (const prefix of ['from', 'to']) updateZone(form, prefix);
      form.elements.date.min = trip.startDate; form.elements.date.max = trip.endDate;
      document.getElementById('flightEditorTitle').textContent = flight ? '编辑航班' : '添加航班';
      document.getElementById('deleteFlightBtn').hidden = !flight;
      document.getElementById('flightEditorError').textContent = '';
      const details = document.getElementById('flightDialog');
      if (details.open) details.close();
      document.getElementById('flightEditorDialog').showModal();
    }
    function storeFlight(values, id) {
      const existing = id ? flightState.find(item => item.id === id) : null;
      if (id && !existing) throw new Error('该航班已变化，请关闭窗口后重试');
      const flight = window.JP_FLIGHT_DATA.create(values, trip, id || `flight-${crypto.randomUUID()}`);
      const previous = flightState;
      const merged = existing ? { ...existing, ...flight } : flight;
      if (merged.source === 'ai') delete merged.source;
      flightState = existing ? flightState.map(item => item.id === id ? merged : item) : [...flightState, merged];
      try { saveState(); } catch (error) { flightState = previous; throw error; }
      return merged;
    }
    document.getElementById('closeFlightBtn').addEventListener('click', () => document.getElementById('flightDialog').close());
    document.getElementById('addFlightBtn').addEventListener('click', () => openFlightEditor());
    for (const id of ['closeFlightEditorBtn', 'cancelFlightEditorBtn']) document.getElementById(id).addEventListener('click', () => document.getElementById('flightEditorDialog').close());
    document.getElementById('flightEditorDialog').addEventListener('close', () => {
      editingFlightId = null; flightEditorGeneration = null;
      document.getElementById('flightEditorForm').reset();
    });
    document.getElementById('flightDetailContent').addEventListener('click', event => {
      if (event.target.closest('[data-cancel-note]')) document.getElementById('flightDialog').close();
      const edit = event.target.closest('[data-edit-flight]');
      if (edit) openFlightEditor(edit.dataset.editFlight);
    });
    function updateZone(form, prefix, editing = false) {
      const input = form.elements[prefix + 'UtcOffset'];
      const summary = document.getElementById(prefix + 'ZoneBtn');
      const known = knownAirport(form.elements[prefix].value)?.offset;
      if (known && !input.value) input.value = known;
      summary.hidden = editing || !known;
      summary.textContent = `UTC${input.value} · 修改`;
      const field = input.closest?.('label');
      if (field) field.hidden = !summary.hidden;
      document.getElementById('flightTimezoneHint').hidden = ['from', 'to'].every(key => !document.getElementById(key + 'ZoneBtn').hidden);
      if (editing) input.focus();
    }
    for (const prefix of ['from', 'to']) {
      document.getElementById(prefix + 'ZoneBtn').addEventListener('click', () => updateZone(document.getElementById('flightEditorForm'), prefix, true));
    }
    for (const prefix of ['from', 'to']) document.getElementById('flightEditorForm').elements[prefix].addEventListener('input', event => {
      const code = event.target.value.trim().toUpperCase(), form = document.getElementById('flightEditorForm');
      event.target.value = code;
      const airport = knownAirport(code);
      if (airport?.offset) form.elements[prefix + 'UtcOffset'].value = airport.offset;
      updateZone(form, prefix);
      if (!airport) return;
      if (!form.elements[prefix + 'Name'].value.trim()) form.elements[prefix + 'Name'].value = airport.name;
    });
    document.getElementById('flightEditorForm').addEventListener('submit', event => {
      event.preventDefault();
      if (!document.getElementById('flightEditorDialog').open || flightEditorGeneration !== flightWorkspaceGeneration) return;
      const form = event.currentTarget, values = Object.fromEntries(new FormData(form));
      values.confirmed = values.confirmed === 'true';
      try {
        const flight = storeFlight(values, editingFlightId);
        selectedDay = flight.date; activeFilter = 'all';
        document.getElementById('flightEditorDialog').close();
        renderAll(); setMobileSheetOpen(true); showToast('航班已保存');
      } catch (error) { document.getElementById('flightEditorError').textContent = error.message || '航班未能保存，请重试'; }
    });
    document.getElementById('deleteFlightBtn').addEventListener('click', () => {
      if (!editingFlightId || flightEditorGeneration !== flightWorkspaceGeneration || !confirm('删除这段航班？其他行程不受影响。')) return;
      const previous = flightState;
      flightState = flightState.filter(item => item.id !== editingFlightId);
      try { saveState(); document.getElementById('flightEditorDialog').close(); renderAll(); }
      catch (_) { flightState = previous; document.getElementById('flightEditorError').textContent = '未能保存删除操作，请重试'; }
    });
    document.getElementById('flightDetailContent').addEventListener('submit', event => {
      if (event.target.id !== 'flightNoteForm') return;
      event.preventDefault();
      const message = saveFlightNote(event.target.dataset.flight, event.target.elements.personalNote.value, Object.fromEntries(new FormData(event.target)));
      if (message) document.getElementById('flightNoteStatus').textContent = message;
    });
