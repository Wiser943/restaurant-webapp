// Logic for the checkout page. No account number and no address textarea
// here anymore — the customer picks a saved address (managed on the
// Addresses page) and, if delivery works out close by (IN_HOUSE), can
// choose to pay after delivery instead of by bank transfer. Either way,
// nothing payment-related is shown until an admin has reviewed and
// stamped the order (see order.html for that next stage).

let cart = { items: [] };
let addresses = [];
let selectedAddressId = null;
let paymentMethod = 'bank_transfer';
let deliveryQuote = null; // { mode, fee, etaMinutes, distanceKm } from POST /delivery/quote
let deliveryState = 'idle'; // 'idle' | 'unpinned' | 'quoting' | 'ready' | 'error'
let quoteSeq = 0; // lets a slow quote for a previously selected address be ignored
let deliveryError = null;

let appliedCoupon = null; // { code, discount } once a promo code has been validated
let couponState = 'idle'; // 'idle' | 'checking' | 'error'
let couponError = null;
let suggestedCoupon = null; // { code, discount } - best eligible code the customer hasn't applied yet

let tipAmount = 0; // optional rider tip, whole Naira
let siteStatus = null; // open/closed + busy notice from /settings/public

let scheduleMode = 'now'; // 'now' | 'later'
let scheduledForValue = ''; // datetime-local input value, only meaningful when scheduleMode === 'later'

async function loadCheckout() {
  try {
    await api.get('/auth/me');
  } catch (e) {
    window.location.href = 'login.html?next=checkout.html';
    return;
  }

  try {
    const data = await api.get('/cart');
    cart = data.cart;
  } catch (e) { cart = { items: [] }; }

  try {
    const data = await api.get('/auth/addresses');
    addresses = data.addresses || [];
    const def = addresses.find((a) => a.isDefault) || addresses[0];
    selectedAddressId = def ? def._id : null;
  } catch (e) { addresses = []; }

  try {
    if (foodSubtotal() > 0) {
      const data = await api.get(`/coupons/best?subtotal=${foodSubtotal()}`);
      if (data.coupon) suggestedCoupon = { code: data.coupon.code, discount: data.discount };
    }
  } catch (e) { suggestedCoupon = null; }

  siteStatus = await getSiteStatus();

  renderCheckout();
  quoteForSelectedAddress(); // priced from the chosen address's pin; no location prompt at checkout
}

function selectedAddress() {
  return addresses.find((a) => a._id === selectedAddressId) || null;
}

function isPinned(a) {
  return Boolean(a) && Number.isFinite(a.lat) && Number.isFinite(a.lng);
}

function lineTotal(line) {
  const base = (line.menuItem?.currentPrice ?? line.priceAtAdd) * line.quantity;
  const extras = (line.extras || []).reduce((s, e) => s + e.price * e.quantity, 0);
  return base + extras;
}

function foodSubtotal() {
  return cart.items.reduce((sum, line) => sum + lineTotal(line), 0);
}

const CHECKOUT_STEPS = [
  { n: 1, label: 'Delivery' },
  { n: 2, label: 'Payment' },
  { n: 3, label: 'Review' },
];
let currentStep = 1;

function summaryLinesHtml() {
  return cart.items.map((line) => `
    <div class="co-line">
      <span>${line.quantity} × ${escapeHtmlLocal(line.menuItem?.name || 'Item')}${line.extras?.length ? `<br><span class="helper-text" style="font-size:11.5px;">${line.extras.map((e) => `+ ${e.quantity} × ${escapeHtmlLocal(e.name)}`).join(', ')}</span>` : ''}</span>
      <span style="font-family:var(--font-mono);">${currency(lineTotal(line))}</span>
    </div>`).join('');
}

