const MenuItem = require('../models/MenuItem');
const { getIO } = require('../config/socket');

// GET /api/menu  (public - no auth required)
// Returns everything needed to render the menu for guests AND logged-in users:
// current price, previous price (so the UI can show a "price increased" badge),
// availability ("ready for order"), and the always-on-menu staples.
exports.getMenu = async (req, res, next) => {
  try {
    const { category, available, includeComingSoon } = req.query;
    const filter = {};
    // Coming-soon dishes have their own endpoint; the admin list asks for
    // them explicitly with ?includeComingSoon=true.
    if (includeComingSoon !== 'true') filter.comingSoon = { $ne: true };
    if (category) filter.category = category;
    if (available === 'true') filter.isAvailable = true;

    const items = await MenuItem.find(filter).sort({ isAlwaysOnMenu: -1, category: 1 });
    res.json({ items });
  } catch (err) {
    next(err);
  }
};

// GET /api/menu/popular (public)
// Best sellers over the last 30 days (by quantity ordered). When there is
// not enough order history yet, falls back to the best-rated items so the
// home page row is never empty.
exports.getPopular = async (req, res, next) => {
  try {
    const Order = require('../models/Order');
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const top = await Order.aggregate([
      { $match: { createdAt: { $gte: since }, orderStatus: { $in: ['preparing', 'out_for_delivery', 'completed'] } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.menuItem', qty: { $sum: '$items.quantity' } } },
      { $sort: { qty: -1 } },
      { $limit: 12 },
    ]);
    const ids = top.map((t) => t._id).filter(Boolean);
    let items = ids.length ? await MenuItem.find({ _id: { $in: ids }, isAvailable: true, comingSoon: { $ne: true } }) : [];
    const order = new Map(ids.map((id, i) => [String(id), i]));
    items.sort((a, b) => order.get(String(a._id)) - order.get(String(b._id)));
    if (items.length < 4) {
      const more = await MenuItem.find({ isAvailable: true, comingSoon: { $ne: true }, _id: { $nin: items.map((i) => i._id) } }).sort({ ratingAvg: -1, ratingCount: -1 }).limit(8 - items.length);
      items = items.concat(more);
    }
    res.json({ items: items.slice(0, 8) });
  } catch (err) {
    next(err);
  }
};

// GET /api/menu/coming-soon (public)
// Dishes the kitchen has announced but not launched. Soonest first; ones
// with no date come last, newest announcement first.
exports.getComingSoon = async (req, res, next) => {
  try {
    const items = await MenuItem.find({ comingSoon: true }).sort({ createdAt: -1 });
    items.sort((a, b) => {
      const da = a.expectedDate ? new Date(a.expectedDate).getTime() : Infinity;
      const db = b.expectedDate ? new Date(b.expectedDate).getTime() : Infinity;
      return da - db;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
};

// GET /api/menu/:id (public)
exports.getMenuItem = async (req, res, next) => {
  try {
    const item = await MenuItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Menu item not found.' });
    res.json({ item });
  } catch (err) {
    next(err);
  }
};

// POST /api/menu (admin only)
exports.createMenuItem = async (req, res, next) => {
  try {
    const body = { ...req.body };
    if (body.comingSoon) body.isAvailable = false; // can't be ordered until launched
    if (!body.expectedDate) body.expectedDate = null;
    const item = await MenuItem.create(body);
    getIO().emit('menu:created', item);
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
};

// PUT /api/menu/:id (admin only)
// Handles price changes specially so previousPrice/priceUpdatedAt stay accurate.
exports.updateMenuItem = async (req, res, next) => {
  try {
    const item = await MenuItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Menu item not found.' });

    const { currentPrice, ...rest } = req.body;
    if ('expectedDate' in rest && !rest.expectedDate) rest.expectedDate = null;
    Object.assign(item, rest);
    if (item.comingSoon) item.isAvailable = false;

    if (currentPrice !== undefined) {
      item.updatePrice(currentPrice);
    }

    await item.save();

    // Broadcast to every connected client (logged in or not) in real time
    getIO().emit('menu:updated', item);

    res.json({ item });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/menu/:id/launch (admin only)  { notify?: boolean }
// Turns a coming-soon dish into a normal, orderable menu item. Optionally
// sends a push to customers who allow promotion notifications.
exports.launchMenuItem = async (req, res, next) => {
  try {
    const item = await MenuItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Menu item not found.' });
    if (!item.comingSoon) return res.status(400).json({ message: 'This dish is already on the menu.' });
    if (!(item.currentPrice > 0)) {
      return res.status(400).json({ message: 'Set a price before launching this dish (Edit, then Price).' });
    }

    item.comingSoon = false;
    item.isAvailable = true;
    item.expectedDate = null;
    item.priceUpdatedAt = new Date();
    await item.save();
    getIO().emit('menu:updated', item);

    if (req.body?.notify) {
      const PushSubscription = require('../models/PushSubscription');
      const { sendPushToUser } = require('../utils/sendPush');
      const userIds = (await PushSubscription.distinct('user', { role: 'customer' })).slice(0, 1000);
      await Promise.allSettled(userIds.map((id) => sendPushToUser(id, {
        title: `New on the menu: ${item.name}`,
        body: item.teaser || 'Now available to order.',
        url: `/item.html?id=${item._id}`,
        tag: `launch-${item._id}`,
      }, { category: 'promo' })));
    }
    res.json({ item });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/menu/:id/availability (admin only) - quick toggle for "ready for order"
exports.toggleAvailability = async (req, res, next) => {
  try {
    const item = await MenuItem.findById(req.params.id);
    if (!item) return res.status(404).json({ message: 'Menu item not found.' });

    item.isAvailable = req.body.isAvailable ?? !item.isAvailable;
    await item.save();

    getIO().emit('menu:updated', item);
    res.json({ item });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/menu/:id (admin only)
exports.deleteMenuItem = async (req, res, next) => {
  try {
    const item = await MenuItem.findByIdAndDelete(req.params.id);
    if (!item) return res.status(404).json({ message: 'Menu item not found.' });

    getIO().emit('menu:deleted', { id: item._id });
    res.json({ message: 'Menu item deleted.' });
  } catch (err) {
    next(err);
  }
};
