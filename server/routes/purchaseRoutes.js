const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const purchase = require('../controllers/purchaseController');

// Everybody who works with the money of the school reads. The branch manager sees only their own requests
// and never the budget (see the controller). The one who asks never decides.
router.use(authMiddleware, requireRole('Admin', 'Financier', 'Owner', 'Auditor', 'BranchManager'));

const asks = requireRole('Admin', 'Financier', 'BranchManager');
const pays = requireRole('Admin', 'Financier');
const ceoOnly = requireRole('Owner');

router.get('/', purchase.listPurchases);
router.post('/', asks, purchase.createPurchase);
router.get('/budget', requireRole('Admin', 'Financier', 'Owner', 'Auditor'), purchase.getBudget);
router.put('/budget', ceoOnly, purchase.setBudget);
router.put('/free-limit', ceoOnly, purchase.setFreeLimit);
router.patch('/:id', asks, purchase.updatePurchase);
router.post('/:id/decision', ceoOnly, purchase.decidePurchase);
router.post('/:id/payment', pays, purchase.payPurchase);

module.exports = router;
