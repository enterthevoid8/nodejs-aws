'use strict';

const Joi    = require('joi');
const jwt    = require('jsonwebtoken');
const morgan = require('morgan');
const config = require('../config/env');
const logger = require('../utils/logger');
const { ApiError } = require('../utils/helpers');
const { MetricsService } = require('../services/cloudwatch.service');

// ── JWT auth ──────────────────────────────────────────────────────────────────
const authenticate = (req, _res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return next(ApiError.unauthorized('No token provided.'));
  try {
    req.user = jwt.verify(h.split(' ')[1], config.jwt.secret);
    return next();
  } catch { return next(ApiError.unauthorized('Invalid or expired token.')); }
};

const authorize = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(ApiError.forbidden());
  return next();
};

// ── Joi validation ────────────────────────────────────────────────────────────
const validate = (schema, src = 'body') => (req, _res, next) => {
  const { error, value } = schema.validate(req[src], { abortEarly: false, stripUnknown: true, convert: true });
  if (error) return next(ApiError.badRequest('Validation failed', {
    details: error.details.map((d) => ({ field: d.context?.key, message: d.message })),
  }));
  req[src] = value;
  return next();
};

// ── CloudWatch request instrumentation ───────────────────────────────────────
const metricsMiddleware = (req, res, next) => {
  const start = Date.now();
  const route = req.route?.path || req.path;

  res.on('finish', () => {
    if (req.path === '/health') return; // skip health checks
    const ms = Date.now() - start;
    MetricsService.requestDuration(route, ms);
    MetricsService.requestCount(route, req.method);
    if (res.statusCode >= 400) MetricsService.errorCount(route, res.statusCode);
  });

  return next();
};

// ── Request logger ────────────────────────────────────────────────────────────
const requestLogger = morgan(':method :url :status :res[content-length]B - :response-time ms', {
  stream: { write: (m) => logger.http(m.trim()) },
  skip:   (req) => req.url === '/health',
});

// ── AWS-aware error handler ───────────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  // Map AWS SDK errors to HTTP responses
  const awsErrors = {
    'NoSuchKey':                        404,
    'NoSuchBucket':                     404,
    'ResourceNotFoundException':        404,
    'ConditionalCheckFailedException':  409,
    'ProvisionedThroughputExceededException': 503,
    'ThrottlingException':              429,
    'ServiceUnavailableException':      503,
    'AccessDeniedException':            403,
    'InvalidSignatureException':        401,
    'ExpiredTokenException':            401,
  };

  if (err.name && awsErrors[err.name]) {
    MetricsService.errorCount(req.path, awsErrors[err.name]);
    return res.status(awsErrors[err.name]).json({ success: false, message: err.message });
  }

  if (err instanceof ApiError) {
    MetricsService.errorCount(req.path, err.statusCode);
    logger.warn('ApiError', { status: err.statusCode, message: err.message });
    return res.status(err.statusCode).json({ success: false, message: err.message, ...err.meta });
  }

  if (['JsonWebTokenError', 'TokenExpiredError'].includes(err.name)) {
    return res.status(401).json({ success: false, message: 'Invalid or expired token.' });
  }

  logger.error('Unhandled error', { message: err.message, stack: err.stack });
  MetricsService.errorCount(req.path, 500);

  return res.status(500).json({
    success: false,
    message: config.app.isProd ? 'Internal Server Error' : err.message,
    ...(config.app.isProd ? {} : { stack: err.stack }),
  });
};

module.exports = { authenticate, authorize, validate, metricsMiddleware, requestLogger, errorHandler };
