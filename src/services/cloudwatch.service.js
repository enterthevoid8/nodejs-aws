'use strict';

const {
  PutMetricDataCommand,
  PutMetricAlarmCommand,
  DescribeAlarmsCommand,
  DeleteAlarmsCommand,
  GetMetricStatisticsCommand,
} = require('@aws-sdk/client-cloudwatch');
const {
  CreateLogGroupCommand, CreateLogStreamCommand,
  PutLogEventsCommand, DescribeLogGroupsCommand,
} = require('@aws-sdk/client-cloudwatch-logs');
const { cwClient, cwLogsClient } = require('../config/aws');
const config                     = require('../config/env');
const logger                     = require('../utils/logger');

/**
 * CloudWatch Service
 * Patterns:
 *   - Buffered custom metric emission (flush every N seconds)
 *   - Structured log streams with sequence token management
 *   - Alarm creation and querying
 *   - Request duration and error rate tracking
 */

// ── Metric buffer (batch puts to reduce API calls) ────────────────────────────
let metricBuffer     = [];
let flushTimer       = null;
const FLUSH_INTERVAL = 10_000; // 10 seconds
const MAX_BUFFER     = 20;     // flush immediately if buffer reaches this

const MetricsService = {

  // ── Emit a custom metric (buffered) ──────────────────────────────────────
  emit(metricName, value, unit = 'Count', dimensions = {}) {
    metricBuffer.push({
      MetricName: metricName,
      Value:      value,
      Unit:       unit,
      Timestamp:  new Date(),
      Dimensions: Object.entries(dimensions).map(([Name, Value]) => ({ Name, Value: String(Value) })),
    });

    if (metricBuffer.length >= MAX_BUFFER) MetricsService.flush();
    else if (!flushTimer) {
      flushTimer = setTimeout(MetricsService.flush, FLUSH_INTERVAL);
    }
  },

  // ── Flush buffer to CloudWatch ────────────────────────────────────────────
  async flush() {
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (!metricBuffer.length) return;

    const batch  = metricBuffer.splice(0, 20); // CW max 20 metrics per call
    metricBuffer = metricBuffer; // remainder stays

    try {
      // Chunk into 20-per-call
      for (let i = 0; i < batch.length; i += 20) {
        await cwClient.send(new PutMetricDataCommand({
          Namespace:  config.cloudwatch.namespace,
          MetricData: batch.slice(i, i + 20),
        }));
      }
      logger.debug('CloudWatch metrics flushed', { count: batch.length });
    } catch (err) {
      logger.error('CloudWatch metrics flush error', { error: err.message });
      metricBuffer.unshift(...batch); // put back on failure
    }
  },

  // ── Convenience metric helpers ────────────────────────────────────────────
  requestDuration: (route, ms)    => MetricsService.emit('RequestDuration', ms, 'Milliseconds', { Route: route }),
  requestCount:    (route, method) => MetricsService.emit('RequestCount', 1, 'Count', { Route: route, Method: method }),
  errorCount:      (route, code)  => MetricsService.emit('ErrorCount', 1, 'Count', { Route: route, StatusCode: String(code) }),
  cacheHit:        (resource)     => MetricsService.emit('CacheHit', 1, 'Count', { Resource: resource }),
  cacheMiss:       (resource)     => MetricsService.emit('CacheMiss', 1, 'Count', { Resource: resource }),
  queueDepth:      (queue, depth) => MetricsService.emit('QueueDepth', depth, 'Count', { Queue: queue }),

  // ── Get metric statistics ─────────────────────────────────────────────────
  async getStats({ metricName, startTime, endTime, period = 300, stat = 'Sum', dimensions = {} }) {
    const { Datapoints } = await cwClient.send(new GetMetricStatisticsCommand({
      Namespace:  config.cloudwatch.namespace,
      MetricName: metricName,
      StartTime:  startTime || new Date(Date.now() - 3600_000),
      EndTime:    endTime   || new Date(),
      Period:     period,
      Statistics: [stat],
      Dimensions: Object.entries(dimensions).map(([Name, Value]) => ({ Name, Value })),
    }));
    return (Datapoints || []).sort((a, b) => a.Timestamp - b.Timestamp);
  },

  // ── Create a CloudWatch alarm ─────────────────────────────────────────────
  async createAlarm({ name, metricName, threshold, comparisonOp, alarmActions, period = 60, evaluationPeriods = 2 }) {
    await cwClient.send(new PutMetricAlarmCommand({
      AlarmName:          name,
      AlarmDescription:   `Auto-created alarm for ${metricName}`,
      Namespace:          config.cloudwatch.namespace,
      MetricName:         metricName,
      Threshold:          threshold,
      ComparisonOperator: comparisonOp || 'GreaterThanThreshold',
      Statistic:          'Sum',
      Period:             period,
      EvaluationPeriods:  evaluationPeriods,
      AlarmActions:       alarmActions || [],
      TreatMissingData:   'notBreaching',
    }));
    logger.info('CloudWatch alarm created', { name, metricName, threshold });
  },

  // ── List alarms ───────────────────────────────────────────────────────────
  async listAlarms(prefix) {
    const { MetricAlarms } = await cwClient.send(new DescribeAlarmsCommand({
      ...(prefix && { AlarmNamePrefix: prefix }),
    }));
    return (MetricAlarms || []).map((a) => ({
      name:      a.AlarmName,
      state:     a.StateValue,
      metric:    a.MetricName,
      threshold: a.Threshold,
      updatedAt: a.StateUpdatedTimestamp,
    }));
  },
};

// ── CloudWatch Logs ───────────────────────────────────────────────────────────
const LogsService = {
  _sequenceToken: null,

  // ── Ensure log group + stream exist ──────────────────────────────────────
  async ensureStream() {
    try {
      await cwLogsClient.send(new CreateLogGroupCommand({ logGroupName: config.cloudwatch.logGroup }));
    } catch (e) { if (e.name !== 'ResourceAlreadyExistsException') throw e; }

    try {
      await cwLogsClient.send(new CreateLogStreamCommand({
        logGroupName:  config.cloudwatch.logGroup,
        logStreamName: config.cloudwatch.logStream,
      }));
    } catch (e) { if (e.name !== 'ResourceAlreadyExistsException') throw e; }
  },

  // ── Send structured log events ────────────────────────────────────────────
  async putLogs(events) {
    const logEvents = events.map((e) => ({
      timestamp: e.timestamp || Date.now(),
      message:   typeof e.message === 'object' ? JSON.stringify(e.message) : e.message,
    }));

    const params = {
      logGroupName:  config.cloudwatch.logGroup,
      logStreamName: config.cloudwatch.logStream,
      logEvents,
      ...(this._sequenceToken && { sequenceToken: this._sequenceToken }),
    };

    try {
      const { nextSequenceToken } = await cwLogsClient.send(new PutLogEventsCommand(params));
      this._sequenceToken = nextSequenceToken;
    } catch (err) {
      if (err.name === 'InvalidSequenceTokenException') {
        this._sequenceToken = err.expectedSequenceToken;
        await this.putLogs(events); // retry with correct token
      } else {
        logger.error('CloudWatch Logs put error', { error: err.message });
        throw err;
      }
    }
  },
};

module.exports = { MetricsService, LogsService };