function renderCheckout() {
  const container = document.getElementById('checkout-content');

  if (!cart.items?.length) {
    container.innerHTML = `<div class="empty-state"><h2 class="display">Nothing to check out</h2><p class="helper-text">Your cart is empty.</p></div>`;
    return;
  }

  const total = cart.items.reduce((sum, line) => sum + lineTotal(line), 0);

  container.innerHTML = `
    <div class="co-layout">
      <div class="co-main">
        <ol class="co-steps" id="co-steps" aria-label="Checkout steps">
          ${CHECKOUT_STEPS.map((st) => `
            <li class="co-step" data-step="${st.n}">
              <button type="button" class="co-step-btn" data-goto="${st.n}"><span class="co-step-num">${st.n}</span><span class="co-step-label">${st.label}</span></button>
            </li>`).join('')}
        </ol>

        ${renderKitchenNotice()}

        <!-- STEP 1: where and when -->
        <section class="co-panel" data-panel="1">
          <h2 class="co-panel-title">Where should we deliver?</h2>
          <div class="card co-card">
            <p class="eyebrow" style="margin-bottom:10px;">Delivery address <span class="error-text" style="font-size:12px;">*required</span></p>
            <div id="address-picker"></div>
          </div>
          <div class="card co-card" id="delivery-wrap"></div>
          <div class="card co-card" id="schedule-wrap"></div>
        </section>

        <!-- STEP 2: how you pay, tip, notes -->
        <section class="co-panel" data-panel="2" hidden>
          <h2 class="co-panel-title">How would you like to pay?</h2>
          <div class="card co-card" id="payment-method-wrap"></div>
          <div class="card co-card" id="tip-wrap"></div>
          <div class="field">
            <label for="description">Anything else we should know? (optional)</label>
            <textarea id="description" rows="2" placeholder="e.g. no onions please, extra spicy…"></textarea>
            <span class="helper-text">If your request changes the price, we'll update your total and let you know once we review your order.</span>
          </div>
        </section>

        <!-- STEP 3: check it, promo, total -->
        <section class="co-panel" data-panel="3" hidden>
          <h2 class="co-panel-title">Review your order</h2>
          <div class="card co-card co-summary-inline">
            <p class="eyebrow" style="margin-bottom:10px;">Order summary</p>
            ${summaryLinesHtml()}
          </div>
          <div class="card co-card"><div class="co-recap" id="co-recap"></div></div>
          <div class="card co-card" id="coupon-wrap"></div>
          <div class="ticket-tear"></div>
          <div id="totals-breakdown"></div>
          <div class="cart-total" id="total-row">
            <span>Total due</span>
            <span class="price total-display" style="font-size:20px;" id="total-display">${currency(total)}</span>
          </div>
          <p class="error-text" id="error-text" style="display:none;"></p>
          <p class="helper-text" style="margin-top:10px; text-align:center;">
            We'll review your order first. You'll see payment details (or your "pay on delivery" confirmation) as soon as it's approved.
          </p>
        </section>

        <p class="error-text" id="step-error" style="display:none;"></p>
        <div class="co-nav">
          <button type="button" class="btn btn-ghost" id="back-btn">Back</button>
          <button type="button" class="btn btn-primary" id="submit-btn">Continue</button>
        </div>
      </div>

      <aside class="co-aside" aria-label="Your order">
        <div class="card co-card">
          <p class="eyebrow" style="margin-bottom:10px;">Your order</p>
          ${summaryLinesHtml()}
          <div class="ticket-tear"></div>
          <div id="aside-breakdown"></div>
          <div class="cart-total"><span>Total</span><span class="price total-display" style="font-size:18px;">${currency(total)}</span></div>
        </div>
      </aside>
    </div>
  `;

  renderCouponCard();
  renderAddressPicker();
  renderDeliveryCard(); // separate function so re-runs (after quoting) don't wipe the form above
  renderPaymentMethod();
  renderScheduleCard();
  renderTipCard();
  updateTotalDisplay();

  document.getElementById('submit-btn').addEventListener('click', onPrimary);
  document.getElementById('back-btn').addEventListener('click', () => showStep(currentStep - 1));
  container.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
    const target = Number(b.dataset.goto);
    if (target < currentStep) showStep(target); // jumping back is always fine; forward goes through Continue
  }));
  showStep(1, { scroll: false });
}

// ---- Steps ----

function showStep(n, { scroll = true } = {}) {
  currentStep = Math.max(1, Math.min(CHECKOUT_STEPS.length, n));
  document.querySelectorAll('.co-panel').forEach((p) => { p.hidden = Number(p.dataset.panel) !== currentStep; });
  document.querySelectorAll('.co-step').forEach((el) => {
    const n2 = Number(el.dataset.step);
    el.classList.toggle('current', n2 === currentStep);
    el.classList.toggle('done', n2 < currentStep);
    const btn = el.querySelector('.co-step-btn');
    btn.disabled = n2 >= currentStep;
    if (n2 === currentStep) btn.setAttribute('aria-current', 'step'); else btn.removeAttribute('aria-current');
  });
  const back = document.getElementById('back-btn');
  const primary = document.getElementById('submit-btn');
  back.style.visibility = currentStep === 1 ? 'hidden' : 'visible';
  primary.textContent = currentStep === CHECKOUT_STEPS.length ? 'Submit order for review' : 'Continue';
  primary.disabled = false;
  const err = document.getElementById('step-error');
  if (err) err.style.display = 'none';
  if (currentStep === 3) renderRecap();
  if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });
}

