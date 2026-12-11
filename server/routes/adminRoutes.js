const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/auth');
const {
  getAllOrders,
  deleteOrder,
  reviewApproveOrder,
  approvePayment,
  rejectPayment,
  updateOrderStatus,
  adjustOrderPrice,
  getSuppliers,
  createSupplier,
  assignSupplier,
  dispatchOrder,
  getMarketplacePayout,
  getUsersOverview,
  setUserStatus,
} = require('../controllers/adminController');
const { createBanner, updateBanner, deleteBanner } = require('../controllers/bannerController');
const { getAdminSettings, updateAdminSettings } = require('../controllers/settingsController');
const { getStats } = require('../controllers/statsController');
const { updatePaymentInfo } = require('../controllers/paymentInfoController');
const { updateContactInfo } = require('../controllers/contactInfoController');
const {
  getAllCoupons,
  createCoupon,
  updateCoupon,
  deleteCoupon,
  getCouponStats,
} = require('../controllers/couponController');
const {
  getAllReviewsForAdmin,
  setReviewHidden,
  deleteReview,
} = require('../controllers/reviewController');
const {
  getConversations,
  getConversationMessages,
  adminSendMessage,
} = require('../controllers/supportController');

router.use(protect, adminOnly); // everything below requires an admin session

// Order review / payment approval
router.get('/orders', getAllOrders);
router.delete('/orders/:id', deleteOrder);
router.patch('/orders/:id/review-approve', reviewApproveOrder);
router.patch('/orders/:id/approve', approvePayment);
router.patch('/orders/:id/reject', rejectPayment);
router.patch('/orders/:id/status', updateOrderStatus);
router.patch('/orders/:id/adjust-price', adjustOrderPrice);
router.patch('/orders/:id/assign', assignSupplier);
router.patch('/orders/:id/dispatch', dispatchOrder);

// Users Management page — customers + suppliers, searchable/paginated
router.get('/users', getUsersOverview);
router.patch('/users/:id/status', setUserStatus);

// Delivery staff (supplier) accounts
router.get('/suppliers', getSuppliers);
router.post('/suppliers', createSupplier);

// Banner/ad management
router.post('/banners', createBanner);
router.put('/banners/:id', updateBanner);
router.delete('/banners/:id', deleteBanner);

// Switches: automatic payment check, opening hours, busy mode, meal of the day, rewards
router.get('/settings', getAdminSettings);
router.put('/settings', updateAdminSettings);

// Sales numbers
router.get('/stats', getStats);

// Bank account details shown to customers at checkout
router.put('/payment-info', updatePaymentInfo);

// Contact details (phone/WhatsApp/email) shown to customers
router.put('/contact-info', updateContactInfo);

// Support chat — GET /admin/support accepts ?role=customer|supplier to
// switch between the two inbox tabs (see supportController.getConversations).
router.get('/support', getConversations);
router.get('/support/:userId', getConversationMessages);
router.post('/support/:userId', adminSendMessage);

// Promo code management
router.get('/coupons', getAllCoupons);
router.get('/coupons/stats', getCouponStats);
router.post('/coupons', createCoupon);
router.patch('/coupons/:id', updateCoupon);
router.delete('/coupons/:id', deleteCoupon);

// Review moderation
router.get('/reviews', getAllReviewsForAdmin);
router.patch('/reviews/:id', setReviewHidden);
router.delete('/reviews/:id', deleteReview);

// Marketplace bookkeeping (Section 4 helper)
router.post('/marketplace/payout', getMarketplacePayout);

module.exports = router;
