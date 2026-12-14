const Settings = require('../models/Settings');

// Settings are read on almost every page load (hours banner, checkout), so
// keep a short in-memory copy. Writes clear it immediately.
let cached = null;
let cachedAt = 0;
const TTL_MS = 15 * 1000;

async function getSettings({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < TTL_MS) return cached;
  let doc = await Settings.findOne();
  if (!doc) doc = await Settings.create({});
  cached = doc;
  cachedAt = Date.now();
  return doc;
}

function clearSettingsCache() {
  cached = null;
}

module.exports = { getSettings, clearSettingsCache };
