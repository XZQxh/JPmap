    function clearArcadeMarkers() {
      arcadeMarkers.splice(0).forEach(marker => marker.remove());
      queryLocationMarker?.remove(); queryLocationMarker = null;
    }
    function arcadeActions(shop) {
      const pos = nearby.shopPosition(shop);
      return `<div class="nav-links">${pos ? navLink('Google 地图导航', pos) : ''}<a class="place-nav app-link" target="_blank" rel="noopener noreferrer" href="${escapeHtml(nearby.shopUrl(shop))}">${appIcon('maimai')}<span>nearcade 详情</span></a>
        ${pos ? `<button type="button" class="button secondary app-link" data-add-arcade="${escapeHtml(String(shop.id))}">${appIcon('maimai')}<span>加入当天计划</span></button>` : ''}</div>`;
    }
    function addArcadeToDay(shop) {
      const pos = nearby.shopPosition(shop);
      if (!pos) return;
      const id = `nearcade-${shop.id}`;
      if (places.some(place => place.id === id)) { showToast('这家机厅已在计划中，可在地点编辑里调整日期'); return; }
      places.push({ id, name: shop.name, category: 'maimai', ...pos,
        date: selectedDay === 'unscheduled' ? null : selectedDay,
        note: `${nearby.gameInfo(shop)}\n来源：${nearby.shopUrl(shop)}`, sourceUrl: nearby.shopUrl(shop) });
      try { saveState(); } catch (_) { showToast('浏览器保存失败，请检查存储空间'); return; }
      renderAll(); showToast(selectedDay === 'unscheduled' ? '机厅已加入未排期' : '机厅已加入当天计划');
    }
    function bindArcadeActions(container, shop = null) {
      container.querySelectorAll('[data-add-arcade]').forEach(button => button.addEventListener('click', () => {
        const row = shop || maiView.rows.find(item => String(item.id) === button.dataset.addArcade);
        if (row) addArcadeToDay(row);
      }));
    }
    function renderArcadeMarkers(focus = false) {
      clearArcadeMarkers();
      if (!map || !maiView.active || !maiView.origin) return;
      const origin = maiView.origin;
      const dot = document.createElement('div'); dot.className = 'query-location-dot'; dot.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-crosshair"></use></svg>'; dot.title = '本次机厅查询起点';
      queryLocationMarker = new maplibregl.Marker({ element: dot }).setLngLat([origin.lng, origin.lat]).addTo(map);
      const bounds = [[origin.lat, origin.lng]];
      maiView.rows.forEach(shop => {
        const pos = nearby.shopPosition(shop); if (!pos) return;
        const content = document.createElement('div');
        content.innerHTML = `<div class="popup-title">${escapeHtml(shop.name)}</div><p class="nav-note">${escapeHtml(nearby.gameInfo(shop))}</p>${arcadeActions(shop)}`;
        bindArcadeActions(content, shop);
        const marker = new maplibregl.Marker({ element: pinIcon('maimai', false, shop.name), anchor: 'bottom' })
          .setLngLat([pos.lng, pos.lat]).setPopup(new maplibregl.Popup({ offset: 30, maxWidth: '300px' }).setDOMContent(content)).addTo(map);
        arcadeMarkers.push(marker); bounds.push([pos.lat, pos.lng]);
      });
      if (focus) {
        if (bounds.length > 1) fitMapBounds(bounds, 13);
        else map.jumpTo({ center: [origin.lng, origin.lat], zoom: 13 });
      }
    }
    function setMaiBusy(busy) {
      document.getElementById('maiPanel').setAttribute('aria-busy', String(busy));
      ['maiBtn', 'maiMapBtn'].forEach(id => { document.getElementById(id).disabled = busy; });
      document.getElementById('maiBtnLabel').textContent = busy ? '查找中…' : 'mai一下';
      document.getElementById('maiBtn').setAttribute('aria-label', busy ? '正在查找附近机厅' : '当前位置');
    }
    function updateMaiMapLabels() {
      if (!maiView.active) return;
      document.getElementById('map-kicker').textContent = '附近机厅 · nearcade 5 km 档';
      document.getElementById('map-heading').textContent = maiView.fromMapCenter ? '地图中心附近' : '当前位置附近';
      document.getElementById('mapLegend').innerHTML = `<span class="legend-item">${CATS.maimai.icon}maimai DX · ${maiView.rows.length} 家</span>`;
    }
    async function searchMai(useMapCenter = false) {
      if (!nearby || !locationTracker) return;
      if (useMapCenter && !map) { showToast('地图未启动，请使用当前位置查询'); return; }
      closePilgrims(false);
      const epoch = ++maiJob;
      maiController?.abort(); maiController = new AbortController();
      const controller = maiController;
      maiView.active = true; maiView.rows = []; maiView.origin = null; maiView.fromMapCenter = useMapCenter; clearArcadeMarkers();
      if (map) renderMap(); else updateMaiMapLabels();
      const panel = document.getElementById('maiPanel'), status = document.getElementById('maiStatus');
      panel.hidden = false; document.getElementById('maiResults').innerHTML = '';
      document.getElementById('nearSourceLink').href = 'https://nearca.de/';
      setMaiBusy(true);
      status.textContent = useMapCenter ? '正在按地图中心查询 nearcade…' : '正在获取当前位置，请允许浏览器定位…';
      let timer;
      try {
        const origin = useMapCenter ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : await locationTracker.locate();
        if (epoch !== maiJob) return;
        maiView.origin = origin;
        document.getElementById('nearSourceLink').href = nearby.buildNearcadeUrl(origin, true);
        status.textContent = '正在读取 nearcade 的 maimai DX 机厅结果…';
        timer = setTimeout(() => controller.abort(), 20000);
        const result = await nearby.fetchArcades(origin, { signal: controller.signal });
        if (epoch !== maiJob) return;
        maiView.rows = result.shops;
        updateMaiMapLabels();
        const count = result.shops.length;
        status.textContent = `${useMapCenter ? '地图中心附近' : '当前位置附近'} · ${count ? `${count} 家机厅` : '暂无机厅结果'} · 查询于 ${new Date().toLocaleTimeString('zh-CN')}。按 nearcade 返回顺序显示；移动后可再次点击刷新。`;
        document.getElementById('maiResults').innerHTML = result.shops.map((shop, i) => `<article class="arcade-card"><h4>${i + 1}. ${escapeHtml(shop.name)}</h4>
          <p>${Number.isFinite(shop.distance) ? `来源距离 ${shop.distance.toFixed(1)} km · ` : ''}${escapeHtml(nearby.gameInfo(shop))}</p>${arcadeActions(shop)}</article>`).join('');
        bindArcadeActions(document.getElementById('maiResults'));
        renderArcadeMarkers(true);
      } catch (error) {
        if (epoch !== maiJob) return;
        status.textContent = error.name === 'AbortError' ? '查询超时，请稍后重试，或在 nearcade 查看。' : (error.message || '查询失败，请稍后重试或前往 nearcade。');
        renderArcadeMarkers();
      } finally {
        clearTimeout(timer);
        if (epoch === maiJob) { setMaiBusy(false); maiController = null; }
      }
    }
    document.getElementById('maiBtn').addEventListener('click', () => searchMai());
    document.getElementById('maiMapBtn').addEventListener('click', () => searchMai(true));
    function closeMai(redraw = true) {
      maiJob++; maiController?.abort(); maiController = null;
      maiView.active = false; maiView.origin = null; maiView.rows = [];
      document.getElementById('maiPanel').hidden = true; setMaiBusy(false); clearArcadeMarkers();
      if (redraw) renderMap();
    }
    document.getElementById('closeMaiBtn').addEventListener('click', () => closeMai());
    window.addEventListener('pagehide', () => { locationTracker?.stop(); maiController?.abort(); pilgrimController?.abort(); });

    function clearPilgrimMarkers() {
      pilgrimMarkers.splice(0).forEach(marker => marker.remove());
      pilgrimOriginMarker?.remove(); pilgrimOriginMarker = null;
    }
    function setPilgrimBusy(busy) {
      document.getElementById('pilgrimPanel').setAttribute('aria-busy', String(busy));
      ['pilgrimBtn', 'pilgrimMapBtn', 'refreshPilgrimBtn'].forEach(id => { document.getElementById(id).disabled = busy || !pilgrimage; });
      document.getElementById('pilgrimBtnLabel').textContent = busy ? '查找中…' : '找找圣地';
    }
    function closePilgrims(redraw = true) {
      clearWorkMatches();
      pilgrimJob++; pilgrimController?.abort(); pilgrimController = null;
      pilgrimView.active = false; pilgrimView.origin = null; pilgrimView.rows = []; pilgrimView.works = [];
      clearPilgrimMarkers(); document.getElementById('pilgrimPanel').hidden = true;
      setPilgrimBusy(false); if (redraw) renderMap();
    }
    function updatePilgrimMapLabels() {
      if (!pilgrimView.active) return;
      document.getElementById('map-kicker').textContent = `找找圣地 · 关注作品 · ${pilgrimView.radiusKm} km`;
      document.getElementById('map-heading').textContent = pilgrimView.fromMapCenter ? '地图中心附近' : '当前位置附近';
      const works = pilgrimView.works.filter(({ work }) => !pilgrimView.filter || String(work.id) === pilgrimView.filter);
      document.getElementById('mapLegend').innerHTML = works.map(({ work }) => `<span class="legend-item"><i class="legend-dot" style="--dot:${pilgrimage.color(work.color, work.id)}"></i>${escapeHtml(work.name)}</span>`).join('') || `<span class="legend-item">✦ 关注作品 · ${pilgrimView.radiusKm} km</span>`;
    }
    function pilgrimActions(row) {
      return `<div class="nav-links">${navLink('Google 地图导航', row)}<a class="place-nav" href="${escapeHtml(row.sourceUrl)}" target="_blank" rel="noopener noreferrer">Anitabi 作品地图</a><button class="button secondary" type="button" data-add-pilgrim="${escapeHtml(row.key)}">加入${selectedDay === 'unscheduled' ? '未排期' : '当天计划'}</button></div>`;
    }
    function pilgrimBody(row, image = true) {
      const source = row.origin || 'Anitabi 社区';
      return `<span class="work-badge" style="--work-color:${row.workColor}"><i></i>${escapeHtml(row.workName)}</span><h4>${escapeHtml(row.name)}</h4><p>直线 ${row.distanceKm < 1 ? `${Math.round(row.distanceKm * 1000)} m` : `${row.distanceKm.toFixed(2)} km`}${row.episode ? ` · 第 ${escapeHtml(row.episode)} 集` : ''}</p>
        ${image && row.image ? `<img class="pilgrim-image" src="${escapeHtml(row.image)}" alt="${escapeHtml(row.workName)} · ${escapeHtml(row.name)} 场景截图" loading="lazy" referrerpolicy="no-referrer">` : ''}
        <span class="pilgrim-credit">资料 / 截图来源：${row.originUrl ? `<a href="${escapeHtml(row.originUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source)}</a>` : escapeHtml(source)}</span>${pilgrimActions(row)}`;
    }
    function bindPilgrimActions(container) {
      container.querySelectorAll('[data-add-pilgrim]').forEach(button => button.addEventListener('click', () => {
        const row = pilgrimView.rows.find(item => item.key === button.dataset.addPilgrim); if (!row) return;
        const id = `anitabi-${row.key}`;
        if (places.some(place => place.id === id)) { showToast('这个圣地已在计划中，可编辑调整日期'); return; }
        const place = { id, name: row.name, category: 'anime', lat: row.lat, lng: row.lng,
          date: selectedDay === 'unscheduled' ? null : selectedDay, workId: row.workId, workName: row.workName, workColor: row.workColor,
          sourceUrl: row.sourceUrl, sourcePointId: row.id,
          image: pilgrimage.thumbnail(row.image), episode: row.episode ? String(row.episode) : '',
          note: `${row.workName}${row.episode ? ` · 第 ${row.episode} 集` : ''}\n来源：${row.sourceUrl}${row.origin ? `\n资料 / 截图：${row.origin}` : ''}${row.originUrl ? `\n${row.originUrl}` : ''}` };
        places.push(place);
        try { saveState(); } catch (_) { places.pop(); showToast('浏览器保存失败，请检查存储空间'); return; }
        renderAll(); showToast(selectedDay === 'unscheduled' ? '圣地已加入未排期' : '圣地已加入当天计划');
      }));
    }
    function filteredPilgrims() { return pilgrimView.rows.filter(row => !pilgrimView.filter || String(row.workId) === pilgrimView.filter); }
    function renderPilgrimResults() {
      const rows = filteredPilgrims();
      document.getElementById('pilgrimResults').innerHTML = rows.slice(0, pilgrimView.shown).map(row => `<article class="arcade-card pilgrim-card" style="--work-color:${row.workColor}">${pilgrimBody(row)}</article>`).join('');
      bindPilgrimActions(document.getElementById('pilgrimResults'));
      document.getElementById('morePilgrimBtn').hidden = rows.length <= pilgrimView.shown;
    }
    function renderPilgrimMarkers(focus = false) {
      clearPilgrimMarkers();
      if (!map || !pilgrimView.active || !pilgrimView.origin) return;
      const origin = pilgrimView.origin;
      const dot = document.createElement('div'); dot.className = 'query-location-dot'; dot.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-crosshair"></use></svg>'; dot.title = `本次圣地查询中心 · 直线 ${pilgrimView.radiusKm} km`;
      pilgrimOriginMarker = new maplibregl.Marker({ element: dot }).setLngLat([origin.lng, origin.lat]).addTo(map);
      const bounds = [[origin.lat, origin.lng]];
      filteredPilgrims().forEach(row => {
        const content = document.createElement('div'); content.className = 'arcade-card'; content.innerHTML = pilgrimBody(row); bindPilgrimActions(content);
        const popup = new maplibregl.Popup({ className: 'pilgrim-popup', offset: 30, maxWidth: '310px' }).setDOMContent(content);
        popup.on('open', () => requestAnimationFrame(() => {
          if (!popup.isOpen() || !matchMedia('(max-width: 850px)').matches) return;
          const box = popup.getElement().getBoundingClientRect();
          const frame = map.getContainer().getBoundingClientRect();
          const clippedX = box.left < frame.left || box.right > frame.right;
          const clippedY = box.top < frame.top || box.bottom > frame.bottom;
          if (!clippedX && !clippedY) return;
          // Leave room above the pin so MapLibre won't flip the popup on short maps.
          const pin = map.project(popup.getLngLat());
          map.panBy([clippedX ? pin.x - frame.width / 2 : 0, clippedY ? pin.y - frame.height + 20 : 0], { duration: 0 });
        }));
        pilgrimMarkers.push(new maplibregl.Marker({ element: pinIcon('anime', false, `${row.workName} · ${row.name}`, row.workColor), anchor: 'bottom' })
          .setLngLat([row.lng, row.lat]).setPopup(popup).addTo(map));
        bounds.push([row.lat, row.lng]);
      });
      if (focus) {
        // Keep an empty search local, too; never jump back to the whole trip.
        if (bounds.length > 1) fitMapBounds(bounds, 15);
        else map.jumpTo({ center: [origin.lng, origin.lat], zoom: 14 });
      }
    }
    function renderWorkSettings() {
      document.getElementById('workCount').textContent = `（${followedWorks.filter(work => work.enabled).length}/${followedWorks.length}）`;
      document.getElementById('workList').innerHTML = followedWorks.map(work => `<div class="work-item"><label><input type="checkbox" data-work-toggle="${escapeHtml(work.id)}" ${work.enabled ? 'checked' : ''}><span>${escapeHtml(work.name)}</span></label><button type="button" data-remove-work="${escapeHtml(work.id)}" aria-label="移除 ${escapeHtml(work.name)}">移除</button></div>`).join('');
      document.querySelectorAll('[data-work-toggle]').forEach(input => input.addEventListener('change', () => { followedWorks.find(work => work.id === Number(input.dataset.workToggle)).enabled = input.checked; changeWorks(); }));
      document.querySelectorAll('[data-remove-work]').forEach(button => button.addEventListener('click', () => { followedWorks = followedWorks.filter(work => work.id !== Number(button.dataset.removeWork)); changeWorks(); }));
    }
    function storeWorks() { try { localStorage.setItem(WORKS_KEY, JSON.stringify(followedWorks)); window.JP_SYNC_CHANGE?.(); } catch (_) { showToast('关注作品未能保存，请检查浏览器存储空间'); } }
    function changeWorks() {
      pilgrimJob++; pilgrimController?.abort(); pilgrimController = null; setPilgrimBusy(false);
      pilgrimView.rows = []; pilgrimView.works = []; pilgrimView.filter = ''; clearPilgrimMarkers();
      document.getElementById('pilgrimResults').innerHTML = ''; document.getElementById('workFilter').hidden = true; document.getElementById('morePilgrimBtn').hidden = true;
      document.getElementById('pilgrimDiagnostics')?.remove();
      document.getElementById('pilgrimStatus').textContent = '关注范围已更新，请重新查找圣地。';
      storeWorks(); renderWorkSettings(); updatePilgrimMapLabels();
    }
    async function searchPilgrims(useMapCenter = false, previousOrigin = null) {
      if (!pilgrimage) { showToast('巡礼组件未加载，请重启 start.cmd 后刷新'); return; }
      if (!previousOrigin && useMapCenter && !map) { showToast('地图未启动，请使用当前位置查询'); return; }
      const entries = followedWorks.filter(work => work.enabled);
      if (!entries.length) { document.getElementById('pilgrimPanel').hidden = false; document.querySelector('.work-settings').open = true; document.getElementById('pilgrimStatus').textContent = '请先勾选至少一部关注作品。'; return; }
      maiJob++; maiController?.abort(); maiController = null; maiView.active = false; maiView.rows = []; maiView.origin = null;
      document.getElementById('maiPanel').hidden = true; setMaiBusy(false); clearArcadeMarkers();
      const epoch = ++pilgrimJob; pilgrimController?.abort(); const controller = new AbortController(); pilgrimController = controller;
      Object.assign(pilgrimView, { active: true, origin: null, rows: [], works: [], fromMapCenter: useMapCenter, filter: '', shown: 30 });
      pilgrimView.radiusKm ??= pilgrimage.RADIUS_KM;
      clearPilgrimMarkers();
      if (map && !previousOrigin) renderMap(); else updatePilgrimMapLabels();
      document.getElementById('pilgrimPanel').hidden = false; document.getElementById('workFilter').hidden = true; document.getElementById('morePilgrimBtn').hidden = true;
      document.getElementById('pilgrimResults').innerHTML = ''; setPilgrimBusy(true);
      document.getElementById('pilgrimDiagnostics')?.remove();
      const status = document.getElementById('pilgrimStatus'); status.textContent = previousOrigin ? `正在查找 ${pilgrimView.radiusKm} km 内的圣地…` : useMapCenter ? '正在按地图中心查找关注作品的圣地…' : '正在获取当前位置，请允许浏览器定位…';
      try {
        if (!previousOrigin && !useMapCenter && !locationTracker) throw new Error('定位组件未加载，请使用地图中心查询');
        const origin = previousOrigin || (useMapCenter ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : await locationTracker.locate());
        if (epoch !== pilgrimJob) return;
        pilgrimView.origin = origin;
        const { radiusKm } = pilgrimView;
        const result = await pilgrimClient.search(origin, entries, { radiusKm, signal: controller.signal, onProgress: (done, total) => {
          if (epoch === pilgrimJob) status.textContent = `正在读取 Anitabi · ${done}/${total} 部作品…`;
        } });
        if (epoch !== pilgrimJob) return;
        pilgrimView.rows = result.rows; pilgrimView.works = result.works;
        const warnings = result.works.flatMap(item => item.warnings.map(warning => `${item.work.name}：${warning}`));
        if (result.works.length) {
          status.textContent = `${useMapCenter ? '地图中心' : '当前位置'} · ${radiusKm} km 内 ${result.rows.length} 个圣地${result.failures.length ? ' · 部分作品读取失败，结果不完整' : ''}${warnings.length ? ' · 部分资料不完整' : ''}`;
        } else status.textContent = `未能读取 Anitabi 数据，无法判断 ${radiusKm} km 内是否有圣地。请稍后刷新来源数据重试，或打开下方作品地图。`;
        const results = document.getElementById('pilgrimResults');
        const filter = document.getElementById('workFilter');
        filter.innerHTML = `<option value="">全部已读取作品 · ${result.rows.length} 个点</option>` + result.works.map(({ work }) => `<option value="${escapeHtml(work.id)}">${escapeHtml(work.name)} · ${result.rows.filter(row => row.workId === work.id).length} 个点</option>`).join('');
        filter.hidden = !result.rows.length;
        result.works.forEach(({ work }) => { const followed = followedWorks.find(item => item.id === work.id); if (followed) followed.name = work.name; }); storeWorks(); renderWorkSettings();
        renderPilgrimResults();
        // Diagnostics stay separate from "zero nearby results" and never masquerade as landmarks.
        const diagnostic = document.createElement('div'); diagnostic.id = 'pilgrimDiagnostics';
        diagnostic.innerHTML = result.failures.map(failure => `<p class="nav-note">${escapeHtml(failure.name)}：${escapeHtml(failure.message)}。<a href="${pilgrimage.subjectUrl(failure.id)}" target="_blank" rel="noopener noreferrer">在 Anitabi 查看</a></p>`).join('') + warnings.map(warning => `<p class="nav-note">${escapeHtml(warning)}</p>`).join('');
        document.getElementById('pilgrimDiagnostics')?.remove(); results.before(diagnostic);
        updatePilgrimMapLabels(); renderPilgrimMarkers(true);
      } catch (error) {
        if (epoch !== pilgrimJob) return;
        status.textContent = error.name === 'AbortError' ? '查询已取消，请重新查找。' : error.message || '查询失败，请稍后重试。';
      } finally { if (epoch === pilgrimJob) { setPilgrimBusy(false); pilgrimController = null; } }
    }
    document.getElementById('pilgrimRadius')?.addEventListener?.('change', event => {
      const radiusKm = Number(event.target.value);
      if (!pilgrimage?.RADIUS_OPTIONS.includes(radiusKm) || radiusKm === pilgrimView.radiusKm) return;
      pilgrimView.radiusKm = radiusKm;
      if (pilgrimView.active && pilgrimView.origin) return searchPilgrims(pilgrimView.fromMapCenter, pilgrimView.origin);
      updatePilgrimMapLabels();
    });
    document.getElementById('pilgrimBtn').addEventListener('click', () => searchPilgrims());
    document.getElementById('pilgrimMapBtn').addEventListener('click', () => searchPilgrims(true));
    document.getElementById('closePilgrimBtn').addEventListener('click', () => closePilgrims());
    document.getElementById('refreshPilgrimBtn').addEventListener('click', () => { pilgrimClient?.clearCache(); searchPilgrims(pilgrimView.fromMapCenter); });
    document.getElementById('workFilter').addEventListener('change', event => { pilgrimView.filter = event.target.value; pilgrimView.shown = 30; renderPilgrimResults(); renderPilgrimMarkers(); updatePilgrimMapLabels(); });
    document.getElementById('morePilgrimBtn').addEventListener('click', () => { pilgrimView.shown += 30; renderPilgrimResults(); });
    const workInput = document.getElementById('workInput');
    const workMatches = document.getElementById('workMatches');
    let workController = null;
    function clearWorkMatches() {
      workController?.abort();
      workController = null;
      workMatches.textContent = '';
      document.getElementById('workSubmit').textContent = pilgrimage?.workId(workInput.value) ? '添加' : '搜索';
    }
    function followWork(id, name) {
      if (followedWorks.some(work => work.id === id)) { showToast('这部作品已在关注列表中'); return; }
      if (followedWorks.length >= 20) { showToast('最多关注 20 部作品，请先移除暂不需要的作品'); return; }
      followedWorks.push({ id, name: name || `作品 ${id}`, enabled: true });
      workInput.value = '';
      clearWorkMatches();
      changeWorks();
      showToast('已添加作品，重新查找即可查看附近圣地');
    }
    workInput.addEventListener('input', clearWorkMatches);
    document.getElementById('workForm').addEventListener('submit', async event => {
      event.preventDefault();
      clearWorkMatches();
      const keyword = workInput.value.trim();
      if (!keyword || !pilgrimClient) return;
      const id = pilgrimage.workId(keyword);
      if (id) return followWork(id);
      if (/^[a-z][a-z0-9+.-]*:/i.test(keyword) && keyword.includes('://')) {
        workMatches.textContent = '请使用 Bangumi 或 Anitabi 作品链接。';
        return;
      }
      const controller = new AbortController();
      workController = controller;
      workMatches.textContent = '正在搜索 Bangumi…';
      try {
        const matches = await pilgrimClient.searchWorks(keyword, controller.signal);
        if (controller.signal.aborted) return;
        workMatches.textContent = matches.length ? '' : '没找到动画，试试更短的关键词或日文名。';
        for (const work of matches) {
          const row = document.createElement('div');
          row.className = 'work-item';
          const info = [work.original !== work.name && work.original, work.date, '#' + work.id].filter(Boolean).join(' · ');
          const followed = followedWorks.some(item => item.id === work.id);
          row.innerHTML = `<span>${escapeHtml(work.name)}<small>${escapeHtml(info)}</small></span><button type="button" ${followed ? 'disabled' : ''}>${followed ? '已关注' : '添加'}</button>`;
          row.querySelector('button').addEventListener('click', () => followWork(work.id, work.name));
          workMatches.appendChild(row);
        }
      } catch (error) {
        if (!controller.signal.aborted) workMatches.textContent = 'Bangumi 搜索失败，请稍后重试或直接输入作品 ID。';
      } finally {
        if (workController === controller) workController = null;
      }
    });
    renderWorkSettings(); setPilgrimBusy(false);
