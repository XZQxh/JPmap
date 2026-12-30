(function (root) {
  'use strict';
  function create(options) {
    const { input, button, status, list, sourceNote, mapHost, mapMessage, onSelect, onInvalidate, getBias, getCoords, pinButton, client } = options;
    let job = 0, controller, timer, composing = false, active = false, rows = [], selected = -1;
    let preview = null, manual = null, pins = [], pendingSelection = false, baseCoords = null;
    function clearPins() { manual?.remove(); manual = null; pins.splice(0).forEach(pin => pin.remove()); }
    function cancel() { ++job; clearTimeout(timer); controller?.abort(); controller = null; button.disabled = false; list.setAttribute('aria-busy', 'false'); }
    function clearResults() { if (sourceNote) sourceNote.hidden = true; rows = []; selected = -1; list.replaceChildren(); clearPins(); mapHost.hidden = true; mapMessage.hidden = true; }
    function positionPin({ lat, lng }) {
      const point = [lng, lat];
      if (!manual) {
        const element = document.createElement('div');
        element.className = 'place-search-pin';
        element.setAttribute('aria-label', '拖动微调位置');
        manual = new root.maplibregl.Marker({ element, draggable: true }).setLngLat(point).addTo(preview);
        manual.on('dragend', () => adjust(manual.getLngLat()));
      } else manual.setLngLat(point);
    }
    function adjust(point) {
      if (!active || mapHost.hidden) return;
      const { lat, lng } = point.wrap?.() || point;
      positionPin({ lat, lng });
      pendingSelection = false;
      selected = -1;
      baseCoords = { lat, lng };
      markSelection();
      onSelect({ name: input.value.trim(), address: '', lat, lng, manualPin: true, locationAccuracy: 'user-provided' });
      status.textContent = '已微调位置';
    }
    function drawMap(center = rows[0], fineTune = false) {
      clearPins();
      mapHost.hidden = !center;
      mapMessage.hidden = true;
      if (!center) return;
      try {
        if (!preview) {
          preview = new root.maplibregl.Map({ container: mapHost, style: root.JP_COLOR_MAP_STYLE,
            center: [center.lng, center.lat], zoom: 12, minZoom: 3, maxZoom: 19,
            dragRotate: false, pitchWithRotate: false, attributionControl: false });
          preview.addControl(new root.maplibregl.AttributionControl({ compact: true }));
          preview.on('click', event => adjust(event.lngLat));
          preview.on('error', () => { mapMessage.hidden = false; });
        }
        preview.resize();
        if (fineTune) {
          preview.jumpTo({ center: [center.lng, center.lat], zoom: 15 });
          positionPin(center);
          return;
        }
        const bounds = new root.maplibregl.LngLatBounds();
        rows.forEach((row, index) => {
          const pin = document.createElement('button');
          pin.type = 'button'; pin.className = 'search-map-pin'; pin.textContent = index + 1;
          pin.setAttribute('aria-label', `选择候选 ${index + 1}：${row.name}`);
          pin.addEventListener('click', event => { event?.stopPropagation?.(); select(index); });
          pins.push(new root.maplibregl.Marker({ element: pin }).setLngLat([row.lng, row.lat]).addTo(preview));
          bounds.extend([row.lng, row.lat]);
        });
        preview.fitBounds(bounds, { padding: 40, maxZoom: 15, duration: 0 });
      } catch (_) {
        clearPins();
        preview?.remove();
        preview = null;
        mapHost.hidden = true; mapMessage.hidden = false;
      }
    }
    function markSelection() {
      [...list.children].forEach((node, i) => node.setAttribute('aria-pressed', String(i === selected)));
      pins.forEach((pin, i) => pin.getElement().classList.toggle('selected', i === selected));
    }
    function select(index) {
      const row = rows[index];
      if (!row || !active) return;
      if (manual && !pins.length) drawMap();
      manual?.remove(); manual = null;
      selected = index; pendingSelection = false;
      baseCoords = row.source === 'direct' ? { lat: row.lat, lng: row.lng } : null;
      input.value = row.name.slice(0, 80);
      onSelect(row);
      markSelection();
      preview?.easeTo({ center: [row.lng, row.lat], zoom: 15, duration: 250 });
      status.textContent = `已选择：${row.name}${row.incomplete ? ' · 门牌号待补充' : ''}`;
    }
    async function search(autocomplete = false) {
      cancel();
      if (!active || composing) return;
      const query = input.value.trim();
      clearResults();
      if (query.length < 2) { status.textContent = '输入至少两个字搜索'; return; }
      pendingSelection = !baseCoords;
      if (pendingSelection) onInvalidate();
      const currentJob = job;
      controller = new AbortController();
      button.disabled = true; list.setAttribute('aria-busy', 'true');
      status.textContent = '正在查找候选地址…';
      try {
        const result = await client.search(query, { signal: controller.signal, bias: getBias?.(), autocomplete });
        if (!active || currentJob !== job) return;
        rows = result;
        if (sourceNote) sourceNote.hidden = false;
        status.textContent = rows.length ? `找到 ${rows.length} 个地点，请选择${baseCoords ? '；也可保留原位置' : ''}` : `没有找到地点。试试日文名、粘贴经纬度或 Google 地图链接，或点“地图点选 / 微调”。${baseCoords ? '也可保留原位置。' : ''}`;
        rows.forEach((row, index) => {
          const item = document.createElement('button');
          item.type = 'button'; item.className = 'place-search-result'; item.setAttribute('aria-pressed', 'false');
          const title = document.createElement('strong'); title.textContent = `${index + 1}. ${row.name}`;
          item.append(title);
          if (row.address !== row.name && row.source !== 'direct') {
            const address = document.createElement('span');
            address.textContent = row.address || '来源未提供街道地址';
            item.append(address);
          }
          const source = {
            gsi: '国土地理院', nominatim: 'Nominatim',
            direct: row.swapped ? '坐标直达（已自动交换经纬度）' : '坐标/链接直达'
          }[row.source];
          if (source || row.incomplete) {
            const hint = document.createElement('small');
            hint.textContent = [source, row.incomplete && '门牌号待补充'].filter(Boolean).join(' · ');
            item.append(hint);
          }
          item.addEventListener('click', () => select(index)); list.append(item);
        });
        drawMap();
      } catch (error) {
        if (active && currentJob === job && error.name !== 'AbortError') status.textContent = error.message || '搜索失败，请重试';
      } finally {
        if (currentJob === job) { button.disabled = false; list.setAttribute('aria-busy', 'false'); }
      }
    }
    function changed() {
      cancel();
      if (!baseCoords) { pendingSelection = true; onInvalidate(); }
      clearResults();
      status.textContent = '输入至少两个字搜索';
      if (active && !composing && input.value.trim().length >= 2) timer = setTimeout(() => search(true), 900);
    }
    input.addEventListener('input', changed);
    input.addEventListener('compositionstart', () => { composing = true; cancel(); });
    input.addEventListener('compositionend', () => { composing = false; changed(); });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && !composing && event.keyCode !== 229) { event.preventDefault(); search(); }
    });
    // Read the complete pasted URL before the name field's maxlength truncates it.
    input.addEventListener('paste', event => {
      const text = event.clipboardData?.getData('text/plain')?.trim();
      if (!text || text.length <= input.maxLength || !root.JP_PLACE_SEARCH?.parseDirectLocation(text)) return;
      event.preventDefault();
      input.value = text;
      changed();
    });
    button.addEventListener('click', () => search());
    pinButton?.addEventListener('click', () => {
      if (!active) return;
      cancel();
      const center = getCoords?.() || getBias?.() || { lng: 139.7671, lat: 35.6812 };
      drawMap(center, true);
      status.textContent = mapHost.hidden ? '地图不可用，可粘贴经纬度定位。' : '点击地图或拖动图钉微调位置';
    });
    return {
      reset(coords) {
        cancel(); clearResults(); active = true; composing = false; baseCoords = coords; pendingSelection = false;
        status.textContent = coords ? '已定位，可搜索更换位置' : '输入至少两个字搜索';
      },
      close() { cancel(); active = false; clearResults(); preview?.remove(); preview = null; },
      needsSelection: () => pendingSelection
    };
  }
  root.JP_PLACE_SEARCH_UI = { create };
})(typeof globalThis !== 'undefined' ? globalThis : this);
