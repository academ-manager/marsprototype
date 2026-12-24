const crypto = require('crypto');

// Compares two secrets without telling by the time of the answer how many letters were right.
const sameSecret = (given, secret) => {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
};
const bearer = (req) => (req.get('authorization') ?? '').replace(/^Bearer /, '');

module.exports = { sameSecret, bearer };
