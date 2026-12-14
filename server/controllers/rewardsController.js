const User = require('../models/User');
const Reward = require('../models/Reward');
const { getSettings } = require('../utils/settings');
const { ensureReferralCode, redeemPoints } = require('../utils/loyalty');

const TIERS = [100, 200, 500]; // points that can be redeemed in one go

// GET /api/rewards
exports.getRewards = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    const code = await ensureReferralCode(user);
    const [settings, rewards, invitedUsers] = await Promise.all([
      getSettings(),
      Reward.find({ user: user._id }).sort({ createdAt: -1 }).limit(30),
      User.find({ referredBy: user._id }).select('name createdAt referralRewardPaid').sort({ createdAt: -1 }).limit(100),
    ]);
    // Friends are shown as "Tobi O." plus a status, nothing more.
    const friends = invitedUsers.map((f) => {
      const parts = f.name.trim().split(/\s+/);
      return {
        name: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0],
        joinedAt: f.createdAt,
        rewarded: Boolean(f.referralRewardPaid),
      };
    });
    const r = settings.rewards || {};
    res.json({
      points: user.loyaltyPoints || 0,
      referralCode: code,
      invited: friends.length,
      rewardedCount: friends.filter((f) => f.rewarded).length,
      friends,
      rules: {
        pointsPerHundredNaira: r.pointsPerHundredNaira,
        pointValueNaira: r.pointValueNaira,
        referralRewardNaira: r.referralRewardNaira,
        referralMinOrder: r.referralMinOrder,
        tiers: TIERS.map((p) => ({ points: p, naira: Math.round((p / 100) * r.pointValueNaira) })),
      },
      rewards,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/rewards/redeem  { points }
exports.redeem = async (req, res) => {
  const points = Number(req.body.points);
  if (!TIERS.includes(points)) return res.status(400).json({ message: 'Choose one of the listed amounts.' });
  try {
    const result = await redeemPoints(req.user._id, points);
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};
