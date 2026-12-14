// Small helper for talking to our own backend.
// Because the website and the API are served by the SAME Node app,
// we can just use "/api/..." - no need for a full web address.

const API_BASE = 'https://restaurant-webapp-gray.vercel.app/api';

async function apiRequest(path, options = {}) {
  const res = await fetch(API_BASE + path, {
    credentials: 'include', // sends the login cookie automatically
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });

  let data = {};
  try { data = await res.json(); } catch (e) { /* no body */ }

  if (!res.ok) {
    const err = new Error(data.message || 'Something went wrong. Please try again.');
    err.status = res.status;
    throw err;
  }
  // Anything that changes the cart tells the page (the desktop cart panel and
  // the badge listen for this), except favourites which live under /cart too.
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && path.startsWith('/cart') && !path.startsWith('/cart/favorites')) {
    window.dispatchEvent(new CustomEvent('cart:changed'));
  }
  return data;
}

const api = {
  get: (path) => apiRequest(path),
  post: (path, body) => apiRequest(path, { method: 'POST', body: JSON.stringify(body) }),
  put: (path, body) => apiRequest(path, { method: 'PUT', body: JSON.stringify(body) }),
  patch: (path, body) => apiRequest(path, { method: 'PATCH', body: JSON.stringify(body) }),
  del: (path) => apiRequest(path, { method: 'DELETE' }),
};

// Format a number as Naira currency, e.g. 4500 -> "₦4,500"
function currency(amount) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(amount);
}

// Re-adds every line from a past order to the current cart, one call per
// line (the cart API only accepts one item at a time). Items that have
// since gone unavailable or been removed from the menu are skipped rather
// than failing the whole reorder - the caller gets a summary either way.
async function reorderToCart(items) {
  let added = 0;
  let skipped = 0;
  for (const item of items) {
    try {
      await api.post('/cart', {
        menuItemId: item.menuItem,
        quantity: item.quantity,
        extras: item.extras,
      });
      added += 1;
    } catch (e) {
      skipped += 1;
    }
  }
  return { added, skipped };
}

// Opens the live-updates socket if the socket.io script managed to load.
// If it didn't (offline, blocked CDN, hosting without websockets) we hand
// back a do-nothing stand-in so the page still loads instead of crashing.
function getSocket() {
  if (window.io) {
    try { return window.io(); } catch (e) { /* fall through */ }
  }
  return { on() {}, emit() {}, off() {} };
}

// Runs fn every `ms` while the tab is visible. Live sockets don't work on
// every host (Vercel can't hold them open), so pages that need fresh data
// use this as a safety net; it is cheap and stops when the tab is hidden.
function pollWhileVisible(fn, ms) {
  let timer = null;
  const tick = async () => {
    if (!document.hidden) { try { await fn(); } catch (e) { /* try again next time */ } }
    timer = setTimeout(tick, ms);
  };
  timer = setTimeout(tick, ms);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) fn().catch(() => {}); });
  return () => clearTimeout(timer);
}

// Is the kitchen open? hours/busy/meal-of-the-day, cached for the page's life.
let _siteStatusPromise = null;
function getSiteStatus() {
  if (!_siteStatusPromise) {
    _siteStatusPromise = api.get('/settings/public').catch(() => null);
  }
  return _siteStatusPromise;
}

// "Expected Fri 20 Dec", or just "Coming soon" when there is no date (or it has passed).
function expectedLabel(dateStr) {
  if (!dateStr) return 'Coming soon';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime()) || d.getTime() < Date.now() - 24 * 3600 * 1000) return 'Coming soon';
  return `Expected ${d.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short' })}`;
}

// If someone lands on ANY page from an invite link (?ref=CODE), remember the
// code so it is still filled in when they get round to signing up.
(function rememberInviteCode() {
  try {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref && /^[A-Za-z0-9]{4,12}$/.test(ref)) {
      localStorage.setItem('vck_ref', JSON.stringify({ code: ref.toUpperCase(), at: Date.now() }));
    }
  } catch (e) { /* storage blocked: the code in the URL still works on the signup page */ }
})();

function savedInviteCode() {
  try {
    const v = JSON.parse(localStorage.getItem('vck_ref') || 'null');
    if (v && Date.now() - v.at < 30 * 24 * 3600 * 1000) return v.code;
  } catch (e) { /* ignore */ }
  return null;
}
