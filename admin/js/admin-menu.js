// Logic for the admin "manage menu items" page

let items = [];
let editingId = null;
let formExtras = []; // [{ name, price }] while the form is open

async function loadMenu() {
  const admin = await requireAdmin();
  if (!admin) return;

  document.getElementById('new-item-btn').addEventListener('click', () => openForm(null));
  await fetchAndRender();
}

async function fetchAndRender() {
  const data = await api.get('/menu?includeComingSoon=true');
  items = data.items;
  renderList();
}

function renderList() {
  const list = document.getElementById('menu-list');
  if (!items.length) {
    list.innerHTML = `<p class="helper-text">No menu items yet. Add your first one above.</p>`;
    return;
  }

  // Announced-but-not-launched dishes first, so they are easy to find.
  const ordered = [...items].sort((a, b) => Number(Boolean(b.comingSoon)) - Number(Boolean(a.comingSoon)));

  list.innerHTML = ordered.map((item) => `
    <div class="card" style="padding:14px 16px; margin-bottom:10px; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
      <div>
        <p style="margin:0 0 4px; font-weight:600;">${item.name} <span class="helper-text">(${item.category})</span> ${item.comingSoon ? `<span class="badge badge-pending"><i class="fa-regular fa-clock"></i> Coming soon${item.expectedDate ? ` · ${new Date(item.expectedDate).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}` : ''}</span>` : ''} ${item.isSpecial ? `<span style="color:var(--orange-soft); font-size:12px;"><i class="fa-solid fa-star"></i> Special</span>` : ''}</p>
        <p style="margin:0; font-family:var(--font-mono); color:var(--orange-soft);">${item.currentPrice > 0 ? currency(item.currentPrice) : '<span class="helper-text">No price yet</span>'}</p>
        ${item.comingSoon && item.teaser ? `<p class="helper-text" style="margin:4px 0 0;">“${item.teaser}”</p>` : ''}
        ${item.extras?.length ? `<p class="helper-text" style="margin:4px 0 0;"><i class="fa-solid fa-plus"></i> ${item.extras.map((e) => `${e.name} (${currency(e.price)})`).join(', ')}</p>` : ''}
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        ${item.comingSoon
          ? `<button class="btn btn-primary btn-sm launch-btn" data-id="${item._id}"><i class="fa-solid fa-rocket"></i> Launch now</button>`
          : `<label style="display:flex; align-items:center; gap:6px; font-size:12px; color:var(--ink-muted);">
          <input type="checkbox" class="avail-toggle" data-id="${item._id}" ${item.isAvailable ? 'checked' : ''} />
          Ready to order
        </label>`}
        <button class="btn btn-ghost btn-sm edit-btn" data-id="${item._id}"><i class="fa-solid fa-pen"></i> Edit</button>
        <button class="btn btn-danger btn-sm delete-btn" data-id="${item._id}"><i class="fa-solid fa-trash"></i> Delete</button>
      </div>
    </div>
  `).join('');

  list.querySelectorAll('.avail-toggle').forEach((box) => {
    box.addEventListener('change', async () => {
      await api.patch(`/menu/${box.dataset.id}/availability`, { isAvailable: box.checked });
    });
  });
  list.querySelectorAll('.launch-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const item = items.find((i) => i._id === btn.dataset.id);
      if (!(item.currentPrice > 0)) {
        UI.toast('Add a price first: tap Edit, then fill in Price.', { type: 'danger' });
        return;
      }
      const ok = await UI.confirm(`${item.name} will move onto the menu and customers can order it straight away.`, { title: 'Launch this dish?', confirmText: 'Launch' });
      if (!ok) return;
      const notify = await UI.confirm('Send a notification to customers who have promotions turned on?', { title: 'Tell customers?', confirmText: 'Yes, notify them', cancelText: 'No, just launch' });
      btn.disabled = true;
      try {
        await api.patch(`/menu/${item._id}/launch`, { notify });
        UI.toast(`${item.name} is now on the menu`, { type: 'success' });
        fetchAndRender();
      } catch (err) {
        UI.toast(err.message, { type: 'danger' });
        btn.disabled = false;
      }
    });
  });
  list.querySelectorAll('.edit-btn').forEach((btn) => {
    btn.addEventListener('click', () => openForm(items.find((i) => i._id === btn.dataset.id)));
  });
  list.querySelectorAll('.delete-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await UI.confirm('This removes the item from the menu for good.', { title: 'Delete this item?', confirmText: 'Delete', danger: true });
      if (!ok) return;
      await api.del(`/menu/${btn.dataset.id}`);
      UI.toast('Item deleted', { type: 'success' });
      fetchAndRender();
    });
  });
}

