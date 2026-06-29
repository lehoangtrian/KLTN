const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/payment.controller');
const { protect } = require('../middlewares/auth.middleware');


router.get('/vnpay/return', ctrl.vnpayReturn);
router.get('/vnpay/ipn', ctrl.vnpayIPN);


router.post('/vnpay/create', protect, ctrl.createVNPayUrl);
router.get('/status/:orderId', protect, ctrl.getPaymentStatus);

module.exports = router;
