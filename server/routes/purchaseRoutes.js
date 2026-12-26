const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const purchase = require('../controllers/purchaseController');

// Everybody who works with the money of the school reads. The one who asks never decides.
router.use(authMiddleware, requireRole('Admin', 'Financier', 'Owner', 'Auditor'));

const asks = requireRole('Admin', 'Financier');
const ceoOnly = requireRole('Owner');

router.get('/', purchase.listPurchases);
router.post('/', asks, purchase.createPurchase);
router.get('/budget', purchase.getBudget);
router.put('/budget', ceoOnly, purchase.setBudget);
router.put('/free-limit', ceoOnly, purchase.setFreeLimit);
router.patch('/:id', asks, purchase.updatePurchase);
router.post('/:id/decision', ceoOnly, purchase.decidePurchase);
router.post('/:id/payment', asks, purchase.payPurchase);

module.exports = router;
