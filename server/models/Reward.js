const mongoose = require('mongoose');

// One row per coupon a customer earned or bought with points, so the
// Rewards page can list their codes and history.
const rewardSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, enum: ['referral_welcome', 'referral_referrer', 'points_redeemed'], required: true },
    couponCode: { type: String, required: true },
    amount: { type: Number, required: true }, // Naira off
    pointsSpent: { type: Number, default: 0 },
    note: { type: String },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Reward', rewardSchema);
