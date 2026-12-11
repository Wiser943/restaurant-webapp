// About / Find us page: contact details + a map of the kitchen.

function escAbout(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

function contactRow(icon, label, value, href) {
  const inner = `
    <span class="info-row-icon"><i class="${icon}"></i></span>
    <span class="info-row-text"><small>${label}</small><span>${escAbout(value)}</span></span>`;
  return href
    ? `<a class="info-row" href="${href}">${inner}</a>`
    : `<div class="info-row">${inner}</div>`;
}

async function loadContact() {
  const card = document.getElementById('contact-card');
  try {
    const { contactInfo: c } = await api.get('/contact-info');
    const rows = [];
    if (c.address) rows.push(contactRow('fa-solid fa-location-dot', 'Kitchen', c.address));
    if (c.hours) rows.push(contactRow('fa-solid fa-clock', 'Opening hours', c.hours));
    if (c.phone) rows.push(contactRow('fa-solid fa-phone', 'Call us', c.phone, `tel:${c.phone.replace(/[^\d+]/g, '')}`));
    if (c.whatsapp) rows.push(contactRow('fa-brands fa-whatsapp', 'WhatsApp', c.whatsapp, `https://wa.me/${c.whatsapp.replace(/\D/g, '')}`));
    if (c.email) rows.push(contactRow('fa-solid fa-envelope', 'Email', c.email, `mailto:${c.email}`));
    card.innerHTML = rows.length ? rows.join('') : '<p class="helper-text" style="padding:14px 16px; margin:0;">Contact details are coming soon. For now, use support chat.</p>';
  } catch (err) {
    card.innerHTML = '<p class="helper-text" style="padding:14px 16px; margin:0;">Contact details are coming soon. For now, use support chat.</p>';
  }
}

async function loadMap() {
  const mapEl = document.getElementById('about-map');
  try {
    const info = await api.get('/delivery/info');
    if (!window.L) return;
    const { latitude, longitude } = info.restaurant;
    mapEl.hidden = false;
    const map = L.map(mapEl, { scrollWheelZoom: false, zoomControl: false, attributionControl: true })
      .setView([latitude, longitude], 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    L.circle([latitude, longitude], {
      radius: info.nearRadiusKm * 1000, color: '#ff8a3d', weight: 2, fillColor: '#ff8a3d', fillOpacity: 0.12,
    }).addTo(map);
    L.marker([latitude, longitude]).addTo(map);
    map.fitBounds(L.latLng(latitude, longitude).toBounds(info.nearRadiusKm * 2400));
    const note = document.createElement('p');
    note.className = 'helper-text';
    note.style.margin = '-8px 0 18px';
    note.innerHTML = `<i class="fa-solid fa-motorcycle"></i> Free delivery inside the shaded area (${info.nearRadiusKm} km). Beyond it, you pay the rider fare shown at checkout.`;
    mapEl.insertAdjacentElement('afterend', note);
    setTimeout(() => map.invalidateSize(), 100);
  } catch (err) { /* the map is a bonus; the page works without it */ }
}

loadContact();
loadMap();
