    function updateMobileSheetSummary() {
      const label = maiView.active ? '附近机厅' : pilgrimView.active ? '附近圣地' : dayTitle()[0];
      document.getElementById('mobileSheetSummary').textContent = `${selectedDay === 'unscheduled' ? '未排期' : dateLabel(selectedDay)} · ${label}`;
      document.getElementById('mobileSheetDate').value = selectedDay;
    }
    let mobileSheetState = 'collapsed';
    let sheetDrag = null, ignoreSheetClickUntil = 0;
    const sheetStates = ['collapsed', 'half', 'full'];
    function sheetSnapHeights() {
      const appStyle = getComputedStyle(document.querySelector('.app'));
      const full = Math.max(58, window.innerHeight - parseFloat(appStyle.paddingTop) - parseFloat(appStyle.paddingBottom));
      return [58, Math.max(58, Math.min(window.innerHeight * .56, 480, full)), full];
    }
    function chooseSheetSnap(height, velocity, startHeight, startIndex, heights) {
      const travel = height - startHeight;
      const flick = Math.abs(travel) >= 18 && Math.abs(velocity) >= .45;
      const projected = height + (flick ? Math.max(-3, Math.min(3, velocity)) * 160 : 0);
      let closest = heights.reduce((best, value, index) => Math.abs(value - projected) < Math.abs(heights[best] - projected) ? index : best, 0);
      if (flick && velocity * travel > 0) {
        closest = velocity > 0 ? Math.max(closest, Math.min(2, startIndex + 1)) : Math.min(closest, Math.max(0, startIndex - 1));
      }
      return Math.max(0, Math.min(2, closest));
    }
    function setMobileSheetState(state) {
      mobileSheetState = sheetStates.includes(state) ? state : 'collapsed';
      const sheet = document.querySelector('.side-card');
      sheet.classList.remove('sheet-dragging'); sheet.style.removeProperty('height');
      sheet.classList.toggle('sheet-open', mobileSheetState !== 'collapsed');
      sheet.classList.toggle('sheet-full', mobileSheetState === 'full');
      sheet.dataset.sheetState = mobileSheetState;
      const button = document.getElementById('mobileSheetBtn');
      const labels = { collapsed: ['展开', '已收起'], half: ['全屏', '半屏'], full: ['收起', '全屏'] };
      button.setAttribute('aria-expanded', String(mobileSheetState !== 'collapsed'));
      button.setAttribute('aria-label', `行程面板 · ${labels[mobileSheetState][1]} · 点击${labels[mobileSheetState][0]}，或上下拖动`);
      document.getElementById('mobileSheetAction').textContent = labels[mobileSheetState][0];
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
        const height = document.querySelector('.side-card').getBoundingClientRect().height;
        const velocity = event && event.timeStamp - drag.lastTime <= 100 ? drag.velocity : 0;
        const target = cancelled ? drag.startState : sheetStates[chooseSheetSnap(height, velocity, drag.startHeight, sheetStates.indexOf(drag.startState), sheetSnapHeights())];
        setMobileSheetState(target);
      } else if (cancelled) setMobileSheetState(drag.startState);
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
      const button = document.getElementById('mapDateBtn'), options = document.getElementById('mapDateOptions');
      options.hidden = !open;
      document.querySelector('.map-card').classList.toggle('map-date-open', open);
      button.setAttribute('aria-expanded', String(open));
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
      mapFullscreenButton.setAttribute('aria-pressed', String(active));
      mapFullscreenButton.setAttribute('aria-label', active ? '退出全屏地图' : '全屏地图');
      mapFullscreenButton.title = active ? '退出全屏地图（Esc）' : '全屏地图';
      document.getElementById('mapFullscreenLabel').textContent = active ? '退出全屏' : '全屏';
      mapFullscreenButton.querySelector('use').setAttribute('href', active ? '#icon-minimize' : '#icon-maximize');
      document.getElementById('mapDateBtn').disabled = !active;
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
        velocity: 0, moved: false, startHeight: document.querySelector('.side-card').getBoundingClientRect().height, startState: mobileSheetState };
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
      sheet.classList.add('sheet-open', 'sheet-dragging');
      sheet.style.height = `${Math.max(heights[0], Math.min(heights[2], drag.startHeight + travel))}px`;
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
    document.getElementById('mobileSheetDate').addEventListener('change', event => {
      selectedDay = event.target.value || 'unscheduled'; activeFilter = 'all'; renderAll();
      document.querySelector('.content-scroll').scrollTop = 0;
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
    ['closeMaiBtn', 'closePilgrimBtn'].forEach(id => document.getElementById(id).addEventListener('click', () => setMobileSheetOpen(false)));
    document.getElementById('datebar').addEventListener('click', () => { closeSearchMenus(); setMobileMapOptionsOpen(false); });
    document.addEventListener('click', event => {
      if (!event.target.closest('.map-date-picker')) setMapDatePickerOpen(false);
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
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => map?.resize()).observe(document.querySelector('.map-card'));
