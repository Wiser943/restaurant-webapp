const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['customer', 'admin', 'supplier'], default: 'customer' },
    isActive: { type: Boolean, default: true },
    avatarUrl: { type: String, default: '' },
    addresses: [
      {
        label: { type: String, trim: true, default: 'Home' },
        address: { type: String, trim: true, required: true },
        // Pinned coordinates. Delivery distance/fee is worked out from these,
        // never from wherever the customer happens to be standing at checkout.
        lat: { type: Number, default: null },
        lng: { type: Number, default: null },
        // "Blue gate, call when you arrive" - shown to the rider.
        note: { type: String, trim: true, default: '', maxlength: 200 },
        isDefault: { type: Boolean, default: false },
      },
    ],
    favorites: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem' }],

    // Password reset: only a hash of the emailed token is stored.
    resetTokenHash: { type: String, default: null },
    resetTokenExpires: { type: Date, default: null },

    // Rewards: points from delivered orders + a code to invite friends.
    referralCode: { type: String, unique: true, sparse: true },
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    referralRewardPaid: { type: Boolean, default: false },
    loyaltyPoints: { type: Number, default: 0 },

    // Push notification preferences - both default on (opt-out, not opt-in),
    // matching what people expect from an order-tracking app.
    notifyOrderUpdates: { type: Boolean, default: true },
    notifyPromotions: { type: Boolean, default: true },
  },
  { timestamps: true }
);

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.passwordHash);
};

userSchema.statics.hashPassword = function (plain) {
  return bcrypt.hash(plain, 10);
};

module.exports = mongoose.model('User', userSchema);