// One-line recap of the earlier choices so people can sanity-check on the last step.
function renderRecap() {
  const el = document.getElementById('co-recap');
  if (!el) return;
  const a = selectedAddress();
  const rows = [];
  if (a) rows.push(`<i class="fa-solid fa-location-dot"></i> ${escapeHtmlLocal(a.label || 'Address')}: ${escapeHtmlLocal(a.address)}`);
  rows.push(scheduleMode === 'later' && scheduledForValue
    ? `<i class="fa-regular fa-clock"></i> Scheduled for ${new Date(scheduledForValue).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`
    : '<i class="fa-regular fa-clock"></i> As soon as possible');
  rows.push(paymentMethod === 'pay_on_delivery'
    ? '<i class="fa-solid fa-hand-holding-dollar"></i> Pay after delivery'
    : '<i class="fa-solid fa-building-columns"></i> Bank transfer after approval');
  el.innerHTML = rows.map((r) => `<p class="co-recap-row">${r}</p>`).join('') + '<p class="co-recap-edit"><a href="#" id="recap-edit-1">Change</a></p>';
  document.getElementById('recap-edit-1').addEventListener('click', (e) => { e.preventDefault(); showStep(1); });
}

// Returns an error message (and where to look) or null when the step is fine.
function checkStep(n) {
  if (n === 1) {
    if (!selectedAddressId) return { msg: 'Please choose (or add) a delivery address.', el: 'address-picker' };
    if (!isPinned(selectedAddress())) return { msg: 'Please pin your delivery address on the map first, so we can work out delivery.', el: 'delivery-wrap' };
    if (deliveryState === 'quoting') return { msg: 'One moment, we are still working out your delivery fee.', el: 'delivery-wrap' };
    if (scheduleMode === 'later' && !scheduledForValue) return { msg: 'Please pick a delivery time, or switch back to "As soon as possible".', el: 'schedule-wrap' };
    if (siteStatus && !siteStatus.status.open && scheduleMode !== 'later') {
      return { msg: siteStatus.status.paused
        ? `${siteStatus.status.message || "We're not taking orders right now."}`
        : `We're closed right now${siteStatus.status.message ? `. ${siteStatus.status.message}` : ''}. Choose "Schedule for later" to book for when we are open.`, el: 'schedule-wrap' };
    }
  }
  return null;
}

