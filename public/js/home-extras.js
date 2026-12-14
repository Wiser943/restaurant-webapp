// Extra sections on the home page, above the full menu:
//   - kitchen notice (closed / paused / busy)
//   - meal of the day
//   - "Order again" (logged-in customers with past orders)
//   - "Popular now" (best sellers of the last 30 days)
// Everything here is optional: if a request fails, that section is skipped
// and the rest of the home page works as normal.

(function () {
  const mount = document.getElementById('home-extras');
  if (!mount) return;

  const esc = (s) => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };

  function thumb(item) {
    const img = item.images && item.images[0];
    return img
      ? `<img src="${esc(img)}" alt="" loading="lazy" />`
      : `<span class="h-card-fallback">${esc((item.name || '?').charAt(0))}</span>`;
  }

  function miniRow(title, items, icon) {
    if (!items.length) return '';
    return `
      <section class="h-section">
        <div class="section-row" style="padding-left:0;"><h2 class="display">${icon ? `<i class="${icon}" style="color:var(--orange); font-size:0.8em;"></i> ` : ''}${title}</h2></div>
        <div class="h-row">
          ${items.map((i) => `
            <a class="h-card ${i.isAvailable === false ? 'unavailable' : ''}" href="item.html?id=${i._id}">
              <span class="h-card-img">${thumb(i)}</span>
              <span class="h-card-name">${esc(i.name)}</span>
              <span class="h-card-price">${currency(i.currentPrice)}</span>
            </a>`).join('')}
        </div>
      </section>`;
  }

  async function build() {
    const [site, popularRes, ordersRes, soonRes] = await Promise.all([
      getSiteStatus(),
      api.get('/menu/popular').catch(() => null),
      api.get('/orders').catch(() => null), // 401 for guests: just no "order again"
      api.get('/menu/coming-soon').catch(() => null),
    ]);

    let html = '';

    // --- kitchen notice ---
    if (site) {
      if (!site.status.open) {
        html += `<div class="container"><div class="notice notice-closed"><i class="fa-solid fa-door-closed"></i><div>
          <strong>${site.status.paused ? "We're not taking orders right now" : "We're closed right now"}</strong>
          <span>${esc(site.status.message || '')}${site.status.paused ? '' : ' You can browse and schedule an order for later.'}</span></div></div></div>`;
      } else if (site.busy) {
        html += `<div class="container"><div class="notice notice-busy"><i class="fa-solid fa-fire-burner"></i><div>
          <strong>We're extra busy</strong><span>${esc(site.busy.message)}</span></div></div></div>`;
      }

      // --- meal of the day ---
      const m = site.mealOfTheDay;
      if (m && m.item) {
        const it = m.item;
        html += `
          <div class="container"><a class="motd" href="item.html?id=${it._id}">
            <span class="motd-img">${thumb(it)}</span>
            <span class="motd-body">
              <span class="motd-tag"><i class="fa-solid fa-star"></i> Meal of the day</span>
              <span class="motd-name">${esc(it.name)}</span>
              <span class="motd-sub">${esc(m.tagline || it.category || '')}</span>
              <span class="motd-price">${currency(it.currentPrice)}<span class="motd-cta">Order now <i class="fa-solid fa-arrow-right"></i></span></span>
            </span>
          </a></div>`;
      }
    }

    // --- order again ---
    const wrapAgain = [];
    if (ordersRes && ordersRes.orders && ordersRes.orders.length) {
      // wait for the main menu so we only offer dishes that exist and can be ordered today
      for (let i = 0; i < 50 && (typeof allItems === 'undefined' || !allItems.length); i++) await new Promise((r) => setTimeout(r, 100));
      const byId = new Map((typeof allItems !== 'undefined' ? allItems : []).map((i) => [String(i._id), i]));
      const seen = new Set();
      for (const o of ordersRes.orders.filter((o) => o.orderStatus !== 'cancelled').slice(0, 6)) {
        for (const line of o.items) {
          const id = String(line.menuItem);
          if (seen.has(id) || !byId.has(id) || !byId.get(id).isAvailable) continue;
          seen.add(id);
          wrapAgain.push(byId.get(id));
        }
      }
    }
    html += `<div class="container">${miniRow('Order again', wrapAgain.slice(0, 8), 'fa-solid fa-rotate-right')}</div>`;

    // --- popular now ---
    const popular = (popularRes && popularRes.items) || [];
    html += `<div class="container">${miniRow('Popular now', popular, 'fa-solid fa-fire')}</div>`;

    // Coming-soon dishes get their own container so they can refresh by themselves.
    html += '<div class="container" id="soon-wrap"></div>';

    mount.innerHTML = html;
    renderSoon(soonRes && soonRes.items);
  }

  function soonCard(i) {
    return `
      <a class="h-card soon-card" href="item.html?id=${i._id}">
        <span class="h-card-img">${thumb(i)}<span class="soon-ribbon"><i class="fa-regular fa-clock"></i> Soon</span></span>
        <span class="h-card-name">${esc(i.name)}</span>
        <span class="soon-when">${esc(expectedLabel(i.expectedDate))}</span>
        ${i.teaser ? `<span class="soon-teaser">${esc(i.teaser)}</span>` : ''}
      </a>`;
  }

  function renderSoon(items) {
    const wrap = document.getElementById('soon-wrap');
    if (!wrap) return;
    wrap.innerHTML = items && items.length ? `
      <section class="h-section">
        <div class="section-row" style="padding-left:0;"><h2 class="display"><i class="fa-solid fa-hourglass-half" style="color:var(--orange); font-size:0.8em;"></i> Coming soon</h2></div>
        <div class="h-row">${items.map(soonCard).join('')}</div>
      </section>` : '';
  }

  async function refreshSoon() {
    const res = await api.get('/menu/coming-soon').catch(() => null);
    if (res) renderSoon(res.items);
  }

  build().catch(() => { /* extras are optional */ });

  // Keep the row fresh when the admin adds or launches a dish.
  let soonTimer = null;
  const soonSoon = () => { clearTimeout(soonTimer); soonTimer = setTimeout(refreshSoon, 400); };
  const sock = getSocket();
  ['menu:created', 'menu:updated', 'menu:deleted'].forEach((ev) => sock.on(ev, soonSoon));
  pollWhileVisible(refreshSoon, 60000);
})();
