// Full-screen "pin your delivery spot" sheet, shared by the Addresses page.
// A draggable pin on an OpenStreetMap map, an address search box, and a
// "use my current location" button that only asks for permission when
// tapped. Resolves with { lat, lng, label } or null if cancelled.
//
//   const spot = await LocationPicker.open({ lat, lng });
//
// Needs Leaflet (css + js) and /js/geo.js on the page.

const LocationPicker = {
  // Lagos, used only to centre the map when we know nothing else.
  FALLBACK: { lat: 6.5244, lng: 3.3792, zoom: 12 },

  open(start = {}) {
    return new Promise((resolve) => {
      const hasStart = Number.isFinite(start.lat) && Number.isFinite(start.lng);
      const centre = hasStart ? { lat: start.lat, lng: start.lng, zoom: 17 } : this.FALLBACK;
      let pin = hasStart ? { lat: start.lat, lng: start.lng } : null;
      let label = start.label || '';

      const root = document.createElement('div');
      root.className = 'loc-picker';
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', 'Pin your delivery location');
      root.innerHTML = `
        <div class="loc-picker-head">
          <button type="button" class="modal-close-btn" id="lp-close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
          <h2 class="display">Pin your delivery spot</h2>
        </div>
        <div class="loc-picker-search">
          <i class="fa-solid fa-magnifying-glass"></i>
          <input type="search" id="lp-search" placeholder="Search a street, estate or landmark" autocomplete="off" />
        </div>
        <ul class="loc-picker-results" id="lp-results" hidden></ul>
        <div class="loc-picker-map" id="lp-map"></div>
        <div class="loc-picker-foot">
          <button type="button" class="btn btn-ghost btn-sm" id="lp-locate"><i class="fa-solid fa-location-crosshairs"></i> Use my current location</button>
          <p class="helper-text" id="lp-status">Drag the map until the pin sits on your door or gate.</p>
          <button type="button" class="btn btn-primary btn-block" id="lp-confirm" disabled>Confirm this spot</button>
        </div>
      `;
      document.body.appendChild(root);
      document.body.classList.add('no-scroll');

      const $ = (id) => root.querySelector(id);
      const statusEl = $('#lp-status');
      const confirmBtn = $('#lp-confirm');
      const setStatus = (msg, isError) => {
        statusEl.textContent = msg;
        statusEl.classList.toggle('error-text', Boolean(isError));
      };

      if (!window.L) {
        setStatus('The map could not load. Check your connection and try again.', true);
      }

      let map = null;
      if (window.L) {
        map = L.map('lp-map', { zoomControl: false }).setView([centre.lat, centre.lng], centre.zoom);
        L.control.zoom({ position: 'bottomright' }).addTo(map);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }).addTo(map);
        // The pin is a fixed overlay at the map's centre; the *map* moves.
        // That is far easier to place accurately with a thumb than dragging
        // a tiny marker.
        const centrePin = document.createElement('div');
        centrePin.className = 'loc-picker-pin';
        centrePin.innerHTML = '<i class="fa-solid fa-location-dot"></i>';
        $('#lp-map').appendChild(centrePin);
        setTimeout(() => map.invalidateSize(), 60);

        let settleTimer = null;
        map.on('moveend', () => {
          const c = map.getCenter();
          pin = { lat: c.lat, lng: c.lng };
          confirmBtn.disabled = false;
          clearTimeout(settleTimer);
          settleTimer = setTimeout(() => describePin(), 450);
        });
        if (hasStart) confirmBtn.disabled = false;
      }

      let describeSeq = 0;
      async function describePin() {
        if (!pin) return;
        const mine = ++describeSeq;
        setStatus('Looking up this spot…');
        try {
          const name = await Geo.reverse(pin.lat.toFixed(5), pin.lng.toFixed(5));
          if (mine !== describeSeq) return;
          label = name || '';
          setStatus(label || 'Pin set. You can add street details after confirming.');
        } catch (e) {
          if (mine !== describeSeq) return;
          label = '';
          setStatus('Pin set. We could not look up its address, so please type it in.');
        }
      }

      // --- current location (only on tap) ---
      $('#lp-locate').addEventListener('click', async () => {
        if (!map) return;
        setStatus('Finding you…');
        try {
          const loc = await Geo.getCustomerLocation();
          map.setView([loc.lat, loc.lng], 18);
        } catch (err) {
          setStatus(`${err.message} You can search or move the map instead.`, true);
        }
      });

      // --- address search ---
      const resultsEl = $('#lp-results');
      let searchTimer = null;
      $('#lp-search').addEventListener('input', (e) => {
        const q = e.target.value.trim();
        clearTimeout(searchTimer);
        if (q.length < 3) { resultsEl.hidden = true; return; }
        searchTimer = setTimeout(async () => {
          try {
            const hits = await Geo.search(q);
            if (!hits.length) {
              resultsEl.innerHTML = '<li class="loc-picker-empty">No matches. Try a nearby landmark, or move the map.</li>';
            } else {
              resultsEl.innerHTML = hits.map((h, i) => `<li><button type="button" data-i="${i}">${h.label.replace(/</g, '&lt;')}</button></li>`).join('');
              resultsEl.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
                const h = hits[Number(b.dataset.i)];
                resultsEl.hidden = true;
                if (map) map.setView([h.lat, h.lng], 17);
              }));
            }
            resultsEl.hidden = false;
          } catch (err) {
            resultsEl.innerHTML = `<li class="loc-picker-empty">${err.message}</li>`;
            resultsEl.hidden = false;
          }
        }, 500);
      });

      function finish(value) {
        document.removeEventListener('keydown', onKey);
        document.body.classList.remove('no-scroll');
        if (map) map.remove();
        root.remove();
        resolve(value);
      }
      function onKey(e) { if (e.key === 'Escape') finish(null); }
      document.addEventListener('keydown', onKey);

      $('#lp-close').addEventListener('click', () => finish(null));
      confirmBtn.addEventListener('click', () => {
        if (!pin) return;
        finish({ lat: Number(pin.lat.toFixed(6)), lng: Number(pin.lng.toFixed(6)), label });
      });

      if (hasStart && !label) describePin();
    });
  },
};
