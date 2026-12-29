const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const agreements = require('../controllers/agreementController');

// The Admin and the Financier write what was agreed; the CEO and the auditor read.
router.use(authMiddleware, requireRole('Admin', 'Financier', 'Owner', 'Auditor'));

router.get('/', agreements.listPayDays);
router.put('/:studentId', requireRole('Admin', 'Financier'), agreements.saveAgreement);

module.exports = router;
