'use strict';
// ─────────────────────────────────────────────────────────────────────────────
//  CloudTrail Service — audit logs, event lookup
// ─────────────────────────────────────────────────────────────────────────────
const {
  LookupEventsCommand, GetTrailStatusCommand,
  DescribeTrailsCommand, GetEventSelectorsCommand,
} = require('@aws-sdk/client-cloudtrail');
const { cloudtrailClient } = require('../config/aws');

const CloudTrailService = {
  async lookupEvents({ attributeKey, attributeValue, startTime, endTime, maxResults = 50 }) {
    const { Events } = await cloudtrailClient.send(new LookupEventsCommand({
      LookupAttributes: attributeKey ? [{ AttributeKey: attributeKey, AttributeValue: attributeValue }] : undefined,
      StartTime:  startTime,
      EndTime:    endTime,
      MaxResults: maxResults,
    }));
    return (Events || []).map((e) => ({
      eventId:    e.EventId,
      eventName:  e.EventName,
      eventTime:  e.EventTime,
      username:   e.Username,
      resources:  (e.Resources || []).map((r) => ({ type: r.ResourceType, name: r.ResourceName })),
      cloudtrailEvent: e.CloudTrailEvent ? JSON.parse(e.CloudTrailEvent) : null,
    }));
  },

  async getTrailStatus(trailArn) {
    const status = await cloudtrailClient.send(new GetTrailStatusCommand({ Name: trailArn }));
    return { logging: status.IsLogging, latestDelivery: status.LatestDeliveryTime, lastError: status.LatestDeliveryError };
  },

  async describeTrails() {
    const { trailList } = await cloudtrailClient.send(new DescribeTrailsCommand({ includeShadowTrails: false }));
    return (trailList || []).map((t) => ({ name: t.Name, arn: t.TrailARN, s3Bucket: t.S3BucketName, multiRegion: t.IsMultiRegionTrail }));
  },

  async lookupUserEvents(username, hours = 24) {
    return CloudTrailService.lookupEvents({
      attributeKey:   'Username',
      attributeValue: username,
      startTime:      new Date(Date.now() - hours * 3600_000),
    });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Cost Explorer Service — cost analysis, forecasting, anomaly detection
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetCostAndUsageCommand, GetCostForecastCommand,
  GetDimensionValuesCommand, GetCostCategoriesCommand,
  ListCostAllocationTagsCommand,
} = require('@aws-sdk/client-cost-explorer');
const { costClient } = require('../config/aws');

const CostExplorerService = {
  async getCostAndUsage({ startDate, endDate, granularity = 'MONTHLY', metrics = ['UnblendedCost'], groupBy }) {
    const { ResultsByTime } = await costClient.send(new GetCostAndUsageCommand({
      TimePeriod: { Start: startDate, End: endDate },
      Granularity: granularity,
      Metrics:     metrics,
      ...(groupBy && {
        GroupBy: Array.isArray(groupBy)
          ? groupBy
          : [{ Type: 'DIMENSION', Key: groupBy }],
      }),
    }));
    return (ResultsByTime || []).map((r) => ({
      start:  r.TimePeriod?.Start,
      end:    r.TimePeriod?.End,
      total:  r.Total,
      groups: (r.Groups || []).map((g) => ({ keys: g.Keys, metrics: g.Metrics })),
    }));
  },

  async getForecast({ startDate, endDate, metric = 'UNBLENDED_COST', granularity = 'MONTHLY' }) {
    const { Total, ForecastResultsByTime } = await costClient.send(new GetCostForecastCommand({
      TimePeriod:  { Start: startDate, End: endDate },
      Metric:      metric,
      Granularity: granularity,
    }));
    return { total: Total, forecast: ForecastResultsByTime };
  },

  async getMonthToDate() {
    const now   = new Date();
    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const end   = now.toISOString().split('T')[0];
    return CostExplorerService.getCostAndUsage({ startDate: start, endDate: end, granularity: 'MONTHLY' });
  },

  async getServiceBreakdown(startDate, endDate) {
    return CostExplorerService.getCostAndUsage({
      startDate, endDate,
      groupBy: { Type: 'DIMENSION', Key: 'SERVICE' },
    });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  ECR Service — container registry, image management, lifecycle policies
// ─────────────────────────────────────────────────────────────────────────────
const {
  DescribeRepositoriesCommand, CreateRepositoryCommand,
  ListImagesCommand, DescribeImagesCommand,
  GetAuthorizationTokenCommand, BatchDeleteImageCommand,
  PutLifecyclePolicyCommand, GetLifecyclePolicyCommand,
} = require('@aws-sdk/client-ecr');
const { ecrClient } = require('../config/aws');

const ECRService = {
  async getAuthToken() {
    const { authorizationData } = await ecrClient.send(new GetAuthorizationTokenCommand({}));
    const token = authorizationData?.[0];
    if (!token) throw new Error('ECR auth token unavailable');
    const decoded = Buffer.from(token.authorizationToken, 'base64').toString('utf8');
    const [username, password] = decoded.split(':');
    return { username, password, endpoint: token.proxyEndpoint, expiresAt: token.expiresAt };
  },

  async listRepositories() {
    const { repositories } = await ecrClient.send(new DescribeRepositoriesCommand({}));
    return (repositories || []).map((r) => ({
      name: r.repositoryName, arn: r.repositoryArn, uri: r.repositoryUri, created: r.createdAt,
    }));
  },

  async listImages(repositoryName) {
    const { imageIds } = await ecrClient.send(new ListImagesCommand({ repositoryName }));
    return imageIds || [];
  },

  async describeImages(repositoryName) {
    const { imageDetails } = await ecrClient.send(new DescribeImagesCommand({ repositoryName }));
    return (imageDetails || []).map((i) => ({
      digest: i.imageDigest,
      tags:   i.imageTags || [],
      size:   i.imageSizeInBytes,
      pushed: i.imagePushedAt,
      scan:   i.imageScanFindingsSummary,
    }));
  },

  async createRepository({ name, scanOnPush = true, immutableTags = false }) {
    const { repository } = await ecrClient.send(new CreateRepositoryCommand({
      repositoryName: name,
      imageScanningConfiguration: { scanOnPush },
      imageTagMutability: immutableTags ? 'IMMUTABLE' : 'MUTABLE',
    }));
    return repository;
  },

  async putLifecyclePolicy({ repositoryName, keepCount = 10 }) {
    const policy = { rules: [{ rulePriority: 1, description: 'Keep last N images', selection: { tagStatus: 'any', countType: 'imageCountMoreThan', countNumber: keepCount }, action: { type: 'expire' } }] };
    await ecrClient.send(new PutLifecyclePolicyCommand({
      repositoryName,
      lifecyclePolicyText: JSON.stringify(policy),
    }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  AppConfig Service — feature flags, dynamic configuration
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetConfigurationProfileCommand, GetDeploymentCommand,
  ListDeploymentsCommand, StartDeploymentCommand,
  CreateApplicationCommand, ListApplicationsCommand,
} = require('@aws-sdk/client-appconfig');
const { appConfigClient } = require('../config/aws');
const config              = require('../config/env');

const AppConfigService = {
  _cache: new Map(),
  _ttl:   60_000, // 1 min

  async getConfiguration({ appId, envId, profileId, clientId = 'api' } = {}) {
    const key = `${appId || config.appconfig.appId}:${envId || config.appconfig.envId}:${profileId || config.appconfig.profileId}`;
    const now = Date.now();
    const hit = AppConfigService._cache.get(key);
    if (hit && hit.expiresAt > now) return hit.value;

    const response = await appConfigClient.send(new GetConfigurationProfileCommand({
      Application:          appId     || config.appconfig.appId,
      Environment:          envId     || config.appconfig.envId,
      ConfigurationProfile: profileId || config.appconfig.profileId,
    }));

    const raw   = Buffer.from(response.Content || '').toString('utf8');
    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = raw; }

    AppConfigService._cache.set(key, { value: parsed, expiresAt: now + AppConfigService._ttl });
    return parsed;
  },

  async isFeatureEnabled(flagName) {
    try {
      const config = await AppConfigService.getConfiguration();
      return config?.flags?.[flagName]?.enabled === true;
    } catch { return false; }
  },

  async listDeployments({ appId, envId } = {}) {
    const { Items } = await appConfigClient.send(new ListDeploymentsCommand({
      ApplicationId: appId || config.appconfig.appId,
      EnvironmentId: envId || config.appconfig.envId,
    }));
    return (Items || []).map((d) => ({
      number:    d.DeploymentNumber,
      state:     d.State,
      configVersion: d.ConfigurationVersion,
      startedAt: d.StartedAt,
    }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Route53 Service — DNS record management, hosted zones, health checks
// ─────────────────────────────────────────────────────────────────────────────
const {
  ListHostedZonesCommand, GetHostedZoneCommand,
  ListResourceRecordSetsCommand, ChangeResourceRecordSetsCommand,
  CreateHealthCheckCommand, GetHealthCheckCommand, ListHealthChecksCommand,
} = require('@aws-sdk/client-route-53');
const { route53Client } = require('../config/aws');

const Route53Service = {
  async listZones() {
    const { HostedZones } = await route53Client.send(new ListHostedZonesCommand({}));
    return (HostedZones || []).map((z) => ({
      id:     z.Id.replace('/hostedzone/', ''),
      name:   z.Name,
      private: z.Config?.PrivateZone,
      count:  z.ResourceRecordSetCount,
    }));
  },

  async listRecords(hostedZoneId = config.route53?.hostedZoneId) {
    const { ResourceRecordSets } = await route53Client.send(new ListResourceRecordSetsCommand({
      HostedZoneId: hostedZoneId,
    }));
    return (ResourceRecordSets || []).map((r) => ({
      name:  r.Name,
      type:  r.Type,
      ttl:   r.TTL,
      records: (r.ResourceRecords || []).map((rr) => rr.Value),
      alias: r.AliasTarget,
    }));
  },

  async upsertRecord({ hostedZoneId, name, type, ttl = 300, values }) {
    await route53Client.send(new ChangeResourceRecordSetsCommand({
      HostedZoneId: hostedZoneId || config.route53?.hostedZoneId,
      ChangeBatch: {
        Changes: [{
          Action: 'UPSERT',
          ResourceRecordSet: {
            Name:            name,
            Type:            type,
            TTL:             ttl,
            ResourceRecords: (Array.isArray(values) ? values : [values]).map((v) => ({ Value: v })),
          },
        }],
      },
    }));
  },

  async deleteRecord({ hostedZoneId, name, type, ttl, values }) {
    await route53Client.send(new ChangeResourceRecordSetsCommand({
      HostedZoneId: hostedZoneId || config.route53?.hostedZoneId,
      ChangeBatch: {
        Changes: [{
          Action: 'DELETE',
          ResourceRecordSet: {
            Name: name, Type: type, TTL: ttl,
            ResourceRecords: (Array.isArray(values) ? values : [values]).map((v) => ({ Value: v })),
          },
        }],
      },
    }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  WAF v2 Service — web ACLs, rules, IP sets, rate-based rules, metrics
// ─────────────────────────────────────────────────────────────────────────────
const {
  ListWebACLsCommand, GetWebACLCommand, UpdateWebACLCommand,
  ListIPSetsCommand, CreateIPSetCommand, UpdateIPSetCommand,
  GetSampledRequestsCommand, ListRuleGroupsCommand,
} = require('@aws-sdk/client-wafv2');
const { wafClient } = require('../config/aws');

const WAFService = {
  async listWebACLs(scope = 'REGIONAL') {
    const { WebACLs } = await wafClient.send(new ListWebACLsCommand({ Scope: scope }));
    return (WebACLs || []).map((w) => ({ id: w.Id, name: w.Name, arn: w.ARN, description: w.Description }));
  },

  async getWebACL({ webAclId, name, scope = 'REGIONAL' }) {
    const aclId = webAclId || config.waf?.webAclArn?.split('/').pop();
    const { WebACL, LockToken } = await wafClient.send(new GetWebACLCommand({
      Id: aclId, Name: name, Scope: scope,
    }));
    return {
      id:          WebACL.Id,
      name:        WebACL.Name,
      capacity:    WebACL.Capacity,
      rules:       (WebACL.Rules || []).map((r) => ({ name: r.Name, priority: r.Priority, action: r.Action })),
      lockToken:   LockToken,
    };
  },

  async getSampledRequests({ webAclArn, ruleName = 'ALL', maxItems = 100, scope = 'REGIONAL' }) {
    const { SampledRequests } = await wafClient.send(new GetSampledRequestsCommand({
      WebAclArn:         webAclArn || config.waf?.webAclArn,
      RuleMetricName:    ruleName,
      Scope:             scope,
      TimeWindow: {
        StartTime: new Date(Date.now() - 3600_000),
        EndTime:   new Date(),
      },
      MaxItems: maxItems,
    }));
    return (SampledRequests || []).map((r) => ({
      ip:      r.Request?.ClientIP,
      country: r.Request?.Country,
      uri:     r.Request?.URI,
      method:  r.Request?.Method,
      action:  r.Action,
      timestamp: r.Timestamp,
    }));
  },

  async listIPSets(scope = 'REGIONAL') {
    const { IPSets } = await wafClient.send(new ListIPSetsCommand({ Scope: scope }));
    return (IPSets || []).map((s) => ({ id: s.Id, name: s.Name, arn: s.ARN }));
  },

  async createIPSet({ name, ips, scope = 'REGIONAL', ipVersion = 'IPV4', description }) {
    const { Summary } = await wafClient.send(new CreateIPSetCommand({
      Name:        name,
      Scope:       scope,
      IPAddressVersion: ipVersion,
      Addresses:   ips, // CIDR format: '1.2.3.4/32'
      Description: description,
    }));
    return Summary;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  X-Ray Service — distributed tracing via aws-xray-sdk-core
// ─────────────────────────────────────────────────────────────────────────────
let xray;
try {
  xray = require('aws-xray-sdk-core');
} catch {
  xray = null; // optional — gracefully skip if not installed
}

const XRayService = {
  isEnabled: !!xray && process.env.AWS_XRAY_DAEMON_ADDRESS,

  /** Express middleware: opens a segment per request */
  middleware() {
    if (!XRayService.isEnabled) return (_req, _res, next) => next();
    return xray.express.openSegment('nodejs-aws-api');
  },

  middlewareClose() {
    if (!XRayService.isEnabled) return (_req, _res, next) => next();
    return xray.express.closeSegment();
  },

  /** Wrap an async function in a named subsegment */
  async captureAsync(name, fn) {
    if (!XRayService.isEnabled) return fn();
    const ns = xray.resolveSegment();
    const sub = ns?.addNewSubsegment(name);
    try {
      const result = await fn();
      sub?.close();
      return result;
    } catch (err) {
      sub?.addError(err);
      sub?.close();
      throw err;
    }
  },

  /** Add metadata to the current segment */
  addMetadata(key, value, namespace = 'default') {
    if (!XRayService.isEnabled) return;
    try {
      const seg = xray.resolveSegment();
      seg?.addMetadata(key, value, namespace);
    } catch { /* ignore */ }
  },

  addAnnotation(key, value) {
    if (!XRayService.isEnabled) return;
    try {
      const seg = xray.resolveSegment();
      seg?.addAnnotation(key, value);
    } catch { /* ignore */ }
  },
};

module.exports = {
  CloudTrailService,
  CostExplorerService,
  ECRService,
  AppConfigService,
  Route53Service,
  WAFService,
  XRayService,
};
