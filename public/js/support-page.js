// Customer support chat (support.html).
// The conversation itself is the shared ChatUI; this file only wires it to the
// customer's endpoints and adds the header, the order strip and quick issues.

let currentUser = null;
let chat = null;
let attachedOrder = null; // full order object, for the status strip

const QUICK_ISSUES = [
  { icon: 'fa-bag-shopping', label: 'Order issue', text: 'My order is taking longer than expected.' },
  { icon: 'fa-credit-card', label: 'Payment', text: 'I have a question about my payment.' },
  { icon: 'fa-sack-dollar', label: 'Refund', text: 'I would like to request a refund.' },
  { icon: 'fa-motorcycle', label: 'Delivery', text: 'I have a question about my delivery.' },
];

const ORDER_STATUS_MAP = {
  pending: { label: 'Awaiting review', cls: 'badge-pending' },
  awaiting_payment: { label: 'Awaiting payment', cls: 'badge-pending' },
  preparing: { label: 'Preparing', cls: 'badge-pending' },
  out_for_delivery: { label: 'Out for delivery', cls: 'badge-approved' },
  completed: { label: 'Delivered', cls: 'badge-approved' },
  cancelled: { label: 'Cancelled', cls: 'badge-rejected' },
};

async function loadSupport() {
  try {
    const me = await api.get('/auth/me');
    currentUser = me.user;
  } catch (e) {
    window.location.href = 'login.html?next=support.html';
    return;
  }

  const root = document.getElementById('chat-root');
  chat = ChatUI.create(root, {
    me: 'customer',
    placeholder: 'Type a message',
    emptyText: 'No messages yet. Say hello, or pick a quick issue below and we will take a look.',
    quick: QUICK_ISSUES,
    orderAttach: true,
    fetchThread: (after) => api.get(`/support${after ? `?after=${encodeURIComponent(after)}` : ''}`),
    send: ({ message, orderNumber }) => api.post('/support', { message, orderNumber }),
  });
  ChatUI.fit(root, 0);
  renderHeader();

  // Opened from an order page ("Have an issue?"): refer to that order.
  const orderParam = new URLSearchParams(window.location.search).get('order');
  if (orderParam) {
    chat.setAttachedOrder(orderParam);
    loadOrderStrip(orderParam);
  }

  chat.load();

  const socket = getSocket();
  socket.emit('join:user', currentUser._id);
  socket.on('support:message', (msg) => {
    const owner = typeof msg.user === 'string' ? msg.user : msg.user?._id;
    if (owner === currentUser._id) chat.receive(msg);
  });
}

function renderHeader() {
  const head = chat.slot('head');
  head.innerHTML = `
    <button type="button" class="cx-icon-btn" id="cx-back" aria-label="Back"><i class="fa-solid fa-chevron-left"></i></button>
    <span class="cx-avatar"><i class="fa-solid fa-headset"></i></span>
    <div class="cx-head-text">
      <p class="cx-head-title">VC Kitchen Support</p>
      <p class="cx-head-sub">Ask us anything about your order</p>
    </div>
    <button type="button" class="cx-icon-btn" id="cx-info" aria-label="Contact details"><i class="fa-solid fa-circle-info"></i></button>`;
  document.getElementById('cx-back').addEventListener('click', () => {
    if (history.length > 1) history.back(); else window.location.href = 'index.html';
  });
  document.getElementById('cx-info').addEventListener('click', showContactSheet);
}

async function showContactSheet() {
  let c = null;
  try { c = (await api.get('/contact-info')).contactInfo; } catch (e) { /* not set up */ }
  const rows = [];
  if (c?.phone) rows.push(`<a class="cx-sheet-row" href="tel:${c.phone.replace(/[^\d+]/g, '')}"><i class="fa-solid fa-phone"></i><span>${ChatUI.esc(c.phone)}<small>Call us</small></span></a>`);
  if (c?.whatsapp) rows.push(`<a class="cx-sheet-row" href="https://wa.me/${c.whatsapp.replace(/\D/g, '')}" target="_blank" rel="noopener"><i class="fa-brands fa-whatsapp"></i><span>${ChatUI.esc(c.whatsapp)}<small>WhatsApp</small></span></a>`);
  if (c?.email) rows.push(`<a class="cx-sheet-row" href="mailto:${ChatUI.esc(c.email)}"><i class="fa-solid fa-envelope"></i><span>${ChatUI.esc(c.email)}<small>Email</small></span></a>`);
  if (c?.hours) rows.push(`<div class="cx-sheet-row"><i class="fa-solid fa-clock"></i><span>${ChatUI.esc(c.hours)}<small>Opening hours</small></span></div>`);
  if (c?.address) rows.push(`<div class="cx-sheet-row"><i class="fa-solid fa-location-dot"></i><span>${ChatUI.esc(c.address)}<small>Kitchen</small></span></div>`);
  UI.alert(rows.length ? rows.join('') : 'Chat with us here and we will get back to you.', { title: 'Prefer to reach us directly?' });
}

// Small live status strip for the order this chat is about.
async function loadOrderStrip(orderNumber) {
  const banner = chat.slot('banner');
  const draw = () => {
    if (!attachedOrder) { banner.innerHTML = ''; return; }
    const st = ORDER_STATUS_MAP[attachedOrder.orderStatus] || ORDER_STATUS_MAP.pending;
    const first = attachedOrder.items?.[0];
    const label = attachedOrder.items?.length > 1 ? `${first?.name} + ${attachedOrder.items.length - 1} more` : (first?.name || 'Order');
    banner.innerHTML = `
      <div class="cx-order-mini">
        <i class="fa-solid fa-receipt" style="color:var(--orange);"></i>
        <strong>#${ChatUI.esc(attachedOrder.orderNumber)}</strong>
        <span class="grow">${ChatUI.esc(label)} · ${currency(attachedOrder.totalAmount)}</span>
        <span class="badge ${st.cls}">${st.label}</span>
      </div>`;
  };
  const fetchOrder = async () => {
    try { attachedOrder = (await api.get(`/orders/lookup/${encodeURIComponent(orderNumber)}`)).order; } catch (e) { attachedOrder = null; }
    draw();
  };
  await fetchOrder();
  pollWhileVisible(fetchOrder, 20000);
}

loadSupport();
