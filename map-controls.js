    function updateMobileSheetSummary() {
      const mode = maiView.active ? '附近机厅' : pilgrimView.active ? '附近圣地' : '';
      const summary = document.getElementById('mobileSheetSummary');
      const dateButton = document.getElementById('sheetDateBtn');
      summary.textContent = mode || `${itineraryDate()} · ${placesForDay(selectedDay).length} 个地点`;
      dateButton.hidden = mobileSheetState !== 'full' || !!mode || !DAYS.length;
      dateButton.querySelector('span').textContent = itineraryDate();
      summary.hidden = !dateButton.hidden;
      document.getElementById('map-kicker').textContent = mode || itineraryDate();
      document.getElementById('mapDateBtn').disabled = !mapFullscreen || (!DAYS.length && !mode);
    }
    let mobileSheetState = 'collapsed', mobileSheetHeight = null;
    let sheetDrag = null, ignoreSheetClickUntil = 0;
    const sheetStates = ['collapsed', 'half', 'full'];
    function sheetSnapHeights() {
      const full = Math.max(58, window.innerHeight);
      return [58, Math.max(58, Math.min(window.innerHeight * .56, 480, full)), full];
    }
    function sheetProgress(height, heights) {
      const min = heights[0], max = heights[2];
      return Math.max(0, Math.min(1, (height - min) / Math.max(1, max - min)));
    }
    function chooseSheetSnap(height, velocity, startHeight, heights) {
      const min = heights[0], max = heights[2], span = Math.max(1, max - min);
      const bottomZone = Math.min(96, span * .14);
      const topZone = Math.min(110, span * .14);
      const travel = height - startHeight;
      const flick = Math.abs(travel) >= 18 && Math.abs(velocity) >= .45;
      const inertia = flick ? Math.max(-2.2, Math.min(2.2, velocity)) * 120 : 0;
      const projected = Math.max(min, Math.min(max, height + inertia));
      if (projected <= min + bottomZone) return { state: 'collapsed', height: min };
      if (projected >= max - topZone) return { state: 'full', height: max };
      return { state: 'half', height: Math.round(projected) };
    }
    function setMobileSheetState(state, customHeight = null) {
      mobileSheetState = sheetStates.includes(state) ? state : 'collapsed';
      const sheet = document.querySelector('.side-card');
      const mobile = window.matchMedia('(max-width: 850px)').matches;
      sheet.classList.remove('sheet-dragging');
      if (!mobile) {
        mobileSheetHeight = null;
        sheet.style.removeProperty('height');
        sheet.style.removeProperty('--sheet-progress');
      } else {
        const heights = sheetSnapHeights();
        if (mobileSheetState === 'collapsed') {
          mobileSheetHeight = null;
          sheet.style.removeProperty('height');
          sheet.style.setProperty('--sheet-progress', '0');
        } else if (mobileSheetState === 'full') {
          mobileSheetHeight = null;
          sheet.style.removeProperty('height');
          sheet.style.setProperty('--sheet-progress', '1');
        } else {
          if (Number.isFinite(customHeight)) {
            mobileSheetHeight = Math.round(Math.max(heights[0], Math.min(heights[2], customHeight)));
            sheet.style.height = `${mobileSheetHeight}px`;
          } else {
            mobileSheetHeight = null;
            sheet.style.removeProperty('height');
          }
          const effective = mobileSheetHeight ?? heights[1];
          sheet.style.setProperty('--sheet-progress', sheetProgress(effective, heights).toFixed(4));
        }
      }
      sheet.classList.toggle('sheet-open', mobileSheetState !== 'collapsed');
      sheet.classList.toggle('sheet-full', mobileSheetState === 'full');
      sheet.dataset.sheetState = mobileSheetState;
      const button = document.getElementById('mobileSheetBtn');
      const labels = { collapsed: ['展开', '已收起'], half: ['全屏', mobileSheetHeight != null ? '已展开' : '半屏'], full: ['收起', '全屏'] };
      button.setAttribute('aria-expanded', String(mobileSheetState !== 'collapsed'));
      button.setAttribute('aria-label', `行程面板 · ${labels[mobileSheetState][1]} · 点击${labels[mobileSheetState][0]}，或上下拖动`);
      setMapDatePickerOpen(false);
      updateMobileSheetSummary();
    }
    function setMobileSheetOpen(open) {
      setMobileSheetState(open ? (mobileSheetState === 'collapsed' ? 'half' : mobileSheetState) : 'collapsed');
    }
    function finishSheetDrag(event, cancelled = false) {
      if (!sheetDrag || (event?.pointerId != null && event.pointerId !== sheetDrag.pointerId)) return;
      const drag = sheetDrag; sheetDrag = null;
      const button = document.getElementById('mobileSheetBtn');
      if (button.hasPointerCapture(drag.pointerId)) button.releasePointerCapture(drag.pointerId);
      if (drag.moved) {
        // Pointer release can synthesize a click; that click must not change the snap again.
        ignoreSheetClickUntil = performance.now() + 350;
        if (cancelled) {
          setMobileSheetState(drag.startState, drag.startState === 'half' ? drag.startCustomHeight : null);
        } else {
          const height = document.querySelector('.side-card').getBoundingClientRect().height;
          const velocity = event && event.timeStamp - drag.lastTime <= 100 ? drag.velocity : 0;
          const target = chooseSheetSnap(height, velocity, drag.startHeight, sheetSnapHeights());
          setMobileSheetState(target.state, target.state === 'half' ? target.height : null);
        }
      } else if (cancelled) {
        setMobileSheetState(drag.startState, drag.startState === 'half' ? drag.startCustomHeight : null);
      }
    }
    function closeSearchMenus() {
      document.querySelectorAll('.search-menu[open]').forEach(menu => { menu.open = false; });
    }
    function setMobileMapOptionsOpen(open) {
      document.querySelector('.map-card').classList.toggle('map-settings-open', open);
      document.getElementById('mobileMapOptionsBtn').setAttribute('aria-expanded', String(open));
    }
    const mapFullscreenButton = document.getElementById('mapFullscreenBtn');
    let mapFullscreen = false, ownsNativeFullscreen = false;
    function setMapDatePickerOpen(open, restoreFocus = false) {
      const sheet = !mapFullscreen && mobileSheetState === 'full';
      const button = document.getElementById(sheet ? 'sheetDateBtn' : 'mapDateBtn');
      const options = document.getElementById('mapDateOptions');
      if (open) button.parentElement.append(options);
      options.hidden = !open;
      for (const id of ['mapDateBtn', 'sheetDateBtn']) {
        document.getElementById(id).setAttribute('aria-expanded', String(open && button.id === id));
      }
      if (open) {
        closeSearchMenus(); setMobileMapOptionsOpen(false);
        const selected = options.querySelector('[aria-current="date"]') || options.querySelector('button');
        selected?.focus({ preventScroll: true });
        selected?.scrollIntoView({ block: 'nearest' });
      } else if (restoreFocus) button.focus({ preventScroll: true });
    }
    document.getElementById('mapDateBtn').addEventListener('click', () => {
      setMapDatePickerOpen(document.getElementById('mapDateOptions').hidden);
    });
    document.getElementById('mapDateOptions').addEventListener('click', event => {
      const option = event.target.closest('[data-map-day]');
      if (!option) return;
      selectedDay = option.dataset.mapDay; activeFilter = 'all';
      if (maiView.active) closeMai(false);
      if (pilgrimView.active) closePilgrims(false);
      setMapDatePickerOpen(false, true); renderAll(); map?.resize();
      document.querySelector('.content-scroll').scrollTop = 0;
    });
    document.getElementById('mapDateOptions').addEventListener('keydown', event => {
      const options = [...event.currentTarget.querySelectorAll('button')];
      const index = options.indexOf(document.activeElement);
      const target = { ArrowDown: (index + 1) % options.length, ArrowUp: (index - 1 + options.length) % options.length, Home: 0, End: options.length - 1 }[event.key];
      if (target != null) { event.preventDefault(); options[target].focus(); }
    });
    function setMapFullscreen(active) {
      mapFullscreen = active;
      document.body.classList.toggle('map-fullscreen', active);
      if (!active) document.querySelector('#datebar .active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      mapFullscreenButton.setAttribute('aria-pressed', String(active));
      mapFullscreenButton.setAttribute('aria-label', active ? '退出全屏地图' : '全屏地图');
      mapFullscreenButton.title = active ? '退出全屏地图（Esc）' : '全屏地图';
      document.getElementById('mapFullscreenLabel').textContent = active ? '退出全屏' : '全屏';
      mapFullscreenButton.querySelector('use').setAttribute('href', active ? '#icon-minimize' : '#icon-maximize');
      updateMobileSheetSummary();
      setMapDatePickerOpen(false);
      closeSearchMenus(); setMobileMapOptionsOpen(false);
      requestAnimationFrame(() => map?.resize());
      mapFullscreenButton.focus({ preventScroll: true });
    }
    async function exitMapFullscreen() {
      if (ownsNativeFullscreen && document.fullscreenElement === document.documentElement) {
        try { await document.exitFullscreen(); } catch (_) { /* Keep the exit button available if the browser refuses. */ return; }
      }
      ownsNativeFullscreen = false;
      setMapFullscreen(false);
    }
    mapFullscreenButton.addEventListener('click', async () => {
      if (mapFullscreen) { await exitMapFullscreen(); return; }
      finishSheetDrag(null, true);
      setMapFullscreen(true);
      // Keep page-level fullscreen on browsers such as iPhone Safari without this API.
      if (document.fullscreenEnabled && !document.fullscreenElement && document.documentElement.requestFullscreen) {
        mapFullscreenButton.disabled = true;
        try { await document.documentElement.requestFullscreen(); ownsNativeFullscreen = true; }
        catch (_) { /* The map still fills the browser viewport. */ }
        finally { mapFullscreenButton.disabled = false; mapFullscreenButton.focus({ preventScroll: true }); }
      }
    });
    document.addEventListener('fullscreenchange', () => {
      if (ownsNativeFullscreen && !document.fullscreenElement) {
        ownsNativeFullscreen = false;
        setMapFullscreen(false);
      }
    });
    const sheetHandle = document.getElementById('mobileSheetBtn');
    sheetHandle.addEventListener('pointerdown', event => {
      if (!window.matchMedia('(max-width: 850px)').matches || !event.isPrimary || event.button !== 0 || sheetDrag) return;
      sheetDrag = { pointerId: event.pointerId, startY: event.clientY, lastY: event.clientY, lastTime: event.timeStamp,
        velocity: 0, moved: false, startHeight: document.querySelector('.side-card').getBoundingClientRect().height, startState: mobileSheetState, startCustomHeight: mobileSheetHeight };
      sheetHandle.setPointerCapture(event.pointerId);
    });
    sheetHandle.addEventListener('pointermove', event => {
      if (!sheetDrag || event.pointerId !== sheetDrag.pointerId) return;
      const drag = sheetDrag, travel = drag.startY - event.clientY;
      if (!drag.moved && Math.abs(travel) < 6) return;
      drag.moved = true;
      const dt = event.timeStamp - drag.lastTime;
      if (dt > 0) drag.velocity = (drag.lastY - event.clientY) / dt;
      drag.lastY = event.clientY; drag.lastTime = event.timeStamp;
      const sheet = document.querySelector('.side-card'), heights = sheetSnapHeights();
      const nextHeight = Math.max(heights[0], Math.min(heights[2], drag.startHeight + travel));
      const progress = sheetProgress(nextHeight, heights);
      sheet.classList.add('sheet-open', 'sheet-dragging');
      sheet.classList.toggle('sheet-full', progress >= .999);
      sheet.style.height = `${nextHeight}px`;
      sheet.style.setProperty('--sheet-progress', progress.toFixed(4));
    });
    sheetHandle.addEventListener('pointerup', event => finishSheetDrag(event));
    sheetHandle.addEventListener('pointercancel', event => finishSheetDrag(event, true));
    sheetHandle.addEventListener('lostpointercapture', event => finishSheetDrag(event, true));
    sheetHandle.addEventListener('click', () => {
      if (performance.now() < ignoreSheetClickUntil) return;
      setMobileSheetState(sheetStates[(sheetStates.indexOf(mobileSheetState) + 1) % sheetStates.length]);
    });
    sheetHandle.addEventListener('keydown', event => {
      const index = sheetStates.indexOf(mobileSheetState);
      const target = { ArrowUp: Math.min(2, index + 1), ArrowDown: Math.max(0, index - 1), Home: 0, End: 2 }[event.key];
      if (target != null) { event.preventDefault(); setMobileSheetState(sheetStates[target]); }
    });
    document.getElementById('sheetDateBtn').addEventListener('click', () => {
      setMapDatePickerOpen(document.getElementById('mapDateOptions').hidden);
    });
    document.querySelectorAll('.search-menu').forEach(menu => menu.addEventListener('toggle', () => {
      if (menu.open) setMobileMapOptionsOpen(false);
    }));
    document.getElementById('mobileMapOptionsBtn').addEventListener('click', () => {
      const open = !document.querySelector('.map-card').classList.contains('map-settings-open');
      closeSearchMenus(); setMapDatePickerOpen(false); setMobileMapOptionsOpen(open);
    });
    ['maiBtn', 'maiMapBtn', 'pilgrimBtn', 'pilgrimMapBtn'].forEach(id => document.getElementById(id).addEventListener('click', () => {
      closeSearchMenus(); setMobileSheetOpen(true);
      document.querySelector('.content-scroll').scrollTop = 0;
    }));
    ['closeMaiBtn', 'closePilgrimBtn'].forEach(id => document.getElementById(id).addEventListener('click', () => {
      updateMobileSheetSummary();
      document.querySelector('.content-scroll').scrollTop = 0;
    }));
    document.getElementById('datebar').addEventListener('click', () => { closeSearchMenus(); setMobileMapOptionsOpen(false); });
    document.getElementById('datebar').addEventListener('wheel', event => {
      const bar = event.currentTarget;
      if (event.ctrlKey || event.deltaX || !event.deltaY || bar.scrollWidth <= bar.clientWidth) return;
      const previous = bar.scrollLeft;
      bar.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      if (bar.scrollLeft !== previous) event.preventDefault();
    }, { passive: false });
    document.addEventListener('click', event => {
      if (!event.target.closest('.map-date-picker, #sheetDateBtn, #mapDateOptions')) setMapDatePickerOpen(false);
      if (!event.target.closest('.search-menu')) closeSearchMenus();
      if (!event.target.closest('.map-options, #mobileMapOptionsBtn')) setMobileMapOptionsOpen(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !dialog.open && !document.getElementById('weatherDialog').open && !document.getElementById('flightDialog').open && !document.getElementById('flightEditorDialog').open && !document.getElementById('themeDialog').open && !document.getElementById('cloudDialog').open && !document.getElementById('tripSettingsDialog').open) {
        if (!document.getElementById('mapDateOptions').hidden) { event.preventDefault(); setMapDatePickerOpen(false, true); return; }
        if (mapFullscreen) { event.preventDefault(); exitMapFullscreen(); return; }
        const menu = document.querySelector('.search-menu[open]');
        if (menu) { closeSearchMenus(); menu.querySelector('summary').focus(); return; }
        setMobileMapOptionsOpen(false); setMobileSheetOpen(false);
      }
    });
    window.addEventListener('resize', () => {
      if (sheetDrag) return;
      setMobileSheetState(mobileSheetState, mobileSheetState === 'half' ? mobileSheetHeight : null);
    });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => map?.resize()).observe(document.querySelector('.map-card'));
