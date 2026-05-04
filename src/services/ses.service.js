'use strict';

const {
  SendEmailCommand, SendTemplatedEmailCommand,
  SendBulkTemplatedEmailCommand,
  CreateTemplateCommand, UpdateTemplateCommand,
  GetTemplateCommand, DeleteTemplateCommand,
  GetSendQuotaCommand, GetSendStatisticsCommand,
} = require('@aws-sdk/client-ses');
const { sesClient } = require('../config/aws');
const config        = require('../config/env');
const logger        = require('../utils/logger');

/**
 * SES Service
 * Patterns: plain email, HTML email, templated email, bulk templated,
 *           template management, quota / statistics
 */
const SESService = {

  // ── Send plain / HTML email ────────────────────────────────────────────────
  async send({ to, subject, html, text, cc, bcc, replyTo }) {
    const toList   = Array.isArray(to)  ? to  : [to];
    const ccList   = cc  ? (Array.isArray(cc)  ? cc  : [cc])  : undefined;
    const bccList  = bcc ? (Array.isArray(bcc) ? bcc : [bcc]) : undefined;
    const replyList= replyTo ? [replyTo] : (config.ses.replyTo ? [config.ses.replyTo] : undefined);

    const { MessageId } = await sesClient.send(new SendEmailCommand({
      Source:      `${config.ses.fromName} <${config.ses.fromEmail}>`,
      Destination: {
        ToAddresses:  toList,
        CcAddresses:  ccList,
        BccAddresses: bccList,
      },
      ReplyToAddresses: replyList,
      Message: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body: {
          ...(html && { Html: { Data: html,  Charset: 'UTF-8' } }),
          ...(text && { Text: { Data: text,  Charset: 'UTF-8' } }),
        },
      },
    }));

    logger.info('SES email sent', { to: toList, subject, messageId: MessageId });
    return MessageId;
  },

  // ── Send using a pre-created SES template ─────────────────────────────────
  async sendTemplate({ to, templateName, templateData, cc, bcc }) {
    const toList = Array.isArray(to) ? to : [to];

    const { MessageId } = await sesClient.send(new SendTemplatedEmailCommand({
      Source:      `${config.ses.fromName} <${config.ses.fromEmail}>`,
      Destination: {
        ToAddresses: toList,
        ...(cc  && { CcAddresses:  Array.isArray(cc)  ? cc  : [cc]  }),
        ...(bcc && { BccAddresses: Array.isArray(bcc) ? bcc : [bcc] }),
      },
      Template:     templateName,
      TemplateData: JSON.stringify(templateData),
    }));

    logger.info('SES templated email sent', { to: toList, template: templateName, messageId: MessageId });
    return MessageId;
  },

  // ── Bulk templated email (up to 50 destinations per call) ─────────────────
  async sendBulkTemplate({ destinations, templateName, defaultTemplateData }) {
    const entries = destinations.map((d, i) => ({
      Destination:   { ToAddresses: Array.isArray(d.to) ? d.to : [d.to] },
      ReplacementTemplateData: JSON.stringify(d.templateData || {}),
    }));

    const chunks = [];
    for (let i = 0; i < entries.length; i += 50) chunks.push(entries.slice(i, i + 50));

    const results = [];
    for (const chunk of chunks) {
      const { Status } = await sesClient.send(new SendBulkTemplatedEmailCommand({
        Source:              `${config.ses.fromName} <${config.ses.fromEmail}>`,
        Template:            templateName,
        DefaultTemplateData: JSON.stringify(defaultTemplateData || {}),
        Destinations:        chunk,
      }));
      results.push(...(Status || []));
    }

    const failed = results.filter((r) => r.Status !== 'Success');
    if (failed.length) logger.warn('SES bulk send partial failure', { failed: failed.length });
    logger.info('SES bulk email sent', { total: destinations.length, failed: failed.length });
    return results;
  },

  // ── Convenience helpers ───────────────────────────────────────────────────
  async sendWelcome({ to, name }) {
    return SESService.sendTemplate({
      to,
      templateName: config.ses.templates.welcome,
      templateData: { name, appUrl: process.env.APP_URL || 'https://app.example.com' },
    });
  },

  async sendPasswordReset({ to, name, resetUrl }) {
    return SESService.sendTemplate({
      to,
      templateName: config.ses.templates.reset,
      templateData: { name, resetUrl, expiry: '1 hour' },
    });
  },

  // ── Template management ───────────────────────────────────────────────────
  async createTemplate({ name, subject, html, text }) {
    await sesClient.send(new CreateTemplateCommand({
      Template: {
        TemplateName: name,
        SubjectPart:  subject,
        HtmlPart:     html,
        TextPart:     text,
      },
    }));
    logger.info('SES template created', { name });
  },

  async getTemplate(name) {
    const { Template } = await sesClient.send(new GetTemplateCommand({ TemplateName: name }));
    return Template;
  },

  // ── Quota and sending stats ───────────────────────────────────────────────
  async getQuota() {
    const q = await sesClient.send(new GetSendQuotaCommand({}));
    return { max24HourSend: q.Max24HourSend, maxSendRate: q.MaxSendRate, sentLast24Hours: q.SentLast24Hours };
  },

  async getStats() {
    const { SendDataPoints } = await sesClient.send(new GetSendStatisticsCommand({}));
    return (SendDataPoints || []).sort((a, b) => new Date(b.Timestamp) - new Date(a.Timestamp));
  },
};

module.exports = SESService;
