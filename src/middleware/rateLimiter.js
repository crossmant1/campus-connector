const rateLimit = require('express-rate-limit');

const relaxedLimits = process.env.NODE_ENV !== 'production' || process.env.TESTING_MODE === 'true';

const createRateLimiter = (windowMs, max, message, options = {}) => {
  const errorMessage = message || 'Too many requests, please try again later';

  return rateLimit({
    windowMs: windowMs || parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 900000,
    max: max || parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ error: errorMessage });
    },
    ...options,
  });
};

// Production keeps a tight cap on failed sign-ins. Local demo mode lets every
// account sign in without locking the shared localhost address.
const authLimiter = createRateLimiter(
  15 * 60 * 1000,
  relaxedLimits ? 1000 : 10,
  'Too many authentication attempts. Wait a few minutes and try again.',
  { skipSuccessfulRequests: true }
);
const apiLimiter = createRateLimiter(
  15 * 60 * 1000,
  relaxedLimits ? 5000 : 100,
  'Too many requests, please try again later'
);
const messageLimiter = createRateLimiter(60 * 1000, 30, 'Too many messages sent');

module.exports = { createRateLimiter, authLimiter, apiLimiter, messageLimiter };
