'use strict';

const {
  GetParameterCommand, GetParametersCommand, GetParametersByPathCommand,
  PutParameterCommand, DeleteParameterCommand, DescribeParametersCommand,
} = require('@aws-sdk/client-ssm');
const { ssmClient } = require('../config/aws');
const config        = require('../config/env');
const logger        = require('../utils/logger');

/**
 * SSM Parameter Store Service
 * Patterns: get single/bulk params, path-based retrieval, SecureString encryption,
 *           write params, config bootstrapping
 */
const SSMService = {

  // ── Get single parameter ──────────────────────────────────────────────────
  async get(name, { decrypt = true } = {}) {
    const { Parameter } = await ssmClient.send(new GetParameterCommand({
      Name:           name,
      WithDecryption: decrypt,
    }));
    return Parameter?.Value || null;
  },

  // ── Get multiple parameters by name ──────────────────────────────────────
  async getMany(names, { decrypt = true } = {}) {
    const { Parameters, InvalidParameters } = await ssmClient.send(
      new GetParametersCommand({ Names: names, WithDecryption: decrypt }),
    );

    if (InvalidParameters?.length) {
      logger.warn('SSM invalid parameters', { invalid: InvalidParameters });
    }

    return Object.fromEntries((Parameters || []).map((p) => [p.Name, p.Value]));
  },

  // ── Get all parameters under a path ──────────────────────────────────────
  async getByPath(path = config.ssm.path, { decrypt = true, recursive = true } = {}) {
    const params = {};
    let nextToken;

    do {
      const { Parameters, NextToken } = await ssmClient.send(new GetParametersByPathCommand({
        Path:           path,
        WithDecryption: decrypt,
        Recursive:      recursive,
        NextToken:      nextToken,
      }));

      for (const p of (Parameters || [])) {
        // Strip the path prefix to get a clean key, e.g. /myapp/prod/DB_HOST → DB_HOST
        const key = p.Name.replace(`${path}/`, '');
        params[key] = p.Value;
      }
      nextToken = NextToken;
    } while (nextToken);

    logger.debug('SSM path loaded', { path, count: Object.keys(params).length });
    return params;
  },

  // ── Write a parameter ─────────────────────────────────────────────────────
  async put({ name, value, type = 'String', description, overwrite = true }) {
    await ssmClient.send(new PutParameterCommand({
      Name:        name,
      Value:       value,
      Type:        type, // 'String' | 'StringList' | 'SecureString'
      Description: description,
      Overwrite:   overwrite,
    }));
    logger.info('SSM parameter written', { name, type });
  },

  // ── Delete a parameter ────────────────────────────────────────────────────
  async delete(name) {
    await ssmClient.send(new DeleteParameterCommand({ Name: name }));
    logger.info('SSM parameter deleted', { name });
  },

  // ── Bootstrap: load path params into process.env ─────────────────────────
  async loadIntoEnv(path = config.ssm.path) {
    const params = await SSMService.getByPath(path);
    for (const [key, value] of Object.entries(params)) {
      process.env[key] = value;
    }
    logger.info('SSM params loaded into env', { path, count: Object.keys(params).length });
    return params;
  },
};

module.exports = SSMService;
