const express = require('express');
const router = express.Router();
const { limiter } = require('../utils/rateLimit');
const { sameSecret, bearerOf } = require('../utils/sharedSecret');
const { getMoneyReport } = require('../controllers/moneySummaryController');

// The finance agent reads the daily or weekly report here and nothing else: totals and counts, no names, no writing.
// Header  Authorization: Bearer <FINANCE_AGENT_KEY>. Without this key in .env, or with a short one, the door is closed.
const MIN_KEY_LENGTH = 32;
const reportLimiter = limiter('agent-report', 60, 'Too many questions. Try again in 15 minutes.');

const financeAgent = (req, res, next) => {
  const key = process.env.FINANCE_AGENT_KEY ?? '';
  if (key.length < MIN_KEY_LENGTH) return res.status(503).json({ message: 'Agent access is not configured' });
  if (!sameSecret(bearerOf(req), key)) return res.status(401).json({ message: 'Invalid agent key' });
  // It sees what the Financier sees in the report. There is no person behind it, so there is no id.
  req.user = { role: 'Financier' };
  res.set('Cache-Control', 'no-store');
  next();
};

router.get('/money-report', reportLimiter, financeAgent, getMoneyReport);

module.exports = router;
