const Order = require('../models/Order');
const Cart = require('../models/Cart');
const MenuItem = require('../models/MenuItem');
const { getIO } = require('../config/socket');
const generateOrderNumber = require('../utils/generateOrderNumber');
const { resolveDelivery } = require('./deliveryController');
const { normalizeCoords } = require('../utils/geo');
const { sendPushToRole } = require('../utils/sendPush');
const { validateCouponForUser } = require('./couponController');
const Coupon = require('../models/Coupon');
const PaymentInfo = require('../models/PaymentInfo');
const { getSettings } = require('../utils/settings');
const { describeStatus, isWithinSchedule } = require('../utils/hours');
const verifier = require('../utils/paymentVerifier');
const { confirmPayment } = require('../utils/paymentApproval');

// Generates an orderNumber and retries on the (very unlikely) chance of a
// collision, since it's a short code rather than a full UUID.
async function uniqueOrderNumber() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const candidate = generateOrderNumber();
    const exists = await Order.exists({ orderNumber: candidate });
    if (!exists) return candidate;
  }
  // Extremely unlikely fallback - append extra randomness.
  return `${generateOrderNumber()}${Date.now().toString(36).toUpperCase()}`;
}

// POST /api/orders
// Creates an order from the user's current cart (or a directly-passed item list).
// Nothing payment-related is shown to the customer at this point — no
// account number, no "pay now" screen. The order just goes to the admin for
// review (reviewStatus: "pending"); the customer only sees a payment screen
// (or lands straight in "preparing", for pay-on-delivery) once an admin has
// stamped it via PATCH /admin/orders/:id/review-approve.
exports.placeOrder = async (req, res, next) => {
  try {
    const { addressId, deliveryAddress: manualAddress, notes, paymentMethod, customerLocation, couponCode, scheduledFor, tipAmount } = req.body;

    // --- Are we taking orders? (opening hours + the admin's pause switch) ---
    // A scheduled order is fine while closed, as long as it is booked for a
    // time we will be open. Pausing blocks everything.
    const settings = await getSettings();
    const openNow = describeStatus(settings);
    if (!openNow.open) {
      const scheduledOk = !openNow.paused && scheduledFor && !Number.isNaN(new Date(scheduledFor).getTime())
        && isWithinSchedule(settings.hours, new Date(scheduledFor));
      if (!scheduledOk) {
        return res.status(400).json({
          message: `${openNow.message}${openNow.paused ? '' : ' You can still schedule an order for when we are open.'}`,
          code: 'KITCHEN_CLOSED',
        });
      }
    }

    // --- Schedule for later (optional) ---
    let scheduledForDate = null;
    if (scheduledFor) {
      const parsed = new Date(scheduledFor);
      const minLeadMs = 30 * 60 * 1000; // at least 30 minutes' notice
      const maxLeadMs = 7 * 24 * 60 * 60 * 1000; // no more than a week out
      if (Number.isNaN(parsed.getTime())) {
        return res.status(400).json({ message: 'Invalid scheduled delivery time.' });
      }
      const diff = parsed.getTime() - Date.now();
      if (diff < minLeadMs) {
        return res.status(400).json({ message: "Scheduled orders need at least 30 minutes' notice." });
      }
      if (diff > maxLeadMs) {
        return res.status(400).json({ message: 'Scheduled orders can only be placed up to a week in advance.' });
      }
      scheduledForDate = parsed;
    }

    // Address must come from the customer's saved profile addresses (max 2,
    // managed on the Addresses page) — resolved here, never trusted as raw
    // freeform text from the checkout form itself.
    let deliveryAddress = null;
    let pinnedCoords = null; // the delivery point we price against
    let deliveryNote = '';
    if (addressId) {
      const saved = req.user.addresses?.id ? req.user.addresses.id(addressId) : req.user.addresses?.find((a) => String(a._id) === String(addressId));
      if (!saved) return res.status(400).json({ message: 'That saved address could not be found. Please pick another.' });
      deliveryAddress = saved.address;
      deliveryNote = saved.note || '';
      if (Number.isFinite(saved.lat) && Number.isFinite(saved.lng)) {
        pinnedCoords = { lat: saved.lat, lng: saved.lng };
      }
    } else if (manualAddress && manualAddress.trim().split(/\s+/).filter(Boolean).length >= 4) {
      // Fallback: a manually-typed address (e.g. the geolocation tool failed
      // while adding one to the profile) — still requires a minimum of 4 words.
      deliveryAddress = manualAddress.trim();
    } else {
      return res.status(400).json({ message: 'Please choose a saved delivery address, or add one first.' });
    }

    const chosenPaymentMethod = paymentMethod === 'pay_on_delivery' ? 'pay_on_delivery' : 'bank_transfer';

    const cart = await Cart.findOne({ user: req.user._id }).populate('items.menuItem');
    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ message: 'Your cart is empty.' });
    }

    const orderItems = [];
    let totalAmount = 0;

    for (const cartItem of cart.items) {
      const menuItem = cartItem.menuItem;
      if (!menuItem || !menuItem.isAvailable || menuItem.comingSoon) {
        return res.status(400).json({ message: `${menuItem?.name || 'An item'} is no longer available.` });
      }
      // Use the CURRENT price at checkout time, not the stale priceAtAdd,
      // so the customer is always charged the live price.
      const extras = (cartItem.extras || []).map((e) => ({
        name: e.name,
        price: e.price,
        quantity: e.quantity,
      }));
      const extrasTotal = extras.reduce((s, e) => s + e.price * e.quantity, 0);

      orderItems.push({
        menuItem: menuItem._id,
        name: menuItem.name,
        price: menuItem.currentPrice,
        quantity: cartItem.quantity,
        extras,
      });
      totalAmount += menuItem.currentPrice * cartItem.quantity + extrasTotal;
    }

    // --- Promo code (applied to the food subtotal only, before delivery fee) ---
    // Re-validated from scratch here — the /coupons/validate call at checkout
    // was only ever a preview, never trusted for the actual charge.
    let appliedCoupon = null;
    let discountAmount = 0;
    if (couponCode) {
      try {
        const { coupon, discount } = await validateCouponForUser({
          code: couponCode,
          subtotal: totalAmount,
          userId: req.user._id,
        });
        appliedCoupon = coupon;
        discountAmount = discount;
        totalAmount -= discountAmount;
      } catch (err) {
        return res.status(400).json({ message: err.message });
      }
    }

    // --- Delivery routing (Dual-Delivery Proximity Logic) ---
    // Recomputed here from scratch, server-side, using the food subtotal
    // above — NEVER trust a fee/mode the client might have sent from an
    // earlier /api/delivery/quote call, since that's just a preview. This is
    // the one place a delivery fee actually gets attached to a real order.
    // The delivery point is the saved address's pin. A location the browser
    // sent is only a fallback for older addresses that were never pinned -
    // otherwise someone ordering to a far address from their couch next door
    // would get the free in-house rate.
    let coordsSource = pinnedCoords;
    if (!coordsSource && customerLocation) {
      try { coordsSource = normalizeCoords(customerLocation); } catch (e) { coordsSource = null; }
    }
    if (!coordsSource) {
      return res.status(400).json({
        message: 'Please pin this address on the map before ordering, so we can work out delivery.',
        code: 'ADDRESS_NOT_PINNED',
      });
    }

    let delivery = { mode: 'IN_HOUSE', fee: 0 };
    {
      try {
        const { lat, lng } = coordsSource;
        const resolved = await resolveDelivery({
          customerLat: lat,
          customerLng: lng,
          orderSubtotal: totalAmount,
        });
        delivery = {
          mode: resolved.mode,
          customerLocation: { lat, lng },
          distanceKm: resolved.distanceKm,
          fee: resolved.fee,
          etaMinutes: resolved.etaMinutes,
          etaAt: resolved.etaAt,
          chowdeck: resolved.mode === 'CHOWDECK_RELAY' ? { feeId: resolved.chowdeck.feeId } : undefined,
        };
      } catch (err) {
        // Don't let a flaky Chowdeck quote or bad coordinates block checkout
        // entirely — fall back to in-house/₦0 and let an admin sort out
        // delivery manually, rather than losing the order altogether.
        console.error('[placeOrder] delivery resolution failed, falling back to IN_HOUSE:', err.message);
        delivery = { mode: 'IN_HOUSE', fee: 0, customerLocation: { lat: coordsSource.lat, lng: coordsSource.lng }, needsReview: true };
      }
    }
    // Busy mode: still open, but pad the estimate we show.
    if (settings.busy?.enabled && delivery.etaMinutes) {
      delivery.etaMinutes += settings.busy.extraMinutes || 0;
      if (delivery.etaAt) delivery.etaAt = new Date(new Date(delivery.etaAt).getTime() + (settings.busy.extraMinutes || 0) * 60000);
    }
    // The delivery fee (₦0 for in-house, Chowdeck's exact fare for relay) is
    // added straight onto what the customer is asked to pay.
    totalAmount += delivery.fee;

    // Optional rider tip: whole Naira, capped so a typo can't charge ₦5,000,000.
    const tip = Math.max(0, Math.min(Math.round(Number(tipAmount) || 0), 10000));
    totalAmount += tip;

    // "Pay after delivery" is only ever offered when the customer is close
    // enough for our own in-house delivery — never on a Chowdeck Relay order,
    // where a third-party rider fare is already on the line. Enforced here
    // server-side, not just hidden in the UI.
    if (chosenPaymentMethod === 'pay_on_delivery' && delivery.mode !== 'IN_HOUSE') {
      return res.status(400).json({ message: 'Pay after delivery is only available for nearby addresses. Please pay by bank transfer instead.' });
    }

    const orderNumber = await uniqueOrderNumber();

    const order = await Order.create({
      orderNumber,
      user: req.user._id,
      items: orderItems,
      totalAmount,
      originalTotalAmount: totalAmount,
      paymentMethod: chosenPaymentMethod,
      deliveryAddress,
      deliveryNote: deliveryNote || undefined,
      tipAmount: tip,
      notes,
      delivery,
      couponCode: appliedCoupon?.code,
      discountAmount,
      scheduledFor: scheduledForDate,
      reviewStatus: 'pending',
      paymentStatus: 'pending',
      orderStatus: 'pending',
    });

    // Clear the cart now that the order has been placed
    cart.items = [];
    await cart.save();

    // Record that this code was used, so usageLimit/perUserLimit checks on
    // future orders see it. Doesn't block the order if this fails.
    if (appliedCoupon) {
      Coupon.updateOne({ _id: appliedCoupon._id }, { $inc: { timesUsed: 1 } }).catch((err) =>
        console.error('[placeOrder] coupon usage increment failed:', err.message)
      );
    }

    // Notify admins in real time that a new order needs review — both via
    // the socket (for an open dashboard tab) and a real push notification
    // (in case no admin currently has the tab open).
    getIO().to('admins').emit('order:new', order);
    sendPushToRole('admin', {
      title: 'New order received',
      body: `Order #${order.orderNumber} — ${currencyLabel(totalAmount)}`,
      url: `/admin/index.html`,
      tag: 'new-order',
    }).catch((err) => console.error('[placeOrder] push failed:', err.message));

    res.status(201).json({ order, message: 'Order submitted for review.' });
  } catch (err) {
    next(err);
  }
};

