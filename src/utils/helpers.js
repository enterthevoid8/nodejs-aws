'use strict';

class ApiError extends Error {
  constructor(statusCode, message, meta = {}) {
    super(message);
    this.name = 'ApiError'; this.statusCode = statusCode; this.meta = meta;
    Error.captureStackTrace(this, this.constructor);
  }
  static badRequest(m, meta)   { return new ApiError(400, m, meta); }
  static unauthorized(m, meta) { return new ApiError(401, m || 'Unauthorized', meta); }
  static forbidden(m, meta)    { return new ApiError(403, m || 'Forbidden', meta); }
  static notFound(m, meta)     { return new ApiError(404, m || 'Not Found', meta); }
  static conflict(m, meta)     { return new ApiError(409, m, meta); }
  static internal(m, meta)     { return new ApiError(500, m || 'Internal Server Error', meta); }
}

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const success = (res, data, code = 200, meta = {}) =>
  res.status(code).json({ success: true, data, ...meta });

const paginated = (res, data, { page, limit, total }) =>
  res.status(200).json({
    success: true, data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });

module.exports = { ApiError, asyncHandler, success, paginated };
