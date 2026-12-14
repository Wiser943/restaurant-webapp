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
    throw new Error(data.message || 'Something went wrong. Please try again.');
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

// Opens the live-updates socket if the socket.io script loaded; otherwise a
// do-nothing stand-in, so the page still works (just without instant updates).
function getSocket() {
  if (window.io) {
    try { return window.io(); } catch (e) { /* fall through */ }
  }
  return { on() {}, emit() {}, off() {} };
}

// Runs fn every `ms` while the tab is visible (live sockets don't work on
// every host, so lists use this as a safety net), and again when you return.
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
