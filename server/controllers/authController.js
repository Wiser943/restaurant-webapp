const crypto = require('crypto');
const User = require('../models/User');
const { sendMail } = require('../utils/mailer');
const { generateToken, sendTokenCookie } = require('../utils/generateToken');

// POST /api/auth/signup
exports.signup = async (req, res, next) => {
  try {
    const { name, email, password, phone, referralCode } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email and password are required.' });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const passwordHash = await User.hashPassword(password);
    // A valid invite code links this signup to whoever shared it. A wrong or
    // empty code is ignored rather than blocking signup.
    let referredBy = null;
    if (referralCode && String(referralCode).trim()) {
      const referrer = await User.findOne({ referralCode: String(referralCode).trim().toUpperCase() }).select('_id');
      if (referrer) referredBy = referrer._id;
    }
    const user = await User.create({ name, email, phone, passwordHash, referredBy });

    const token = generateToken(user._id, user.role);
    sendTokenCookie(res, token);

    res.status(201).json({
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/login
exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email: email?.toLowerCase() });

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const token = generateToken(user._id, user.role);
    sendTokenCookie(res, token);

    res.json({
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/referral/:code  (public)
// Lets the signup page say "Ada invited you" and confirm the code is real
// before the new person has an account. Only a first name is revealed.
exports.getReferralInfo = async (req, res, next) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return res.json({ valid: false });
    const referrer = await User.findOne({ referralCode: code, isActive: { $ne: false } }).select('name');
    if (!referrer) return res.json({ valid: false });
    const { getSettings } = require('../utils/settings');
    const settings = await getSettings();
    res.json({
      valid: true,
      referrerFirstName: referrer.name.split(' ')[0],
      rewardNaira: settings.rewards?.referralRewardNaira ?? 500,
      minOrder: settings.rewards?.referralMinOrder ?? 2000,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/forgot-password  { email }
// Always answers the same way, whether or not the email has an account, so
// the form can't be used to find out who is registered.
exports.forgotPassword = async (req, res, next) => {
  const generic = { message: 'If that email has an account, a reset link is on its way. It works for 30 minutes.' };
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ message: 'Enter your email address.' });

    const user = await User.findOne({ email, isActive: { $ne: false } });
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      user.resetTokenHash = crypto.createHash('sha256').update(token).digest('hex');
      user.resetTokenExpires = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();

      const base = (process.env.CLIENT_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
      const link = `${base}/reset.html?token=${token}`;
      await sendMail({
        to: user.email,
        subject: 'Reset your VC Kitchen password',
        text: `Hi ${user.name.split(' ')[0]},\n\nUse this link to choose a new password (it expires in 30 minutes):\n${link}\n\nIf you didn't ask for this, you can ignore this email.`,
        html: `<p>Hi ${user.name.split(' ')[0]},</p><p><a href="${link}">Choose a new password</a> (the link expires in 30 minutes).</p><p>If you didn't ask for this, you can ignore this email.</p>`,
      }).catch((e) => console.error('[forgotPassword] mail error:', e.message));
    }
    res.json(generic);
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password  { token, password }
exports.resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) return res.status(400).json({ message: 'Missing reset link or new password.' });
    if (String(password).length < 6) return res.status(400).json({ message: 'Password must be at least 6 characters.' });

    const hash = crypto.createHash('sha256').update(String(token)).digest('hex');
    const user = await User.findOne({ resetTokenHash: hash, resetTokenExpires: { $gt: new Date() } });
    if (!user) return res.status(400).json({ message: 'This reset link has expired or was already used. Please ask for a new one.' });

    user.passwordHash = await User.hashPassword(password);
    user.resetTokenHash = null;
    user.resetTokenExpires = null;
    await user.save();
    res.json({ message: 'Password updated. You can log in now.' });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/logout
exports.logout = (req, res) => {
  res.clearCookie('token', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
  });
  res.json({ message: 'Logged out.' });
};

// GET /api/auth/me
exports.getMe = async (req, res) => {
  res.json({ user: req.user });
};

// PATCH /api/auth/profile  { name?, phone?, avatarUrl? }
exports.updateProfile = async (req, res, next) => {
  try {
    const { name, phone, avatarUrl, notifyOrderUpdates, notifyPromotions } = req.body;
    const user = await User.findById(req.user._id);
    if (name !== undefined) user.name = name.trim();
    if (phone !== undefined) user.phone = phone.trim();
    if (avatarUrl !== undefined) user.avatarUrl = avatarUrl.trim();
    if (notifyOrderUpdates !== undefined) user.notifyOrderUpdates = !!notifyOrderUpdates;
    if (notifyPromotions !== undefined) user.notifyPromotions = !!notifyPromotions;
    await user.save();
    res.json({ user: await User.findById(user._id).select('-passwordHash') });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/auth/password  { currentPassword, newPassword }
exports.changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'Current and new password are required.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters.' });
    }
    const user = await User.findById(req.user._id);
    if (!(await user.comparePassword(currentPassword))) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }
    user.passwordHash = await User.hashPassword(newPassword);
    await user.save();
    res.json({ message: 'Password updated.' });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/addresses
exports.getAddresses = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id).select('addresses');
    res.json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
};

