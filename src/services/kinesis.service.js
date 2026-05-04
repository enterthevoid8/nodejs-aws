'use strict';

const {
  PutRecordCommand, PutRecordsCommand,
  GetRecordsCommand, GetShardIteratorCommand,
  DescribeStreamCommand, ListShardsCommand,
  CreateStreamCommand, DeleteStreamCommand,
  MergeShardsCommand, SplitShardCommand,
  AddTagsToStreamCommand, ListTagsForStreamCommand,
} = require('@aws-sdk/client-kinesis');
const { kinesisClient } = require('../config/aws');
const config            = require('../config/env');
const logger            = require('../utils/logger');

/**
 * Kinesis Data Streams Service
 * Patterns: put records, batch put, shard iteration, event streaming,
 *           stream management, fan-out consumption
 */
const KinesisService = {

  // ── Put single record ─────────────────────────────────────────────────────
  async putRecord({ streamName = config.kinesis.streamEvents, data, partitionKey, sequenceNumberForOrdering }) {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);

    const { SequenceNumber, ShardId } = await kinesisClient.send(new PutRecordCommand({
      StreamName:                 streamName,
      Data:                       Buffer.from(payload, 'utf8'),
      PartitionKey:               partitionKey || String(Date.now()),
      ...(sequenceNumberForOrdering && { SequenceNumberForOrdering: sequenceNumberForOrdering }),
    }));

    logger.debug('Kinesis record put', { stream: streamName, shard: ShardId });
    return { sequenceNumber: SequenceNumber, shardId: ShardId };
  },

  // ── Batch put (up to 500 records / 5MB per call) ──────────────────────────
  async putRecords({ streamName = config.kinesis.streamEvents, records }) {
    const entries = records.map((r) => ({
      Data:         Buffer.from(typeof r.data === 'string' ? r.data : JSON.stringify(r.data), 'utf8'),
      PartitionKey: r.partitionKey || String(Date.now()),
    }));

    // Chunk into 500-record batches
    const chunks = [];
    for (let i = 0; i < entries.length; i += 500) chunks.push(entries.slice(i, i + 500));

    const results = [];
    for (const chunk of chunks) {
      const { Records, FailedRecordCount } = await kinesisClient.send(new PutRecordsCommand({
        StreamName: streamName,
        Records:    chunk,
      }));

      if (FailedRecordCount > 0) {
        logger.warn('Kinesis batch put partial failure', { failed: FailedRecordCount, total: chunk.length });
      }
      results.push(...(Records || []));
    }

    logger.debug('Kinesis batch put complete', { stream: streamName, total: records.length });
    return results;
  },

  // ── Domain event helpers ──────────────────────────────────────────────────
  async putEvent({ type, source, payload, partitionKey }) {
    return KinesisService.putRecord({
      streamName:   config.kinesis.streamEvents,
      data:         { type, source, payload, timestamp: new Date().toISOString() },
      partitionKey: partitionKey || type,
    });
  },

  async putMetric({ name, value, unit, dimensions, partitionKey }) {
    return KinesisService.putRecord({
      streamName:   config.kinesis.streamMetrics,
      data:         { name, value, unit, dimensions, timestamp: new Date().toISOString() },
      partitionKey: partitionKey || name,
    });
  },

  // ── Read records (iterator-based) ────────────────────────────────────────
  async getRecords({ streamName, shardId, iteratorType = 'LATEST', startingSequenceNumber }) {
    const { ShardIterator } = await kinesisClient.send(new GetShardIteratorCommand({
      StreamName:             streamName,
      ShardId:                shardId,
      ShardIteratorType:      iteratorType,
      ...(startingSequenceNumber && { StartingSequenceNumber: startingSequenceNumber }),
    }));

    const { Records, NextShardIterator, MillisBehindLatest } = await kinesisClient.send(
      new GetRecordsCommand({ ShardIterator, Limit: 100 }),
    );

    return {
      records: (Records || []).map((r) => ({
        sequenceNumber: r.SequenceNumber,
        partitionKey:   r.PartitionKey,
        data:           KinesisService._parseData(r.Data),
        timestamp:      r.ApproximateArrivalTimestamp,
      })),
      nextIterator:        NextShardIterator,
      millisBehindLatest:  MillisBehindLatest,
    };
  },

  // ── Stream info ───────────────────────────────────────────────────────────
  async describeStream(streamName) {
    const { StreamDescription } = await kinesisClient.send(
      new DescribeStreamCommand({ StreamName: streamName }),
    );
    return {
      name:             StreamDescription.StreamName,
      arn:              StreamDescription.StreamARN,
      status:           StreamDescription.StreamStatus,
      shards:           StreamDescription.Shards?.length || 0,
      retentionPeriod:  StreamDescription.RetentionPeriodHours,
    };
  },

  async listShards(streamName) {
    const { Shards } = await kinesisClient.send(new ListShardsCommand({ StreamName: streamName }));
    return (Shards || []).map((s) => ({
      shardId:    s.ShardId,
      parentId:   s.ParentShardId,
      hashRange:  s.HashKeyRange,
      seqRange:   s.SequenceNumberRange,
    }));
  },

  // ── Stream management ─────────────────────────────────────────────────────
  async createStream({ streamName, shardCount = 1 }) {
    await kinesisClient.send(new CreateStreamCommand({ StreamName: streamName, ShardCount: shardCount }));
    logger.info('Kinesis stream created', { streamName, shardCount });
  },

  _parseData(buffer) {
    try { return JSON.parse(Buffer.from(buffer).toString('utf8')); }
    catch { return Buffer.from(buffer).toString('utf8'); }
  },
};

module.exports = KinesisService;