// POST /api/orders/:id/payment-proof  { screenshotUrl? }
// Called once the customer has been shown the account details (i.e. after
// an admin has stamped the order and paymentStatus is "awaiting_payment")
// and says they've sent the transfer. The screenshot itself is uploaded
// client-side straight to ImgBB — we only ever store the resulting URL, and
// it's optional ("proof is optional" per spec), so this still works if
// screenshotUrl is omitted.
exports.submitPaymentProof = async (req, res, next) => {
  try {
    const { screenshotUrl } = req.body;
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });
    if (order.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to update this order.' });
    }
    if (order.paymentMethod !== 'bank_transfer') {
      return res.status(400).json({ message: 'This order does not need a payment proof.' });
    }
    if (order.reviewStatus !== 'approved') {
      return res.status(400).json({ message: 'This order has not been approved yet — please wait for confirmation first.' });
    }
    if (order.paymentStatus === 'approved') {
      return res.status(400).json({ message: 'This order has already been paid.' });
    }

    if (screenshotUrl) order.paymentProofUrl = screenshotUrl;
    order.paymentStatus = 'proof_submitted';
    order.paymentSubmittedAt = new Date();

    // --- Automatic check (only if the admin switched it on) ---
    // It can approve, never reject: anything it is unsure about stays
    // "proof_submitted" for an admin, exactly as when this feature is off.
    let autoVerified = false;
    const settings = await getSettings();
    if (settings.autoVerify?.enabled && order.paymentProofUrl && order.orderStatus !== 'cancelled') {
      if (!verifier.isConfigured()) {
        order.paymentCheck = { result: 'skipped', reasons: ['GEMINI_API_KEY is not set on the server.'], checkedAt: new Date() };
      } else {
        autoVerified = await runAutoCheck(order, settings);
      }
    }

    if (autoVerified) {
      await order.populate('user', 'name phone email');
      await confirmPayment(order, { by: 'ai' });
    } else {
      await order.save();
      getIO().to('admins').emit('order:updated', order);
    }

    res.json({
      order,
      autoVerified,
      message: autoVerified
        ? 'Payment confirmed. Your order is being prepared.'
        : "Thanks — we'll confirm your payment shortly.",
    });
  } catch (err) {
    next(err);
  }
};

