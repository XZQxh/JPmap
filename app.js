    if (window.JP_WEATHER && window.JP_WEATHER_UI) {
      const weatherDialog = document.getElementById('weatherDialog');
      const weatherDate = document.getElementById('weatherDate');
      const weatherContent = document.getElementById('weatherContent');
      const dailyTab = document.getElementById('dailyWeatherTab');
      const fujiTab = document.getElementById('fujiWeatherTab');
      let weatherView = 'daily';
      weatherDate.innerHTML = DAYS.map(date => `<option value="${date}">${date.slice(0, 4)} · ${dateLabel(date, true)}</option>`).join('');
      weatherDate.value = DAYS.includes(selectedDay) ? selectedDay : DAYS[0];
      weatherPanel = window.JP_WEATHER_UI.createPanel({
        host: weatherContent, getDay: () => weatherDate.value, getPlaces: () => places, getDays: () => DAYS,
        getView: () => weatherView, isActive: () => weatherDialog.open
      });
      function selectWeatherView(view, focus = false) {
        weatherView = view;
        const fuji = view === 'fuji';
        for (const [tab, selected] of [[dailyTab, !fuji], [fujiTab, fuji]]) {
          tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1;
        }
        document.getElementById('weatherDateField').hidden = fuji;
        weatherContent.setAttribute('aria-labelledby', fuji ? fujiTab.id : dailyTab.id);
        weatherPanel.render(); weatherContent.scrollTop = 0;
        if (focus) (fuji ? fujiTab : dailyTab).focus();
      }
      dailyTab.addEventListener('click', () => selectWeatherView('daily'));
      fujiTab.addEventListener('click', () => selectWeatherView('fuji'));
      for (const tab of [dailyTab, fujiTab]) tab.addEventListener('keydown', event => {
        const view = { ArrowLeft: weatherView === 'daily' ? 'fuji' : 'daily', ArrowRight: weatherView === 'daily' ? 'fuji' : 'daily', Home: 'daily', End: 'fuji' }[event.key];
        if (view) { event.preventDefault(); selectWeatherView(view, true); }
      });
      weatherDate.addEventListener('change', () => { weatherPanel.render(); weatherContent.scrollTop = 0; });
      document.getElementById('weatherBtn').addEventListener('click', () => {
        if (!DAYS.length) { showToast('请先设置行程日期'); return; }
        closeSearchMenus(); setMobileMapOptionsOpen(false);
        weatherDate.value = DAYS.includes(selectedDay) ? selectedDay : DAYS[0];
        weatherDialog.showModal(); selectWeatherView(weatherView, true);
      });
      document.getElementById('closeWeatherBtn').addEventListener('click', () => weatherDialog.close());
      setInterval(() => { if (!document.hidden && weatherDialog.open) weatherPanel.render({ refresh: true }); }, window.JP_WEATHER.TTL);
      document.addEventListener('visibilitychange', () => { if (!document.hidden && weatherDialog.open) weatherPanel.render(); });
    }
    const itinerarySort = window.JP_ITINERARY_SORT.bind(document.getElementById('dayContent'), {
      onReorder: reorderPlaces,
      onAnnounce: message => { document.getElementById('sortStatus').textContent = message; }
    });
    setupFormOptions(); renderAll();
    window.JP_CLOUD_SYNC?.mount({
      getSnapshot: () => ({ places, flights: flightState, works: followedWorks, trip, accommodationRevision: ACCOMMODATION_REVISION }),
      applySnapshot: (snapshot, context = {}) => {
        const editors = ['placeDialog', 'flightDialog', 'flightEditorDialog', 'tripSettingsDialog'].map(id => document.getElementById(id));
        if (context.switchingAccount) {
          flightWorkspaceGeneration++; editingFlightId = null; flightEditorGeneration = null;
          editors.forEach(editor => { if (editor.open) editor.close(); });
          document.getElementById('flightEditorForm').reset();
          document.getElementById('flightDetailContent').replaceChildren();
        }
        else if (editors.some(editor => editor.open)) throw new Error('请先完成当前编辑，再同步行程');
        const tripJson = JSON.stringify({ places: snapshot.places, flights: snapshot.flights, trip: window.JP_TRIP_DATA.infer({ ...snapshot, flights: updateSavedFlights(snapshot.flights) }), accommodationRevision: snapshot.accommodationRevision || ACCOMMODATION_REVISION });
        const works = JSON.stringify(snapshot.works);
        const oldTrip = localStorage.getItem(STORE_KEY), oldWorks = localStorage.getItem(WORKS_KEY);
        try { localStorage.setItem(STORE_KEY, tripJson); localStorage.setItem(WORKS_KEY, works); }
        catch (error) {
          if (oldTrip === null) localStorage.removeItem(STORE_KEY); else localStorage.setItem(STORE_KEY, oldTrip);
          if (oldWorks === null) localStorage.removeItem(WORKS_KEY); else localStorage.setItem(WORKS_KEY, oldWorks);
          throw error;
        }
        places = snapshot.places; flightState = snapshot.flights; followedWorks = snapshot.works;
        trip = window.JP_TRIP_DATA.infer({ ...snapshot, flights: updateSavedFlights(flightState) }); DAYS = window.JP_TRIP_DATA.days(trip);
        selectedDay = DAYS.includes(selectedDay) ? selectedDay : (DAYS[0] || 'unscheduled');
        setupFormOptions(); refreshTripDates();
        if (pilgrimView.active) closePilgrims();
        renderAll();
      }
    });
    refreshTripDates();
    if (document.getElementById('workspaceWarning')?.hidden !== false) document.querySelector('main.app').inert = false;
    setMobileSheetState('collapsed');
    setTimeout(() => map?.resize(), 100);
    window.addEventListener('resize', () => { finishSheetDrag(null, true); map?.resize(); });
