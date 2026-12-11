const mongoose = require('mongoose');

// One document holding every admin-controlled switch that isn't its own
// collection: automatic payment checking, opening hours, busy mode, and the
// "meal of the day" spotlight on the home page.
const daySchema = new mongoose.Schema(
  {
    closed: { type: Boolean, default: false },
    open: { type: String, default: '09:00' }, // 24h "HH:mm", kitchen local time
    close: { type: String, default: '21:00' },
  },
  { _id: false }
);

const settingsSchema = new mongoose.Schema(
  {
    // ---- AI payment screenshot check ----
    autoVerify: {
      enabled: { type: Boolean, default: false },
      // Only auto-approve orders up to this total (Naira). null = no cap.
      maxAmount: { type: Number, default: null },
      // The transfer must have happened within this many minutes of the
      // customer submitting the screenshot.
      maxAgeMinutes: { type: Number, default: 30 },
    },

    // ---- Opening hours ----
    hours: {
      enabled: { type: Boolean, default: false }, // off = always open
      // index 0 = Sunday ... 6 = Saturday (same as JS Date.getDay())
      days: {
        type: [daySchema],
        default: () => Array.from({ length: 7 }, () => ({})),
      },
    },
    // Manual master switch, independent of the schedule.
    ordersPaused: { type: Boolean, default: false },
    pausedMessage: { type: String, default: "We're not taking orders right now." },

    // ---- Busy mode: still open, but warn and pad the delivery estimate ----
    busy: {
      enabled: { type: Boolean, default: false },
      extraMinutes: { type: Number, default: 15 },
      message: { type: String, default: 'We are extra busy, so orders may take a little longer.' },
    },

    // ---- Home page spotlight ----
    mealOfTheDay: {
      menuItem: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', default: null },
      tagline: { type: String, default: '' },
    },

    // ---- Rewards ----
    rewards: {
      pointsPerHundredNaira: { type: Number, default: 1 }, // 1 point per ₦100 on delivered orders
      referralRewardNaira: { type: Number, default: 500 }, // coupon value for both people
      referralMinOrder: { type: Number, default: 2000 },
      pointValueNaira: { type: Number, default: 3 }, // 100 points -> ₦300 off
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Settings', settingsSchema);
