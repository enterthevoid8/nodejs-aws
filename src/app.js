'use strict';
// ── app.js ─────────────────────────────────────────────────────────────────
const express     = require('express');
const helmet      = require('helmet');
const cors        = require('cors');
const compression = require('compression');
const config      = require('./config/env');
const { metricsMiddleware, requestLogger, errorHandler } = require('./middleware');
const routes      = require('./routes');

const app = express();
app.use(helmet());
app.use(cors({ origin: config.app.isDev ? '*' : process.env.ALLOWED_ORIGINS?.split(','), credentials: true }));
app.use(compression());
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger);
app.use(metricsMiddleware);
app.set('trust proxy', 1);
app.use(routes);
app.use(errorHandler);

module.exports = app;
