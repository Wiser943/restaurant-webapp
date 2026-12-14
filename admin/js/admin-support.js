// Admin support inbox: a conversation list on the left, the chat on the right
// (one at a time on phones, like a messaging app). Customers and riders each
// have their own list; both use the same chat (ChatUI).

let adminUser = null;
let lists = { customer: [], supplier: [] };
let audience = new URLSearchParams(window.location.search).get('audience') === 'supplier' ? 'supplier' : 'customer';
let filter = 'all';
let query = '';
let activeUserId = new URLSearchParams(window.location.search).get('userId') || null;
let chat = null;
let suppliers = [];

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'open', label: 'Unread' },
  { key: 'pending', label: 'Needs reply' },
  { key: 'resolved', label: 'Replied' },
];

const CANNED = [
  { icon: 'fa-hand', label: 'On it', text: "Thanks for reaching out. We're looking into it now." },
  { icon: 'fa-receipt', label: 'Order number?', text: 'Could you share your order number so we can check?' },
  { icon: 'fa-motorcycle', label: 'On the way', text: 'Your order is on its way to you.' },
  { icon: 'fa-circle-check', label: 'Sorted', text: "Sorry about that. We've sorted it out." },
  { icon: 'fa-heart', label: 'Anything else?', text: 'Is there anything else we can help with?' },
];

function bucket(c) {
  if (c.unreadCount > 0) return 'open';
  if (c.lastSender !== 'admin') return 'pending';
  return 'resolved';
}

async function loadSupport() {
  adminUser = await requireAdmin();
  if (!adminUser) return;

  const app = document.getElementById('cx-app');
  ChatUI.fit(app, 12);
  document.addEventListener('click', () => { const m = document.getElementById('cx-menu'); if (m) m.hidden = true; });
  showWelcome();

  document.getElementById('search').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); renderList(); });

  await refreshLists();

  // Opened from a push notification: ?userId=...  (find which inbox it's in)
  if (activeUserId) {
    const inCustomers = lists.customer.some((c) => c.user._id === activeUserId);
    const inSuppliers = lists.supplier.some((c) => c.user._id === activeUserId);
    if (!inCustomers && inSuppliers) audience = 'supplier';
    renderAudience();
    renderList();
    openConversation(activeUserId);
  }

  api.get('/admin/suppliers').then((d) => { suppliers = d.suppliers || []; }).catch(() => {});

  const socket = getSocket();
  socket.emit('join:admin');
  socket.on('support:message', (msg) => {
    refreshLists();
    const owner = typeof msg.user === 'string' ? msg.user : msg.user?._id;
    if (chat && owner === activeUserId) chat.receive(msg);
    else if (msg.sender !== 'admin' && window.Sound && Sound.ping) Sound.ping();
  });

  // Safety net where sockets can't connect: keep the list fresh.
  pollWhileVisible(refreshLists, 6000);
}

async function refreshLists() {
  try {
    const [c, s] = await Promise.all([api.get('/admin/support?role=customer'), api.get('/admin/support?role=supplier')]);
    lists.customer = c.conversations;
    lists.supplier = s.conversations;
  } catch (e) { /* keep the old list */ }
  renderAudience();
  renderFilters();
  renderList();
}

function unreadTotal(role) { return lists[role].reduce((n, c) => n + (c.unreadCount || 0), 0); }

function renderAudience() {
  const el = document.getElementById('audience');
  const items = [{ key: 'customer', label: 'Customers', icon: 'fa-user' }, { key: 'supplier', label: 'Riders', icon: 'fa-motorcycle' }];
  el.innerHTML = items.map((a) => {
    const n = unreadTotal(a.key);
    return `<button type="button" class="${audience === a.key ? 'active' : ''}" data-key="${a.key}"><i class="fa-solid ${a.icon}"></i> ${a.label}${n ? ` <span class="cx-count">${n}</span>` : ''}</button>`;
  }).join('');
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => switchAudience(b.dataset.key)));
}

function renderFilters() {
  const el = document.getElementById('filters');
  const list = lists[audience];
  el.innerHTML = FILTERS.map((f) => {
    const n = f.key === 'all' ? 0 : list.filter((c) => bucket(c) === f.key).length;
    return `<button type="button" class="cx-chip ${filter === f.key ? 'active' : ''}" data-key="${f.key}">${f.label}${n && f.key !== 'resolved' ? ` <b>${n}</b>` : ''}</button>`;
  }).join('');
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { filter = b.dataset.key; renderFilters(); renderList(); }));
}

