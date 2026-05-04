'use strict';

const {
  InvokeCommand, InvokeWithResponseStreamCommand,
  ListFunctionsCommand, GetFunctionCommand,
  UpdateFunctionCodeCommand, GetFunctionConfigurationCommand,
} = require('@aws-sdk/client-lambda');
const { lambdaClient } = require('../config/aws');
const config           = require('../config/env');
const logger           = require('../utils/logger');

/**
 * Lambda Service
 * Patterns:
 *   - Synchronous invoke (RequestResponse)
 *   - Asynchronous invoke (Event — fire and forget)
 *   - Streaming responses
 *   - Error handling (function errors vs. invocation errors)
 */

const LambdaService = {

  // ── Invoke and await result (synchronous) ─────────────────────────────────
  async invoke({ functionName, payload, qualifier }) {
    const encoded = payload
      ? Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))
      : undefined;

    const response = await lambdaClient.send(new InvokeCommand({
      FunctionName:   functionName,
      InvocationType: 'RequestResponse',
      Payload:        encoded,
      ...(qualifier && { Qualifier: qualifier }),
    }));

    // Function-level errors (Lambda ran but threw inside the handler)
    if (response.FunctionError) {
      const errorPayload = response.Payload
        ? JSON.parse(Buffer.from(response.Payload).toString())
        : {};
      logger.error('Lambda function error', { functionName, errorType: errorPayload.errorType, errorMessage: errorPayload.errorMessage });
      throw new Error(`Lambda function error: ${errorPayload.errorMessage || response.FunctionError}`);
    }

    const result = response.Payload
      ? JSON.parse(Buffer.from(response.Payload).toString())
      : null;

    logger.debug('Lambda invoked', { functionName, statusCode: response.StatusCode });
    return result;
  },

  // ── Fire and forget (async invoke) ───────────────────────────────────────
  async invokeAsync({ functionName, payload }) {
    await lambdaClient.send(new InvokeCommand({
      FunctionName:   functionName,
      InvocationType: 'Event',
      Payload:        payload
        ? Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))
        : undefined,
    }));
    logger.debug('Lambda async invoked', { functionName });
  },

  // ── Process data file via Lambda ──────────────────────────────────────────
  async processData({ s3Key, options = {} }) {
    return LambdaService.invoke({
      functionName: config.lambda.fnProcessor,
      payload:      { s3Key, options, timestamp: new Date().toISOString() },
    });
  },

  // ── Generate report via Lambda ────────────────────────────────────────────
  async generateReport({ reportType, filters, requestedBy }) {
    const jobId = `report-${Date.now()}`;
    await LambdaService.invokeAsync({
      functionName: config.lambda.fnReport,
      payload:      { jobId, reportType, filters, requestedBy, timestamp: new Date().toISOString() },
    });
    logger.info('Report generation triggered', { jobId, reportType });
    return jobId;
  },

  // ── Get function info ─────────────────────────────────────────────────────
  async getFunction(functionName) {
    const { Configuration, Code } = await lambdaClient.send(
      new GetFunctionCommand({ FunctionName: functionName }),
    );
    return {
      name:         Configuration.FunctionName,
      runtime:      Configuration.Runtime,
      handler:      Configuration.Handler,
      memory:       Configuration.MemorySize,
      timeout:      Configuration.Timeout,
      lastModified: Configuration.LastModified,
      codeSize:     Configuration.CodeSize,
      state:        Configuration.State,
    };
  },

  // ── List all functions ────────────────────────────────────────────────────
  async listFunctions() {
    const { Functions } = await lambdaClient.send(new ListFunctionsCommand({}));
    return (Functions || []).map((f) => ({
      name:    f.FunctionName,
      runtime: f.Runtime,
      memory:  f.MemorySize,
      timeout: f.Timeout,
    }));
  },
};

module.exports = LambdaService;
