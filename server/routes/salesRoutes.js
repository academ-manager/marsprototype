const express = require('express');
const router = express.Router();
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const multer = require('multer');
const sales = require('../controllers/salesController');
const callAgent = require('../controllers/callsController');

// The sales department. Who does what:
//   HeadOfSales  - takes the leads from Marketing, the settings (repeat calls, branches), the forbidden words, the team, the report to the CEO
//   HeadOfCall   - shares the leads out to the operators, watches the calls, sends the brief to the Head of Sales
//   CallOperator - calls own leads (statuses with required fields), hands in the recording of every call to the call agent
//   Winback      - calls back the lost clients, finds out why and when they left, gives the dates to the auditor
//   Auditor      - approves the list of words, decides about every case (only then there is a fine)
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

// The recording stays in memory (up to 4 MB: a request to Vercel cannot be bigger than 4.5 MB).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1, fields: 5 } });
const readRecording = (req, res, next) => {
  upload.single('recording')(req, res, (error) => {
    if (!error) return next();
    const tooBig = error.code === 'LIMIT_FILE_SIZE';
    res.status(tooBig ? 413 : 400).json({ message: tooBig ? 'The recording is too big (up to 4 MB)' : 'Invalid form' });
  });
};
const callers = requireRole('CallOperator', 'Winback');
const auditor = requireRole('Auditor');
const watchers = requireRole('Auditor', 'Owner');
const everyone = requireRole('HeadOfSales', 'HeadOfCall', 'CallOperator', 'Winback', 'Auditor', 'Owner');

router.get('/calls', all, callAgent.listCalls);
router.post('/calls/:id/recording', callers, readRecording, callAgent.uploadRecording);
router.post('/calls/:id/reply', callers, callAgent.replyToReview);
router.get('/calls/:id/record', everyone, callAgent.readRecord);
router.post('/review', all, callAgent.tryReview);

router.get('/rules', everyone, callAgent.readRules);
router.put('/rules', head, callAgent.saveRules);
router.post('/rules/approve', auditor, callAgent.approveRules);
router.get('/violations', watchers, callAgent.listViolations);
router.post('/violations/:id/decide', auditor, callAgent.decideViolation);

router.get('/fines', requireRole('HeadOfSales', 'HeadOfCall', 'CallOperator', 'Winback', 'Owner'), sales.listFines);
router.post('/fines/:id/cancel', requireRole('HeadOfSales', 'Owner'), sales.cancelFine);

router.get('/settings', all, sales.readSettings);
router.put('/settings', head, sales.updateSettings);

router.get('/team', managers, sales.listTeam);
router.post('/team', head, sales.createTeamAccount);
router.patch('/team/:id', head, sales.updateTeamAccount);

router.get('/report', readers, sales.report);
router.post('/report/send', managers, sales.sendReport);

module.exports = router;