const MAX_SAVED_ADDRESSES = 2;

// Returns { lat, lng } (both numbers), { lat: null, lng: null } when the
// client sent neither, or throws a customer-safe message for bad input.
function readPin(body) {
  const hasLat = body.lat !== undefined && body.lat !== null && body.lat !== '';
  const hasLng = body.lng !== undefined && body.lng !== null && body.lng !== '';
  if (!hasLat && !hasLng) return null;
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new Error('That pinned location is not valid. Please pin it again.');
  }
  return { lat, lng };
}

// POST /api/auth/addresses  { label, address, isDefault }
exports.addAddress = async (req, res, next) => {
  try {
    const { label, address, isDefault, note } = req.body;
    let pin = null;
    try { pin = readPin(req.body); } catch (e) { return res.status(400).json({ message: e.message }); }
    if (!address || address.trim().split(/\s+/).filter(Boolean).length < 4) {
      return res.status(400).json({ message: 'Please enter a full address of at least 4 words (street/house, area, city).' });
    }
    const user = await User.findById(req.user._id);
    if (user.addresses.length >= MAX_SAVED_ADDRESSES) {
      return res.status(400).json({ message: `You can save up to ${MAX_SAVED_ADDRESSES} addresses. Delete one before adding another.` });
    }
    if (isDefault) user.addresses.forEach((a) => { a.isDefault = false; });
    user.addresses.push({
      label: label || 'Home',
      address: address.trim(),
      lat: pin ? pin.lat : null,
      lng: pin ? pin.lng : null,
      note: String(note || '').trim().slice(0, 200),
      isDefault: Boolean(isDefault) || user.addresses.length === 0,
    });
    await user.save();
    res.status(201).json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/auth/addresses/:addressId  { label?, address?, isDefault? }
exports.updateAddress = async (req, res, next) => {
  try {
    const { label, address, isDefault, note } = req.body;
    let pin = null;
    try { pin = readPin(req.body); } catch (e) { return res.status(400).json({ message: e.message }); }
    if (note !== undefined) { /* applied below once the entry is loaded */ }
    if (address !== undefined && address.trim().split(/\s+/).filter(Boolean).length < 4) {
      return res.status(400).json({ message: 'Please enter a full address of at least 4 words (street/house, area, city).' });
    }
    const user = await User.findById(req.user._id);
    const entry = user.addresses.id(req.params.addressId);
    if (!entry) return res.status(404).json({ message: 'Address not found.' });

    if (label !== undefined) entry.label = label.trim() || 'Home';
    if (address !== undefined) entry.address = address.trim();
    if (pin) { entry.lat = pin.lat; entry.lng = pin.lng; }
    if (note !== undefined) entry.note = String(note || '').trim().slice(0, 200);
    if (isDefault) {
      user.addresses.forEach((a) => { a.isDefault = false; });
      entry.isDefault = true;
    }
    await user.save();
    res.json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/auth/addresses/:addressId
exports.deleteAddress = async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    const wasDefault = user.addresses.find((a) => String(a._id) === req.params.addressId)?.isDefault;
    user.addresses = user.addresses.filter((a) => String(a._id) !== req.params.addressId);
    // If we just removed the default address, promote whichever is left so
    // there's always a sensible default for checkout to preselect.
    if (wasDefault && user.addresses.length) user.addresses[0].isDefault = true;
    await user.save();
    res.json({ addresses: user.addresses });
  } catch (err) {
    next(err);
  }
};
