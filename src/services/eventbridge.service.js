'use strict';

const {
  PutEventsCommand, PutRuleCommand, PutTargetsCommand,
  RemoveTargetsCommand, DeleteRuleCommand,
  ListRulesCommand, ListTargetsByRuleCommand,
  DescribeRuleCommand,
} = require('@aws-sdk/client-eventbridge');
const { ebClient } = require('../config/aws');
const config       = require('../config/env');
const logger       = require('../utils/logger');

/**
 * EventBridge Service
 * Patterns:
 *   - Typed domain event publishing
 *   - Batch event publishing
 *   - Rule and target management
 *   - Cron rule creation
 *   - Envelope pattern for structured events
 */

const EventBridgeService = {

  // ── Publish a single domain event ────────────────────────────────────────
  async publish({ source, detailType, detail, bus = config.eventbridge.bus, resources = [] }) {
    const entries = [{
      EventBusName: bus,
      Source:       source,
      DetailType:   detailType,
      Detail:       JSON.stringify({
        ...detail,
        _meta: {
          traceId:   detail._traceId || undefined,
          timestamp: new Date().toISOString(),
        },
      }),
      Resources: resources,
    }];

    const { Entries, FailedEntryCount } = await ebClient.send(new PutEventsCommand({ Entries: entries }));

    if (FailedEntryCount > 0) {
      const failed = Entries.filter((e) => e.ErrorCode);
      logger.error('EventBridge publish failed', { failed });
      throw new Error(`EventBridge event failed: ${failed[0]?.ErrorMessage}`);
    }

    const eventId = Entries[0]?.EventId;
    logger.debug('EventBridge event published', { source, detailType, eventId });
    return eventId;
  },

  // ── Batch publish (up to 10 events per call) ──────────────────────────────
  async publishBatch(events, bus = config.eventbridge.bus) {
    const entries = events.map((e) => ({
      EventBusName: bus,
      Source:       e.source,
      DetailType:   e.detailType,
      Detail:       JSON.stringify({ ...e.detail, _meta: { timestamp: new Date().toISOString() } }),
    }));

    const chunks = [];
    for (let i = 0; i < entries.length; i += 10) chunks.push(entries.slice(i, i + 10));

    const results = [];
    for (const chunk of chunks) {
      const { Entries, FailedEntryCount } = await ebClient.send(new PutEventsCommand({ Entries: chunk }));
      results.push(...Entries);
      if (FailedEntryCount > 0) logger.error('EventBridge batch partial failure', { chunk: Entries });
    }

    logger.info('EventBridge batch published', { total: events.length });
    return results;
  },

  // ── Domain event helpers ──────────────────────────────────────────────────
  async userCreated(user)    { return EventBridgeService.publish({ source: 'myapp.users',   detailType: 'UserCreated',   detail: user }); },
  async userUpdated(user)    { return EventBridgeService.publish({ source: 'myapp.users',   detailType: 'UserUpdated',   detail: user }); },
  async orderPlaced(order)   { return EventBridgeService.publish({ source: 'myapp.orders',  detailType: 'OrderPlaced',   detail: order }); },
  async fileUploaded(file)   { return EventBridgeService.publish({ source: 'myapp.storage', detailType: 'FileUploaded',  detail: file }); },
  async jobCompleted(job)    { return EventBridgeService.publish({ source: 'myapp.jobs',    detailType: 'JobCompleted',  detail: job }); },
  async alertTriggered(data) { return EventBridgeService.publish({ source: 'myapp.alerts',  detailType: 'AlertTriggered', detail: data }); },

  // ── Rule management ───────────────────────────────────────────────────────

  /** Create an event pattern rule */
  async createRule({ name, description, pattern, bus = config.eventbridge.bus, state = 'ENABLED' }) {
    const { RuleArn } = await ebClient.send(new PutRuleCommand({
      Name:          name,
      Description:   description,
      EventBusName:  bus,
      EventPattern:  JSON.stringify(pattern),
      State:         state,
    }));
    logger.info('EventBridge rule created', { name, arn: RuleArn });
    return RuleArn;
  },

  /** Create a cron/rate schedule rule */
  async createScheduleRule({ name, description, schedule, bus = config.eventbridge.bus }) {
    // schedule: 'rate(5 minutes)' or 'cron(0 12 * * ? *)'
    const { RuleArn } = await ebClient.send(new PutRuleCommand({
      Name:               name,
      Description:        description,
      EventBusName:       bus,
      ScheduleExpression: schedule,
      State:              'ENABLED',
    }));
    logger.info('EventBridge schedule rule created', { name, schedule });
    return RuleArn;
  },

  /** Add Lambda/SQS/SNS targets to a rule */
  async addTargets({ ruleName, targets, bus = config.eventbridge.bus }) {
    await ebClient.send(new PutTargetsCommand({
      Rule:         ruleName,
      EventBusName: bus,
      Targets:      targets.map((t, i) => ({
        Id:  t.id || `target-${i}`,
        Arn: t.arn,
        ...(t.input && { Input: JSON.stringify(t.input) }),
      })),
    }));
    logger.info('EventBridge targets added', { rule: ruleName, count: targets.length });
  },

  /** List all rules on the bus */
  async listRules(bus = config.eventbridge.bus) {
    const { Rules } = await ebClient.send(new ListRulesCommand({ EventBusName: bus }));
    return (Rules || []).map((r) => ({ name: r.Name, state: r.State, schedule: r.ScheduleExpression, pattern: r.EventPattern }));
  },
};

module.exports = EventBridgeService;
