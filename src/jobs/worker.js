'use strict';

require('dotenv').config();

const SQSService = require('../services/sqs.service');
const SESService = require('../services/ses.service');
const config     = require('../config/env');
const logger     = require('../utils/logger');

// ── Job processors ────────────────────────────────────────────────────────────
const processors = {
  async send_welcome_email({ userId, email, name }) {
    logger.info('Processing: send welcome email', { userId, email });
    await SESService.sendWelcome({ to: email, name });
    return { sent: true, email };
  },

  async send_password_reset({ email, name, resetUrl }) {
    logger.info('Processing: send password reset', { email });
    await SESService.sendPasswordReset({ to: email, name, resetUrl });
    return { sent: true, email };
  },

  async process_upload({ s3Key, userId }) {
    logger.info('Processing upload', { s3Key, userId });
    // trigger Lambda for processing
    const LambdaService = require('../services/lambda.service');
    return LambdaService.processData({ s3Key });
  },
};

// ── Start consumer ────────────────────────────────────────────────────────────
const consumer = SQSService.createConsumer({
  queueUrl:    config.sqs.queueJobs,
  concurrency: 5,
  handler: async (msg) => {
    const { type, payload } = msg.body;
    const processor = processors[type];
    if (!processor) {
      logger.warn('Unknown job type — skipping', { type, messageId: msg.messageId });
      return;
    }
    logger.info(`Processing job: ${type}`, { messageId: msg.messageId });
    const result = await processor(payload);
    logger.info(`Job complete: ${type}`, { messageId: msg.messageId, result });
  },
  onError: (err, msg) => {
    logger.error('Job failed', { type: msg.body?.type, messageId: msg.messageId, error: err.message });
  },
});

const shutdown = () => { consumer.stop(); logger.info('Worker stopped.'); process.exit(0); };
process.on('SIGTERM', shutdown);
process.on('SIGINT',  shutdown);

logger.info('Worker running', { queue: config.sqs.queueJobs?.split('/').pop() });
