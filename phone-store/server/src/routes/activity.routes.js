const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/activity.controller');

router.post('/page-view', ctrl.trackPageView);
router.post('/event', ctrl.trackEvent);

module.exports = router;
