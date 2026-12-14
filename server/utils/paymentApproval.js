const { getIO } = require('../config/socket');
const chowdeck = require('../services/chowdeckClient');
const { sendPushToUser } = require('./sendPush');

/**
 * The one place an order's payment becomes "approved" and the order moves
 * into "preparing". Used by both the admin's Approve button and the
 * automatic screenshot check, so they can never drift apart.
 *
 * @param {Document} order   Order with `user` populated (name/phone/email)
 * @param {{ adminId?: ObjectId, by: 'admin'|'ai' }} who
 */
async function confirmPayment(order, { adminId = null, by = 'admin' } = {}) {
  order.paymentStatus = 'approved';
  order.orderStatus = 'preparing';
  order.paymentApprovedBy = by;
  order.paymentReviewedBy = adminId || undefined;
  order.paymentReviewedAt = new Date();

  // Only once the customer has actually paid do we summon the Chowdeck
  // rider. Everything before this was just a quote.
  if (order.delivery?.mode === 'CHOWDECK_RELAY' && order.delivery?.chowdeck?.feeId && !order.delivery.chowdeck.deliveryReference) {
    try {
      const deliveryReference = `MT-${order.orderNumber}`; // must be unique per Chowdeck's docs
      const note = [order.deliveryNote, order.notes].filter(Boolean).join(' | ');
      const result = await chowdeck.createDelivery({
        feeId: order.delivery.chowdeck.feeId,
        reference: deliveryReference,
        itemType: 'Food',
        customerDeliveryNote: note || undefined,
        estimatedOrderAmount: order.totalAmount,
        destination: {
          name: order.user.name,
          phone: order.user.phone || '',
          email: order.user.email,
        },
      });
      order.delivery.chowdeck.deliveryReference = result.deliveryReference || deliveryReference;
      order.delivery.chowdeck.deliveryId = result.deliveryId;
      order.delivery.chowdeck.status = result.status;
      order.delivery.chowdeck.friendlyStatus = 'A Chowdeck rider has been requested for this order.';
    } catch (err) {
      // Approval still succeeds if Chowdeck is briefly down; the admin sees
      // the message and can retry from the order.
      console.error(`[confirmPayment] Chowdeck Create Delivery failed for ${order.orderNumber}:`, err.message);
      order.delivery.chowdeck.friendlyStatus = 'Could not reach Chowdeck to request a rider — retry from the order.';
    }
  }

  await order.save();

  const userId = order.user._id || order.user;
  getIO().to(`user:${userId}`).emit('order:statusChanged', order);
  getIO().to('admins').emit('order:updated', order);
  sendPushToUser(userId, {
    title: `Order #${order.orderNumber} confirmed`,
    body: 'Your payment was approved — your order is being prepared.',
    url: `/order.html?id=${order._id}`,
    tag: `order-${order._id}`,
  }, { category: 'order' }).catch((err) => console.error('[confirmPayment] push failed:', err.message));

  return order;
}

module.exports = { confirmPayment };