function switchAudience(key) {
  if (key === audience) return;
  audience = key;
  filter = 'all';
  closeConversation();
  history.replaceState(null, '', `support.html?audience=${audience}`);
  renderAudience();
  renderFilters();
  renderList();
}

function renderList() {
  const el = document.getElementById('convo-list');
  let rows = lists[audience];
  if (filter !== 'all') rows = rows.filter((c) => bucket(c) === filter);
  if (query) {
    rows = rows.filter((c) => `${c.user.name || ''} ${c.user.phone || ''} ${c.user.email || ''} ${c.lastMessage || ''}`.toLowerCase().includes(query));
  }
  if (!rows.length) {
    el.innerHTML = `<p class="cx-list-empty">${query ? 'No conversations match your search.' : audience === 'supplier' ? 'No rider conversations yet.' : 'No conversations here.'}</p>`;
    return;
  }
  el.innerHTML = rows.map((c) => `
    <button type="button" class="cx-convo ${c.user._id === activeUserId ? 'active' : ''} ${c.unreadCount ? 'unread' : ''}" data-id="${c.user._id}">
      <span class="cx-avatar">${ChatUI.esc(ChatUI.initials(c.user.name))}</span>
      <span class="cx-convo-main">
        <span class="cx-convo-top"><p class="cx-convo-name">${ChatUI.esc(c.user.name || (audience === 'supplier' ? 'Rider' : 'Customer'))}</p><span class="cx-convo-time">${ChatUI.shortWhen(c.lastAt)}</span></span>
        <span class="cx-convo-bottom"><p class="cx-convo-preview">${c.lastSender === 'admin' ? 'You: ' : ''}${ChatUI.esc(c.lastMessage)}</p>${c.unreadCount ? `<span class="cx-badge">${c.unreadCount}</span>` : ''}</span>
      </span>
    </button>`).join('');
  el.querySelectorAll('.cx-convo').forEach((row) => row.addEventListener('click', () => openConversation(row.dataset.id)));
}

function showWelcome() {
  const pane = document.getElementById('thread-pane');
  pane.innerHTML = `<div class="cx-welcome"><i class="fa-regular fa-comments"></i><p style="margin:0; font-size:15px;">Pick a conversation to start replying.</p></div>`;
}

function closeConversation() {
  if (chat) { chat.destroy(); chat = null; }
  activeUserId = null;
  document.getElementById('cx-app').dataset.view = 'list';
  showWelcome();
}

function openConversation(userId) {
  const convo = lists[audience].find((c) => c.user._id === userId);
  if (chat) { chat.destroy(); chat = null; }
  activeUserId = userId;
  document.getElementById('cx-app').dataset.view = 'thread';
  history.replaceState(null, '', `support.html?audience=${audience}&userId=${userId}`);
  renderList();

  const pane = document.getElementById('thread-pane');
  const thisUser = userId;
  chat = ChatUI.create(pane, {
    me: 'admin',
    placeholder: 'Reply…',
    quick: CANNED,
    orderAttach: true,
    emptyText: 'No messages yet.',
    fetchThread: (after) => api.get(`/admin/support/${userId}${after ? `?after=${encodeURIComponent(after)}` : ''}`),
    send: ({ message, orderNumber }) => api.post(`/admin/support/${userId}`, { message, orderNumber }),
    onChange: (msgs) => { if (thisUser === activeUserId) updateOrderStrip(msgs); },
    onSent: () => refreshLists(),
  });
  renderThreadHead(convo);
  chat.load().then(() => refreshLists()); // opening marks it read, so refresh the badges
}