function onPrimary() {
  const stepErr = document.getElementById('step-error');
  stepErr.style.display = 'none';
  if (currentStep < CHECKOUT_STEPS.length) {
    const problem = checkStep(currentStep);
    if (problem) {
      stepErr.textContent = problem.msg;
      stepErr.style.display = 'block';
      document.getElementById(problem.el)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    showStep(currentStep + 1);
    return;
  }
  placeOrder();
}

// Closed / paused / busy banner at the top of checkout.
function renderKitchenNotice() {
  if (!siteStatus) return '';
  const st = siteStatus.status;
  if (!st.open) {
    return `<div class="notice notice-closed"><i class="fa-solid fa-door-closed"></i><div>
      <strong>${st.paused ? "We're not taking orders right now" : "We're closed right now"}</strong>
      <span>${st.message || ''}${st.paused ? '' : ' You can still schedule an order for when we open.'}</span>
    </div></div>`;
  }
  if (siteStatus.busy) {
    return `<div class="notice notice-busy"><i class="fa-solid fa-fire-burner"></i><div>
      <strong>We're extra busy</strong><span>${siteStatus.busy.message} (about ${siteStatus.busy.extraMinutes} minutes extra)</span>
    </div></div>`;
  }
  return '';
}

const TIP_PRESETS = [0, 200, 500, 1000];

function renderTipCard() {
  const wrap = document.getElementById('tip-wrap');
  if (!wrap) return;
  const custom = !TIP_PRESETS.includes(tipAmount);
  wrap.innerHTML = `
    <p class="eyebrow" style="margin-bottom:4px;">Tip your rider <span class="helper-text" style="font-size:12px;">(optional)</span></p>
    <p class="helper-text" style="margin:0 0 10px;">100% goes to the person bringing your food.</p>
    <div class="chip-row" role="group" aria-label="Rider tip">
      ${TIP_PRESETS.map((t) => `<button type="button" class="chip ${!custom && tipAmount === t ? 'active' : ''}" data-tip="${t}">${t === 0 ? 'No tip' : currency(t)}</button>`).join('')}
      <button type="button" class="chip ${custom ? 'active' : ''}" id="tip-other">Other</button>
    </div>
    ${custom ? `<div class="field" style="margin:10px 0 0;"><input id="tip-custom" type="number" inputmode="numeric" min="0" max="10000" step="50" value="${tipAmount || ''}" placeholder="Amount in ₦ (max 10,000)" /></div>` : ''}
  `;
  wrap.querySelectorAll('[data-tip]').forEach((b) => b.addEventListener('click', () => {
    tipAmount = Number(b.dataset.tip);
    renderTipCard();
    updateTotalDisplay();
  }));
  document.getElementById('tip-other').addEventListener('click', () => {
    if (TIP_PRESETS.includes(tipAmount)) tipAmount = 1500;
    renderTipCard();
    updateTotalDisplay();
    document.getElementById('tip-custom')?.focus();
  });
  const customInput = document.getElementById('tip-custom');
  if (customInput) {
    customInput.addEventListener('input', () => {
      tipAmount = Math.max(0, Math.min(10000, Math.round(Number(customInput.value) || 0)));
      updateTotalDisplay();
    });
  }
}

function discountAmount() {
  return appliedCoupon ? appliedCoupon.discount : 0;
}

function renderCouponCard() {
  const wrap = document.getElementById('coupon-wrap');
  if (!wrap) return;

  if (appliedCoupon) {
    wrap.innerHTML = `
      <p class="eyebrow" style="margin-bottom:10px;">Promo code</p>
      <div class="coupon-applied">
        <span><span class="coupon-code-label">${escapeHtmlLocal(appliedCoupon.code)}</span> applied — ${currency(appliedCoupon.discount)} off</span>
        <button type="button" class="coupon-remove-btn" id="coupon-remove-btn">Remove</button>
      </div>
    `;
    document.getElementById('coupon-remove-btn').addEventListener('click', () => {
      appliedCoupon = null;
      couponState = 'idle';
      couponError = null;
      renderCouponCard();
      updateTotalDisplay();
    });
    return;
  }

  wrap.innerHTML = `
    <p class="eyebrow" style="margin-bottom:10px;">Promo code</p>
    ${suggestedCoupon ? `
      <div class="coupon-applied" style="margin-bottom:10px; background: rgba(255, 154, 60, 0.1); border-color: rgba(255, 154, 60, 0.3);">
        <span>You qualify for <span class="coupon-code-label" style="color:var(--orange);">${escapeHtmlLocal(suggestedCoupon.code)}</span> — ${currency(suggestedCoupon.discount)} off</span>
        <button type="button" class="coupon-remove-btn" id="coupon-suggest-apply-btn" style="color:var(--orange); text-decoration:none; font-weight:600;">Apply</button>
      </div>
    ` : ''}
    <div class="coupon-row">
      <input type="text" id="coupon-input" placeholder="Enter code" />
      <button type="button" class="btn btn-ghost btn-sm" id="coupon-apply-btn">${couponState === 'checking' ? 'Checking…' : 'Apply'}</button>
    </div>
    ${couponError ? `<p class="error-text" style="margin-top:8px;">${couponError}</p>` : ''}
  `;

  if (suggestedCoupon) {
    document.getElementById('coupon-suggest-apply-btn').addEventListener('click', () => {
      appliedCoupon = { code: suggestedCoupon.code, discount: suggestedCoupon.discount };
      renderCouponCard();
      updateTotalDisplay();
      UI.toast(`Promo code applied — ${currency(appliedCoupon.discount)} off`, { type: 'success' });
    });
  }
  document.getElementById('coupon-apply-btn').addEventListener('click', applyCoupon);
  document.getElementById('coupon-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyCoupon();
  });
}

