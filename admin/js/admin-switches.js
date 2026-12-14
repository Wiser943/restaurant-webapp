// Admin switches: automatic payment check, kitchen status (pause / busy /
// opening hours), meal of the day, and rewards. Rendered into
// #switches-root at the top of the Settings page.

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // show Monday first
let switchState = null;

function sw(id, label, checked, help) {
  return `
    <label class="switch-row" for="${id}">
      <span><strong>${label}</strong>${help ? `<span class="helper-text" style="display:block; margin-top:2px;">${help}</span>` : ''}</span>
      <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} style="width:auto; flex:0 0 auto;" />
    </label>`;
}

function savedFlash(id) {
  const el = document.getElementById(id);
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 2000);
}

async function saveSection(payload, flashId, errorId) {
  const err = document.getElementById(errorId);
  err.style.display = 'none';
  try {
    const data = await api.put('/admin/settings', payload);
    switchState = data;
    savedFlash(flashId);
    renderStatusPill();
    refreshBadges();
  } catch (e) {
    err.textContent = e.message;
    err.style.display = 'block';
  }
}

function refreshBadges() {
  if (!switchState || typeof Accordion === 'undefined') return;
  const s = switchState.settings;
  Accordion.badge('Automatic payment check', s.autoVerify.enabled ? 'On' : 'Off', s.autoVerify.enabled ? 'good' : '');
  Accordion.badge('Kitchen status', switchState.status.open ? 'Open' : 'Closed', switchState.status.open ? 'good' : 'warn');
  Accordion.badge('Meal of the day', s.mealOfTheDay.menuItem ? 'Set' : '', 'good');
}

function renderStatusPill() {
  const el = document.getElementById('kitchen-status-pill');
  if (!el || !switchState) return;
  const st = switchState.status;
  el.className = `badge ${st.open ? 'badge-approved' : 'badge-rejected'}`;
  el.innerHTML = st.open
    ? '<i class="fa-solid fa-door-open"></i> Taking orders now'
    : `<i class="fa-solid fa-door-closed"></i> Closed${st.message ? ` · ${st.message}` : ''}`;
}

