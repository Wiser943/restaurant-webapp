const express = require('express');
const router = express.Router();
const { getQuote, getDeliveryInfo } = require('../controllers/deliveryController');
const { protect } = require('../middleware/auth');

router.get('/info', getDeliveryInfo); // public: where we are + how far free delivery reaches

router.use(protect); // must be logged in - matches the rest of checkout

router.post('/quote', getQuote);

module.exports = router;
