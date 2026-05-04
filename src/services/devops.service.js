'use strict';

// ─────────────────────────────────────────────────────────────────────────────
//  GuardDuty Service — threat detection
// ─────────────────────────────────────────────────────────────────────────────
const {
  ListDetectorsCommand, GetDetectorCommand,
  ListFindingsCommand, GetFindingsCommand,
  CreateDetectorCommand, UpdateDetectorCommand,
  ListThreatIntelSetsCommand,
  GetFindingsStatisticsCommand,
} = require('@aws-sdk/client-guardduty');
const { guarddutyClient } = require('../config/aws');
const logger              = require('../utils/logger');

const GuardDutyService = {
  async listDetectors() {
    const { DetectorIds } = await guarddutyClient.send(new ListDetectorsCommand({}));
    return DetectorIds || [];
  },

  async getDetector(detectorId) {
    const detector = await guarddutyClient.send(new GetDetectorCommand({ DetectorId: detectorId }));
    return { status: detector.Status, serviceRole: detector.ServiceRole, updatedAt: detector.UpdatedAt, features: detector.Features };
  },

  async listFindings({ detectorId, severity, sortBy = 'severity', sortOrder = 'DESC', maxResults = 50 } = {}) {
    const findingCriteria = severity
      ? { Criterion: { severity: { Gte: severity } } }
      : undefined;

    const { FindingIds } = await guarddutyClient.send(new ListFindingsCommand({
      DetectorId:     detectorId,
      FindingCriteria: findingCriteria,
      SortCriteria:   { AttributeName: sortBy, OrderBy: sortOrder },
      MaxResults:     maxResults,
    }));
    if (!FindingIds?.length) return [];

    const { Findings } = await guarddutyClient.send(new GetFindingsCommand({
      DetectorId: detectorId,
      FindingIds,
    }));

    return (Findings || []).map((f) => ({
      id:          f.Id,
      type:        f.Type,
      severity:    f.Severity,
      title:       f.Title,
      description: f.Description,
      region:      f.Region,
      accountId:   f.AccountId,
      resource:    f.Resource,
      createdAt:   f.CreatedAt,
      updatedAt:   f.UpdatedAt,
      count:       f.Service?.Count,
    }));
  },

  async getFindingStats(detectorId) {
    const { FindingStatistics } = await guarddutyClient.send(new GetFindingsStatisticsCommand({
      DetectorId:       detectorId,
      FindingStatisticTypes: ['COUNT_BY_SEVERITY'],
    }));
    return FindingStatistics;
  },

  async createDetector({ enable = true, findingFrequency = 'SIX_HOURS' }) {
    const { DetectorId } = await guarddutyClient.send(new CreateDetectorCommand({
      Enable:            enable,
      FindingPublishingFrequency: findingFrequency,
    }));
    logger.info('GuardDuty detector created', { detectorId: DetectorId });
    return DetectorId;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Security Hub Service — aggregated security findings
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetFindingsCommand: SHGetFindingsCommand,
  GetInsightsCommand, GetInsightResultsCommand,
  EnableSecurityHubCommand, DescribeHubCommand,
  ListEnabledProductsForImportCommand,
  BatchImportFindingsCommand,
  UpdateFindingsCommand,
  GetFindingSummariesCommand,
} = require('@aws-sdk/client-securityhub');
const { secHubClient } = require('../config/aws');

const SecurityHubService = {
  async describeHub() {
    try {
      const hub = await secHubClient.send(new DescribeHubCommand({}));
      return { hubArn: hub.HubArn, subscribedAt: hub.SubscribedAt, autoEnable: hub.AutoEnableControls };
    } catch (err) {
      if (err.name === 'InvalidAccessException') return { enabled: false };
      throw err;
    }
  },

  async getFindings({ filters, sortBy = [{ Field: 'SeverityLabel', SortOrder: 'DESC' }], maxResults = 100 } = {}) {
    const { Findings } = await secHubClient.send(new SHGetFindingsCommand({
      Filters:    filters,
      SortCriteria: sortBy,
      MaxResults: maxResults,
    }));
    return (Findings || []).map((f) => ({
      id:             f.Id,
      title:          f.Title,
      description:    f.Description,
      severity:       f.Severity?.Label,
      severity_score: f.Severity?.Normalized,
      type:           f.Types?.[0],
      status:         f.Workflow?.Status,
      resourceType:   f.Resources?.[0]?.Type,
      resourceId:     f.Resources?.[0]?.Id,
      region:         f.Region,
      createdAt:      f.CreatedAt,
      updatedAt:      f.UpdatedAt,
      productArn:     f.ProductArn,
    }));
  },

  async getCriticalFindings(maxResults = 50) {
    return SecurityHubService.getFindings({
      filters: { SeverityLabel: [{ Value: 'CRITICAL', Comparison: 'EQUALS' }, { Value: 'HIGH', Comparison: 'EQUALS' }] },
      maxResults,
    });
  },

  async listInsights() {
    const { Insights } = await secHubClient.send(new GetInsightsCommand({}));
    return (Insights || []).map((i) => ({ arn: i.InsightArn, name: i.Name }));
  },

  async getInsightResults(insightArn) {
    const { InsightResults } = await secHubClient.send(new GetInsightResultsCommand({ InsightArn: insightArn }));
    return InsightResults?.ResultValues || [];
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Macie Service — sensitive data discovery
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetMacieSessionCommand,
  ListFindingsCommand: MacieListFindingsCommand,
  GetFindingsCommand: MacieGetFindingsCommand,
  ListClassificationJobsCommand, CreateClassificationJobCommand,
  DescribeClassificationJobCommand, GetFindingStatisticsCommand,
  GetSensitiveDataOccurrencesCommand,
} = require('@aws-sdk/client-macie2');
const { macieClient } = require('../config/aws');

const MacieService = {
  async getSession() {
    try {
      const session = await macieClient.send(new GetMacieSessionCommand({}));
      return { status: session.status, createdAt: session.createdAt, serviceRole: session.serviceRole };
    } catch (err) {
      if (err.name === 'AccessDeniedException') return { status: 'DISABLED' };
      throw err;
    }
  },

  async listFindings({ severity, findingType, maxResults = 50 } = {}) {
    const filterCriteria = {};
    if (severity) filterCriteria.severity = { includes: [severity] };
    if (findingType) filterCriteria.type   = { includes: [findingType] };

    const { findingIds } = await macieClient.send(new MacieListFindingsCommand({
      findingCriteria: Object.keys(filterCriteria).length ? filterCriteria : undefined,
      maxResults,
    }));
    if (!findingIds?.length) return [];

    const { findings } = await macieClient.send(new MacieGetFindingsCommand({ findingIds }));
    return (findings || []).map((f) => ({
      id:          f.id,
      type:        f.type,
      severity:    f.severity?.description,
      description: f.description,
      bucket:      f.resourcesAffected?.s3Bucket?.name,
      key:         f.resourcesAffected?.s3Object?.key,
      count:       f.count,
      createdAt:   f.createdAt,
    }));
  },

  async listJobs({ jobStatus } = {}) {
    const { items } = await macieClient.send(new ListClassificationJobsCommand({
      filterCriteria: jobStatus ? { includes: [{ comparator: 'EQ', values: [jobStatus], tagKey: 'jobStatus' }] } : undefined,
    }));
    return (items || []).map((j) => ({
      id:      j.jobId,
      name:    j.name,
      status:  j.jobStatus,
      type:    j.jobType,
      created: j.createdAt,
    }));
  },

  async createScanJob({ name, s3Buckets, schedule, description }) {
    const { jobId } = await macieClient.send(new CreateClassificationJobCommand({
      name,
      jobType:    schedule ? 'SCHEDULED' : 'ONE_TIME',
      s3JobDefinition: { bucketDefinitions: s3Buckets.map((b) => ({ accountId: b.accountId, buckets: [b.bucket] })) },
      description,
      ...(schedule && { scheduleFrequency: schedule }),
    }));
    logger.info('Macie classification job created', { jobId, name });
    return jobId;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  AWS Config Service — resource compliance
// ─────────────────────────────────────────────────────────────────────────────
const {
  DescribeConfigRulesCommand, GetComplianceDetailsByConfigRuleCommand,
  GetComplianceDetailsByResourceCommand, DescribeComplianceByConfigRuleCommand,
  GetResourceConfigHistoryCommand, ListDiscoveredResourcesCommand,
  DescribeConfigurationRecordersCommand,
  StartConfigRulesEvaluationCommand,
} = require('@aws-sdk/client-config-service');
const { configClient } = require('../config/aws');

const ConfigService = {
  async listRules() {
    const { ConfigRules } = await configClient.send(new DescribeConfigRulesCommand({}));
    return (ConfigRules || []).map((r) => ({
      name:        r.ConfigRuleName,
      arn:         r.ConfigRuleArn,
      description: r.Description,
      state:       r.ConfigRuleState,
      scope:       r.Scope,
    }));
  },

  async getRuleCompliance(configRuleName) {
    const { ComplianceByConfigRules } = await configClient.send(new DescribeComplianceByConfigRuleCommand({
      ConfigRuleNames: [configRuleName],
    }));
    const rule = ComplianceByConfigRules?.[0];
    return { ruleName: rule?.ConfigRuleName, compliance: rule?.Compliance?.ComplianceType, count: rule?.Compliance?.ComplianceContributorCount };
  },

  async getNonCompliantResources(configRuleName) {
    const { EvaluationResults } = await configClient.send(new GetComplianceDetailsByConfigRuleCommand({
      ConfigRuleName:  configRuleName,
      ComplianceTypes: ['NON_COMPLIANT'],
    }));
    return (EvaluationResults || []).map((r) => ({
      resourceType: r.EvaluationResultIdentifier?.EvaluationResultQualifier?.ResourceType,
      resourceId:   r.EvaluationResultIdentifier?.EvaluationResultQualifier?.ResourceId,
      compliance:   r.ComplianceType,
      annotation:   r.Annotation,
      time:         r.ConfigRuleInvokedTime,
    }));
  },

  async listResources(resourceType) {
    const { ResourceIdentifiers } = await configClient.send(new ListDiscoveredResourcesCommand({
      resourceType,
    }));
    return (ResourceIdentifiers || []).map((r) => ({
      id:         r.resourceId,
      name:       r.resourceName,
      type:       r.resourceType,
      region:     r.resourceRegion,
    }));
  },

  async getResourceHistory({ resourceType, resourceId, laterTime, earlierTime, maxResults = 100 }) {
    const { configurationItems } = await configClient.send(new GetResourceConfigHistoryCommand({
      resourceType,
      resourceId,
      laterTime,
      earlierTime,
      limit: maxResults,
    }));
    return (configurationItems || []).map((c) => ({
      configTime:  c.configurationItemCaptureTime,
      status:      c.configurationItemStatus,
      relationships: c.relationships,
      configuration: c.configuration ? JSON.parse(c.configuration) : null,
    }));
  },

  async triggerEvaluation(configRuleNames) {
    await configClient.send(new StartConfigRulesEvaluationCommand({ ConfigRuleNames: configRuleNames }));
    logger.info('Config evaluation triggered', { rules: configRuleNames });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Organizations Service — multi-account management
// ─────────────────────────────────────────────────────────────────────────────
const {
  DescribeOrganizationCommand, ListAccountsCommand,
  DescribeAccountCommand, ListOrganizationalUnitsForParentCommand,
  ListRootsCommand, ListPoliciesCommand: ListOrgPoliciesCommand,
  DescribePolicyCommand, CreateAccountCommand,
  MoveAccountCommand,
} = require('@aws-sdk/client-organizations');
const { orgsClient } = require('../config/aws');

const OrganizationsService = {
  async describeOrg() {
    const { Organization } = await orgsClient.send(new DescribeOrganizationCommand({}));
    return {
      id:          Organization?.Id,
      arn:         Organization?.Arn,
      masterArn:   Organization?.MasterAccountArn,
      masterEmail: Organization?.MasterAccountEmail,
      features:    Organization?.AvailablePolicyTypes,
    };
  },

  async listAccounts() {
    const { Accounts } = await orgsClient.send(new ListAccountsCommand({}));
    return (Accounts || []).map((a) => ({
      id:          a.Id,
      name:        a.Name,
      email:       a.Email,
      status:      a.Status,
      joinedMethod: a.JoinedMethod,
      joinedAt:    a.JoinedTimestamp,
    }));
  },

  async describeAccount(accountId) {
    const { Account } = await orgsClient.send(new DescribeAccountCommand({ AccountId: accountId }));
    return { id: Account?.Id, name: Account?.Name, email: Account?.Email, status: Account?.Status };
  },

  async listRoots() {
    const { Roots } = await orgsClient.send(new ListRootsCommand({}));
    return (Roots || []).map((r) => ({ id: r.Id, name: r.Name, arn: r.Arn }));
  },

  async listOUs(parentId) {
    const { OrganizationalUnits } = await orgsClient.send(new ListOrganizationalUnitsForParentCommand({ ParentId: parentId }));
    return (OrganizationalUnits || []).map((u) => ({ id: u.Id, name: u.Name, arn: u.Arn }));
  },

  async listPolicies(filter = 'SERVICE_CONTROL_POLICY') {
    const { Policies } = await orgsClient.send(new ListOrgPoliciesCommand({ Filter: filter }));
    return (Policies || []).map((p) => ({ id: p.Id, name: p.Name, arn: p.Arn, type: p.Type, awsManaged: p.AwsManaged }));
  },

  async createAccount({ name, email, roleName = 'OrganizationAccountAccessRole' }) {
    const { CreateAccountStatus } = await orgsClient.send(new CreateAccountCommand({
      AccountName:            name,
      Email:                  email,
      RoleName:               roleName,
      IamUserAccessToBilling: 'ALLOW',
    }));
    logger.info('Organizations account creation initiated', { name, requestId: CreateAccountStatus?.Id });
    return { requestId: CreateAccountStatus?.Id, state: CreateAccountStatus?.State };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  CodePipeline Service — CI/CD pipelines
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetPipelineCommand, ListPipelinesCommand,
  GetPipelineStateCommand, GetPipelineExecutionCommand,
  ListPipelineExecutionsCommand, StartPipelineExecutionCommand,
  StopPipelineExecutionCommand, RetryStageExecutionCommand,
  PutApprovalResultCommand,
} = require('@aws-sdk/client-codepipeline');
const { codepipelineClient } = require('../config/aws');

const CodePipelineService = {
  async listPipelines() {
    const { pipelines } = await codepipelineClient.send(new ListPipelinesCommand({}));
    return (pipelines || []).map((p) => ({ name: p.name, version: p.version, created: p.created, updated: p.updated }));
  },

  async getPipeline(name) {
    const { pipeline, metadata } = await codepipelineClient.send(new GetPipelineCommand({ name }));
    return {
      name:     pipeline?.name,
      version:  pipeline?.version,
      stages:   (pipeline?.stages || []).map((s) => ({ name: s.name, actions: (s.actions || []).map((a) => a.name) })),
      created:  metadata?.created,
      updated:  metadata?.updated,
    };
  },

  async getPipelineState(name) {
    const { stageStates } = await codepipelineClient.send(new GetPipelineStateCommand({ name }));
    return (stageStates || []).map((s) => ({
      stage:        s.stageName,
      status:       s.inboundTransitionState?.enabled ? 'ENABLED' : 'DISABLED',
      latestExecution: s.latestExecution ? {
        status: s.latestExecution.status,
        id:     s.latestExecution.pipelineExecutionId,
      } : null,
      actionStates: (s.actionStates || []).map((a) => ({
        action:     a.actionName,
        status:     a.latestExecution?.status,
        lastChange: a.latestExecution?.lastStatusChange,
        token:      a.latestExecution?.token,
      })),
    }));
  },

  async startExecution(name) {
    const { pipelineExecutionId } = await codepipelineClient.send(new StartPipelineExecutionCommand({ name }));
    logger.info('CodePipeline execution started', { name, executionId: pipelineExecutionId });
    return pipelineExecutionId;
  },

  async listExecutions(name) {
    const { pipelineExecutionSummaries } = await codepipelineClient.send(new ListPipelineExecutionsCommand({ pipelineName: name }));
    return (pipelineExecutionSummaries || []).map((e) => ({
      id:        e.pipelineExecutionId,
      status:    e.status,
      startTime: e.startTime,
      stopTime:  e.lastUpdateTime,
      trigger:   e.trigger,
    }));
  },

  async approveAction({ pipelineName, stageName, actionName, token, approved, summary }) {
    await codepipelineClient.send(new PutApprovalResultCommand({
      pipelineName,
      stageName,
      actionName,
      token,
      result: {
        status:  approved ? 'Approved' : 'Rejected',
        summary: summary || (approved ? 'Approved via API' : 'Rejected via API'),
      },
    }));
    logger.info('CodePipeline approval', { pipelineName, stageName, approved });
  },

  async retryStage({ pipelineName, stageName, executionId }) {
    await codepipelineClient.send(new RetryStageExecutionCommand({
      pipelineName,
      stageName,
      pipelineExecutionId: executionId,
      retryMode:           'FAILED_ACTIONS',
    }));
    logger.info('CodePipeline stage retry triggered', { pipelineName, stageName });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  SES v2 Service — updated sending API, contacts, email templates
// ─────────────────────────────────────────────────────────────────────────────
const {
  SendEmailCommand: SESv2SendEmailCommand,
  SendBulkEmailCommand,
  CreateEmailTemplateCommand, GetEmailTemplateCommand,
  ListEmailTemplatesCommand, DeleteEmailTemplateCommand,
  GetAccountCommand: GetSESAccountCommand,
  GetSendQuotaCommand: GetSESQuotaCommand,
  ListContactListsCommand, CreateContactListCommand,
  GetContactListCommand, CreateContactCommand, GetContactCommand,
  ListContactsCommand, DeleteContactCommand, UpdateContactCommand,
  CreateEmailIdentityCommand, GetEmailIdentityCommand, ListEmailIdentitiesCommand,
} = require('@aws-sdk/client-sesv2');
const { sesv2Client } = require('../config/aws');
const cfg             = require('../config/env');

const SESv2Service = {
  async send({ to, from, subject, html, text, replyTo }) {
    const toList = Array.isArray(to) ? to : [to];
    const { MessageId } = await sesv2Client.send(new SESv2SendEmailCommand({
      FromEmailAddress: from || `${cfg.ses.fromName} <${cfg.ses.fromEmail}>`,
      Destination:     { ToAddresses: toList },
      ReplyToAddresses: replyTo ? [replyTo] : undefined,
      Content: {
        Simple: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: {
            ...(html && { Html: { Data: html,  Charset: 'UTF-8' } }),
            ...(text && { Text: { Data: text,  Charset: 'UTF-8' } }),
          },
        },
      },
    }));
    logger.info('SES v2 email sent', { to: toList, messageId: MessageId });
    return MessageId;
  },

  async createTemplate({ name, subject, html, text }) {
    await sesv2Client.send(new CreateEmailTemplateCommand({
      TemplateName: name,
      TemplateContent: { Subject: subject, Html: html, Text: text },
    }));
    logger.info('SES v2 template created', { name });
  },

  async listTemplates() {
    const { TemplatesMetadata } = await sesv2Client.send(new ListEmailTemplatesCommand({}));
    return (TemplatesMetadata || []).map((t) => ({ name: t.TemplateName, createdAt: t.CreatedTimestamp }));
  },

  async getAccount() {
    const account = await sesv2Client.send(new GetSESAccountCommand({}));
    return {
      sendingEnabled:   account.SendingEnabled,
      productionAccess: account.ProductionAccessEnabled,
      maxSendRate:      account.SendQuota?.MaxSendRate,
      max24HourSend:    account.SendQuota?.Max24HourSend,
      sentLast24Hours:  account.SendQuota?.SentLast24Hours,
    };
  },

  // ── Contact lists (unsubscribe / marketing lists) ─────────────────────────
  async createContactList({ name, description, topics = [] }) {
    await sesv2Client.send(new CreateContactListCommand({ ContactListName: name, Description: description, Topics: topics }));
    logger.info('SES v2 contact list created', { name });
  },

  async addContact({ listName, email, attributes = {}, optedOut = false }) {
    await sesv2Client.send(new CreateContactCommand({
      ContactListName: listName,
      EmailAddress:    email,
      AttributesData:  JSON.stringify(attributes),
      UnsubscribeAll:  optedOut,
    }));
  },

  async listContacts(listName) {
    const { Contacts } = await sesv2Client.send(new ListContactsCommand({ ContactListName: listName }));
    return (Contacts || []).map((c) => ({ email: c.EmailAddress, optedOut: c.UnsubscribeAll, updated: c.LastUpdatedTimestamp }));
  },

  // ── Email identities (domain/email verification) ──────────────────────────
  async verifyEmailIdentity(emailOrDomain) {
    const { IdentityType, VerifiedForSendingStatus, DkimAttributes } = await sesv2Client.send(
      new CreateEmailIdentityCommand({ EmailIdentity: emailOrDomain }),
    );
    return { type: IdentityType, verified: VerifiedForSendingStatus, dkim: DkimAttributes };
  },

  async listIdentities() {
    const { EmailIdentities } = await sesv2Client.send(new ListEmailIdentitiesCommand({}));
    return (EmailIdentities || []).map((i) => ({ identity: i.IdentityName, type: i.IdentityType, verified: i.SendingEnabled }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Backup Service — centralized backup management
// ─────────────────────────────────────────────────────────────────────────────
const {
  ListBackupPlansCommand, GetBackupPlanCommand,
  CreateBackupPlanCommand, DeleteBackupPlanCommand,
  ListBackupJobsCommand, StartBackupJobCommand,
  DescribeBackupJobCommand, StopBackupJobCommand,
  ListRecoveryPointsByBackupVaultCommand,
  StartRestoreJobCommand, DescribeRestoreJobCommand,
  ListBackupVaultsCommand, CreateBackupVaultCommand,
} = require('@aws-sdk/client-backup');
const { backupClient } = require('../config/aws');

const BackupService = {
  async listPlans() {
    const { BackupPlansList } = await backupClient.send(new ListBackupPlansCommand({ IncludeDeleted: false }));
    return (BackupPlansList || []).map((p) => ({
      id:         p.BackupPlanId,
      name:       p.BackupPlanName,
      version:    p.VersionId,
      created:    p.CreationDate,
      lastRun:    p.LastExecutionDate,
    }));
  },

  async getPlan(backupPlanId) {
    const { BackupPlan, BackupPlanId, VersionId } = await backupClient.send(new GetBackupPlanCommand({ BackupPlanId: backupPlanId }));
    return {
      id:      BackupPlanId,
      version: VersionId,
      name:    BackupPlan?.BackupPlanName,
      rules:   (BackupPlan?.Rules || []).map((r) => ({
        name:          r.RuleName,
        vaultName:     r.TargetBackupVaultName,
        schedule:      r.ScheduleExpression,
        retentionDays: r.Lifecycle?.DeleteAfterDays,
        coldStorageDays: r.Lifecycle?.MoveToColdStorageAfterDays,
      })),
    };
  },

  async createPlan({ name, rules }) {
    const { BackupPlanId, VersionId } = await backupClient.send(new CreateBackupPlanCommand({
      BackupPlan: {
        BackupPlanName: name,
        Rules:          rules.map((r) => ({
          RuleName:               r.name,
          TargetBackupVaultName:  r.vaultName,
          ScheduleExpression:     r.schedule,
          Lifecycle: {
            DeleteAfterDays:          r.retentionDays,
            MoveToColdStorageAfterDays: r.coldStorageDays,
          },
        })),
      },
    }));
    logger.info('Backup plan created', { name, id: BackupPlanId });
    return { id: BackupPlanId, version: VersionId };
  },

  async startBackupJob({ vaultName, resourceArn, roleArn, lifecycle = {}, idempotencyKey }) {
    const { BackupJobId, CreationDate } = await backupClient.send(new StartBackupJobCommand({
      BackupVaultName:    vaultName,
      ResourceArn:        resourceArn,
      IamRoleArn:         roleArn,
      Lifecycle:          lifecycle,
      IdempotencyToken:   idempotencyKey,
    }));
    logger.info('Backup job started', { jobId: BackupJobId, resourceArn });
    return { jobId: BackupJobId, creationDate: CreationDate };
  },

  async listJobs({ status, resourceArn } = {}) {
    const { BackupJobs } = await backupClient.send(new ListBackupJobsCommand({
      ByState:        status,
      ByResourceArn:  resourceArn,
    }));
    return (BackupJobs || []).map((j) => ({
      jobId:        j.BackupJobId,
      status:       j.State,
      resourceType: j.ResourceType,
      resourceArn:  j.ResourceArn,
      vaultName:    j.BackupVaultName,
      created:      j.CreationDate,
      completed:    j.CompletionDate,
      bytesTransferred: j.BackupSizeInBytes,
    }));
  },

  async listVaults() {
    const { BackupVaultList } = await backupClient.send(new ListBackupVaultsCommand({}));
    return (BackupVaultList || []).map((v) => ({
      name:         v.BackupVaultName,
      arn:          v.BackupVaultArn,
      created:      v.CreationDate,
      recoveryPoints: v.NumberOfRecoveryPoints,
      encrypted:    !!v.EncryptionKeyArn,
    }));
  },

  async listRecoveryPoints(vaultName) {
    const { RecoveryPoints } = await backupClient.send(new ListRecoveryPointsByBackupVaultCommand({
      BackupVaultName: vaultName,
    }));
    return (RecoveryPoints || []).map((r) => ({
      arn:          r.RecoveryPointArn,
      resourceType: r.ResourceType,
      status:       r.Status,
      created:      r.CreationDate,
      sizeBytes:    r.BackupSizeInBytes,
    }));
  },

  async startRestore({ recoveryPointArn, metadata, roleArn, resourceType }) {
    const { RestoreJobId } = await backupClient.send(new StartRestoreJobCommand({
      RecoveryPointArn: recoveryPointArn,
      Metadata:         metadata,
      IamRoleArn:       roleArn,
      ResourceType:     resourceType,
    }));
    logger.info('Restore job started', { restoreJobId: RestoreJobId });
    return RestoreJobId;
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  API Gateway Service — REST API management
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetRestApisCommand, GetRestApiCommand,
  GetResourcesCommand, GetStagesCommand,
  GetDeploymentsCommand, CreateDeploymentCommand,
  GetApiKeysCommand, CreateApiKeyCommand,
  GetUsagePlansCommand, GetUsageCommand,
  GetExportCommand, FlushStageAuthorizersCacheCommand,
  GetAuthorizersCommand,
} = require('@aws-sdk/client-api-gateway');
const { apiGwClient } = require('../config/aws');

const APIGatewayService = {
  async listAPIs() {
    const { items } = await apiGwClient.send(new GetRestApisCommand({ limit: 100 }));
    return (items || []).map((a) => ({
      id:          a.id,
      name:        a.name,
      description: a.description,
      createdDate: a.createdDate,
      endpointType: a.endpointConfiguration?.types?.[0],
    }));
  },

  async getAPI(restApiId) {
    const api = await apiGwClient.send(new GetRestApiCommand({ restApiId }));
    return { id: api.id, name: api.name, description: api.description, version: api.version };
  },

  async listResources(restApiId) {
    const { items } = await apiGwClient.send(new GetResourcesCommand({ restApiId, limit: 500 }));
    return (items || []).map((r) => ({
      id:          r.id,
      path:        r.path,
      pathPart:    r.pathPart,
      methods:     Object.keys(r.resourceMethods || {}),
      parentId:    r.parentId,
    }));
  },

  async listStages(restApiId) {
    const { item } = await apiGwClient.send(new GetStagesCommand({ restApiId }));
    return (item || []).map((s) => ({
      name:           s.stageName,
      description:    s.description,
      deploymentId:   s.deploymentId,
      cacheEnabled:   s.cacheClusterEnabled,
      loggingLevel:   s.defaultRouteSettings?.loggingLevel,
      lastUpdated:    s.lastUpdatedDate,
    }));
  },

  async listDeployments(restApiId) {
    const { items } = await apiGwClient.send(new GetDeploymentsCommand({ restApiId }));
    return (items || []).map((d) => ({
      id:          d.id,
      description: d.description,
      createdDate: d.createdDate,
    }));
  },

  async createDeployment({ restApiId, stageName, description }) {
    const { id } = await apiGwClient.send(new CreateDeploymentCommand({
      restApiId,
      stageName,
      description,
    }));
    logger.info('API Gateway deployment created', { restApiId, stageName, deploymentId: id });
    return id;
  },

  async listApiKeys() {
    const { items } = await apiGwClient.send(new GetApiKeysCommand({ limit: 100, includeValues: false }));
    return (items || []).map((k) => ({ id: k.id, name: k.name, enabled: k.enabled, createdDate: k.createdDate }));
  },

  async exportAPI({ restApiId, stageName, exportType = 'swagger', accepts = 'application/json' }) {
    const { body } = await apiGwClient.send(new GetExportCommand({
      restApiId,
      stageName,
      exportType,
      accepts,
    }));
    return body ? Buffer.from(body).toString('utf8') : null;
  },

  async listAuthorizers(restApiId) {
    const { items } = await apiGwClient.send(new GetAuthorizersCommand({ restApiId }));
    return (items || []).map((a) => ({
      id:     a.id,
      name:   a.name,
      type:   a.type,
      uri:    a.authorizerUri,
      ttl:    a.authorizerResultTtlInSeconds,
    }));
  },

  async flushCache(restApiId, stageName) {
    await apiGwClient.send(new FlushStageAuthorizersCacheCommand({ restApiId, stageName }));
    logger.info('API Gateway authorizer cache flushed', { restApiId, stageName });
  },
};

module.exports = {
  GuardDutyService, SecurityHubService, MacieService, ConfigService,
  OrganizationsService, CodePipelineService, SESv2Service, BackupService, APIGatewayService,
};
