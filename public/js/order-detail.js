// Logic for a single order's live status tracking page (order.html?id=...)

const orderId = new URLSearchParams(window.location.search).get('id');
let order = null;
let paymentInfo = null;
let previousOrderStatus = null;
let previousPaymentStatus = null;

function stepsFor(o) {
  if (o.paymentMethod === 'pay_on_delivery') {
    return [
      { key: 'pending', label: 'Order placed' },
      { key: 'preparing', label: 'Preparing' },
      { key: 'out_for_delivery', label: 'Out for delivery' },
      { key: 'completed', label: 'Delivered' },
    ];
  }
  return [
    { key: 'pending', label: 'Order placed' },
    { key: 'awaiting_payment', label: 'Payment' },
    { key: 'preparing', label: 'Preparing' },
    { key: 'out_for_delivery', label: 'Out for delivery' },
    { key: 'completed', label: 'Delivered' },
  ];
}

async function loadOrder() {
  if (!orderId) return;
  try {
    const data = await api.get(`/orders/${orderId}`);
    order = data.order;
    previousOrderStatus = order.orderStatus;
    previousPaymentStatus = order.paymentStatus;
    render();
  } catch (e) {
    document.getElementById('order-content').innerHTML = `<p class="helper-text">Could not load this order.</p>`;
  }
}

function formatEta(dateStr) {
  const d = new Date(dateStr);
  const now = new Date();
  const diffMins = Math.round((d - now) / 60000);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diffMins > 0) return `Around ${time} · ~${diffMins} min`;
  return `Around ${time}`;
}