// Reads the screenshot with Gemini and judges it against this order. Fills
// order.paymentCheck either way; returns true only when it is safe to approve.
async function runAutoCheck(order, settings) {
  const check = { result: 'needs_admin', reasons: [], checkedAt: new Date() };
  try {
    const image = await verifier.fetchProofImage(order.paymentProofUrl);
    check.imageHash = image.hash;

    const receipt = await verifier.extractReceipt(image);
    check.reference = receipt.reference ? String(receipt.reference).trim() : undefined;
    check.amountRead = typeof receipt.amount === 'number' ? receipt.amount : undefined;

    // The same receipt (same file, or same bank reference) can only pay for one order.
    const same = [{ 'paymentCheck.imageHash': image.hash }];
    if (check.reference) same.push({ 'paymentCheck.reference': check.reference });
    const duplicate = await Order.findOne({ _id: { $ne: order._id }, $or: same }).select('orderNumber');

    const paymentInfo = await PaymentInfo.findOne().sort({ createdAt: -1 });
    const verdict = verifier.evaluateReceipt({
      receipt, order, paymentInfo, settings,
      approvedAt: order.reviewedAt,
      duplicateOf: duplicate?.orderNumber,
    });
    check.reasons = verdict.reasons;
    check.result = verdict.approved ? 'auto_approved' : 'needs_admin';
  } catch (err) {
    console.error(`[autoVerify] ${order.orderNumber}:`, err.message);
    check.result = 'error';
    check.reasons = ["The automatic check couldn't finish, so this needs a manual look."];
  }
  order.paymentCheck = check;
  return check.result === 'auto_approved';
}

