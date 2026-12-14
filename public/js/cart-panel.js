// Desktop order panel (right-hand side of the menu, like a till screen).
// Shows what is in the cart with +/- buttons and the total, so people can
// build an order without leaving the menu. Only visible on wide screens
// (see "Desktop shell" in css/style.css); phones use the cart page.
//
// A page opts in with <body data-cart-panel>.

(function () {
  if (!document.body.hasAttribute('data-cart-panel')) return;

  const panel = document.createElement('aside');
  panel.id = 'cart-panel';
  panel.className = 'cart-panel';
  panel.setAttribute('aria-label', 'Your order');
  document.body.appendChild(panel);
  document.body.classList.add('has-cart-panel');

  let isGuest = true;
  let lines = [];
  let busy = false;

  const esc = (s) => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
  const lineId = (l) => l._id || l.lineId;
  const lineTotal = (l) => {
    const base = (l.menuItem?.currentPrice ?? l.priceAtAdd) * l.quantity;
    return base + (l.extras || []).reduce((s, e) => s + e.price * e.quantity, 0);
  };

  async function load() {
    try {
      await api.get('/auth/me');
      isGuest = false;
      lines = (await api.get('/cart')).cart.items || [];
    } catch (e) {
      isGuest = true;
      lines = window.GuestCart ? GuestCart.getItems() : [];
    }
    render();
  }

  function render() {
    const count = lines.reduce((n, l) => n + l.quantity, 0);
    const total = lines.reduce((n, l) => n + lineTotal(l), 0);

    panel.innerHTML = `
      <div class="cp-head">
        <h2 class="display">Your order</h2>
        <span class="cp-chip"><i class="fa-solid fa-motorcycle"></i> Delivery</span>
      </div>
      <div class="cp-lines">
        ${lines.length ? lines.map((l) => `
          <div class="cp-line" data-id="${esc(lineId(l))}">
            <span class="cp-thumb">${l.menuItem?.images?.[0] ? `<img src="${esc(l.menuItem.images[0])}" alt="" />` : esc((l.menuItem?.name || '?').charAt(0))}</span>
            <div class="cp-info">
              <p class="cp-name">${esc(l.menuItem?.name || 'Item')}</p>
              ${l.extras?.length ? `<p class="cp-extras">${l.extras.map((e) => `+ ${e.quantity} × ${esc(e.name)}`).join(', ')}</p>` : ''}
              <div class="cp-row">
                <span class="cp-price">${currency(lineTotal(l))}</span>
                <span class="cp-stepper">
                  <button type="button" data-act="dec" aria-label="Fewer"><i class="fa-solid fa-minus"></i></button>
                  <span>${l.quantity}</span>
                  <button type="button" data-act="inc" aria-label="More"><i class="fa-solid fa-plus"></i></button>
                </span>
              </div>
            </div>
            <button type="button" class="cp-remove" data-act="del" aria-label="Remove"><i class="fa-solid fa-xmark"></i></button>
          </div>`).join('') : `
          <div class="cp-empty"><i class="fa-solid fa-bag-shopping"></i><p>Your order is empty</p><small>Tap “Add to cart” on a dish to start.</small></div>`}
      </div>
      <div class="cp-foot">
        <div class="cp-total-row"><span>${count} item${count === 1 ? '' : 's'}</span><span>Subtotal</span></div>
        <div class="cp-total"><span>Total</span><strong>${currency(total)}</strong></div>
        <p class="cp-note">Delivery is worked out at checkout.</p>
        <a class="btn btn-primary btn-block ${lines.length ? '' : 'is-disabled'}" href="${isGuest ? 'cart.html' : 'checkout.html'}" ${lines.length ? '' : 'aria-disabled="true" tabindex="-1"'}>${isGuest ? 'View cart & log in' : 'Checkout'} <i class="fa-solid fa-arrow-right"></i></a>
      </div>`;
  }

  panel.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn || busy) return;
    const id = btn.closest('.cp-line').dataset.id;
    const line = lines.find((l) => String(lineId(l)) === id);
    if (!line) return;
    const next = btn.dataset.act === 'inc' ? line.quantity + 1 : btn.dataset.act === 'dec' ? line.quantity - 1 : 0;
    busy = true;
    try {
      if (isGuest) {
        if (next <= 0) GuestCart.remove(id); else GuestCart.updateQuantity(id, next);
      } else if (next <= 0) {
        await api.del(`/cart/${id}`);
      } else {
        await api.put(`/cart/${id}`, { quantity: next });
      }
    } catch (err) {
      UI.toast(err.message, { type: 'danger' });
    } finally {
      busy = false;
      load();
    }
  });

  // Anything that changes the cart anywhere on the page (see api.js / guest-cart.js).
  let reloadTimer = null;
  window.addEventListener('cart:changed', () => {
    if (busy) return; // we reload ourselves right after our own change
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(load, 150);
  });

  render();
  load();
})();