function renderScheduleCard() {
  const wrap = document.getElementById('schedule-wrap');
  if (!wrap) return;

  // Bounds mirror the backend: at least 30 minutes out, at most a week.
  const now = new Date();
  const min = new Date(now.getTime() + 30 * 60 * 1000);
  const max = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const toLocalInputValue = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  wrap.innerHTML = `
    <p class="eyebrow" style="margin-bottom:10px;">When should we deliver?</p>
    <div class="filter-chip-row" style="margin-bottom:${scheduleMode === 'later' ? '12px' : '0'};">
      <button type="button" class="filter-chip schedule-mode-btn ${scheduleMode === 'now' ? 'active' : ''}" data-mode="now">As soon as possible</button>
      <button type="button" class="filter-chip schedule-mode-btn ${scheduleMode === 'later' ? 'active' : ''}" data-mode="later">Schedule for later</button>
    </div>
    ${scheduleMode === 'later' ? `
      <input type="datetime-local" id="schedule-input" value="${scheduledForValue || toLocalInputValue(min)}" min="${toLocalInputValue(min)}" max="${toLocalInputValue(max)}" style="width:100%; background:var(--glass); border:1px solid var(--glass-border); border-radius:var(--radius-sm); padding:11px 14px; color:var(--ink); font-size:14px;" />
      <p class="helper-text" style="margin-top:8px;">We'll aim to have it there around this time.</p>
    ` : ''}
  `;

  wrap.querySelectorAll('.schedule-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      scheduleMode = btn.dataset.mode;
      if (scheduleMode === 'later' && !scheduledForValue) scheduledForValue = toLocalInputValue(min);
      renderScheduleCard();
    });
  });

  const input = document.getElementById('schedule-input');
  if (input) input.addEventListener('change', () => { scheduledForValue = input.value; });
}

async function applyCoupon() {
  const input = document.getElementById('coupon-input');
  const code = input.value.trim();
  if (!code) return;

  couponState = 'checking';
  couponError = null;
  renderCouponCard();

  try {
    const data = await api.post('/coupons/validate', { code, subtotal: foodSubtotal() });
    appliedCoupon = { code: data.coupon.code, discount: data.discount };
    couponState = 'idle';
    UI.toast(`Promo code applied — ${currency(data.discount)} off`, { type: 'success' });
  } catch (err) {
    couponState = 'error';
    couponError = err.message;
    appliedCoupon = null;
  }

  renderCouponCard();
  updateTotalDisplay();
}

function renderAddressPicker() {
  const wrap = document.getElementById('address-picker');
  if (!wrap) return;

  if (!addresses.length) {
    wrap.innerHTML = `
      <p class="helper-text" style="margin-bottom:10px;">You don't have a saved address yet.</p>
      <a class="btn btn-ghost btn-block" href="addresses.html?next=checkout.html"><i class="fa-solid fa-plus"></i> Add a delivery address</a>
    `;
    return;
  }

  wrap.innerHTML = `
    <div style="display:flex; flex-direction:column; gap:10px;">
      ${addresses.map((a) => `
        <label class="address-choice ${selectedAddressId === a._id ? 'selected' : ''}">
          <input type="radio" name="address-choice" value="${a._id}" ${selectedAddressId === a._id ? 'checked' : ''} />
          <span class="address-choice-label">
            <strong><i class="fa-solid ${a.label === 'Work' ? 'fa-briefcase' : a.label === 'Other' ? 'fa-location-dot' : 'fa-house'}"></i> ${escapeHtmlLocal(a.label || 'Home')}</strong>
            <span class="helper-text" style="display:block;">${escapeHtmlLocal(a.address)}</span>
            ${a.note ? `<span class="helper-text" style="display:block;"><i class="fa-regular fa-message"></i> ${escapeHtmlLocal(a.note)}</span>` : ''}
            ${isPinned(a) ? '' : '<span class="pin-status unpinned"><i class="fa-solid fa-triangle-exclamation"></i> Not pinned on the map yet</span>'}
          </span>
        </label>
      `).join('')}
    </div>
    <a href="addresses.html?next=checkout.html" class="helper-text" style="display:inline-block; margin-top:10px; text-decoration:underline;">Manage addresses</a>
  `;

  wrap.querySelectorAll('input[name="address-choice"]').forEach((input) => {
    input.addEventListener('change', (e) => {
      selectedAddressId = e.target.value;
      renderAddressPicker();
      quoteForSelectedAddress();
    });
  });
}