// Tiny local formatter so push payloads read like "₦4,500" without pulling
// in a frontend-only helper.
function currencyLabel(amount) {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(
    amount
  );
}

// GET /api/orders  (the logged-in user's own orders)
exports.getMyOrders = async (req, res, next) => {
  try {
    const orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 });
    res.json({ orders });
  } catch (err) {
    next(err);
  }
};

// GET /api/orders/lookup/:orderNumber
// Lets a customer (or admin) pull up an order by its short order number,
// e.g. when referencing it in support chat instead of a Mongo _id.
exports.getOrderByNumber = async (req, res, next) => {
  try {
    const order = await Order.findOne({ orderNumber: req.params.orderNumber.trim().toUpperCase() });
    if (!order) return res.status(404).json({ message: 'No order found with that order number.' });

    const isOwner = order.user.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to view this order.' });
    }

    res.json({ order });
  } catch (err) {
    next(err);
  }
};

// GET /api/orders/:id (must belong to the requesting user, unless admin)
exports.getOrderById = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });

    const isOwner = order.user.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Not authorized to view this order.' });
    }

    res.json({ order });
  } catch (err) {
    next(err);
  }
};

// POST /api/orders/:id/cancel
// Self-serve cancel, only while the order is still sitting in an admin's
// review queue - the exact "common ask right before admin approval" window.
// Once an admin has approved/rejected it (or it's moved past "pending"),
// the kitchen may already be acting on it, so we point the customer to
// support instead rather than silently cancelling underneath them.
exports.cancelOrder = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });

    if (order.user.toString() !== req.user._id.toString()) {
      return res.status(403).json({ message: 'Not authorized to cancel this order.' });
    }

    if (order.reviewStatus !== 'pending' || order.orderStatus !== 'pending') {
      return res.status(400).json({
        message: 'This order is already being processed and can no longer be cancelled here — message support instead.',
      });
    }

    order.orderStatus = 'cancelled';
    order.reviewStatus = 'rejected'; // pulls it out of the admin's "pending review" queue
    order.rejectionReason = 'Cancelled by customer before review.';
    await order.save();

    // Free up the promo code's usage slot - it was never actually redeemed.
    if (order.couponCode) {
      Coupon.updateOne({ code: order.couponCode }, { $inc: { timesUsed: -1 } }).catch((err) =>
        console.error('[cancelOrder] coupon usage decrement failed:', err.message)
      );
    }

    getIO().to(`user:${order.user}`).emit('order:statusChanged', order);
    getIO().to('admins').emit('order:updated', order);

    res.json({ order });
  } catch (err) {
    next(err);
  }
};
