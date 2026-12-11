const Order = require('../models/Order');

// GET /api/admin/stats?days=30
// Numbers for the admin Sales page. "Counted" orders are ones that were
// actually accepted and not cancelled; revenue is what customers were
// charged on those (food + delivery + tips).
exports.getStats = async (req, res, next) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    const counted = {
      createdAt: { $gte: since },
      orderStatus: { $in: ['preparing', 'out_for_delivery', 'completed'] },
    };

    const [summary, perDay, topItems, coupons, paidBy, openIssues, statusMix] = await Promise.all([
      Order.aggregate([
        { $match: counted },
        { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: '$totalAmount' }, tips: { $sum: '$tipAmount' }, discounts: { $sum: '$discountAmount' }, deliveryFees: { $sum: '$delivery.fee' } } },
      ]),
      Order.aggregate([
        { $match: counted },
        { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Africa/Lagos' } }, orders: { $sum: 1 }, revenue: { $sum: '$totalAmount' } } },
        { $sort: { _id: 1 } },
      ]),
      Order.aggregate([
        { $match: counted },
        { $unwind: '$items' },
        { $group: { _id: '$items.name', quantity: { $sum: '$items.quantity' }, revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } } } },
        { $sort: { quantity: -1 } },
        { $limit: 8 },
      ]),
      Order.aggregate([
        { $match: { ...counted, couponCode: { $exists: true, $ne: null } } },
        { $group: { _id: '$couponCode', uses: { $sum: 1 }, discount: { $sum: '$discountAmount' } } },
        { $sort: { uses: -1 } },
        { $limit: 6 },
      ]),
      Order.aggregate([
        { $match: { ...counted, paymentMethod: 'bank_transfer' } },
        { $group: { _id: { $ifNull: ['$paymentApprovedBy', 'unconfirmed'] }, orders: { $sum: 1 } } },
      ]),
      Order.countDocuments({ 'delivery.needsReview': true, orderStatus: { $nin: ['completed', 'cancelled'] } }),
      Order.aggregate([
        { $match: { createdAt: { $gte: since } } },
        { $group: { _id: '$orderStatus', orders: { $sum: 1 } } },
      ]),
    ]);

    const s = summary[0] || { orders: 0, revenue: 0, tips: 0, discounts: 0, deliveryFees: 0 };
    res.json({
      days,
      summary: { ...s, _id: undefined, avgOrder: s.orders ? Math.round(s.revenue / s.orders) : 0 },
      perDay: perDay.map((d) => ({ date: d._id, orders: d.orders, revenue: d.revenue })),
      topItems: topItems.map((i) => ({ name: i._id, quantity: i.quantity, revenue: i.revenue })),
      coupons: coupons.map((c) => ({ code: c._id, uses: c.uses, discount: c.discount })),
      paidBy: Object.fromEntries(paidBy.map((p) => [p._id, p.orders])),
      deliveriesNeedingReview: openIssues,
      statusMix: Object.fromEntries(statusMix.map((m) => [m._id, m.orders])),
    });
  } catch (err) {
    next(err);
  }
};
