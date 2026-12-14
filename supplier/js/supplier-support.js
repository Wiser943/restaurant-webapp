// Rider support chat (supplier/support.html): the rider's own private thread
// with the restaurant (payouts, account questions, anything not tied to one
// delivery). Uses the same ChatUI as the customer and admin screens.

let currentUser = null;
let chat = null;

async function loadSupplierSupport() {
  currentUser = await requireSupplier();
  if (!currentUser) return;

  const root = document.getElementById('chat-root');
  chat = ChatUI.create(root, {
    me: 'supplier',
    placeholder: 'Message the restaurant',
    emptyText: 'No messages yet. Ask about a payout, your account, or anything else. The restaurant will reply here.',
    orderAttach: true,
    quick: [
      { icon: 'fa-sack-dollar', label: 'Payout', text: 'I have a question about my payout.' },
      { icon: 'fa-motorcycle', label: 'A delivery', text: 'I need help with a delivery.' },
      { icon: 'fa-user-gear', label: 'My account', text: 'I need help with my account.' },
    ],
    fetchThread: (after) => api.get(`/supplier/support${after ? `?after=${encodeURIComponent(after)}` : ''}`),
    send: ({ message, orderNumber }) => api.post('/supplier/support', { message, orderNumber }),
  });
  ChatUI.fit(root, 0);

  chat.slot('head').innerHTML = `
    <a class="cx-icon-btn" href="index.html" aria-label="Back to deliveries"><i class="fa-solid fa-chevron-left"></i></a>
    <span class="cx-avatar"><i class="fa-solid fa-store"></i></span>
    <div class="cx-head-text">
      <p class="cx-head-title">VC Kitchen</p>
      <p class="cx-head-sub">Restaurant support for riders</p>
    </div>`;

  chat.load();

  const socket = getSocket();
  socket.emit('join:user', currentUser._id);
  socket.on('support:message', (msg) => {
    const owner = typeof msg.user === 'string' ? msg.user : msg.user?._id;
    if (owner === currentUser._id) chat.receive(msg);
  });
}

loadSupplierSupport();
