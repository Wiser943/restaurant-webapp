// Logic for the "My Addresses" page: add / edit / delete saved delivery
// addresses (max 2). Every address is pinned on a map; the pin (lat/lng) is
// what delivery distance and fee are worked out from, and the text is what
// the rider reads. Pinning can be done by searching, moving the map, or
// tapping "use my current location" (permission is only asked on that tap).

const MAX_ADDRESSES = 2;
const MIN_ADDRESS_WORDS = 4;

let addresses = [];
const nextParam = new URLSearchParams(window.location.search).get('next');
const editParam = new URLSearchParams(window.location.search).get('edit');
let formPin = null; // { lat, lng } for the form currently open

async function loadAddresses() {
  try {
    await api.get('/auth/me');
  } catch (e) {
    window.location.href = `login.html?next=addresses.html${nextParam ? `%3Fnext%3D${encodeURIComponent(nextParam)}` : ''}`;
    return;
  }
  try {
    const data = await api.get('/auth/addresses');
    addresses = data.addresses || [];
  } catch (e) { addresses = []; }
  render();
  if (editParam) {
    const target = addresses.find((a) => a._id === editParam);
    if (target) openForm(target);
  }
}

function wordCount(str) {
  return (str || '').trim().length ? str.trim().split(/\s+/).filter(Boolean).length : 0;
}