function renderPaymentMethod() {
  const wrap = document.getElementById('payment-method-wrap');
  if (!wrap) return;

  const isClose = deliveryState === 'ready' && deliveryQuote?.mode === 'IN_HOUSE';
  if (!isClose && paymentMethod === 'pay_on_delivery') paymentMethod = 'bank_transfer';

  wrap.innerHTML = `
    <p class="eyebrow" style="margin-bottom:10px;">How would you like to pay?</p>
    <div style="display:flex; flex-direction:column; gap:10px;">
      <label class="address-choice ${paymentMethod === 'bank_transfer' ? 'selected' : ''}">
        <input type="radio" name="payment-choice" value="bank_transfer" ${paymentMethod === 'bank_transfer' ? 'checked' : ''} />
        <span class="address-choice-label">
          <strong><i class="fa-solid fa-building-columns"></i> Pay by bank transfer</strong>
          <span class="helper-text" style="display:block;">We'll show you the account details once your order is approved.</span>
        </span>
      </label>
      <label class="address-choice ${!isClose ? 'disabled' : ''} ${paymentMethod === 'pay_on_delivery' ? 'selected' : ''}">
        <input type="radio" name="payment-choice" value="pay_on_delivery" ${paymentMethod === 'pay_on_delivery' ? 'checked' : ''} ${!isClose ? 'disabled' : ''} />
        <span class="address-choice-label">
          <strong><i class="fa-solid fa-hand-holding-dollar"></i> Pay after delivery</strong>
          <span class="helper-text" style="display:block;">
            ${isClose
              ? 'Pay the rider when your order arrives. Still needs admin approval before it starts preparing.'
              : 'Only available for addresses close enough for our own in-house delivery.'}
          </span>
        </span>
      </label>
    </div>
  `;

  wrap.querySelectorAll('input[name="payment-choice"]').forEach((input) => {
    input.addEventListener('change', (e) => {
      paymentMethod = e.target.value;
      renderPaymentMethod();
    });
  });
}

function renderDeliveryCard() {
  const wrap = document.getElementById('delivery-wrap');
  if (!wrap) return;

  if (deliveryState === 'quoting') {
    wrap.innerHTML = `
      <p class="eyebrow" style="margin-bottom:6px;">Delivery</p>
      <p class="helper-text"><i class="fa-solid fa-spinner fa-spin"></i> Working out your delivery fee…</p>`;
    return;
  }

  if (deliveryState === 'unpinned') {
    const a = selectedAddress();
    wrap.innerHTML = `
      <p class="eyebrow" style="margin-bottom:6px;">Delivery</p>
      <p class="helper-text" style="margin:0 0 10px;">${a
        ? 'Pin this address on the map so we can work out your delivery fee.'
        : 'Choose a delivery address above to see your delivery fee.'}</p>
      ${a ? `<a class="btn btn-ghost btn-sm" href="addresses.html?edit=${a._id}&next=checkout.html"><i class="fa-solid fa-location-dot"></i> Pin this address</a>` : ''}`;
    return;
  }

  if (deliveryState === 'error') {
    wrap.innerHTML = `
      <p class="eyebrow" style="margin-bottom:6px;">Delivery</p>
      <p class="error-text" style="margin:0 0 10px;">${deliveryError}</p>
      <button class="btn btn-ghost btn-sm" id="retry-location-btn"><i class="fa-solid fa-rotate-right"></i> Try again</button>
      <p class="helper-text" style="margin-top:8px;">
        You can still submit — we'll confirm your exact delivery fee during review. "Pay after delivery" needs a worked-out fee, though.
      </p>`;
    document.getElementById('retry-location-btn').addEventListener('click', quoteForSelectedAddress);
    return;
  }

  if (deliveryState === 'ready' && deliveryQuote) {
    const isInHouse = deliveryQuote.mode === 'IN_HOUSE';
    wrap.innerHTML = `
      <p class="eyebrow" style="margin-bottom:6px;">Delivery</p>
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px;">
        <span><i class="fa-solid ${isInHouse ? 'fa-shop' : 'fa-motorcycle'}"></i>
          ${isInHouse ? 'In-house delivery (free)' : 'Chowdeck rider'}
        </span>
        <span class="price" style="font-family:var(--font-mono);">${deliveryQuote.fee > 0 ? currency(deliveryQuote.fee) : 'Free'}</span>
      </div>
      <p class="helper-text" style="margin:6px 0 0;">Estimated arrival in about ${deliveryQuote.etaMinutes} minutes · ${deliveryQuote.distanceKm} km from the kitchen</p>
    `;
    return;
  }

  wrap.innerHTML = `<p class="eyebrow" style="margin-bottom:6px;">Delivery</p><p class="helper-text">Choose a delivery address above to see your delivery fee.</p>`;
}

