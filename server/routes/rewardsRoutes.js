const express = require('express');
const router = express.Router();
const { getRewards, redeem } = require('../controllers/rewardsController');
const { protect } = require('../middleware/auth');

router.use(protect);
router.get('/', getRewards);
router.post('/redeem', redeem);

module.exports = router;
