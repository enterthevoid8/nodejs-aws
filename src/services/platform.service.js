'use strict';

// ─────────────────────────────────────────────────────────────────────────────
//  ElastiCache Service — Redis/Memcached clusters, replication groups
// ─────────────────────────────────────────────────────────────────────────────
const {
  DescribeCacheClustersCommand, DescribeReplicationGroupsCommand,
  CreateCacheClusterCommand, DeleteCacheClusterCommand,
  RebootCacheClusterCommand, ModifyCacheClusterCommand,
  CreateReplicationGroupCommand, ModifyReplicationGroupCommand,
  DescribeCacheEngineVersionsCommand, DescribeCacheParameterGroupsCommand,
  ListTagsForResourceCommand: ListTagsEC,
} = require('@aws-sdk/client-elasticache');
const { elastiCacheClient } = require('../config/aws');
const logger                = require('../utils/logger');

const ElastiCacheService = {
  async listClusters() {
    const { CacheClusters } = await elastiCacheClient.send(new DescribeCacheClustersCommand({ ShowCacheNodeInfo: true }));
    return (CacheClusters || []).map((c) => ({
      id:              c.CacheClusterId,
      engine:          c.Engine,
      engineVersion:   c.EngineVersion,
      status:          c.CacheClusterStatus,
      nodeType:        c.CacheNodeType,
      numNodes:        c.NumCacheNodes,
      endpoint:        c.ConfigurationEndpoint?.Address || c.CacheNodes?.[0]?.Endpoint?.Address,
      port:            c.ConfigurationEndpoint?.Port    || c.CacheNodes?.[0]?.Endpoint?.Port,
      snapshotRetention: c.SnapshotRetentionLimit,
      az:              c.PreferredAvailabilityZone,
      createdAt:       c.CacheClusterCreateTime,
    }));
  },

  async listReplicationGroups() {
    const { ReplicationGroups } = await elastiCacheClient.send(new DescribeReplicationGroupsCommand({}));
    return (ReplicationGroups || []).map((rg) => ({
      id:                rg.ReplicationGroupId,
      description:       rg.Description,
      status:            rg.Status,
      primaryEndpoint:   rg.NodeGroups?.[0]?.PrimaryEndpoint?.Address,
      readerEndpoint:    rg.ReaderEndpoint?.Address,
      multiAZ:           rg.MultiAZ,
      atRestEncryption:  rg.AtRestEncryptionEnabled,
      inTransitEncryption: rg.TransitEncryptionEnabled,
      memberClusters:    rg.MemberClusters,
    }));
  },

  async createCluster({ id, engine = 'redis', engineVersion, nodeType = 'cache.t3.micro', numNodes = 1, paramGroupName, securityGroupIds, subnetGroupName }) {
    const { CacheCluster } = await elastiCacheClient.send(new CreateCacheClusterCommand({
      CacheClusterId:           id,
      Engine:                   engine,
      EngineVersion:            engineVersion,
      CacheNodeType:            nodeType,
      NumCacheNodes:            numNodes,
      CacheParameterGroupName:  paramGroupName,
      SecurityGroupIds:         securityGroupIds,
      CacheSubnetGroupName:     subnetGroupName,
      AutoMinorVersionUpgrade:  true,
    }));
    logger.info('ElastiCache cluster created', { id, engine });
    return { id: CacheCluster?.CacheClusterId, status: CacheCluster?.CacheClusterStatus };
  },

  async createReplicationGroup({ id, description, nodeType = 'cache.t3.micro', numReplicas = 1, multiAZ = true, atRestEncryption = true, transitEncryption = true, authToken, subnetGroupName }) {
    const { ReplicationGroup } = await elastiCacheClient.send(new CreateReplicationGroupCommand({
      ReplicationGroupId:          id,
      ReplicationGroupDescription: description,
      CacheNodeType:               nodeType,
      NumCacheClusters:            numReplicas + 1,
      MultiAZEnabled:              multiAZ,
      AtRestEncryptionEnabled:     atRestEncryption,
      TransitEncryptionEnabled:    transitEncryption,
      ...(authToken     && { AuthToken: authToken }),
      CacheSubnetGroupName:        subnetGroupName,
    }));
    logger.info('ElastiCache replication group created', { id });
    return { id: ReplicationGroup?.ReplicationGroupId, status: ReplicationGroup?.Status };
  },

  async rebootCluster({ clusterId, nodeIds = [] }) {
    const { CacheCluster } = await elastiCacheClient.send(new RebootCacheClusterCommand({
      CacheClusterId: clusterId,
      CacheNodeIdsToReboot: nodeIds,
    }));
    logger.info('ElastiCache cluster rebooting', { clusterId });
    return { status: CacheCluster?.CacheClusterStatus };
  },

  async listEngineVersions(engine = 'redis') {
    const { CacheEngineVersions } = await elastiCacheClient.send(
      new DescribeCacheEngineVersionsCommand({ Engine: engine }),
    );
    return (CacheEngineVersions || []).map((v) => ({ engine: v.Engine, version: v.EngineVersion }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  IAM Service — users, roles, policies, groups, access keys
// ─────────────────────────────────────────────────────────────────────────────
const {
  GetUserCommand, ListUsersCommand, CreateUserCommand, DeleteUserCommand,
  ListRolesCommand, GetRoleCommand, CreateRoleCommand, DeleteRoleCommand,
  AttachRolePolicyCommand, DetachRolePolicyCommand, ListAttachedRolePoliciesCommand,
  ListPoliciesCommand, GetPolicyCommand, CreatePolicyCommand,
  ListGroupsCommand: ListIAMGroupsCommand, CreateGroupCommand: CreateIAMGroupCommand,
  AddUserToGroupCommand, RemoveUserFromGroupCommand,
  CreateAccessKeyCommand, DeleteAccessKeyCommand, ListAccessKeysCommand,
  GetAccountSummaryCommand, GetAccountAuthorizationDetailsCommand,
  SimulatePrincipalPolicyCommand,
} = require('@aws-sdk/client-iam');
const { iamClient } = require('../config/aws');

const IAMService = {
  async getCallerUser() {
    const { User } = await iamClient.send(new GetUserCommand({}));
    return { arn: User?.Arn, userId: User?.UserId, username: User?.UserName, createDate: User?.CreateDate };
  },

  async listUsers() {
    const { Users } = await iamClient.send(new ListUsersCommand({}));
    return (Users || []).map((u) => ({ username: u.UserName, arn: u.Arn, id: u.UserId, created: u.CreateDate, lastActive: u.PasswordLastUsed }));
  },

  async createUser({ username, path = '/', tags = {} }) {
    const { User } = await iamClient.send(new CreateUserCommand({
      UserName: username,
      Path:     path,
      Tags:     Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('IAM user created', { username });
    return { arn: User?.Arn, id: User?.UserId };
  },

  async listRoles(pathPrefix = '/') {
    const { Roles } = await iamClient.send(new ListRolesCommand({ PathPrefix: pathPrefix }));
    return (Roles || []).map((r) => ({ name: r.RoleName, arn: r.Arn, description: r.Description, created: r.CreateDate }));
  },

  async getRole(roleName) {
    const { Role } = await iamClient.send(new GetRoleCommand({ RoleName: roleName }));
    return { name: Role?.RoleName, arn: Role?.Arn, assumeRolePolicyDocument: Role?.AssumeRolePolicyDocument, description: Role?.Description };
  },

  async createRole({ name, assumeRolePolicy, description, path = '/', tags = {} }) {
    const { Role } = await iamClient.send(new CreateRoleCommand({
      RoleName:                 name,
      AssumeRolePolicyDocument: typeof assumeRolePolicy === 'object' ? JSON.stringify(assumeRolePolicy) : assumeRolePolicy,
      Description:              description,
      Path:                     path,
      Tags:                     Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('IAM role created', { name, arn: Role?.Arn });
    return { arn: Role?.Arn, id: Role?.RoleId };
  },

  async attachRolePolicy({ roleName, policyArn }) {
    await iamClient.send(new AttachRolePolicyCommand({ RoleName: roleName, PolicyArn: policyArn }));
    logger.info('IAM policy attached to role', { roleName, policyArn });
  },

  async listAttachedRolePolicies(roleName) {
    const { AttachedPolicies } = await iamClient.send(new ListAttachedRolePoliciesCommand({ RoleName: roleName }));
    return (AttachedPolicies || []).map((p) => ({ name: p.PolicyName, arn: p.PolicyArn }));
  },

  async listPolicies(scope = 'Local') {
    const { Policies } = await iamClient.send(new ListPoliciesCommand({ Scope: scope }));
    return (Policies || []).map((p) => ({ name: p.PolicyName, arn: p.Arn, description: p.Description, attached: p.AttachmentCount }));
  },

  async createPolicy({ name, document, description, path = '/' }) {
    const { Policy } = await iamClient.send(new CreatePolicyCommand({
      PolicyName:     name,
      PolicyDocument: typeof document === 'object' ? JSON.stringify(document) : document,
      Description:    description,
      Path:           path,
    }));
    logger.info('IAM policy created', { name, arn: Policy?.Arn });
    return Policy?.Arn;
  },

  async createAccessKey(username) {
    const { AccessKey } = await iamClient.send(new CreateAccessKeyCommand({ UserName: username }));
    logger.warn('IAM access key created — store secret key securely', { username });
    return { accessKeyId: AccessKey?.AccessKeyId, secretAccessKey: AccessKey?.SecretAccessKey };
  },

  async listAccessKeys(username) {
    const { AccessKeyMetadata } = await iamClient.send(new ListAccessKeysCommand({ UserName: username }));
    return (AccessKeyMetadata || []).map((k) => ({ keyId: k.AccessKeyId, status: k.Status, created: k.CreateDate }));
  },

  async getAccountSummary() {
    const { SummaryMap } = await iamClient.send(new GetAccountSummaryCommand({}));
    return SummaryMap;
  },

  async simulatePolicy({ policySourceArn, actionNames, resourceArns = ['*'] }) {
    const { EvaluationResults } = await iamClient.send(new SimulatePrincipalPolicyCommand({
      PolicySourceArn: policySourceArn,
      ActionNames:     actionNames,
      ResourceArns:    resourceArns,
    }));
    return (EvaluationResults || []).map((r) => ({
      action:   r.EvalActionName,
      resource: r.EvalResourceName,
      decision: r.EvalDecision,
    }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  ACM Service — SSL/TLS certificate management
// ─────────────────────────────────────────────────────────────────────────────
const {
  ListCertificatesCommand, DescribeCertificateCommand,
  RequestCertificateCommand, DeleteCertificateCommand,
  RenewCertificateCommand, GetCertificateCommand,
  ImportCertificateCommand,
} = require('@aws-sdk/client-acm');
const { acmClient } = require('../config/aws');

const ACMService = {
  async listCertificates({ statuses = ['ISSUED'] } = {}) {
    const { CertificateSummaryList } = await acmClient.send(new ListCertificatesCommand({
      CertificateStatuses: statuses,
    }));
    return (CertificateSummaryList || []).map((c) => ({
      arn:    c.CertificateArn,
      domain: c.DomainName,
      status: c.Status,
      type:   c.Type,
    }));
  },

  async describeCertificate(arn) {
    const { Certificate } = await acmClient.send(new DescribeCertificateCommand({ CertificateArn: arn }));
    return {
      arn:         Certificate?.CertificateArn,
      domain:      Certificate?.DomainName,
      sans:        Certificate?.SubjectAlternativeNames,
      status:      Certificate?.Status,
      type:        Certificate?.Type,
      issuer:      Certificate?.Issuer,
      notBefore:   Certificate?.NotBefore,
      notAfter:    Certificate?.NotAfter,
      renewalEligibility: Certificate?.RenewalEligibility,
      inUseBy:     Certificate?.InUseBy,
    };
  },

  async requestCertificate({ domain, sans = [], validationMethod = 'DNS', tags = {} }) {
    const { CertificateArn } = await acmClient.send(new RequestCertificateCommand({
      DomainName:              domain,
      SubjectAlternativeNames: sans,
      ValidationMethod:        validationMethod,
      Tags: Object.entries(tags).map(([Key, Value]) => ({ Key, Value })),
    }));
    logger.info('ACM certificate requested', { domain, arn: CertificateArn });
    return CertificateArn;
  },

  async getCertificate(arn) {
    const { Certificate, CertificateChain } = await acmClient.send(new GetCertificateCommand({ CertificateArn: arn }));
    return { certificate: Certificate, chain: CertificateChain };
  },

  async importCertificate({ certificate, privateKey, chain, existingArn }) {
    const { CertificateArn } = await acmClient.send(new ImportCertificateCommand({
      Certificate:      Buffer.isBuffer(certificate) ? certificate : Buffer.from(certificate),
      PrivateKey:       Buffer.isBuffer(privateKey) ? privateKey : Buffer.from(privateKey),
      CertificateChain: chain ? (Buffer.isBuffer(chain) ? chain : Buffer.from(chain)) : undefined,
      ...(existingArn && { CertificateArn: existingArn }),
    }));
    logger.info('ACM certificate imported', { arn: CertificateArn });
    return CertificateArn;
  },
};

module.exports = { ElastiCacheService, IAMService, ACMService };
