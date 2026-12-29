const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const { getMoneySummary, getMoneyReport } = require('../controllers/moneySummaryController');
const { decideDebt } = require('../controllers/moneyCheckController');

// The money screen of the CEO. The auditor and the Financier read the same numbers.
router.get('/', authMiddleware, requireRole('Owner', 'Auditor', 'Financier'), getMoneySummary);
router.post('/debts/:studentId/decision', authMiddleware, requireRole('Owner'), decideDebt);
// The Financier prepares the report, the CEO reads it.
router.get('/report', authMiddleware, requireRole('Financier', 'Owner', 'Auditor'), getMoneyReport);

module.exports = router;
