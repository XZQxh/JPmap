// Pointer Events keep handle dragging separate from list scrolling and the mobile sheet.
(function () {
  'use strict';

  function bind(root, { onReorder, onAnnounce = () => {} }) {
    const doc = root.ownerDocument, win = doc.defaultView;
    let drag = null;
    const stops = list => Array.from(list.children).filter(node => node.matches('.itinerary-stop'));
    const focusHandle = id => Array.from(root.querySelectorAll('[data-sort-handle]'))
      .find(handle => handle.dataset.sortHandle === id)?.focus({ preventScroll: true });

    function finish(cancelled = false) {
      if (!drag) return;
      const current = drag;
      drag = null;
      win.clearTimeout(current.timer);
      win.cancelAnimationFrame(current.frame);
      if (root.hasPointerCapture(current.pointerId)) root.releasePointerCapture(current.pointerId);
      if (!current.active) return;
      current.preview.remove();
      current.item.classList.remove('sort-placeholder');
      current.list.classList.remove('itinerary-sorting');
      if (cancelled) current.original.forEach(item => current.list.append(item));
      const ids = stops(current.list).map(item => item.dataset.placeId);
      const changed = ids.some((id, index) => id !== current.original[index].dataset.placeId);
      const saved = !cancelled && changed ? onReorder(ids) !== false : false;
      focusHandle(current.id);
      onAnnounce(cancelled ? '已取消排序' : saved ? `已移到第 ${ids.indexOf(current.id) + 1} 个位置，顺序已保存` : '顺序未改变');
    }

    function position() {
      if (!drag?.active) return;
      const { preview, x, y, offsetX, offsetY, list, item } = drag;
      preview.style.left = `${x - offsetX}px`;
      preview.style.top = `${y - offsetY}px`;
      const others = stops(list).filter(node => node !== item);
      const next = others.find(node => {
        const box = node.getBoundingClientRect();
        return y < box.top + box.height / 2;
      });
      if (item.nextElementSibling !== (next || null)) list.insertBefore(item, next || null);
    }

    function tick(time) {
      if (!drag?.active) return;
      const { scroller, y } = drag;
      const box = scroller.getBoundingClientRect();
      const edge = Math.min(64, box.height / 4);
      const speed = y < box.top + edge ? -Math.min(1, (box.top + edge - y) / edge)
        : y > box.bottom - edge ? Math.min(1, (y - box.bottom + edge) / edge) : 0;
      const elapsed = drag.lastFrame ? Math.min(32, time - drag.lastFrame) : 16;
      drag.lastFrame = time;
      if (speed) scroller.scrollTop += speed * elapsed * .65;
      position();
      drag.frame = win.requestAnimationFrame(tick);
    }

    function activate() {
      if (!drag || !drag.item.isConnected) return finish(true);
      const row = drag.item.querySelector('.place-row'), box = row.getBoundingClientRect();
      drag.active = true;
      drag.offsetX = drag.startX - box.left;
      drag.offsetY = drag.startY - box.top;
      drag.preview = row.cloneNode(true);
      drag.preview.classList.add('sort-preview');
      drag.preview.style.width = `${box.width}px`;
      drag.preview.setAttribute('aria-hidden', 'true');
      drag.preview.inert = true;
      doc.body.append(drag.preview);
      drag.item.classList.add('sort-placeholder');
      drag.list.classList.add('itinerary-sorting');
      onAnnounce('已提起行程，拖动到指定位置后松手；Escape 取消');
      position();
      drag.frame = win.requestAnimationFrame(tick);
    }

    root.addEventListener('pointerdown', event => {
      const handle = event.target.closest('[data-sort-handle]');
      if (!handle || handle.disabled || !event.isPrimary || event.button !== 0 || drag) return;
      const item = handle.closest('.itinerary-stop'), list = item.parentElement;
      drag = { id: handle.dataset.sortHandle, item, list, original: stops(list),
        scroller: root.closest('.content-scroll'), pointerId: event.pointerId, pointerType: event.pointerType,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, active: false };
      handle.focus({ preventScroll: true });
      root.setPointerCapture(event.pointerId);
      drag.timer = win.setTimeout(activate, 320);
    });
    root.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.x = event.clientX; drag.y = event.clientY;
      if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > 10) {
        win.clearTimeout(drag.timer);
        if (drag.pointerType === 'mouse') activate();
        else finish(true);
      }
      if (drag?.active) { event.preventDefault(); position(); }
    }, { passive: false });
    root.addEventListener('pointerup', event => {
      if (drag && event.pointerId === drag.pointerId) finish();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) root.addEventListener(type, event => {
      if (drag && event.pointerId === drag.pointerId) finish(true);
    });
    root.addEventListener('contextmenu', event => {
      if (event.target.closest('[data-sort-handle]') || drag) event.preventDefault();
    });
    root.addEventListener('click', event => {
      if (event.target.closest('[data-sort-handle]')) { event.preventDefault(); event.stopPropagation(); }
    });
    root.addEventListener('keydown', event => {
      const handle = event.target.closest('[data-sort-handle]');
      if (!handle || handle.disabled || drag) return;
      const items = stops(handle.closest('.itinerary-list'));
      const index = items.findIndex(item => item.dataset.placeId === handle.dataset.sortHandle);
      const target = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: items.length - 1 }[event.key];
      if (target == null) return;
      event.preventDefault();
      if (target < 0 || target >= items.length || index === target) return;
      const ids = items.map(item => item.dataset.placeId);
      ids.splice(target, 0, ids.splice(index, 1)[0]);
      if (onReorder(ids) !== false) onAnnounce(`已移到第 ${target + 1} 个位置，顺序已保存`);
      focusHandle(handle.dataset.sortHandle);
    });
    // Capture Escape before the mobile sheet's own Escape shortcut.
    doc.addEventListener('keydown', event => {
      if (event.key === 'Escape' && drag) {
        event.preventDefault(); event.stopImmediatePropagation(); finish(true);
      }
    }, true);
    win.addEventListener('blur', () => finish(true));
    win.addEventListener('resize', () => finish(true));
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) finish(true); });
    return { cancel: () => finish(true) };
  }

  window.JP_ITINERARY_SORT = { bind };
})();
