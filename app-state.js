    window.JP_APP_LINKS?.bind(document, window);
    let DAYS = [];
    const CATS = {
      stay: { label: '住宿', icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-bed-double"></use></svg>', color: '#557565', soft: '#e8f0eb' },
      food: { label: '餐饮', icon: '<img class="app-icon" src="assets/dining.svg" alt="" aria-hidden="true">', color: '#b56632', soft: '#fff0e5' },
      sight: { label: '景点', icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-mountain-snow"></use></svg>', color: '#d17b5e', soft: '#fbede7' },
      anime: { label: '圣地巡礼', icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-clapperboard"></use></svg>', color: '#7e69a5', soft: '#f0ecf7' },
      shop: { label: '购物', icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-shopping-bag"></use></svg>', color: '#c38a39', soft: '#f7f0df' },
      maimai: { label: 'maimai DX', icon: '<img class="maimai-icon" src="assets/maimai.ico" alt="" aria-hidden="true">', color: '#3e8ea0', soft: '#e5f2f3' },
      flight: { label: '机场', icon: '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="#icon-plane"></use></svg>', color: '#596b7b', soft: '#e9edf1' }
    };
    const STORE_KEY = 'jpmap-prototype-v1';
    let saved;
    try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (_) { saved = null; }
    let places = Array.isArray(saved?.places) ? saved.places : [];
    const ACCOMMODATION_REVISION = 3;
    let flightState = Array.isArray(saved?.flights) ? saved.flights : [];
    let trip = window.JP_TRIP_DATA.infer(saved ? { ...saved, flights: updateSavedFlights(flightState) } : null);
    DAYS = window.JP_TRIP_DATA.days(trip);
    let selectedDay = DAYS[0] || 'unscheduled';
    let weatherPanel = null;
    let activeFilter = 'all';
    let editorCoords = null;
    let editingId = null;
    let toastTimer;
    let flightWorkspaceGeneration = 0, flightEditorGeneration = null, editingFlightId = null;
    function saveState() { localStorage.setItem(STORE_KEY, JSON.stringify({ places, flights: flightState, trip, accommodationRevision: ACCOMMODATION_REVISION })); window.JP_SYNC_CHANGE?.(); }
    function escapeHtml(v = '') { return String(v).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
    function dateLabel(iso, weekday = false) {
      const d = new Date(iso + 'T12:00:00');
      return `${d.getMonth() + 1}/${d.getDate()}${weekday ? ' 周' + '日一二三四五六'[d.getDay()] : ''}`;
    }
    function itineraryDate(day = selectedDay) {
      return day === 'unscheduled' ? '未排期' : dateLabel(day, true);
    }
    function dayNumber(iso) { return String(DAYS.indexOf(iso) + 1).padStart(2, '0'); }
    function isPlaceOnDay(place, day) {
      if (!place.date) return false;
      return place.endDate ? place.date <= day && day <= place.endDate : place.date === day;
    }
    function getFlight(day) { return updateSavedFlights(flightState).find(f => f.date === day); }
    function getFlights(day) {
      return updateSavedFlights(flightState).filter(flight => day === 'unscheduled' ? !DAYS.includes(flight.date) : flight.date === day);
    }
    function showToast(message) {
      const el = document.getElementById('toast'); el.textContent = message; el.classList.add('show');
      clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
    }
