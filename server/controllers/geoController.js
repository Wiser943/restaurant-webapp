// Address search + reverse lookup, proxied through our own server.
//
// Why a proxy: calling Nominatim straight from the browser is what made
// "use my location" flaky - it needs an identifying User-Agent (browsers
// can't set one), it rate-limits shared client IPs hard, and any failure
// surfaced as a vague client-side error. Here we send a proper User-Agent,
// cache repeat lookups, stay under 1 request/second, and return a clean
// { label, lat, lng } shape.

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const COUNTRY = (process.env.GEOCODER_COUNTRY || 'ng').toLowerCase();
const USER_AGENT = `VCKitchen/1.0 (${process.env.GEOCODER_CONTACT || process.env.CLIENT_URL || 'restaurant-webapp'})`;

const cache = new Map(); // key -> { at, value }
const CACHE_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

let lastCall = 0;
async function throttle() {
  const wait = lastCall + 1100 - Date.now();
  lastCall = Math.max(Date.now(), lastCall + 1100);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

async function lookup(path, params) {
  const url = `${NOMINATIM}${path}?${new URLSearchParams({ format: 'jsonv2', 'accept-language': 'en', ...params })}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  await throttle();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`geocoder ${res.status}`);
    const value = await res.json();
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(url, { at: Date.now(), value });
    return value;
  } finally {
    clearTimeout(timer);
  }
}

// GET /api/geo/search?q=12 Marina Road Lagos
exports.search = async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.status(400).json({ message: 'Type at least 3 characters to search.' });
  try {
    const rows = await lookup('/search', { q, countrycodes: COUNTRY, limit: '5', addressdetails: '0' });
    res.json({
      results: rows.map((r) => ({ label: r.display_name, lat: Number(r.lat), lng: Number(r.lon) })),
    });
  } catch (err) {
    res.status(502).json({ message: "Address search isn't available right now. Drop the pin on the map instead." });
  }
};

// GET /api/geo/reverse?lat=..&lng=..
exports.reverse = async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return res.status(400).json({ message: 'Invalid coordinates.' });
  }
  try {
    // Round to ~1 m so nudging the pin a hair still hits the cache.
    const row = await lookup('/reverse', { lat: lat.toFixed(5), lon: lng.toFixed(5), zoom: '18' });
    if (!row || row.error) return res.json({ label: null });
    res.json({ label: row.display_name });
  } catch (err) {
    res.status(502).json({ message: "Couldn't look up that spot's address. You can type it in." });
  }
};
