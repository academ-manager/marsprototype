const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const sales = require('../controllers/salesController');

// The sales department. Who does what:
//   HeadOfSales  - takes the leads from Marketing, the settings (fine X, repeat calls, branches), the team, the report to the CEO
//   HeadOfCall   - shares the leads out to the operators, watches the calls, sends the brief to the Head of Sales
//   CallOperator - calls own leads (statuses with required fields), hands in every call to the call agent
//   Winback      - calls back the lost clients, finds out why and when they left, gives the dates to the auditor
//   Owner (CEO)  - reads the report and the fines, can cancel a fine
router.use(authMiddleware);

const all = requireRole('HeadOfSales', 'HeadOfCall', 'CallOperator', 'Winback');
const managers = requireRole('HeadOfSales', 'HeadOfCall');
const head = requireRole('HeadOfSales');
const readers = requireRole('HeadOfSales', 'HeadOfCall', 'Owner');

router.get('/leads', all, sales.listLeads);
router.post('/leads', head, sales.addLeads);
router.post('/leads/distribute', managers, sales.distribute);
router.post('/leads/:id/assign', managers, sales.assignLead);
router.post('/leads/:id/status', requireRole('CallOperator', 'Winback', 'HeadOfCall'), sales.setStatus);
router.post('/leads/:id/winback', requireRole('Winback'), sales.sendToAuditor);
router.get('/leads/:id/events', all, sales.leadEvents);

router.get('/calls', requireRole('HeadOfSales', 'HeadOfCall', 'CallOperator', 'Winback'), sales.listCalls);
router.post('/calls/:id/hand-in', requireRole('CallOperator', 'Winback'), sales.handInCall);
router.post('/review', all, sales.tryReview);

router.get('/fines', requireRole('HeadOfSales', 'HeadOfCall', 'CallOperator', 'Owner'), sales.listFines);
router.post('/fines/:id/cancel', requireRole('HeadOfSales', 'Owner'), sales.cancelFine);

router.get('/settings', all, sales.readSettings);
router.put('/settings', head, sales.updateSettings);

router.get('/team', managers, sales.listTeam);
router.post('/team', head, sales.createTeamAccount);
router.patch('/team/:id', head, sales.updateTeamAccount);

router.get('/report', readers, sales.report);
router.post('/report/send', managers, sales.sendReport);

module.exports = router;