function render() {
  const container = document.getElementById('addresses-content');
  const canAddMore = addresses.length < MAX_ADDRESSES;

  container.innerHTML = `
    ${nextParam ? `<p class="helper-text" style="margin-bottom:14px;"><i class="fa-solid fa-circle-info"></i> Pick or add an address below, then head back to finish checking out.</p>` : ''}

    <div id="address-list">
      ${addresses.length ? addresses.map((a) => `
        <div class="card address-card" style="padding:16px; margin-bottom:12px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:10px;">
            <div style="min-width:0;">
              <p style="margin:0 0 4px; font-weight:700; display:flex; align-items:center; gap:8px;">
                <i class="fa-solid ${a.label === 'Work' ? 'fa-briefcase' : a.label === 'Other' ? 'fa-location-dot' : 'fa-house'}"></i>
                ${escapeHtml(a.label || 'Home')}
                ${a.isDefault ? '<span class="badge badge-approved" style="font-size:10px;">Default</span>' : ''}
              </p>
              <p class="helper-text" style="margin:0; word-break:break-word;">${escapeHtml(a.address)}</p>
              ${a.note ? `<p class="helper-text" style="margin:4px 0 0;"><i class="fa-regular fa-message"></i> ${escapeHtml(a.note)}</p>` : ''}
              ${hasPin(a)
                ? '<p class="pin-status pinned"><i class="fa-solid fa-circle-check"></i> Pinned on map</p>'
                : '<p class="pin-status unpinned"><i class="fa-solid fa-triangle-exclamation"></i> Not pinned yet. Edit it to pin the spot so we can price delivery.</p>'}
            </div>
            <div style="display:flex; gap:8px; flex:0 0 auto;">
              <button class="btn btn-ghost btn-sm edit-addr-btn" data-id="${a._id}" aria-label="Edit"><i class="fa-solid fa-pen"></i></button>
              <button class="btn btn-ghost btn-sm delete-addr-btn" data-id="${a._id}" aria-label="Delete"><i class="fa-solid fa-trash"></i></button>
            </div>
          </div>
          ${!a.isDefault ? `<button class="btn btn-ghost btn-sm set-default-btn" data-id="${a._id}" style="margin-top:10px;"><i class="fa-regular fa-star"></i> Set as default</button>` : ''}
        </div>
      `).join('') : `<div class="empty-state"><p class="helper-text">No saved addresses yet. Add one below.</p></div>`}
    </div>

    ${canAddMore
      ? `<button class="btn btn-primary btn-block" id="add-addr-btn"><i class="fa-solid fa-plus"></i> Add address</button>`
      : `<p class="helper-text" style="text-align:center;">You've saved the maximum of ${MAX_ADDRESSES} addresses. Delete one to add another.</p>`}

    <div id="address-form-wrap"></div>
  `;

  document.querySelectorAll('.edit-addr-btn').forEach((btn) => {
    btn.addEventListener('click', () => openForm(addresses.find((a) => a._id === btn.dataset.id)));
  });
  document.querySelectorAll('.delete-addr-btn').forEach((btn) => {
    btn.addEventListener('click', () => deleteAddress(btn.dataset.id));
  });
  document.querySelectorAll('.set-default-btn').forEach((btn) => {
    btn.addEventListener('click', () => saveAddress(btn.dataset.id, { isDefault: true }));
  });
  const addBtn = document.getElementById('add-addr-btn');
  if (addBtn) addBtn.addEventListener('click', () => openForm(null));
}

function openForm(existing) {
  const wrap = document.getElementById('address-form-wrap');
  const isEdit = Boolean(existing);

  wrap.innerHTML = `
    <div class="card" style="padding:18px; margin-top:16px;" id="address-form-card">
      <p class="eyebrow" style="margin-bottom:12px;">${isEdit ? 'Edit address' : 'New address'}</p>

      <div class="pin-box" id="pin-box">
        <div class="pin-box-text">
          <strong id="pin-title"></strong>
          <span class="helper-text" id="pin-sub"></span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="pin-btn"></button>
      </div>

      <div class="field">
        <label for="addr-label">Label</label>
        <select id="addr-label">
          <option value="Home" ${!isEdit || existing?.label === 'Home' ? 'selected' : ''}>Home</option>
          <option value="Work" ${existing?.label === 'Work' ? 'selected' : ''}>Work</option>
          <option value="Other" ${existing?.label === 'Other' ? 'selected' : ''}>Other</option>
        </select>
      </div>

      <div class="field">
        <label for="addr-text">Full address <span class="error-text" style="font-size:12px;">*required</span></label>
        <textarea id="addr-text" rows="3" placeholder="e.g. House 12, Block C, Off Marina Road, Calabar">${existing ? escapeHtml(existing.address) : ''}</textarea>
        <span class="helper-text">At least ${MIN_ADDRESS_WORDS} words — street/house, landmark, area, city — so the rider can find you.</span>
        <span class="error-text" id="addr-error" style="display:none;"></span>
      </div>

      <div class="field">
        <label for="addr-note">Note for the rider <span class="helper-text" style="font-size:12px;">(optional)</span></label>
        <input type="text" id="addr-note" maxlength="200" value="${existing ? escapeHtml(existing.note || '') : ''}" placeholder="e.g. Blue gate, call when you arrive" />
      </div>

      <label style="display:flex; align-items:center; gap:8px; margin-bottom:16px; font-size:14px;">
        <input type="checkbox" id="addr-default" ${existing?.isDefault ? 'checked' : ''} style="width:auto;" />
        Use as my default address
      </label>

      <div style="display:flex; gap:10px;">
        <button class="btn btn-primary" id="save-addr-btn" style="flex:1;">${isEdit ? 'Save changes' : 'Save address'}</button>
        <button class="btn btn-ghost" id="cancel-addr-btn">Cancel</button>
      </div>
    </div>
  `;

  formPin = hasPin(existing) ? { lat: existing.lat, lng: existing.lng } : null;
  refreshPinBox();
  document.getElementById('pin-btn').addEventListener('click', () => pinOnMap());
  if (!isEdit) pinOnMap(); // new address: start with the map, it does most of the typing for you
  document.getElementById('cancel-addr-btn').addEventListener('click', () => { wrap.innerHTML = ''; });
  document.getElementById('save-addr-btn').addEventListener('click', () => submitForm(existing?._id));

  document.getElementById('address-form-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function hasPin(a) {
  return Boolean(a) && Number.isFinite(a.lat) && Number.isFinite(a.lng);
}

function refreshPinBox() {
  const box = document.getElementById('pin-box');
  if (!box) return;
  box.classList.toggle('is-pinned', Boolean(formPin));
  document.getElementById('pin-title').innerHTML = formPin
    ? '<i class="fa-solid fa-circle-check"></i> Location pinned'
    : '<i class="fa-solid fa-location-dot"></i> Location not pinned';
  document.getElementById('pin-sub').textContent = formPin
    ? 'Delivery is priced from this spot.'
    : 'Pin the spot on the map so we can work out your delivery fee.';
  document.getElementById('pin-btn').textContent = formPin ? 'Move pin' : 'Pin on map';
}

async function pinOnMap() {
  const spot = await LocationPicker.open(formPin || {});
  if (!spot) return;
  formPin = { lat: spot.lat, lng: spot.lng };
  refreshPinBox();
  const textEl = document.getElementById('addr-text');
  // Fill the text from the map only if the customer hasn't typed their own.
  if (spot.label && wordCount(textEl.value) < MIN_ADDRESS_WORDS) {
    textEl.value = spot.label;
  }
  textEl.focus();
  const errorEl = document.getElementById('addr-error');
  if (errorEl) errorEl.style.display = 'none';
}

async function submitForm(existingId) {
  const btn = document.getElementById('save-addr-btn');
  const errorEl = document.getElementById('addr-error');
  const label = document.getElementById('addr-label').value;
  const address = document.getElementById('addr-text').value.trim();
  const isDefault = document.getElementById('addr-default').checked;
  const note = document.getElementById('addr-note').value.trim();

  if (wordCount(address) < MIN_ADDRESS_WORDS) {
    errorEl.textContent = `Please add a bit more detail — at least ${MIN_ADDRESS_WORDS} words. ${wordCount(address)}/${MIN_ADDRESS_WORDS} so far.`;
    errorEl.style.display = 'block';
    document.getElementById('addr-text').classList.add('input-invalid');
    return;
  }
  if (!formPin) {
    errorEl.textContent = 'Please pin this address on the map so we can work out delivery.';
    errorEl.style.display = 'block';
    return;
  }
  errorEl.style.display = 'none';

  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    await saveAddress(existingId, { label, address, isDefault, note, lat: formPin.lat, lng: formPin.lng });
    if (nextParam) { window.location.href = nextParam; return; }
    document.getElementById('address-form-wrap').innerHTML = '';
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = existingId ? 'Save changes' : 'Save address';
  }
}

async function saveAddress(id, payload) {
  try {
    const data = id
      ? await api.patch(`/auth/addresses/${id}`, payload)
      : await api.post('/auth/addresses', payload);
    addresses = data.addresses;
    UI.toast(id ? 'Address updated' : 'Address saved', { type: 'success' });
    render();
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
    throw err;
  }
}

async function deleteAddress(id) {
  const ok = await UI.confirm('Remove this saved address?', { title: 'Delete address', confirmText: 'Delete', danger: true });
  if (!ok) return;
  try {
    const data = await api.del(`/auth/addresses/${id}`);
    addresses = data.addresses;
    UI.toast('Address removed', { type: 'success' });
    render();
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
  }
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

loadAddresses();
