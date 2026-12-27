const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const { getMoneySummary } = require('../controllers/moneySummaryController');

// The money screen of the CEO. The auditor reads the same numbers.
router.get('/', authMiddleware, requireRole('Owner', 'Auditor'), getMoneySummary);

module.exports = router;