function renderExtrasEditor() {
  const wrap = document.getElementById('extras-editor');
  wrap.innerHTML = `
    <label style="display:block; margin-bottom:8px;">Extras / add-ons (optional)</label>
    ${formExtras.map((ex, idx) => `
      <div style="display:flex; gap:8px; margin-bottom:8px;">
        <input class="extra-name-input" data-idx="${idx}" placeholder="e.g. Kpomo" value="${ex.name}" style="flex:2;" />
        <input class="extra-price-input" data-idx="${idx}" type="number" placeholder="Price" value="${ex.price}" style="flex:1;" />
        <button type="button" class="btn btn-ghost btn-icon remove-extra" data-idx="${idx}" aria-label="Remove"><i class="fa-solid fa-xmark"></i></button>
      </div>`).join('')}
    <button type="button" class="btn btn-ghost btn-sm" id="add-extra-row"><i class="fa-solid fa-plus"></i> Add an extra</button>
  `;

  wrap.querySelectorAll('.extra-name-input').forEach((inp) => {
    inp.addEventListener('input', () => { formExtras[inp.dataset.idx].name = inp.value; });
  });
  wrap.querySelectorAll('.extra-price-input').forEach((inp) => {
    inp.addEventListener('input', () => { formExtras[inp.dataset.idx].price = Number(inp.value) || 0; });
  });
  wrap.querySelectorAll('.remove-extra').forEach((btn) => {
    btn.addEventListener('click', () => { formExtras.splice(Number(btn.dataset.idx), 1); renderExtrasEditor(); });
  });
  document.getElementById('add-extra-row').addEventListener('click', () => {
    formExtras.push({ name: '', price: 0 });
    renderExtrasEditor();
  });
}

