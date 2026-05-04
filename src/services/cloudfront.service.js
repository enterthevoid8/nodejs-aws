'use strict';

const {
  CreateInvalidationCommand, GetInvalidationCommand,
  ListInvalidationsCommand, GetDistributionCommand,
  ListDistributionsCommand, UpdateDistributionCommand,
} = require('@aws-sdk/client-cloudfront');
const { getSignedUrl, getSignedCookies } = require('@aws-sdk/cloudfront-signer');
const { cfClient } = require('../config/aws');
const config       = require('../config/env');
const logger       = require('../utils/logger');

/**
 * CloudFront Service
 * Patterns: cache invalidation, signed URLs for private content,
 *           signed cookies for multiple files, distribution management
 */
const CloudFrontService = {

  // ── Cache Invalidation ────────────────────────────────────────────────────

  async invalidate({ distributionId = config.cloudfront.distributionId, paths }) {
    const pathList = Array.isArray(paths) ? paths : [paths];
    const ref      = `inv-${Date.now()}`;

    const { Invalidation } = await cfClient.send(new CreateInvalidationCommand({
      DistributionId:    distributionId,
      InvalidationBatch: {
        Paths: { Quantity: pathList.length, Items: pathList },
        CallerReference: ref,
      },
    }));

    logger.info('CloudFront invalidation created', {
      distributionId,
      invalidationId: Invalidation.Id,
      paths: pathList.length,
    });
    return { invalidationId: Invalidation.Id, status: Invalidation.Status };
  },

  /** Invalidate entire distribution (use cautiously — expensive and slow) */
  async invalidateAll(distributionId = config.cloudfront.distributionId) {
    return CloudFrontService.invalidate({ distributionId, paths: ['/*'] });
  },

  async getInvalidationStatus({ distributionId = config.cloudfront.distributionId, invalidationId }) {
    const { Invalidation } = await cfClient.send(new GetInvalidationCommand({
      DistributionId: distributionId,
      Id:             invalidationId,
    }));
    return { status: Invalidation.Status, createTime: Invalidation.CreateTime };
  },

  // ── Signed URLs (for single private files) ────────────────────────────────

  getSignedUrl({ key, expiresIn = 3600 }) {
    if (!config.cloudfront.keyPairId || !config.cloudfront.privateKey) {
      throw new Error('CloudFront key pair not configured. Set CLOUDFRONT_KEY_PAIR_ID and CLOUDFRONT_PRIVATE_KEY.');
    }

    const url       = `https://${config.cloudfront.domain}/${key}`;
    const dateLess  = Math.floor(Date.now() / 1000) + expiresIn;

    const signedUrl = getSignedUrl({
      url,
      keyPairId:  config.cloudfront.keyPairId,
      privateKey: config.cloudfront.privateKey,
      dateLessThan: new Date(dateLess * 1000).toISOString(),
    });

    logger.debug('CloudFront signed URL generated', { key, expiresIn });
    return signedUrl;
  },

  // ── Signed Cookies (for multiple files / whole path) ─────────────────────

  getSignedCookies({ resourcePath = '/*', expiresIn = 3600 }) {
    if (!config.cloudfront.keyPairId || !config.cloudfront.privateKey) {
      throw new Error('CloudFront key pair not configured.');
    }

    const policy = {
      Statement: [{
        Resource: `https://${config.cloudfront.domain}${resourcePath}`,
        Condition: {
          DateLessThan: { 'AWS:EpochTime': Math.floor(Date.now() / 1000) + expiresIn },
        },
      }],
    };

    const cookies = getSignedCookies({
      keyPairId:  config.cloudfront.keyPairId,
      privateKey: config.cloudfront.privateKey,
      policy:     JSON.stringify(policy),
    });

    logger.debug('CloudFront signed cookies generated', { resourcePath, expiresIn });
    return cookies;
  },

  // ── Distribution info ─────────────────────────────────────────────────────

  async getDistribution(distributionId = config.cloudfront.distributionId) {
    const { Distribution } = await cfClient.send(new GetDistributionCommand({ Id: distributionId }));
    return {
      id:          Distribution.Id,
      domainName:  Distribution.DomainName,
      status:      Distribution.Status,
      enabled:     Distribution.DistributionConfig.Enabled,
      origins:     Distribution.DistributionConfig.Origins?.Items?.map((o) => o.DomainName),
      priceClass:  Distribution.DistributionConfig.PriceClass,
    };
  },

  async listDistributions() {
    const { DistributionList } = await cfClient.send(new ListDistributionsCommand({}));
    return (DistributionList?.Items || []).map((d) => ({
      id:         d.Id,
      domainName: d.DomainName,
      status:     d.Status,
      enabled:    d.Enabled,
    }));
  },

  /** Build a full CloudFront URL for a key */
  getUrl(key) {
    const domain = config.cloudfront.domain;
    if (!domain) throw new Error('CLOUDFRONT_DOMAIN not configured');
    return `https://${domain}/${key.startsWith('/') ? key.slice(1) : key}`;
  },
};

module.exports = CloudFrontService;
