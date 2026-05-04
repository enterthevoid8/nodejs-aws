'use strict';

const {
  StartExecutionCommand, StopExecutionCommand,
  DescribeExecutionCommand, GetExecutionHistoryCommand,
  ListExecutionsCommand,
  CreateStateMachineCommand, UpdateStateMachineCommand,
  DescribeStateMachineCommand, ListStateMachinesCommand,
  StartSyncExecutionCommand,
} = require('@aws-sdk/client-sfn');
const { sfnClient } = require('../config/aws');
const config        = require('../config/env');
const logger        = require('../utils/logger');

/**
 * Step Functions Service
 * Patterns: start async/express executions, poll for result,
 *           execution history, state machine management
 */
const StepFunctionsService = {

  // ── Start async execution ─────────────────────────────────────────────────
  async startExecution({ stateMachineArn, input, name }) {
    const { executionArn, startDate } = await sfnClient.send(new StartExecutionCommand({
      stateMachineArn,
      input: typeof input === 'object' ? JSON.stringify(input) : input,
      ...(name && { name }),
    }));
    logger.info('Step Functions execution started', { executionArn });
    return { executionArn, startDate };
  },

  // ── Start synchronous execution (Express workflows only, up to 5 min) ─────
  async startSyncExecution({ stateMachineArn, input, name }) {
    const result = await sfnClient.send(new StartSyncExecutionCommand({
      stateMachineArn,
      input: typeof input === 'object' ? JSON.stringify(input) : input,
      ...(name && { name }),
    }));

    if (result.status === 'FAILED') {
      throw new Error(`Execution failed: ${result.error} — ${result.cause}`);
    }

    return {
      status:    result.status,
      output:    result.output ? JSON.parse(result.output) : null,
      startDate: result.startDate,
      stopDate:  result.stopDate,
    };
  },

  // ── Describe / poll execution status ──────────────────────────────────────
  async describeExecution(executionArn) {
    const exec = await sfnClient.send(new DescribeExecutionCommand({ executionArn }));
    return {
      status:    exec.status,
      startDate: exec.startDate,
      stopDate:  exec.stopDate,
      input:     exec.input    ? JSON.parse(exec.input)    : null,
      output:    exec.output   ? JSON.parse(exec.output)   : null,
      error:     exec.error,
      cause:     exec.cause,
    };
  },

  // ── Poll until execution completes (with timeout) ─────────────────────────
  async waitForExecution(executionArn, { pollIntervalMs = 2000, timeoutMs = 300_000 } = {}) {
    const start   = Date.now();
    const terminal = new Set(['SUCCEEDED', 'FAILED', 'TIMED_OUT', 'ABORTED']);

    while (Date.now() - start < timeoutMs) {
      const exec = await StepFunctionsService.describeExecution(executionArn);
      if (terminal.has(exec.status)) {
        if (exec.status !== 'SUCCEEDED') throw new Error(`Execution ${exec.status}: ${exec.cause}`);
        return exec;
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    throw new Error(`Execution timed out after ${timeoutMs}ms`);
  },

  // ── Stop a running execution ──────────────────────────────────────────────
  async stopExecution({ executionArn, error, cause }) {
    await sfnClient.send(new StopExecutionCommand({ executionArn, error, cause }));
    logger.info('Step Functions execution stopped', { executionArn });
  },

  // ── Get execution event history ───────────────────────────────────────────
  async getHistory(executionArn, { maxResults = 100 } = {}) {
    const { events } = await sfnClient.send(new GetExecutionHistoryCommand({
      executionArn,
      maxResults,
      reverseOrder: true,
    }));
    return (events || []).map((e) => ({
      id:        e.id,
      type:      e.type,
      timestamp: e.timestamp,
      details:   e.stateEnteredEventDetails || e.stateExitedEventDetails ||
                 e.taskSucceededEventDetails || e.taskFailedEventDetails || {},
    }));
  },

  // ── List executions ───────────────────────────────────────────────────────
  async listExecutions({ stateMachineArn, statusFilter, maxResults = 50 }) {
    const { executions } = await sfnClient.send(new ListExecutionsCommand({
      stateMachineArn,
      ...(statusFilter && { statusFilter }),
      maxResults,
    }));
    return (executions || []).map((e) => ({
      executionArn: e.executionArn,
      name:         e.name,
      status:       e.status,
      startDate:    e.startDate,
      stopDate:     e.stopDate,
    }));
  },

  // ── Workflow helpers ──────────────────────────────────────────────────────
  async startOrderWorkflow(orderData) {
    return StepFunctionsService.startExecution({
      stateMachineArn: config.sfn.orderWorkflow,
      input:           orderData,
      name:            `order-${orderData.orderId}-${Date.now()}`,
    });
  },

  async startOnboardingWorkflow(userData) {
    return StepFunctionsService.startExecution({
      stateMachineArn: config.sfn.onboardWorkflow,
      input:           userData,
      name:            `onboard-${userData.userId}-${Date.now()}`,
    });
  },

  // ── State machine management ──────────────────────────────────────────────
  async createStateMachine({ name, definition, roleArn, type = 'STANDARD', logging }) {
    const { stateMachineArn } = await sfnClient.send(new CreateStateMachineCommand({
      name,
      definition: typeof definition === 'object' ? JSON.stringify(definition) : definition,
      roleArn,
      type,
      ...(logging && { loggingConfiguration: logging }),
    }));
    logger.info('Step Functions state machine created', { name, arn: stateMachineArn });
    return stateMachineArn;
  },

  async listStateMachines() {
    const { stateMachines } = await sfnClient.send(new ListStateMachinesCommand({}));
    return (stateMachines || []).map((sm) => ({
      name:           sm.name,
      arn:            sm.stateMachineArn,
      type:           sm.type,
      creationDate:   sm.creationDate,
    }));
  },
};

module.exports = StepFunctionsService;
