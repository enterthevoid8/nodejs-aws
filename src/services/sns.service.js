'use strict';

const {
  PublishCommand, PublishBatchCommand,
  SubscribeCommand, UnsubscribeCommand,
  ListSubscriptionsByTopicCommand,
  CreateTopicCommand, DeleteTopicCommand,
  SetTopicAttributesCommand, GetTopicAttributesCommand,
} = require('@aws-sdk/client-sns');
const { snsClient } = require('../config/aws');
const logger        = require('../utils/logger');

/**
 * SNS Service
 * Patterns: publish, batch publish, subscribe (SQS/HTTP/email/Lambda),
 *           message attributes for filtering, fan-out, topic management
 */
const SNSService = {

  // ── Publish to topic ──────────────────────────────────────────────────────
  async publish({ topicArn, message, subject, attributes = {}, deduplicationId, groupId }) {
    const payload = typeof message === 'object' ? JSON.stringify(message) : message;

    const params = {
      TopicArn: topicArn,
      Message:  payload,
      Subject:  subject,
      MessageAttributes: Object.fromEntries(
        Object.entries(attributes).map(([k, v]) => [
          k,
          { DataType: 'String', StringValue: String(v) },
        ]),
      ),
      ...(deduplicationId && { MessageDeduplicationId: deduplicationId }),
      ...(groupId          && { MessageGroupId:        groupId }),
    };

    const { MessageId } = await snsClient.send(new PublishCommand(params));
    logger.debug('SNS message published', { topicArn: topicArn.split(':').pop(), messageId: MessageId });
    return MessageId;
  },

  // ── Structured event publish (typed envelope) ─────────────────────────────
  async publishEvent({ topicArn, eventType, source, payload }) {
    return SNSService.publish({
      topicArn,
      message: {
        eventType,
        source,
        payload,
        timestamp: new Date().toISOString(),
      },
      attributes: { eventType, source },
    });
  },

  // ── Batch publish (up to 10 messages) ─────────────────────────────────────
  async publishBatch({ topicArn, messages }) {
    const entries = messages.map((msg, i) => ({
      Id:      String(i),
      Message: typeof msg.message === 'object' ? JSON.stringify(msg.message) : msg.message,
      Subject: msg.subject,
      MessageAttributes: msg.attributes
        ? Object.fromEntries(
            Object.entries(msg.attributes).map(([k, v]) => [k, { DataType: 'String', StringValue: String(v) }]),
          )
        : undefined,
    }));

    const { Successful, Failed } = await snsClient.send(new PublishBatchCommand({
      TopicArn: topicArn,
      PublishBatchRequestEntries: entries,
    }));

    if (Failed?.length) logger.error('SNS batch publish failures', { failed: Failed });
    return { successful: Successful || [], failed: Failed || [] };
  },

  // ── Subscribe an endpoint to a topic ──────────────────────────────────────
  async subscribe({ topicArn, protocol, endpoint, filterPolicy }) {
    const params = {
      TopicArn: topicArn,
      Protocol: protocol, // 'sqs' | 'https' | 'email' | 'lambda' | 'sms'
      Endpoint: endpoint,
      Attributes: filterPolicy
        ? { FilterPolicy: JSON.stringify(filterPolicy) }
        : undefined,
    };

    const { SubscriptionArn } = await snsClient.send(new SubscribeCommand(params));
    logger.info('SNS subscription created', { protocol, subscriptionArn: SubscriptionArn });
    return SubscriptionArn;
  },

  // ── Unsubscribe ───────────────────────────────────────────────────────────
  async unsubscribe(subscriptionArn) {
    await snsClient.send(new UnsubscribeCommand({ SubscriptionArn: subscriptionArn }));
    logger.info('SNS subscription removed', { subscriptionArn });
  },

  // ── List subscriptions for a topic ────────────────────────────────────────
  async listSubscriptions(topicArn) {
    const { Subscriptions } = await snsClient.send(
      new ListSubscriptionsByTopicCommand({ TopicArn: topicArn }),
    );
    return Subscriptions || [];
  },

  // ── Topic management ──────────────────────────────────────────────────────
  async createTopic({ name, isFifo = false, attributes = {} }) {
    const { TopicArn } = await snsClient.send(new CreateTopicCommand({
      Name:       isFifo ? `${name}.fifo` : name,
      Attributes: {
        ...(isFifo && { FifoTopic: 'true', ContentBasedDeduplication: 'true' }),
        ...attributes,
      },
    }));
    logger.info('SNS topic created', { topicArn: TopicArn });
    return TopicArn;
  },

  async getTopicAttributes(topicArn) {
    const { Attributes } = await snsClient.send(new GetTopicAttributesCommand({ TopicArn: topicArn }));
    return Attributes;
  },
};

module.exports = SNSService;
