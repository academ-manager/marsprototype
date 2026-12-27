const crypto = require('crypto');

const hash = (text) => crypto.createHash('sha256').update(String(text)).digest();

// Compares in constant time, so the answer time does not tell how much of the secret was right.
const sameSecret = (given, secret) => crypto.timingSafeEqual(hash(given), hash(secret));

// The secret of a program, from the header  Authorization: Bearer <secret>.
const bearerOf = (req) => (req.get('authorization') ?? '').replace(/^Bearer /, '');

module.exports = { sameSecret, bearerOf };