function renderThreadHead(convo) {
  const user = convo?.user || { name: audience === 'supplier' ? 'Rider' : 'Customer' };
  const head = chat.slot('head');
  const showAssign = audience === 'customer';
  head.innerHTML = `
    <button type="button" class="cx-icon-btn cx-back" id="cx-back" aria-label="Back to conversations"><i class="fa-solid fa-chevron-left"></i></button>
    <span class="cx-avatar">${ChatUI.esc(ChatUI.initials(user.name))}</span>
    <div class="cx-head-text">
      <p class="cx-head-title">${ChatUI.esc(user.name || '')}${audience === 'supplier' ? ' · Rider' : ''}</p>
      <p class="cx-head-sub">${ChatUI.esc(user.phone || user.email || '')}</p>
    </div>
    ${user.phone ? `<a class="cx-icon-btn" href="tel:${ChatUI.esc(user.phone.replace(/[^\d+]/g, ''))}" aria-label="Call"><i class="fa-solid fa-phone"></i></a>` : ''}
    <button type="button" class="cx-icon-btn" id="cx-more" aria-label="More"><i class="fa-solid fa-ellipsis-vertical"></i></button>
    <div class="cx-menu" id="cx-menu" hidden>
      <button type="button" id="m-resolve"><i class="fa-solid fa-check"></i> Mark as resolved</button>
      ${showAssign ? '<button type="button" id="m-assign"><i class="fa-solid fa-motorcycle"></i> Assign delivery</button>' : ''}
      <button type="button" id="m-details"><i class="fa-regular fa-id-card"></i> Contact details</button>
    </div>`;
  const menu = document.getElementById('cx-menu');
  document.getElementById('cx-back').addEventListener('click', closeConversation);
  document.getElementById('cx-more').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.getElementById('m-resolve').addEventListener('click', resolveThread);
  if (showAssign) document.getElementById('m-assign').addEventListener('click', assignDeliveryFlow);
  document.getElementById('m-details').addEventListener('click', () => {
    UI.alert(`${ChatUI.esc(user.email || 'No email on file')}${user.phone ? `<br>${ChatUI.esc(user.phone)}` : ''}`, { title: audience === 'supplier' ? 'Rider details' : 'Customer details' });
  });
}

async function resolveThread() {
  const ok = await UI.confirm('Send a closing note and mark this conversation as resolved?', { title: 'Resolve conversation', confirmText: 'Resolve' });
  if (!ok) return;
  try {
    await api.post(`/admin/support/${activeUserId}`, { message: "Thanks for reaching out. We're marking this as resolved. Let us know if anything else comes up!" });
    chat.load();
    refreshLists();
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
  }
}

function latestOrderNumber(msgs) {
  const withOrder = [...(msgs || [])].reverse().find((m) => m.orderNumber);
  return withOrder?.orderNumber || null;
}

let stripFor = null;
async function updateOrderStrip(msgs) {
  if (!chat) return;
  const banner = chat.slot('banner');
  const orderNumber = latestOrderNumber(msgs);
  if (!orderNumber) { banner.innerHTML = ''; stripFor = null; return; }
  if (stripFor === orderNumber) return;
  stripFor = orderNumber;
  let order = null;
  try { order = (await api.get(`/admin/orders?orderNumber=${encodeURIComponent(orderNumber)}`)).orders?.[0]; } catch (e) { /* ignore */ }
  if (!order || !chat) { banner.innerHTML = ''; return; }
  const mode = order.delivery?.mode === 'CHOWDECK_RELAY'
    ? '<span class="badge badge-pending"><i class="fa-solid fa-motorcycle"></i> Chowdeck</span>'
    : '<span class="badge badge-approved"><i class="fa-solid fa-shop"></i> In-house</span>';
  banner.innerHTML = `
    <div class="cx-order-mini">
      <i class="fa-solid fa-receipt" style="color:var(--orange);"></i>
      <strong>#${ChatUI.esc(order.orderNumber)}</strong>
      <span class="grow">${order.items.map((i) => `${i.quantity} × ${ChatUI.esc(i.name)}`).join(', ')}</span>
      ${mode}
      <strong style="font-family:var(--font-mono);">${currency(order.totalAmount)}</strong>
    </div>`;
}

async function assignDeliveryFlow() {
  const orderNumber = latestOrderNumber(chat.messages);
  if (!orderNumber) { UI.toast('No order referenced in this conversation yet.', { type: 'danger' }); return; }
  if (!suppliers.length) {
    await UI.alert('No delivery riders yet. Add one from Settings → Delivery staff.', { title: 'No riders available' });
    return;
  }
  const supplierId = suppliers[0]._id; // simplest flow: assign to the first available rider
  try {
    const data = await api.get(`/admin/orders?orderNumber=${encodeURIComponent(orderNumber)}`);
    const order = data.orders?.[0];
    if (!order) return;
    await api.patch(`/admin/orders/${order._id}/assign`, { supplierId });
    UI.toast(`Assigned to ${suppliers[0].name}`, { type: 'success' });
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
  }
}

loadSupport();
