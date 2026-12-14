const express = require('express');
const router = express.Router();
const { search, reverse } = require('../controllers/geoController');
const { protect } = require('../middleware/auth');

// Logged-in only, so the geocoder can't be used as an open relay.
router.use(protect);
router.get('/search', search);
router.get('/reverse', reverse);

module.exports = router;
