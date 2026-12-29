const express = require('express');
const router = express.Router();

// Vercel does not accept a request over 4.5 MB.
const rawReceipt = express.raw({ type: () => true, limit: '4mb' });
const readReceipt = (req, res, next) => rawReceipt(req, res, (error) => (
  error ? res.status(413).json({ message: 'The receipt must be up to 4 MB' }) : next()
));
const { authMiddleware, requireRole } = require('../middleware/deviceMiddleware');
const {
  getOverview, listPayments, createPayment, remindDebtors, listTeachers, listSalaries, createSalary,
} = require('../controllers/financeController');
const { listExpenses, createExpense, updateExpense, deleteExpense, uploadReceipt, getReceiptLink } = require('../controllers/expenseController');
const { listDebts, listLowBalances, createDebtCall, getMoneyCheck, saveCashCount, cancelPayment, chargeMissedLesson } = require('../controllers/moneyCheckController');
const { getReport } = require('../controllers/reportController');

// Every route here: logged in + role Admin or Financier.
router.use(authMiddleware, requireRole('Admin', 'Financier'));

router.get('/overview', getOverview);
router.get('/payments', listPayments);
router.post('/payments', createPayment);
router.post('/payments/:id/cancel', cancelPayment);
router.post('/remind-debtors', remindDebtors);
router.get('/teachers', listTeachers);
router.get('/salaries', listSalaries);
router.post('/salaries', createSalary);

router.get('/expenses', listExpenses);
router.post('/expenses', createExpense);
router.patch('/expenses/:id', updateExpense);
router.delete('/expenses/:id', deleteExpense);
router.get('/expenses/:id/receipt', getReceiptLink);
router.post('/expenses/:id/receipt', readReceipt, uploadReceipt);

router.get('/debts', listDebts);
router.get('/low-balances', listLowBalances);
router.post('/debts/:studentId/calls', createDebtCall);
router.get('/money-check', getMoneyCheck);
router.post('/cash-counts', saveCashCount);
router.post('/lessons/:id/charge', requireRole('Admin'), chargeMissedLesson);

router.get('/reports', getReport);

module.exports = router;
