const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const plan = require('../controllers/paymentPlanController');

// The CEO and the auditor read the plan and the expected profit; the Financier and the Admin keep it.
router.use(authMiddleware, requireRole('Admin', 'Financier', 'Owner', 'Auditor'));

const keeps = requireRole('Admin', 'Financier');

router.get('/', plan.getPlan);
router.post('/', keeps, plan.createPlanned);
router.post('/copy', keeps, plan.copyToNextMonth);
router.patch('/:id', keeps, plan.updatePlanned);
router.delete('/:id', keeps, plan.deletePlanned);
router.post('/:id/payment', keeps, plan.payPlanned);

module.exports = router;
