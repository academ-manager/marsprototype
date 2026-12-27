const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const { getMoneySummary, getMoneyReport } = require('../controllers/moneySummaryController');

// The money screen of the CEO. The auditor reads the same numbers.
router.get('/', authMiddleware, requireRole('Owner', 'Auditor'), getMoneySummary);
// The Financier prepares the report, the CEO reads it.
router.get('/report', authMiddleware, requireRole('Financier', 'Owner', 'Auditor'), getMoneyReport);

module.exports = router;