function updateTotalDisplay() {
  const totalEls = document.querySelectorAll('.total-display');
  if (!totalEls.length) return;

  const subtotal = foodSubtotal();
  const discount = discountAmount();
  const deliveryFee = deliveryQuote?.fee || 0;
  const total = Math.max(0, subtotal - discount) + deliveryFee + tipAmount;

  totalEls.forEach((el) => { el.textContent = currency(total); });

  const breakdownEl = document.getElementById('totals-breakdown');
  if (breakdownEl) {
    const row = (label, value, cls = '') => `<div class="${cls}" style="display:flex; justify-content:space-between; padding:4px 0; font-size:13.5px;"><span class="${cls ? '' : 'helper-text'}">${label}</span><span>${value}</span></div>`;
    const rows = [];
    if (discount > 0 || deliveryFee > 0 || tipAmount > 0) rows.push(row('Subtotal', currency(subtotal)));
    if (discount > 0) rows.push(row('Discount', `-${currency(discount)}`, 'discount-row'));
    if (deliveryFee > 0) rows.push(row('Delivery', currency(deliveryFee)));
    if (tipAmount > 0) rows.push(row('Rider tip', currency(tipAmount)));
    breakdownEl.innerHTML = rows.length ? `${rows.join('')}<div style="height:6px;"></div>` : '';
    const asideEl = document.getElementById('aside-breakdown');
    if (asideEl) asideEl.innerHTML = rows.join('');
  }
}

async function quoteForSelectedAddress() {
  const mine = ++quoteSeq;
  const address = selectedAddress();
  deliveryQuote = null;
  deliveryError = null;

  if (!isPinned(address)) {
    deliveryState = 'unpinned';
    renderDeliveryCard();
    renderPaymentMethod();
    updateTotalDisplay();
    return;
  }

  deliveryState = 'quoting';
  renderDeliveryCard();

  try {
    const data = await api.post('/delivery/quote', {
      lat: address.lat,
      lng: address.lng,
      orderSubtotal: foodSubtotal(),
    });
    if (mine !== quoteSeq) return; // customer switched address meanwhile
    deliveryQuote = data.delivery;
    deliveryState = 'ready';
  } catch (err) {
    if (mine !== quoteSeq) return;
    deliveryState = 'error';
    deliveryError = err.message;
    deliveryQuote = null;
  }

  renderDeliveryCard();
  renderPaymentMethod();
  updateTotalDisplay();
}

async function placeOrder() {
  const btn = document.getElementById('submit-btn');
  const errorText = document.getElementById('error-text');
  errorText.style.display = 'none';

  // Re-check everything from step 1 in case something changed (e.g. the
  // kitchen closed while they were choosing). If so, send them back there.
  const problem = checkStep(1);
  if (problem) {
    showStep(1);
    const stepErr = document.getElementById('step-error');
    stepErr.textContent = problem.msg;
    stepErr.style.display = 'block';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Submitting order…';

  try {
    const data = await api.post('/orders', {
      addressId: selectedAddressId,
      paymentMethod,
      notes: document.getElementById('description').value,
      tipAmount: tipAmount || undefined,
      // No coordinates sent: the backend prices delivery from the saved
      // address's pin itself, never from a client-supplied preview.
      // Re-validated and recomputed server-side — this is never trusted
      // as the actual discount, just tells the backend which code to apply.
      couponCode: appliedCoupon?.code || undefined,
      // Re-validated server-side too (min 30 min / max 7 days out).
      scheduledFor: scheduleMode === 'later' ? new Date(scheduledForValue).toISOString() : undefined,
    });
    Sound.orderPlaced();
    await UI.alert("Your order has been submitted and is awaiting review. We'll notify you as soon as it's approved.", {
      title: 'Order placed',
      kind: 'success',
    });
    window.location.href = `order.html?id=${data.order._id}`;
  } catch (err) {
    errorText.textContent = err.message;
    errorText.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Submit order for review';
    errorText.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function escapeHtmlLocal(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

loadCheckout();