async function loadSwitches() {
  const root = document.getElementById('switches-root');
  if (!root) return;
  let menuItems = [];
  try {
    const [settings, menu] = await Promise.all([api.get('/admin/settings'), api.get('/menu')]);
    switchState = settings;
    menuItems = menu.items || [];
  } catch (e) {
    root.innerHTML = `<p class="error-text">Could not load settings: ${e.message}</p>`;
    return;
  }
  const s = switchState.settings;
  const dayRows = DISPLAY_ORDER.map((i) => {
    const d = s.hours.days[i];
    return `
      <div class="hours-row" data-day="${i}">
        <span class="hours-day">${DAY_NAMES[i]}</span>
        <label class="hours-closed"><input type="checkbox" class="h-closed" ${d.closed ? 'checked' : ''} style="width:auto;" /> Closed</label>
        <div class="hours-times">
          <input type="time" class="h-open" value="${d.open}" ${d.closed ? 'disabled' : ''} />
          <span>to</span>
          <input type="time" class="h-close" value="${d.close}" ${d.closed ? 'disabled' : ''} />
        </div>
      </div>`;
  }).join('');

  root.innerHTML = `
    <style>
      .switch-row { display:flex; justify-content:space-between; align-items:center; gap:14px; padding:12px 0; border-bottom:1px solid var(--glass-border); cursor:pointer; }
      .switch-row:last-of-type { border-bottom:none; }
      .hours-row { display:grid; grid-template-columns: 1fr auto; grid-template-areas: 'day closed' 'times times'; gap:8px 12px; align-items:center; padding:10px 0; border-bottom:1px solid var(--glass-border); font-size:14px; }
      .hours-row:last-child { border-bottom:none; }
      .hours-day { grid-area: day; font-weight:600; }
      .hours-closed { grid-area: closed; display:flex; gap:6px; align-items:center; font-size:13px; }
      .hours-times { grid-area: times; display:grid; grid-template-columns: 1fr auto 1fr; gap:10px; align-items:center; }
      .hours-times input[type=time] { min-width:0; width:100%; }
      @media (min-width: 640px) {
        .hours-row { grid-template-columns: 110px auto 1fr; grid-template-areas: 'day closed times'; }
      }
    </style>

    <h1 class="display" style="margin-bottom:6px;">Automatic payment check</h1>
    <p class="helper-text" style="margin-bottom:16px;">When on, the AI reads the transfer screenshot a customer uploads. If the amount, account, time and reference all check out, the order is marked paid for you. Anything it is unsure about waits for you as normal.</p>
    <div class="card" style="padding:20px; margin-bottom:30px;">
      ${switchState.geminiConfigured ? '' : '<p class="error-text" style="margin:0 0 12px;"><i class="fa-solid fa-triangle-exclamation"></i> GEMINI_API_KEY is not set on the server, so this cannot run yet.</p>'}
      ${sw('av-enabled', 'Check payment screenshots automatically', s.autoVerify.enabled)}
      <div class="field" style="margin-top:12px;"><label>Only auto-approve orders up to (₦). Leave empty for no limit</label><input id="av-max" type="number" min="0" value="${s.autoVerify.maxAmount ?? ''}" placeholder="e.g. 15000" /></div>
      <div class="field"><label>Transfer must be no older than (minutes)</label><input id="av-age" type="number" min="5" max="240" value="${s.autoVerify.maxAgeMinutes}" /></div>
      <p class="helper-text" style="margin:0 0 12px;">A screenshot can be faked, so keep a limit on larger orders and glance at orders marked "Paid · checked by AI".</p>
      <button class="btn btn-primary" id="save-av-btn">Save</button>
      <p class="error-text" id="av-error" style="display:none;"></p>
      <p class="helper-text" id="av-saved" style="display:none; color: var(--sage);">Saved <i class="fa-solid fa-check"></i></p>
    </div>

    <h1 class="display" style="margin-bottom:6px;">Kitchen status</h1>
    <p class="helper-text" style="margin-bottom:12px;">Right now: <span id="kitchen-status-pill"></span></p>
    <div class="card" style="padding:20px; margin-bottom:30px;">
      ${sw('k-paused', 'Pause all orders', s.ordersPaused, 'A quick "we are closed" switch that overrides opening hours.')}
      <div class="field" style="margin-top:8px;"><label>Message shown while paused</label><input id="k-paused-msg" maxlength="160" value="${(s.pausedMessage || '').replace(/"/g, '&quot;')}" /></div>
      ${sw('k-busy', 'Busy mode', s.busy.enabled, 'Still taking orders, but shows a notice and adds time to delivery estimates.')}
      <div class="field" style="margin-top:8px;"><label>Extra minutes added to estimates</label><input id="k-busy-min" type="number" min="0" max="180" value="${s.busy.extraMinutes}" /></div>
      <div class="field"><label>Notice shown to customers</label><input id="k-busy-msg" maxlength="160" value="${(s.busy.message || '').replace(/"/g, '&quot;')}" /></div>
      ${sw('k-hours', 'Use opening hours', s.hours.enabled, 'Outside these hours customers can browse and schedule for later, but not order for now. Times are Nigeria time.')}
      <div id="hours-grid" style="margin:12px 0;">${dayRows}</div>
      <button class="btn btn-primary" id="save-kitchen-btn">Save</button>
      <p class="error-text" id="kitchen-error" style="display:none;"></p>
      <p class="helper-text" id="kitchen-saved" style="display:none; color: var(--sage);">Saved <i class="fa-solid fa-check"></i></p>
    </div>

    <h1 class="display" style="margin-bottom:6px;">Meal of the day</h1>
    <p class="helper-text" style="margin-bottom:12px;">Highlighted at the top of the customer home page.</p>
    <div class="card" style="padding:20px; margin-bottom:30px;">
      <div class="field"><label>Dish</label>
        <select id="motd-item">
          <option value="">None</option>
          ${menuItems.map((m) => `<option value="${m._id}" ${String(s.mealOfTheDay.menuItem) === m._id ? 'selected' : ''}>${m.name}</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>Short tagline (optional)</label><input id="motd-tagline" maxlength="80" value="${(s.mealOfTheDay.tagline || '').replace(/"/g, '&quot;')}" placeholder="Fresh pot, served hot" /></div>
      <button class="btn btn-primary" id="save-motd-btn">Save</button>
      <p class="error-text" id="motd-error" style="display:none;"></p>
      <p class="helper-text" id="motd-saved" style="display:none; color: var(--sage);">Saved <i class="fa-solid fa-check"></i></p>
    </div>

    <h1 class="display" style="margin-bottom:6px;">Rewards</h1>
    <p class="helper-text" style="margin-bottom:12px;">Customers earn points on delivered orders and can invite friends. Rewards are paid as single-use promo codes.</p>
    <div class="card" style="padding:20px; margin-bottom:30px;">
      <div class="field"><label>Points earned per ₦100 of food</label><input id="rw-ppn" type="number" min="0" step="1" value="${s.rewards.pointsPerHundredNaira}" /></div>
      <div class="field"><label>Value of 100 points (₦)</label><input id="rw-value" type="number" min="0" value="${s.rewards.pointValueNaira}" /></div>
      <div class="field"><label>Referral reward for each person (₦)</label><input id="rw-ref" type="number" min="0" value="${s.rewards.referralRewardNaira}" /></div>
      <div class="field"><label>Friend's first order must be at least (₦)</label><input id="rw-min" type="number" min="0" value="${s.rewards.referralMinOrder}" /></div>
      <button class="btn btn-primary" id="save-rw-btn">Save</button>
      <p class="error-text" id="rw-error" style="display:none;"></p>
      <p class="helper-text" id="rw-saved" style="display:none; color: var(--sage);">Saved <i class="fa-solid fa-check"></i></p>
    </div>
  `;
  renderStatusPill();
  Accordion.build(root, { tools: false });
  refreshBadges();

  root.querySelectorAll('.hours-row').forEach((row) => {
    row.querySelector('.h-closed').addEventListener('change', (e) => {
      row.querySelector('.h-open').disabled = e.target.checked;
      row.querySelector('.h-close').disabled = e.target.checked;
    });
  });

  document.getElementById('save-av-btn').addEventListener('click', () => saveSection({
    autoVerify: {
      enabled: document.getElementById('av-enabled').checked,
      maxAmount: document.getElementById('av-max').value === '' ? null : Number(document.getElementById('av-max').value),
      maxAgeMinutes: Number(document.getElementById('av-age').value) || 30,
    },
  }, 'av-saved', 'av-error'));

  document.getElementById('save-kitchen-btn').addEventListener('click', () => {
    const days = Array(7).fill(null);
    root.querySelectorAll('.hours-row').forEach((row) => {
      days[Number(row.dataset.day)] = {
        closed: row.querySelector('.h-closed').checked,
        open: row.querySelector('.h-open').value || '09:00',
        close: row.querySelector('.h-close').value || '21:00',
      };
    });
    saveSection({
      ordersPaused: document.getElementById('k-paused').checked,
      pausedMessage: document.getElementById('k-paused-msg').value,
      busy: {
        enabled: document.getElementById('k-busy').checked,
        extraMinutes: Number(document.getElementById('k-busy-min').value) || 0,
        message: document.getElementById('k-busy-msg').value,
      },
      hours: { enabled: document.getElementById('k-hours').checked, days },
    }, 'kitchen-saved', 'kitchen-error');
  });

  document.getElementById('save-motd-btn').addEventListener('click', () => saveSection({
    mealOfTheDay: { menuItem: document.getElementById('motd-item').value || null, tagline: document.getElementById('motd-tagline').value },
  }, 'motd-saved', 'motd-error'));

  document.getElementById('save-rw-btn').addEventListener('click', () => saveSection({
    rewards: {
      pointsPerHundredNaira: Number(document.getElementById('rw-ppn').value),
      pointValueNaira: Number(document.getElementById('rw-value').value),
      referralRewardNaira: Number(document.getElementById('rw-ref').value),
      referralMinOrder: Number(document.getElementById('rw-min').value),
    },
  }, 'rw-saved', 'rw-error'));
}

// admin-settings.js calls requireAdmin() first; wait until the nav exists.
window.addEventListener('load', () => setTimeout(loadSwitches, 400));
