const crypto = require('crypto');
const User = require('../models/User');
const Order = require('../models/Order');
const Coupon = require('../models/Coupon');
const Reward = require('../models/Reward');
const { getSettings } = require('./settings');
const { sendPushToUser } = require('./sendPush');

// No 0/O/1/I so codes are easy to read out over the phone.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(len) {
  const bytes = crypto.randomBytes(len);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

async function ensureReferralCode(user) {
  if (user.referralCode) return user.referralCode;
  for (let i = 0; i < 6; i++) {
    const code = randomCode(6);
    try {
      const res = await User.updateOne({ _id: user._id, referralCode: { $exists: false } }, { $set: { referralCode: code } });
      if (res.modifiedCount === 0) {
        const fresh = await User.findById(user._id).select('referralCode');
        return fresh.referralCode;
      }
      user.referralCode = code;
      return code;
    } catch (err) {
      if (err.code !== 11000) throw err; // 11000 = code already taken, try another
    }
  }
  throw new Error('Could not generate a referral code.');
}

// A single-use, hard-to-guess personal coupon.
async function issueCoupon({ amount, days = 45, description }) {
  for (let i = 0; i < 5; i++) {
    const code = `VCK-${randomCode(4)}-${randomCode(4)}`;
    try {
      await Coupon.create({
        code, type: 'fixed', value: amount, minOrderAmount: 0,
        usageLimit: 1, perUserLimit: 1, isPublic: false, active: true,
        expiresAt: new Date(Date.now() + days * 24 * 3600 * 1000),
        description,
      });
      return code;
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
  }
  throw new Error('Could not create a coupon code.');
}

/**
 * Called when an order is delivered. Safe to call more than once: the
 * rewardsGranted flag is flipped atomically so a delivery can only ever pay
 * out one time, even if a rider and a webhook both mark it complete.
 */
async function grantOrderRewards(orderId) {
  const claimed = await Order.findOneAndUpdate(
    { _id: orderId, rewardsGranted: { $ne: true }, orderStatus: 'completed' },
    { $set: { rewardsGranted: true } },
    { new: true }
  );
  if (!claimed) return;

  const settings = await getSettings();
  const r = settings.rewards || {};
  const foodTotal = Math.max(0, claimed.totalAmount - (claimed.delivery?.fee || 0) - (claimed.tipAmount || 0));

  const points = Math.floor(foodTotal / 100) * (r.pointsPerHundredNaira ?? 1);
  if (points > 0) {
    await User.updateOne({ _id: claimed.user }, { $inc: { loyaltyPoints: points } });
  }

  // Referral reward: the friend's FIRST big-enough delivered order pays both people.
  const customer = await User.findById(claimed.user);
  if (customer?.referredBy && !customer.referralRewardPaid && foodTotal >= (r.referralMinOrder ?? 2000)) {
    const locked = await User.findOneAndUpdate(
      { _id: customer._id, referralRewardPaid: { $ne: true } },
      { $set: { referralRewardPaid: true } }
    );
    if (locked) {
      const amount = r.referralRewardNaira ?? 500;
      const welcomeCode = await issueCoupon({ amount, description: `Referral welcome for ${customer.email}` });
      const referrerCode = await issueCoupon({ amount, description: `Referral reward for inviting ${customer.email}` });
      await Reward.create([
        { user: customer._id, kind: 'referral_welcome', couponCode: welcomeCode, amount, note: 'Thanks for joining through a friend' },
        { user: customer.referredBy, kind: 'referral_referrer', couponCode: referrerCode, amount, note: `${customer.name.split(' ')[0]} placed their first order` },
      ]);
      const money = `₦${Number(amount).toLocaleString('en-NG')}`;
      sendPushToUser(customer._id, { title: `You earned ${money} off`, body: 'Your welcome reward is in Rewards.', url: '/rewards.html', tag: 'reward' }, { category: 'promo' }).catch(() => {});
      sendPushToUser(customer.referredBy, { title: `You earned ${money} off`, body: 'A friend you invited just ordered. Your reward is in Rewards.', url: '/rewards.html', tag: 'reward' }, { category: 'promo' }).catch(() => {});
    }
  }
}

// Turn points into a personal coupon. Points are deducted FIRST, atomically,
// so two quick taps can't spend the same points twice.
async function redeemPoints(userId, points) {
  const settings = await getSettings();
  const rate = settings.rewards?.pointValueNaira ?? 3; // Naira per 100 points
  const amount = Math.round((points / 100) * rate * 100) / 100;

  const deducted = await User.findOneAndUpdate(
    { _id: userId, loyaltyPoints: { $gte: points } },
    { $inc: { loyaltyPoints: -points } },
    { new: true }
  );
  if (!deducted) throw new Error("You don't have enough points for that.");

  try {
    const code = await issueCoupon({ amount, description: `Redeemed ${points} points` });
    await Reward.create({ user: userId, kind: 'points_redeemed', couponCode: code, amount, pointsSpent: points });
    return { code, amount, pointsLeft: deducted.loyaltyPoints };
  } catch (err) {
    await User.updateOne({ _id: userId }, { $inc: { loyaltyPoints: points } }); // refund
    throw err;
  }
}

module.exports = { ensureReferralCode, grantOrderRewards, redeemPoints };
