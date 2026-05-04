'use strict';

const winston = require('winston');
const config  = require('../config/env');

const { combine, timestamp, errors, json, colorize, printf } = winston.format;

const devFmt = combine(
  colorize({ all: true }), timestamp({ format: 'HH:mm:ss' }), errors({ stack: true }),
  printf(({ timestamp: ts, level, message, stack, ...m }) =>
    `${ts} [${level}]: ${stack || message}${Object.keys(m).length ? ' ' + JSON.stringify(m) : ''}`),
);

module.exports = winston.createLogger({
  level:       config.app.isTest ? 'silent' : (config.app.isDev ? 'debug' : 'info'),
  format:      config.app.isDev ? devFmt : combine(timestamp(), errors({ stack: true }), json()),
  transports:  [new winston.transports.Console()],
  exitOnError: false,
});
