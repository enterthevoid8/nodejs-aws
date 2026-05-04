'use strict';

const {
  SendMessageCommand, SendMessageBatchCommand,
  ReceiveMessageCommand, DeleteMessageCommand,
  DeleteMessageBatchCommand, ChangeMessageVisibilityCommand,
  GetQueueAttributesCommand, PurgeQueueCommand,
} = require('@aws-sdk/client-sqs');
const { sqsClient } = require('../config/aws');
const config        = require('../config/env');
const logger        = require('../utils/logger');

/**
 * SQS Service
 * Patterns: send, batch send, long-poll receive, delete, visibility change,
 *           DLQ monitoring, queue attributes, graceful consumer shutdown
 */
const SQSService = {

  // ── Send single message ───────────────────────────────────────────────────
  async send({ queueUrl, body, delaySeconds = 0, deduplicationId, groupId, attributes = {} }) {
    const payload = typeof body === 'string' ? body : JSON.stringify(body);

    const params = {
      QueueUrl:     queueUrl,
      MessageBody:  payload,
      DelaySeconds: delaySeconds,
      MessageAttributes: Object.fromEntries(
        Object.entries(attributes).map(([k, v]) => [
          k,
          { DataType: 'String', StringValue: String(v) },
        ]),
      ),
      // FIFO queues
      ...(deduplicationId && { MessageDeduplicationId: deduplicationId }),
      ...(groupId          && { MessageGroupId:        groupId }),
    };

    const { MessageId } = await sqsClient.send(new SendMessageCommand(params));
    logger.debug('SQS message sent', { queueUrl: queueUrl.split('/').pop(), messageId: MessageId });
    return MessageId;
  },

  // ── Batch send (up to 10 messages) ───────────────────────────────────────
  async sendBatch({ queueUrl, messages }) {
    const entries = messages.map((msg, i) => ({
      Id:           String(i),
      MessageBody:  typeof msg.body === 'string' ? msg.body : JSON.stringify(msg.body),
      DelaySeconds: msg.delaySeconds || 0,
    }));

    const { Successful, Failed } = await sqsClient.send(new SendMessageBatchCommand({
      QueueUrl: queueUrl,
      Entries:  entries,
    }));

    if (Failed?.length) {
      logger.error('SQS batch send partial failure', { failed: Failed });
    }
    logger.debug('SQS batch sent', { sent: Successful?.length, failed: Failed?.length });
    return { successful: Successful || [], failed: Failed || [] };
  },

  // ── Receive messages (long polling) ──────────────────────────────────────
  async receive({ queueUrl, maxMessages = config.sqs.maxMessages, waitTimeSeconds = config.sqs.waitTimeSeconds, visibilityTimeout = config.sqs.visibilityTimeout }) {
    const { Messages } = await sqsClient.send(new ReceiveMessageCommand({
      QueueUrl:              queueUrl,
      MaxNumberOfMessages:   maxMessages,
      WaitTimeSeconds:       waitTimeSeconds,
      VisibilityTimeout:     visibilityTimeout,
      AttributeNames:        ['All'],
      MessageAttributeNames: ['All'],
    }));

    if (!Messages?.length) return [];

    return Messages.map((m) => ({
      messageId:     m.MessageId,
      receiptHandle: m.ReceiptHandle,
      body:          SQSService._parseBody(m.Body),
      attributes:    m.Attributes,
      receiveCount:  parseInt(m.Attributes?.ApproximateReceiveCount || '0', 10),
    }));
  },

  // ── Delete (acknowledge) a processed message ──────────────────────────────
  async delete({ queueUrl, receiptHandle }) {
    await sqsClient.send(new DeleteMessageCommand({ QueueUrl: queueUrl, ReceiptHandle: receiptHandle }));
  },

  // ── Batch delete ──────────────────────────────────────────────────────────
  async deleteBatch({ queueUrl, messages }) {
    const entries = messages.map((m, i) => ({ Id: String(i), ReceiptHandle: m.receiptHandle }));
    const { Failed } = await sqsClient.send(new DeleteMessageBatchCommand({
      QueueUrl: queueUrl,
      Entries:  entries,
    }));
    if (Failed?.length) logger.error('SQS batch delete partial failure', { failed: Failed });
  },

  // ── Extend visibility timeout (for long-running jobs) ────────────────────
  async extendVisibility({ queueUrl, receiptHandle, visibilityTimeout }) {
    await sqsClient.send(new ChangeMessageVisibilityCommand({
      QueueUrl: queueUrl, ReceiptHandle: receiptHandle, VisibilityTimeout: visibilityTimeout,
    }));
  },

  // ── Get queue depth and DLQ stats ────────────────────────────────────────
  async getAttributes(queueUrl) {
    const { Attributes } = await sqsClient.send(new GetQueueAttributesCommand({
      QueueUrl:       queueUrl,
      AttributeNames: ['All'],
    }));
    return {
      approximateMessages:           parseInt(Attributes?.ApproximateNumberOfMessages         || '0', 10),
      approximateNotVisible:         parseInt(Attributes?.ApproximateNumberOfMessagesNotVisible || '0', 10),
      approximateDelayed:            parseInt(Attributes?.ApproximateNumberOfMessagesDelayed   || '0', 10),
      createdTimestamp:              Attributes?.CreatedTimestamp,
      visibilityTimeout:             parseInt(Attributes?.VisibilityTimeout || '30', 10),
      messageRetentionPeriod:        parseInt(Attributes?.MessageRetentionPeriod || '0', 10),
      redrivePolicy:                 Attributes?.RedrivePolicy ? JSON.parse(Attributes.RedrivePolicy) : null,
    };
  },

  // ── Continuous consumer loop ──────────────────────────────────────────────
  /**
   * Start a polling loop that processes messages from a queue.
   *
   * @param {{ queueUrl, handler, concurrency, onError }} opts
   * @returns {{ stop: Function }}
   */
  createConsumer({ queueUrl, handler, concurrency = 1, onError }) {
    let running = true;

    const poll = async () => {
      while (running) {
        try {
          const messages = await SQSService.receive({ queueUrl, maxMessages: concurrency });

          await Promise.all(messages.map(async (msg) => {
            try {
              await handler(msg);
              await SQSService.delete({ queueUrl, receiptHandle: msg.receiptHandle });
              logger.debug('SQS message processed', { messageId: msg.messageId });
            } catch (err) {
              logger.error('SQS handler error (message will return to queue)', {
                messageId: msg.messageId,
                error:     err.message,
              });
              if (onError) onError(err, msg);
              // Do NOT delete — SQS returns it after visibilityTimeout
            }
          }));
        } catch (err) {
          logger.error('SQS poll error', { error: err.message });
          await new Promise((r) => setTimeout(r, 5000)); // back off on errors
        }
      }
    };

    poll(); // start immediately
    logger.info('SQS consumer started', { queue: queueUrl.split('/').pop() });

    return { stop: () => { running = false; } };
  },

  _parseBody(raw) {
    try { return JSON.parse(raw); } catch { return raw; }
  },
};

module.exports = SQSService;