function renderDeliveryBanner() {
  const cd = order.delivery?.chowdeck;
  if (cd?.friendlyStatus && order.orderStatus !== 'completed') {
    return `
      <div class="delivery-banner">
        <div class="delivery-banner-icon"><i class="fa-solid fa-motorcycle"></i></div>
        <div>
          <p class="delivery-banner-title">${cd.friendlyStatus}</p>
          <p class="delivery-banner-sub">
            ${cd.riderName ? `${cd.riderName}${cd.riderPhone ? ` · ${cd.riderPhone}` : ''}` : 'Chowdeck Relay'}
            ${order.delivery?.etaMinutes ? ` · ~${order.delivery.etaMinutes} min` : ''}
          </p>
          ${cd.trackingUrl ? `<a href="${cd.trackingUrl}" target="_blank" rel="noopener" class="helper-text" style="text-decoration:underline;">Track rider live →</a>` : ''}
        </div>
      </div>`;
  }

  if (order.orderStatus === 'out_for_delivery') {
    return `
      <div class="delivery-banner">
        <div class="delivery-banner-icon"><i class="fa-solid fa-motorcycle"></i></div>
        <div>
          <p class="delivery-banner-title">Out for delivery</p>
          <p class="delivery-banner-sub">${order.estimatedDeliveryAt ? `Estimated arrival: ${formatEta(order.estimatedDeliveryAt)}` : 'Your rider is on the way.'}</p>
        </div>
      </div>`;
  }
  if (order.orderStatus === 'completed') {
    return `
      <div class="delivery-banner delivered">
        <div class="delivery-banner-icon"><i class="fa-solid fa-circle-check"></i></div>
        <div>
          <p class="delivery-banner-title">Delivered</p>
          <p class="delivery-banner-sub">${order.deliveredAt ? `Delivered at ${new Date(order.deliveredAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Enjoy your meal!'}</p>
        </div>
      </div>`;
  }
  if (order.delivery?.mode && ['pending', 'awaiting_payment', 'preparing'].includes(order.orderStatus)) {
    const isInHouse = order.delivery.mode === 'IN_HOUSE';
    return `
      <div class="delivery-banner">
        <div class="delivery-banner-icon"><i class="fa-solid ${isInHouse ? 'fa-shop' : 'fa-motorcycle'}"></i></div>
        <div>
          <p class="delivery-banner-title">${isInHouse ? 'In-house delivery' : 'Chowdeck Relay'}</p>
          <p class="delivery-banner-sub">
            ${isInHouse ? 'Free — our own rider will bring it over.' : `${currency(order.delivery.fee)} delivery fee`}
            ${order.delivery.etaMinutes ? ` · ~${order.delivery.etaMinutes} min` : ''}
          </p>
        </div>
      </div>`;
  }
  return '';
}

// The card shown between "order placed" and "preparing" — differs a lot
// depending on where the order is in the review/payment pipeline.
function renderStatusCard() {
  const wasAdjusted = order.originalTotalAmount != null && order.originalTotalAmount !== order.totalAmount;
  const adjustedNote = wasAdjusted
    ? `<p class="helper-text" style="margin-top:8px;">${order.priceAdjustmentReason ? `Your total was updated because: ${order.priceAdjustmentReason}` : 'Your total was updated by the restaurant.'}</p>`
    : '';

  if (order.reviewStatus === 'pending') {
    return `
      <div class="card" style="padding:20px;">
        <p style="margin:0;"><i class="fa-regular fa-clock"></i> We're reviewing your order — this usually takes just a few minutes.</p>
        ${adjustedNote}
      </div>`;
  }

  if (order.reviewStatus === 'rejected') {
    return `
      <div class="card" style="padding:20px; border-color: var(--red);">
        <p style="margin:0;">${order.rejectionReason || 'We could not accept this order.'}</p>
        <p class="helper-text" style="margin-top:10px;">If you believe this is a mistake, message us in Support with your order number below.</p>
      </div>`;
  }

  // reviewStatus === 'approved' from here on
  if (order.paymentMethod === 'pay_on_delivery') {
    return `
      <div class="card" style="padding:20px; border-color: var(--sage);">
        <p style="margin:0;"><i class="fa-solid fa-circle-check" style="color:var(--sage);"></i> Approved — pay the rider when your order arrives.</p>
        ${adjustedNote}
      </div>`;
  }

  if (order.paymentStatus === 'awaiting_payment') {
    return renderPaymentCard();
  }
  if (order.paymentStatus === 'proof_submitted') {
    return `
      <div class="card" style="padding:20px;">
        <p style="margin:0;"><i class="fa-regular fa-clock"></i> Thanks — we're confirming your payment now. This usually takes a few minutes.</p>
        ${order.paymentProofUrl ? `<img src="${order.paymentProofUrl}" alt="Your uploaded proof" style="width:100%; border-radius:12px; margin-top:12px;" />` : ''}
        ${adjustedNote}
      </div>`;
  }
  if (order.paymentStatus === 'rejected') {
    return `
      <div class="card" style="padding:20px; border-color: var(--red); margin-bottom:16px;">
        <p style="margin:0;">${order.rejectionReason || 'We could not confirm your payment.'}</p>
      </div>
      ${renderPaymentCard()}`;
  }
  // paymentStatus === 'approved' -> normal steps tracker takes over below
  return '';
}

function renderPaymentCard() {
  return `
    <div class="card pay-card">
      <p class="eyebrow" style="margin-bottom:12px;"><i class="fa-solid fa-circle-check" style="color:var(--sage);"></i> Approved — pay by bank transfer</p>

      <div class="pay-amount">
        <div>
          <span class="helper-text">Send exactly</span>
          <strong>${currency(order.totalAmount)}</strong>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="copy-amount-btn"><i class="fa-regular fa-copy"></i> Copy amount</button>
      </div>

      <div id="payment-info-slot"><p class="helper-text">Loading account details…</p></div>
      <div id="bank-apps-slot"></div>

      <div class="ticket-tear"></div>

      <div id="receipt-step" class="receipt-step">
        <p class="pay-step-title"><span class="pay-step-num">2</span> After paying, come back and upload your receipt</p>
        <p class="helper-text" id="receipt-help" style="margin:0 0 12px;"></p>
        <label class="receipt-drop" for="proof-file" id="receipt-drop">
          <i class="fa-solid fa-camera"></i>
          <span id="receipt-drop-text">Choose your transfer screenshot</span>
        </label>
        <input type="file" id="proof-file" accept="image/*" hidden />
        <img id="receipt-preview" alt="Your receipt" hidden />
        <span class="helper-text" id="proof-status" style="display:block; margin-top:6px;"></span>
      </div>
      <button class="btn btn-primary btn-block" id="paid-btn" style="margin-top:14px;"><i class="fa-solid fa-paper-plane"></i> I've paid — confirm my payment</button>
    </div>`;
}

async function wirePaymentCard() {
  const slot = document.getElementById('payment-info-slot');
  const paidBtn = document.getElementById('paid-btn');
  if (!slot || !paidBtn) return;

  if (!paymentInfo) {
    try { paymentInfo = (await api.get('/payment-info')).paymentInfo; } catch (e) { paymentInfo = null; }
  }
  const site = await getSiteStatus();
  const autoCheck = Boolean(site?.autoPaymentCheck);

  slot.innerHTML = paymentInfo ? `
    <p class="pay-step-title"><span class="pay-step-num">1</span> Transfer to this account</p>
    <p style="margin:4px 0;">${paymentInfo.bankName}</p>
    <div class="account-row">
      <span class="account-number">${paymentInfo.accountNumber}</span>
      <button class="btn btn-ghost btn-sm" id="copy-btn"><i class="fa-regular fa-copy"></i> Copy</button>
    </div>
    <p style="margin:4px 0 8px;">${paymentInfo.accountName}</p>
    <p class="helper-text" style="margin:0;">${paymentInfo.instructions || ''}</p>
  ` : `<p class="helper-text">Bank details aren't set up yet — contact the restaurant directly.</p>`;

  const copy = async (text, msg) => {
    try { await navigator.clipboard.writeText(text); UI.toast(msg, { type: 'success' }); }
    catch (e) { UI.toast('Could not copy. Please copy it by hand.', { type: 'danger' }); }
  };
  document.getElementById('copy-amount-btn').addEventListener('click', () => copy(String(order.totalAmount), 'Amount copied'));
  const copyBtn = document.getElementById('copy-btn');
  if (copyBtn) copyBtn.addEventListener('click', () => copy(paymentInfo.accountNumber, 'Account number copied'));

  // "Open your bank app" (Android only; see js/bank-apps.js)
  const appsSlot = document.getElementById('bank-apps-slot');
  if (paymentInfo && typeof BankApps !== 'undefined' && BankApps.isAndroid()) {
    appsSlot.innerHTML = `
      <p class="helper-text" style="margin:12px 0 6px;">Open your bank app, then paste the account number and amount:</p>
      <div class="bank-apps">
        ${BANK_APPS.map((b) => `<a class="btn btn-ghost btn-sm" href="${BankApps.url(b)}">${b.name}</a>`).join('')}
      </div>`;
  }

  const help = document.getElementById('receipt-help');
  help.textContent = autoCheck
    ? "Upload the screenshot from your bank app. We'll check it straight away and confirm your payment in seconds."
    : "Upload the screenshot from your bank app so we can confirm your payment faster.";

  let uploadedUrl = null;
  let uploading = false;
  const fileInput = document.getElementById('proof-file');
  const statusEl = document.getElementById('proof-status');
  const preview = document.getElementById('receipt-preview');
  const dropText = document.getElementById('receipt-drop-text');

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    preview.src = URL.createObjectURL(file);
    preview.hidden = false;
    dropText.textContent = 'Change screenshot';
    statusEl.textContent = 'Uploading…';
    uploading = true;
    paidBtn.disabled = true;
    try {
      uploadedUrl = await Imgbb.upload(file);
      statusEl.textContent = 'Screenshot ready.';
    } catch (err) {
      uploadedUrl = null;
      statusEl.textContent = `${err.message} (You can still submit without it.)`;
    }
    uploading = false;
    paidBtn.disabled = false;
  });

  // Coming back from the bank app: point straight at the next step.
  const onReturn = () => {
    if (document.hidden || uploadedUrl || !document.getElementById('receipt-step')) return;
    const step = document.getElementById('receipt-step');
    step.scrollIntoView({ behavior: 'smooth', block: 'center' });
    step.classList.add('flash');
    setTimeout(() => step.classList.remove('flash'), 1800);
  };
  document.addEventListener('visibilitychange', onReturn);

  paidBtn.addEventListener('click', async () => {
    if (uploading) return;
    if (!uploadedUrl && autoCheck) {
      const go = await UI.confirm("Without a screenshot we can't confirm this automatically, so it will wait for someone to check it by hand. Continue anyway?", {
        title: 'No receipt added', confirmText: 'Submit anyway', cancelText: 'Add screenshot',
      });
      if (!go) return;
    }
    paidBtn.disabled = true;
    paidBtn.innerHTML = uploadedUrl && autoCheck
      ? '<i class="fa-solid fa-spinner fa-spin"></i> Checking your receipt…'
      : 'Submitting…';
    try {
      const data = await api.post(`/orders/${order._id}/payment-proof`, { screenshotUrl: uploadedUrl || undefined });
      order = data.order;
      previousOrderStatus = order.orderStatus;
      previousPaymentStatus = order.paymentStatus;
      document.removeEventListener('visibilitychange', onReturn);
      if (data.autoVerified) {
        Sound.orderApproved();
        UI.toast('Payment confirmed. Your order is being prepared!', { type: 'success' });
      } else {
        UI.toast("Thanks — we'll confirm your payment shortly.", { type: 'success' });
      }
      render();
    } catch (err) {
      UI.toast(err.message, { type: 'danger' });
      paidBtn.disabled = false;
      paidBtn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> I\'ve paid — confirm my payment';
    }
  });
}

function stepTime(key) {
  const t = {
    pending: order.createdAt,
    awaiting_payment: order.paymentReviewedAt || order.reviewedAt,
    preparing: order.paymentReviewedAt || order.reviewedAt,
    out_for_delivery: order.dispatchedAt || order.delivery?.chowdeck?.lastWebhookAt,
    completed: order.deliveredAt,
  }[key];
  if (!t) return '';
  const d = new Date(t);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString('en-NG', sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function stepLabel(step) {
  if (step.key === 'awaiting_payment') {
    return order.paymentApprovedBy === 'ai' ? 'Payment confirmed (checked automatically)' : 'Payment confirmed';
  }
  return step.label;
}

function renderTimeline(steps, currentIndex) {
  return `
    <ol class="timeline" aria-label="Order progress">
      ${steps.map((st, i) => {
        const state = i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'todo';
        const time = state === 'todo' ? '' : stepTime(st.key);
        return `
          <li class="tl-step ${state}">
            <span class="tl-dot">${state === 'done' ? '<i class="fa-solid fa-check"></i>' : ''}</span>
            <span class="tl-text"><span class="tl-label">${stepLabel(st)}</span>${time ? `<span class="tl-time">${time}</span>` : ''}</span>
          </li>`;
      }).join('')}
    </ol>`;
}

function render() {
  const steps = stepsFor(order);
  const showTracker = order.reviewStatus === 'approved'
    && (order.paymentMethod === 'pay_on_delivery' || order.paymentStatus === 'approved');
  const currentStepIndex = showTracker ? steps.findIndex((s) => s.key === order.orderStatus) : -1;

  let heading = 'Awaiting review';
  if (order.reviewStatus === 'rejected') heading = 'Order not accepted';
  else if (order.reviewStatus === 'approved' && order.paymentMethod === 'pay_on_delivery') heading = 'Order confirmed';
  else if (order.reviewStatus === 'approved' && order.paymentStatus === 'awaiting_payment') heading = 'Approved — please pay';
  else if (order.paymentStatus === 'proof_submitted') heading = 'Confirming your payment';
  else if (order.paymentStatus === 'rejected') heading = 'Payment not confirmed';
  else if (order.paymentStatus === 'approved') heading = 'Order confirmed';

  document.getElementById('order-content').innerHTML = `
    <p class="eyebrow">Order #${order.orderNumber || order._id.slice(-6).toUpperCase()}</p>
    <h1 class="display" style="margin-bottom:20px;">${heading}</h1>
    ${order.scheduledFor ? `<p class="helper-text" style="margin:-12px 0 16px;"><i class="fa-regular fa-clock"></i> Scheduled for ${new Date(order.scheduledFor).toLocaleString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</p>` : ''}

    <div class="order-cols">
    <div class="order-main">
    ${showTracker ? `
      ${renderTimeline(steps, currentStepIndex)}
      ${renderDeliveryBanner()}
    ` : renderStatusCard()}

    ${order.notes ? `
      <div class="card" style="padding:14px 16px; margin-top:16px;">
        <p class="helper-text" style="margin:0 0 4px;">Your note to us</p>
        <p style="margin:0; font-size:14px;">${order.notes}</p>
      </div>` : ''}
    </div>
    <div class="order-side">
    <div class="card" style="padding:16px; margin-top:16px;">
      <p class="helper-text" style="margin:0 0 8px;"><i class="fa-solid fa-location-dot"></i> ${order.deliveryAddress || ''}</p>
      ${order.deliveryNote ? `<p class="helper-text" style="margin:0 0 8px;"><i class="fa-regular fa-message"></i> Rider note: ${order.deliveryNote}</p>` : ''}
      ${order.paymentMethod === 'pay_on_delivery' ? `<p class="helper-text" style="margin:0 0 8px;"><i class="fa-solid fa-hand-holding-dollar"></i> Pay on delivery</p>` : ''}
      ${order.items.map((i) => `
        <div style="padding:6px 0;">
          <div style="display:flex; justify-content:space-between;">
            <span>${i.quantity} × ${i.name}</span>
            <span style="font-family:var(--font-mono);">${currency(i.price * i.quantity)}</span>
          </div>
          ${i.extras?.length ? `
            <div class="helper-text" style="font-size:11.5px; margin-top:2px;">
              ${i.extras.map((e) => `+ ${e.quantity} × ${e.name} (${currency(e.price * e.quantity)})`).join(', ')}
            </div>` : ''}
        </div>`).join('')}
      <div class="ticket-tear"></div>
      ${order.originalTotalAmount != null && order.originalTotalAmount !== order.totalAmount ? `
        <div style="display:flex; justify-content:space-between; align-items:baseline; margin-bottom:4px;">
          <span class="helper-text">Original total</span>
          <span class="helper-text" style="font-family:var(--font-mono); text-decoration:line-through;">${currency(order.originalTotalAmount)}</span>
        </div>` : ''}
      ${(() => {
        const food = order.items.reduce((n, i) => n + i.price * i.quantity + (i.extras || []).reduce((m, e) => m + e.price * e.quantity, 0), 0);
        const rows = [];
        if (order.delivery && order.delivery.fee != null) rows.push(['Delivery', order.delivery.fee ? currency(order.delivery.fee) : 'Free']);
        if (order.tipAmount) rows.push(['Rider tip', currency(order.tipAmount)]);
        if (order.discountAmount) rows.push([`Promo${order.couponCode ? ` (${order.couponCode})` : ''}`, `− ${currency(order.discountAmount)}`]);
        return rows.length ? `
          <div style="display:flex; justify-content:space-between; margin-bottom:4px;"><span class="helper-text">Food</span><span class="helper-text" style="font-family:var(--font-mono);">${currency(food)}</span></div>
          ${rows.map(([l, v]) => `<div style="display:flex; justify-content:space-between; margin-bottom:4px;"><span class="helper-text">${l}</span><span class="helper-text" style="font-family:var(--font-mono);">${v}</span></div>`).join('')}` : '';
      })()}
      <div class="cart-total"><span>Total</span><span class="price">${currency(order.totalAmount)}</span></div>
    </div>
    ${order.reviewStatus === 'pending' && order.orderStatus === 'pending' ? `
      <button id="cancel-order-btn" class="btn btn-ghost btn-block" style="margin-top:16px; color:var(--rose, #e05a5a);"><i class="fa-regular fa-circle-xmark"></i> Cancel this order</button>
    ` : ''}
    <a href="support.html?order=${encodeURIComponent(order.orderNumber || '')}" class="btn btn-ghost btn-block" style="margin-top:16px;"><i class="fa-regular fa-comment-dots"></i> Have an issue? Message support</a>
    <button id="reorder-btn" class="btn btn-primary btn-block" style="margin-top:10px;"><i class="fa-solid fa-rotate-right"></i> Reorder these items</button>
    </div>
    </div>
  `;

  document.getElementById('reorder-btn').addEventListener('click', reorderItems);
  const cancelBtn = document.getElementById('cancel-order-btn');
  if (cancelBtn) cancelBtn.addEventListener('click', cancelOrder);

  if (!showTracker && order.reviewStatus === 'approved' && order.paymentMethod === 'bank_transfer'
      && (order.paymentStatus === 'awaiting_payment' || order.paymentStatus === 'rejected')) {
    wirePaymentCard();
  }
}

async function cancelOrder() {
  const ok = await UI.confirm('Cancel this order? This cannot be undone.', {
    title: 'Cancel order',
    confirmText: 'Yes, cancel it',
    cancelText: 'Keep order',
    danger: true,
  });
  if (!ok) return;

  const btn = document.getElementById('cancel-order-btn');
  btn.disabled = true;
  btn.textContent = 'Cancelling…';

  try {
    const data = await api.post(`/orders/${order._id}/cancel`);
    order = data.order;
    UI.toast('Order cancelled.', { type: 'success' });
    render();
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-regular fa-circle-xmark"></i> Cancel this order';
  }
}

async function reorderItems() {
  const btn = document.getElementById('reorder-btn');
  btn.disabled = true;
  btn.textContent = 'Adding to cart…';

  const { added, skipped } = await reorderToCart(order.items);

  if (!added) {
    UI.toast('None of these items are available right now.', { type: 'danger' });
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Reorder these items';
    return;
  }

  UI.toast(skipped ? `Added ${added} item${added === 1 ? '' : 's'} — ${skipped} no longer available.` : 'Added to your cart!', { type: 'success' });
  window.location.href = 'cart.html';
}

// Live updates: as soon as the admin approves/rejects/adjusts, or the
// delivery status changes, this page updates itself — and plays the right tone.
const socket = getSocket();
api.get('/auth/me').then((me) => socket.emit('join:user', me.user._id)).catch(() => {});
socket.on('order:statusChanged', (updated) => {
  if (updated._id === orderId) {
    if (previousOrderStatus !== 'preparing' && updated.orderStatus === 'preparing') {
      Sound.orderApproved();
      UI.toast('Your order is being prepared!', { type: 'success' });
    } else if (previousPaymentStatus !== 'awaiting_payment' && updated.paymentStatus === 'awaiting_payment') {
      Sound.orderApproved();
      UI.toast('Your order was approved — you can pay now.', { type: 'success' });
    }
    if (previousOrderStatus !== 'completed' && updated.orderStatus === 'completed') {
      Sound.delivered();
      UI.toast('Your order has been delivered. Enjoy!', { type: 'success' });
    }
    previousOrderStatus = updated.orderStatus;
    previousPaymentStatus = updated.paymentStatus;
    order = updated;
    render();
  }
});
socket.on('order:deleted', ({ id }) => {
  if (id === orderId) {
    UI.toast('This order was removed.', { type: 'info' });
    window.location.href = 'orders.html';
  }
});

loadOrder();

// Safety net for hosts where live sockets can't stay open: re-check the
// order every few seconds, and only redraw if something actually changed.
pollWhileVisible(async () => {
  if (!orderId || !order) return;
  if (['completed', 'cancelled'].includes(order.orderStatus) && order.reviewStatus !== 'pending') return;
  const data = await api.get(`/orders/${orderId}`);
  const fresh = data.order;
  if (fresh.updatedAt === order.updatedAt) return;
  const was = order;
  order = fresh;
  if (was.orderStatus !== 'preparing' && fresh.orderStatus === 'preparing') {
    Sound.orderApproved();
    UI.toast('Your order is being prepared!', { type: 'success' });
  } else if (was.paymentStatus !== 'awaiting_payment' && fresh.paymentStatus === 'awaiting_payment') {
    Sound.orderApproved();
    UI.toast('Your order was approved — you can pay now.', { type: 'success' });
  } else if (was.orderStatus !== 'completed' && fresh.orderStatus === 'completed') {
    Sound.delivered();
    UI.toast('Your order has been delivered. Enjoy!', { type: 'success' });
  }
  previousOrderStatus = fresh.orderStatus;
  previousPaymentStatus = fresh.paymentStatus;
  // Don't wipe out a receipt the customer is in the middle of uploading.
  const typing = document.getElementById('receipt-step') && fresh.paymentStatus === 'awaiting_payment';
  if (!typing) render();
}, 8000);