function openForm(item) {
  editingId = item?._id || null;
  formExtras = (item?.extras || []).map((e) => ({ name: e.name, price: e.price }));
  const wrap = document.getElementById('item-form-wrap');

  wrap.innerHTML = `
    <div class="card" style="padding:20px; margin-bottom:20px;">
      <p class="eyebrow" style="margin-bottom:10px;">${item ? 'Edit item' : 'New item'}</p>
      <div class="field"><label>Name</label><input id="f-name" value="${item?.name || ''}" /></div>
      <div class="field"><label>Category</label><input id="f-category" value="${item?.category || ''}" placeholder="e.g. Grill, Drinks, Rice" /></div>
      <div class="field">
        <label>Description</label>
        <textarea id="f-desc" rows="4" placeholder="Leave a blank line between paragraphs so it reads well on the item page — it won't all run together as one block of text.">${item?.description || ''}</textarea>
      </div>
      <div class="field"><label>Price (₦) <span class="helper-text" id="price-hint"></span></label><input id="f-price" type="number" value="${item?.currentPrice || ''}" /></div>
      <div class="field">
        <label>Image URLs (optional — separate with a comma or a new line. First one is the main photo, shown in a swipeable gallery if there's more than one.)</label>
        <textarea id="f-images" rows="2" placeholder="https://img1.jpg, https://img2.jpg">${(item?.images || []).join('\n')}</textarea>
        <div id="images-preview" style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;"></div>
      </div>
      <div class="soon-box">
        <label><input type="checkbox" id="f-soon" ${item?.comingSoon ? 'checked' : ''} /> <i class="fa-regular fa-clock" style="color:var(--orange-soft);"></i> <strong>Coming soon</strong> — show it to customers as an upcoming dish (they can't order it yet)</label>
        <div id="soon-fields" style="display:${item?.comingSoon ? 'block' : 'none'}; margin-top:12px;">
          <div class="field"><label>Teaser line (optional)</label><input id="f-teaser" maxlength="120" value="${(item?.teaser || '').replace(/"/g, '&quot;')}" placeholder="e.g. Smoky, slow-cooked, arriving this weekend" /></div>
          <div class="field"><label>Expected date (optional)</label><input id="f-expected" type="date" value="${item?.expectedDate ? new Date(item.expectedDate).toISOString().slice(0, 10) : ''}" /></div>
          <p class="helper-text" style="margin:0;">When it's ready, tap <strong>Launch now</strong> on the item to put it on the menu.</p>
        </div>
      </div>
      <div class="field">
        <label><input type="checkbox" id="f-always" ${item?.isAlwaysOnMenu !== false ? 'checked' : ''} /> Always on the menu</label>
      </div>
      <div class="field">
        <label>
          <input type="checkbox" id="f-special" ${item?.isSpecial ? 'checked' : ''} />
          <i class="fa-solid fa-star" style="color:var(--orange-soft);"></i> Mark as Chef's Special (shows in the popup on the customer dashboard)
        </label>
      </div>
      <div class="ticket-tear"></div>
      <div class="field" id="extras-editor"></div>
      <div style="display:flex; gap:10px;">
        <button class="btn btn-primary" id="save-btn">Save</button>
        <button class="btn btn-ghost" id="cancel-btn">Cancel</button>
      </div>
      <p class="error-text" id="form-error" style="display:none;"></p>
    </div>
  `;

  renderExtrasEditor();
  renderImagesPreview();
  const syncSoon = () => {
    const on = document.getElementById('f-soon').checked;
    document.getElementById('soon-fields').style.display = on ? 'block' : 'none';
    document.getElementById('price-hint').textContent = on ? '(optional until you launch it)' : '';
  };
  document.getElementById('f-soon').addEventListener('change', syncSoon);
  syncSoon();
  document.getElementById('f-images').addEventListener('input', renderImagesPreview);
  document.getElementById('cancel-btn').addEventListener('click', () => { wrap.innerHTML = ''; });
  document.getElementById('save-btn').addEventListener('click', saveItem);
}

function parseImagesField() {
  return document.getElementById('f-images').value
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function renderImagesPreview() {
  const urls = parseImagesField();
  const preview = document.getElementById('images-preview');
  if (!urls.length) { preview.innerHTML = ''; return; }
  preview.innerHTML = urls.map((src, i) => `
    <div style="position:relative;">
      <img src="${src}" style="width:64px; height:64px; object-fit:cover; border-radius:10px; border:1px solid var(--glass-border);" onerror="this.style.opacity=0.25;" />
      ${i === 0 ? `<span style="position:absolute; bottom:-6px; left:0; right:0; text-align:center; font-size:9px; color:var(--orange-soft); font-family:var(--font-mono);">MAIN</span>` : ''}
    </div>
  `).join('');
}

async function saveItem() {
  const errorEl = document.getElementById('form-error');
  errorEl.style.display = 'none';

  const cleanExtras = formExtras
    .map((e) => ({ name: e.name.trim(), price: Number(e.price) || 0 }))
    .filter((e) => e.name);

  const payload = {
    name: document.getElementById('f-name').value,
    category: document.getElementById('f-category').value,
    description: document.getElementById('f-desc').value,
    currentPrice: Number(document.getElementById('f-price').value),
    images: parseImagesField(),
    isAlwaysOnMenu: document.getElementById('f-always').checked,
    isSpecial: document.getElementById('f-special').checked,
    comingSoon: document.getElementById('f-soon').checked,
    teaser: document.getElementById('f-teaser').value.trim(),
    expectedDate: document.getElementById('f-expected').value || null,
    extras: cleanExtras,
  };

  try {
    if (editingId) {
      await api.put(`/menu/${editingId}`, payload);
    } else {
      payload.isAvailable = !payload.comingSoon;
      await api.post('/menu', payload);
    }
    document.getElementById('item-form-wrap').innerHTML = '';
    UI.toast('Menu item saved', { type: 'success' });
    fetchAndRender();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = 'block';
  }
}

loadMenu();
