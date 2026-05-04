'use strict';

const {
  GetSecretValueCommand, CreateSecretCommand,
  UpdateSecretCommand, RotateSecretCommand,
  DeleteSecretCommand, ListSecretsCommand,
} = require('@aws-sdk/client-secrets-manager');
const { secretsClient } = require('../config/aws');
const logger            = require('../utils/logger');

/**
 * Secrets Manager Service
 * Patterns:
 *   - In-memory cache with TTL (avoids per-request API calls)
 *   - Auto-rotation support
 *   - Structured secret parsing (JSON secrets → plain object)
 *   - Cache invalidation on rotation
 */

const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const cache        = new Map(); // secretId → { value, expiresAt }

const SecretsService = {

  // ── Get secret (with local cache) ────────────────────────────────────────
  async get(secretId, { forceRefresh = false } = {}) {
    const now    = Date.now();
    const cached = cache.get(secretId);

    if (!forceRefresh && cached && cached.expiresAt > now) {
      logger.debug('Secret served from cache', { secretId });
      return cached.value;
    }

    const { SecretString, SecretBinary } = await secretsClient.send(
      new GetSecretValueCommand({ SecretId: secretId }),
    );

    const raw   = SecretString || Buffer.from(SecretBinary).toString('utf8');
    const value = SecretsService._parse(raw);

    cache.set(secretId, { value, expiresAt: now + CACHE_TTL_MS });
    logger.debug('Secret fetched and cached', { secretId });
    return value;
  },

  // ── Get a specific field from a JSON secret ───────────────────────────────
  async getField(secretId, field) {
    const secret = await SecretsService.get(secretId);
    if (typeof secret !== 'object' || !(field in secret)) {
      throw new Error(`Field "${field}" not found in secret "${secretId}"`);
    }
    return secret[field];
  },

  // ── Invalidate cache for a secret ─────────────────────────────────────────
  invalidateCache(secretId) {
    cache.delete(secretId);
    logger.debug('Secret cache invalidated', { secretId });
  },

  invalidateAll() {
    cache.clear();
    logger.debug('All secret caches cleared');
  },

  // ── Create a new secret ───────────────────────────────────────────────────
  async create({ name, value, description, tags = [] }) {
    const secretString = typeof value === 'object' ? JSON.stringify(value) : value;
    const { ARN } = await secretsClient.send(new CreateSecretCommand({
      Name:         name,
      SecretString: secretString,
      Description:  description,
      Tags:         tags.map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('Secret created', { name, arn: ARN });
    return ARN;
  },

  // ── Update secret value ───────────────────────────────────────────────────
  async update(secretId, value) {
    const secretString = typeof value === 'object' ? JSON.stringify(value) : value;
    await secretsClient.send(new UpdateSecretCommand({
      SecretId:     secretId,
      SecretString: secretString,
    }));
    SecretsService.invalidateCache(secretId);
    logger.info('Secret updated', { secretId });
  },

  // ── Trigger rotation ──────────────────────────────────────────────────────
  async rotate(secretId) {
    await secretsClient.send(new RotateSecretCommand({ SecretId: secretId, RotateImmediately: true }));
    SecretsService.invalidateCache(secretId);
    logger.info('Secret rotation triggered', { secretId });
  },

  // ── List secrets (filtered by name prefix) ────────────────────────────────
  async list(namePrefix) {
    const { SecretList } = await secretsClient.send(new ListSecretsCommand({
      Filters: namePrefix ? [{ Key: 'name', Values: [namePrefix] }] : undefined,
    }));
    return (SecretList || []).map((s) => ({ arn: s.ARN, name: s.Name, lastChanged: s.LastChangedDate }));
  },

  // ── Bootstrap: load secrets into process.env ─────────────────────────────
  async loadIntoEnv(secretId, prefix = '') {
    const secret = await SecretsService.get(secretId);
    if (typeof secret !== 'object') return;
    for (const [key, value] of Object.entries(secret)) {
      process.env[prefix ? `${prefix}_${key}` : key] = String(value);
    }
    logger.info('Secret loaded into env', { secretId, fields: Object.keys(secret).length });
  },

  _parse(raw) {
    try { return JSON.parse(raw); } catch { return raw; }
  },
};

module.exports = SecretsService;
