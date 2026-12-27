const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const payroll = require('../controllers/payrollController');

// The CEO sets the price of a lesson and the bonus; the Financier and the Admin pay; the auditor reads.
router.use(authMiddleware, requireRole('Admin', 'Financier', 'Owner', 'Auditor'));

router.get('/', payroll.getPayroll);
router.put('/rate', requireRole('Owner'), payroll.setRate);
router.put('/bonus', requireRole('Owner'), payroll.setBonus);
router.post('/plan', requireRole('Admin', 'Financier'), payroll.sendToPlan);

module.exports = router;
