const Settings = require('../models/Settings');
const { getSettings, clearSettingsCache } = require('../utils/settings');
const { describeStatus, TZ } = require('../utils/hours');
const { isConfigured } = require('../utils/paymentVerifier');

// GET /api/settings/public  (no login)
// What the storefront needs: open/closed right now, busy notice, the
// opening-hours table and the meal-of-the-day spotlight.
exports.getPublicSettings = async (req, res, next) => {
  try {
    const s = await getSettings();
    await s.populate('mealOfTheDay.menuItem', 'name images currentPrice isAvailable category');
    const motd = s.mealOfTheDay?.menuItem;
    res.json({
      status: describeStatus(s),
      busy: s.busy?.enabled
        ? { extraMinutes: s.busy.extraMinutes, message: s.busy.message }
        : null,
      hours: s.hours?.enabled ? s.hours.days : null,
      timezone: TZ,
      autoPaymentCheck: Boolean(s.autoVerify?.enabled && isConfigured()),
      autoPaymentMaxAmount: s.autoVerify?.maxAmount ?? null,
      mealOfTheDay: motd && motd.isAvailable
        ? { item: motd, tagline: s.mealOfTheDay.tagline || '' }
        : null,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/admin/settings
exports.getAdminSettings = async (req, res, next) => {
  try {
    const s = await getSettings({ fresh: true });
    res.json({
      settings: s,
      geminiConfigured: isConfigured(),
      status: describeStatus(s),
    });
  } catch (err) {
    next(err);
  }
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const num = (v, { min = 0, max = 1e9, fallback }) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// PUT /api/admin/settings   (send only the sections you want to change)
exports.updateAdminSettings = async (req, res, next) => {
  try {
    const b = req.body || {};
    const s = await getSettings({ fresh: true });

    if (b.autoVerify) {
      const a = b.autoVerify;
      if (a.enabled !== undefined) s.autoVerify.enabled = Boolean(a.enabled);
      if (a.maxAmount !== undefined) s.autoVerify.maxAmount = a.maxAmount === null || a.maxAmount === '' ? null : num(a.maxAmount, { min: 0, fallback: null });
      if (a.maxAgeMinutes !== undefined) s.autoVerify.maxAgeMinutes = num(a.maxAgeMinutes, { min: 5, max: 240, fallback: 30 });
    }

    if (b.hours) {
      if (b.hours.enabled !== undefined) s.hours.enabled = Boolean(b.hours.enabled);
      if (Array.isArray(b.hours.days) && b.hours.days.length === 7) {
        for (const d of b.hours.days) {
          if (d.open && !TIME.test(d.open)) return res.status(400).json({ message: 'Opening times must look like 09:00.' });
          if (d.close && !TIME.test(d.close)) return res.status(400).json({ message: 'Closing times must look like 21:00.' });
        }
        s.hours.days = b.hours.days.map((d) => ({ closed: Boolean(d.closed), open: d.open || '09:00', close: d.close || '21:00' }));
      }
    }

    if (b.ordersPaused !== undefined) s.ordersPaused = Boolean(b.ordersPaused);
    if (b.pausedMessage !== undefined) s.pausedMessage = String(b.pausedMessage).slice(0, 160);

    if (b.busy) {
      if (b.busy.enabled !== undefined) s.busy.enabled = Boolean(b.busy.enabled);
      if (b.busy.extraMinutes !== undefined) s.busy.extraMinutes = num(b.busy.extraMinutes, { min: 0, max: 180, fallback: 15 });
      if (b.busy.message !== undefined) s.busy.message = String(b.busy.message).slice(0, 160);
    }

    if (b.mealOfTheDay) {
      if (b.mealOfTheDay.menuItem !== undefined) s.mealOfTheDay.menuItem = b.mealOfTheDay.menuItem || null;
      if (b.mealOfTheDay.tagline !== undefined) s.mealOfTheDay.tagline = String(b.mealOfTheDay.tagline).slice(0, 80);
    }

    if (b.rewards) {
      const r = b.rewards;
      if (r.pointsPerHundredNaira !== undefined) s.rewards.pointsPerHundredNaira = num(r.pointsPerHundredNaira, { min: 0, max: 50, fallback: 1 });
      if (r.referralRewardNaira !== undefined) s.rewards.referralRewardNaira = num(r.referralRewardNaira, { min: 0, max: 20000, fallback: 500 });
      if (r.referralMinOrder !== undefined) s.rewards.referralMinOrder = num(r.referralMinOrder, { min: 0, fallback: 2000 });
      if (r.pointValueNaira !== undefined) s.rewards.pointValueNaira = num(r.pointValueNaira, { min: 0, max: 100, fallback: 3 });
    }

    s.markModified('hours');
    await s.save();
    clearSettingsCache();
    res.json({ settings: s, geminiConfigured: isConfigured(), status: describeStatus(s) });
  } catch (err) {
    next(err);
  }
};
