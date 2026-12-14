require('dotenv').config();
const dns = require('node:dns');
dns.setDefaultResultOrder('ipv4first');
const path = require('path');
const express = require('express');
const http = require('http');
const cookieParser = require('cookie-parser');

const connectDB = require('./config/db');
const checkEnv = require('./config/checkEnv');
const { initSocket } = require('./config/socket');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const authRoutes = require('./routes/authRoutes');
const menuRoutes = require('./routes/menuRoutes');
const bannerRoutes = require('./routes/bannerRoutes');
const cartRoutes = require('./routes/cartRoutes');
const orderRoutes = require('./routes/orderRoutes');
const adminRoutes = require('./routes/adminRoutes');
const paymentInfoRoutes = require('./routes/paymentInfoRoutes');
const supportRoutes = require('./routes/supportRoutes');
const contactInfoRoutes = require('./routes/contactInfoRoutes');
const supplierRoutes = require('./routes/supplierRoutes');
const deliveryRoutes = require('./routes/deliveryRoutes');
const pushRoutes = require('./routes/pushRoutes');
const chowdeckWebhookRoutes = require('./routes/chowdeckWebhookRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const couponRoutes = require('./routes/couponRoutes');
const geoRoutes = require('./routes/geoRoutes');
const settingsRoutes = require('./routes/settingsRoutes');
const rewardsRoutes = require('./routes/rewardsRoutes');
const { securityHeaders, rateLimit } = require('./middleware/security');

const app = express();
const server = http.createServer(app);
app.set('trust proxy', 1); // behind Vercel/Netlify: use the real client IP for rate limits
app.use(securityHeaders);

connectDB();
initSocket(server, process.env.CLIENT_URL);

// Print (and remember) which .env values are missing, so a forgotten
// CHOWDECK_API_KEY or VAPID key shows up in the logs at boot instead of
// only surfacing later as a checkout/push failure. See config/checkEnv.js.
const envStatus = checkEnv();

// --- Custom CORS & Preflight Middleware for Vercel Serverless ---
app.use((req, res, next) => {
  const allowedOrigins = [
    'http://localhost:7700',
    'https://rossy-webapp.netlify.app',
    process.env.CLIENT_URL ? process.env.CLIENT_URL.replace(/\/$/, '') : null
  ].filter(Boolean);
  
  const origin = req.headers.origin;
  
  if (origin && (allowedOrigins.includes(origin) || origin.endsWith('.netlify.app'))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'X-Requested-With, Content-Type, Authorization, Accept');
  
  // Intercept and resolve preflight OPTIONS requests immediately
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  
  next();
});

// Chowdeck webhook signature verification needs the RAW request body, so this
// must be mounted before the global express.json() parser below — otherwise
// the body would already be parsed/re-serialized and the HMAC check would
// never match. See routes/chowdeckWebhookRoutes.js for details.
app.use('/api/chowdeck-webhook', chowdeckWebhookRoutes);

app.use(express.json());
app.use(cookieParser());

// ---- API routes (all under /api/...) ----
// Rate limits: tight on anything that can be brute-forced or spammed.
const authLimit = rateLimit({ name: 'auth', windowMs: 15 * 60 * 1000, max: 20 });
app.use('/api/auth/login', authLimit);
app.use('/api/auth/signup', authLimit);
app.use('/api/auth/forgot-password', rateLimit({ name: 'forgot', windowMs: 60 * 60 * 1000, max: 5, message: 'Too many reset requests. Please try again in an hour.' }));
app.use('/api/auth/reset-password', authLimit);
app.use('/api/auth/referral', rateLimit({ name: 'referral', windowMs: 15 * 60 * 1000, max: 60 }));
app.use('/api/geo', rateLimit({ name: 'geo', windowMs: 60 * 1000, max: 40 }));
app.use('/api/orders', rateLimit({ name: 'orders', windowMs: 60 * 1000, max: 60 }));
app.use('/api', rateLimit({ name: 'api', windowMs: 60 * 1000, max: 600 }));
app.use('/api/auth', authRoutes);
app.use('/api/menu', menuRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/payment-info', paymentInfoRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/contact-info', contactInfoRoutes);
app.use('/api/supplier', supplierRoutes);
app.use('/api/delivery', deliveryRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/geo', geoRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/rewards', rewardsRoutes);
app.get('/api/health', (req, res) => res.json({ status: 'ok', env: envStatus }));

// ---- Static File Serving ----
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/admin', express.static(path.join(__dirname, '..', 'admin')));
app.use('/supplier', express.static(path.join(__dirname, '..', 'supplier')));

app.use('/api', notFound);

// Anything else that is a page request gets a proper 404 page, not a blank
// error. (Real files were already served by express.static above.)
app.use((req, res, next) => {
  if (req.method !== 'GET' || !req.accepts('html')) return next();
  res.status(404).sendFile(path.join(__dirname, '..', 'public', '404.html'));
});
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));

module.exports = app;