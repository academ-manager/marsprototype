const express = require('express');
const router = express.Router();
const { sameSecret, bearer } = require('../utils/secret');
const calls = require('../controllers/callsController');

// The transcription computer asks for work here (docs/call-agent.md), with the header
// Authorization: Bearer <CALL_WORKER_SECRET>. Without CALL_WORKER_SECRET in .env it is switched off.
router.use((req, res, next) => {
  const secret = process.env.CALL_WORKER_SECRET;
  if (!secret) return res.status(503).json({ message: 'The call worker is not configured' });
  if (!sameSecret(bearer(req), secret)) return res.status(401).json({ message: 'Invalid worker secret' });
  next();
});
router.use(express.json({ limit: '3mb' })); // the text of a long call, two models

router.post('/next', calls.nextRecording);
router.get('/:id/audio', calls.recordingFile);
router.post('/:id/result', calls.saveTranscription);

module.exports = router;
