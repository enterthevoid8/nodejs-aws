'use strict';

const {
  PutRecordCommand, PutRecordBatchCommand,
  DescribeDeliveryStreamCommand, ListDeliveryStreamsCommand,
  CreateDeliveryStreamCommand, UpdateDestinationCommand,
} = require('@aws-sdk/client-firehose');
const { firehoseClient } = require('../config/aws');
const config             = require('../config/env');
const logger             = require('../utils/logger');

/**
 * Kinesis Firehose Service
 * Patterns: stream records to S3/Redshift/OpenSearch, batch delivery,
 *           delivery stream management, data transformation
 */
const FirehoseService = {

  // ── Put single record ─────────────────────────────────────────────────────
  async put({ deliveryStream = config.firehose.deliveryStream, data }) {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    // Firehose records must end with a newline for S3 line-delimited files
    const record  = payload.endsWith('\n') ? payload : `${payload}\n`;

    const { RecordId } = await firehoseClient.send(new PutRecordCommand({
      DeliveryStreamName: deliveryStream,
      Record:             { Data: Buffer.from(record, 'utf8') },
    }));

    logger.debug('Firehose record sent', { deliveryStream, recordId: RecordId });
    return RecordId;
  },

  // ── Batch put (up to 500 records / 4MB per call) ──────────────────────────
  async putBatch({ deliveryStream = config.firehose.deliveryStream, records }) {
    const entries = records.map((r) => {
      const payload = typeof r === 'string' ? r : JSON.stringify(r);
      const record  = payload.endsWith('\n') ? payload : `${payload}\n`;
      return { Data: Buffer.from(record, 'utf8') };
    });

    const chunks = [];
    for (let i = 0; i < entries.length; i += 500) chunks.push(entries.slice(i, i + 500));

    const results = [];
    for (const chunk of chunks) {
      const { RequestResponses, FailedPutCount } = await firehoseClient.send(new PutRecordBatchCommand({
        DeliveryStreamName: deliveryStream,
        Records:            chunk,
      }));

      if (FailedPutCount > 0) {
        logger.warn('Firehose batch partial failure', { failed: FailedPutCount, total: chunk.length });
      }
      results.push(...(RequestResponses || []));
    }

    logger.debug('Firehose batch complete', { deliveryStream, total: records.length });
    return results;
  },

  // ── Domain helpers ────────────────────────────────────────────────────────
  async streamLog({ level, message, metadata = {} }) {
    return FirehoseService.put({
      data: { level, message, metadata, timestamp: new Date().toISOString(), service: 'api' },
    });
  },

  async streamAuditEvent({ userId, action, resource, outcome, ip }) {
    return FirehoseService.put({
      data: { userId, action, resource, outcome, ip, timestamp: new Date().toISOString() },
    });
  },

  async streamAnalyticsEvent({ userId, event, properties = {} }) {
    return FirehoseService.put({
      data: { userId, event, properties, timestamp: new Date().toISOString() },
    });
  },

  // ── Describe / list ───────────────────────────────────────────────────────
  async describeStream(deliveryStream = config.firehose.deliveryStream) {
    const { DeliveryStreamDescription } = await firehoseClient.send(
      new DescribeDeliveryStreamCommand({ DeliveryStreamName: deliveryStream }),
    );
    return {
      name:        DeliveryStreamDescription.DeliveryStreamName,
      arn:         DeliveryStreamDescription.DeliveryStreamARN,
      status:      DeliveryStreamDescription.DeliveryStreamStatus,
      type:        DeliveryStreamDescription.DeliveryStreamType,
      destination: DeliveryStreamDescription.Destinations?.[0],
    };
  },

  async listStreams() {
    const { DeliveryStreamNames } = await firehoseClient.send(new ListDeliveryStreamsCommand({}));
    return DeliveryStreamNames || [];
  },
};

module.exports = FirehoseService;
