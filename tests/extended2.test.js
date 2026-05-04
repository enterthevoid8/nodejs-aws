'use strict';

const { mockSend } = require('./setup');

beforeEach(() => mockSend.mockReset());

// ─────────────────────────────────────────────────────────────────────────────
//  EC2
// ─────────────────────────────────────────────────────────────────────────────
describe('EC2Service', () => {
  const EC2 = require('../src/services/ec2.service');

  it('listInstances() flattens reservations', async () => {
    mockSend.mockResolvedValueOnce({
      Reservations: [
        { Instances: [
          { InstanceId: 'i-111', InstanceType: 't3.micro', State: { Name: 'running' }, Tags: [{ Key: 'Name', Value: 'web-1' }], SecurityGroups: [] },
          { InstanceId: 'i-222', InstanceType: 't3.small',  State: { Name: 'stopped' }, Tags: [], SecurityGroups: [] },
        ]},
      ],
    });
    const instances = await EC2.listInstances();
    expect(instances).toHaveLength(2);
    expect(instances[0].id).toBe('i-111');
    expect(instances[0].tags.Name).toBe('web-1');
    expect(instances[1].state).toBe('stopped');
  });

  it('startInstances() returns state changes', async () => {
    mockSend.mockResolvedValueOnce({ StartingInstances: [{ InstanceId: 'i-111', CurrentState: { Name: 'pending' } }] });
    const result = await EC2.startInstances('i-111');
    expect(result[0].InstanceId).toBe('i-111');
  });

  it('listVPCs() maps VPC fields', async () => {
    mockSend.mockResolvedValueOnce({
      Vpcs: [{ VpcId: 'vpc-abc123', CidrBlock: '10.0.0.0/16', State: 'available', IsDefault: true, Tags: [] }],
    });
    const vpcs = await EC2.listVPCs();
    expect(vpcs[0].id).toBe('vpc-abc123');
    expect(vpcs[0].cidr).toBe('10.0.0.0/16');
    expect(vpcs[0].default).toBe(true);
  });

  it('createSecurityGroup() returns GroupId', async () => {
    mockSend.mockResolvedValueOnce({ GroupId: 'sg-new123' });
    const id = await EC2.createSecurityGroup({ name: 'app-sg', description: 'App SG', vpcId: 'vpc-abc' });
    expect(id).toBe('sg-new123');
  });

  it('listKeyPairs() maps name and fingerprint', async () => {
    mockSend.mockResolvedValueOnce({ KeyPairs: [{ KeyName: 'my-key', KeyFingerprint: 'aa:bb:cc', KeyPairId: 'key-123' }] });
    const keys = await EC2.listKeyPairs();
    expect(keys[0].name).toBe('my-key');
  });

  it('listRegions() maps region names', async () => {
    mockSend.mockResolvedValueOnce({ Regions: [{ RegionName: 'ap-south-1', Endpoint: 'ec2.ap-south-1.amazonaws.com', OptInStatus: 'opt-in-not-required' }] });
    const regions = await EC2.listRegions();
    expect(regions[0].name).toBe('ap-south-1');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  ECS
// ─────────────────────────────────────────────────────────────────────────────
describe('ECSService', () => {
  const ECS = require('../src/services/ecs.service');

  it('listClusters() describes clusters after listing ARNs', async () => {
    mockSend
      .mockResolvedValueOnce({ clusterArns: ['arn:aws:ecs:ap-south-1:123:cluster/prod'] })
      .mockResolvedValueOnce({ clusters: [{
        clusterName: 'prod', clusterArn: 'arn:...', status: 'ACTIVE',
        activeServicesCount: 3, runningTasksCount: 9, pendingTasksCount: 0,
        registeredContainerInstancesCount: 2,
      }]});
    const clusters = await ECS.listClusters();
    expect(clusters).toHaveLength(1);
    expect(clusters[0].name).toBe('prod');
    expect(clusters[0].activeServices).toBe(3);
  });

  it('listClusters() returns [] when no clusters', async () => {
    mockSend.mockResolvedValueOnce({ clusterArns: [] });
    const clusters = await ECS.listClusters();
    expect(clusters).toEqual([]);
  });

  it('updateServiceDesiredCount() returns updated count', async () => {
    mockSend.mockResolvedValueOnce({ service: { serviceName: 'api', desiredCount: 5 } });
    const result = await ECS.updateServiceDesiredCount({ cluster: 'prod', service: 'api', desiredCount: 5 });
    expect(result.desiredCount).toBe(5);
  });

  it('runTask() returns tasks and failures', async () => {
    mockSend.mockResolvedValueOnce({ tasks: [{ taskArn: 'arn:task:1', lastStatus: 'PENDING' }], failures: [] });
    const { tasks, failures } = await ECS.runTask({ cluster: 'prod', taskDefinition: 'worker:3', launchType: 'FARGATE' });
    expect(tasks).toHaveLength(1);
    expect(failures).toHaveLength(0);
  });

  it('describeTaskDefinition() maps containers', async () => {
    mockSend.mockResolvedValueOnce({
      taskDefinition: {
        family: 'api', revision: 5, status: 'ACTIVE', cpu: '256', memory: '512',
        networkMode: 'awsvpc', requiresCompatibilities: ['FARGATE'],
        containerDefinitions: [{ name: 'app', image: 'nginx:latest', cpu: 256, memory: 512, portMappings: [{ containerPort: 80 }] }],
      },
    });
    const td = await ECS.describeTaskDefinition('api:5');
    expect(td.family).toBe('api');
    expect(td.containers[0].name).toBe('app');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  RDS
// ─────────────────────────────────────────────────────────────────────────────
describe('RDSService', () => {
  const RDS = require('../src/services/rds.service');

  const mockDB = {
    DBInstanceIdentifier: 'prod-db',
    DBInstanceClass:      'db.t3.medium',
    Engine:               'postgres',
    EngineVersion:        '15.3',
    DBInstanceStatus:     'available',
    Endpoint:             { Address: 'prod-db.xyz.ap-south-1.rds.amazonaws.com', Port: 5432 },
    MultiAZ:              true,
    AllocatedStorage:     100,
    StorageEncrypted:     true,
    DeletionProtection:   true,
  };

  it('listInstances() maps all fields', async () => {
    mockSend.mockResolvedValueOnce({ DBInstances: [mockDB] });
    const instances = await RDS.listInstances();
    expect(instances[0].id).toBe('prod-db');
    expect(instances[0].engine).toBe('postgres');
    expect(instances[0].endpoint).toContain('5432');
    expect(instances[0].encrypted).toBe(true);
  });

  it('createSnapshot() returns id and status', async () => {
    mockSend.mockResolvedValueOnce({ DBSnapshot: { DBSnapshotIdentifier: 'snap-2025', Status: 'creating' } });
    const result = await RDS.createSnapshot({ instanceIdentifier: 'prod-db', snapshotIdentifier: 'snap-2025' });
    expect(result.id).toBe('snap-2025');
    expect(result.status).toBe('creating');
  });

  it('stopInstance() returns status', async () => {
    mockSend.mockResolvedValueOnce({ DBInstance: { DBInstanceStatus: 'stopping' } });
    const result = await RDS.stopInstance('prod-db');
    expect(result.status).toBe('stopping');
  });

  it('listSnapshots() maps all fields', async () => {
    mockSend.mockResolvedValueOnce({
      DBSnapshots: [{ DBSnapshotIdentifier: 'snap-1', DBInstanceIdentifier: 'prod-db', Status: 'available', Engine: 'postgres', SnapshotCreateTime: new Date(), AllocatedStorage: 100, Encrypted: true }],
    });
    const snaps = await RDS.listSnapshots();
    expect(snaps[0].id).toBe('snap-1');
    expect(snaps[0].encrypted).toBe(true);
  });

  it('getEvents() returns events', async () => {
    mockSend.mockResolvedValueOnce({ Events: [{ SourceIdentifier: 'prod-db', Message: 'DB instance restarted', EventCategories: ['availability'], Date: new Date() }] });
    const events = await RDS.getEvents({ sourceIdentifier: 'prod-db' });
    expect(events[0].message).toBe('DB instance restarted');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  ElastiCache
// ─────────────────────────────────────────────────────────────────────────────
describe('ElastiCacheService', () => {
  const { ElastiCacheService } = require('../src/services/platform.service');

  it('listClusters() maps cluster fields', async () => {
    mockSend.mockResolvedValueOnce({
      CacheClusters: [{
        CacheClusterId: 'redis-prod', Engine: 'redis', EngineVersion: '7.0',
        CacheClusterStatus: 'available', CacheNodeType: 'cache.r6g.large',
        NumCacheNodes: 1, SnapshotRetentionLimit: 7, PreferredAvailabilityZone: 'ap-south-1a',
        ConfigurationEndpoint: null, CacheNodes: [{ Endpoint: { Address: 'redis-prod.abc.cfg.aps1.cache.amazonaws.com', Port: 6379 } }],
      }],
    });
    const clusters = await ElastiCacheService.listClusters();
    expect(clusters[0].id).toBe('redis-prod');
    expect(clusters[0].engine).toBe('redis');
    expect(clusters[0].port).toBe(6379);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  IAM
// ─────────────────────────────────────────────────────────────────────────────
describe('IAMService', () => {
  const { IAMService } = require('../src/services/platform.service');

  it('listRoles() maps role fields', async () => {
    mockSend.mockResolvedValueOnce({ Roles: [{ RoleName: 'LambdaExecRole', Arn: 'arn:aws:iam::123:role/LambdaExecRole', Description: 'Lambda execution', CreateDate: new Date() }] });
    const roles = await IAMService.listRoles();
    expect(roles[0].name).toBe('LambdaExecRole');
    expect(roles[0].arn).toContain('iam');
  });

  it('createRole() returns arn and id', async () => {
    mockSend.mockResolvedValueOnce({ Role: { RoleArn: 'arn:aws:iam::123:role/New', RoleId: 'AROA123', Arn: 'arn:aws:iam::123:role/New' } });
    const result = await IAMService.createRole({ name: 'New', assumeRolePolicy: { Version: '2012-10-17', Statement: [] } });
    expect(result.arn).toContain('iam');
  });

  it('simulatePolicy() returns decision per action', async () => {
    mockSend.mockResolvedValueOnce({
      EvaluationResults: [
        { EvalActionName: 's3:GetObject', EvalResourceName: '*', EvalDecision: 'allowed' },
        { EvalActionName: 's3:DeleteObject', EvalResourceName: '*', EvalDecision: 'implicitDeny' },
      ],
    });
    const results = await IAMService.simulatePolicy({ policySourceArn: 'arn:...', actionNames: ['s3:GetObject', 's3:DeleteObject'] });
    expect(results.find((r) => r.action === 's3:GetObject').decision).toBe('allowed');
    expect(results.find((r) => r.action === 's3:DeleteObject').decision).toBe('implicitDeny');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  ACM
// ─────────────────────────────────────────────────────────────────────────────
describe('ACMService', () => {
  const { ACMService } = require('../src/services/platform.service');

  it('listCertificates() maps arn and domain', async () => {
    mockSend.mockResolvedValueOnce({
      CertificateSummaryList: [{ CertificateArn: 'arn:aws:acm:ap-south-1:123:certificate/abc', DomainName: '*.example.com', Status: 'ISSUED', Type: 'AMAZON_ISSUED' }],
    });
    const certs = await ACMService.listCertificates();
    expect(certs[0].domain).toBe('*.example.com');
    expect(certs[0].status).toBe('ISSUED');
  });

  it('requestCertificate() returns arn', async () => {
    mockSend.mockResolvedValueOnce({ CertificateArn: 'arn:aws:acm:ap-south-1:123:certificate/new-cert' });
    const arn = await ACMService.requestCertificate({ domain: 'example.com', sans: ['www.example.com'] });
    expect(arn).toContain('certificate');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Polly
// ─────────────────────────────────────────────────────────────────────────────
describe('PollyService', () => {
  const { PollyService } = require('../src/services/speech.service');

  it('synthesize() returns stream and metadata', async () => {
    const mockStream = { pipe: jest.fn() };
    mockSend.mockResolvedValueOnce({ AudioStream: mockStream, ContentType: 'audio/mpeg', RequestCharacters: 11 });
    const result = await PollyService.synthesize({ text: 'Hello world', voiceId: 'Joanna' });
    expect(result.stream).toBe(mockStream);
    expect(result.contentType).toBe('audio/mpeg');
    expect(result.characters).toBe(11);
  });

  it('listVoices() maps voice fields', async () => {
    mockSend.mockResolvedValueOnce({
      Voices: [
        { Id: 'Joanna', Name: 'Joanna', Gender: 'Female', LanguageCode: 'en-US', LanguageName: 'US English', SupportedEngines: ['neural'] },
        { Id: 'Aditi',  Name: 'Aditi',  Gender: 'Female', LanguageCode: 'hi-IN', LanguageName: 'Hindi', SupportedEngines: ['standard'] },
      ],
    });
    const voices = await PollyService.listVoices();
    expect(voices).toHaveLength(2);
    expect(voices.find((v) => v.id === 'Aditi').languageCode).toBe('hi-IN');
  });

  it('startSynthesisTask() returns taskId and outputUri', async () => {
    mockSend.mockResolvedValueOnce({ SynthesisTask: { TaskId: 'task-abc', TaskStatus: 'scheduled', OutputUri: 's3://bucket/output.mp3' } });
    const result = await PollyService.startSynthesisTask({ text: 'Long text...', s3Bucket: 'bucket', voiceId: 'Joanna' });
    expect(result.taskId).toBe('task-abc');
    expect(result.outputUri).toContain('s3://');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Transcribe
// ─────────────────────────────────────────────────────────────────────────────
describe('TranscribeService', () => {
  const { TranscribeService } = require('../src/services/speech.service');

  it('startJob() returns jobName and status', async () => {
    mockSend.mockResolvedValueOnce({ TranscriptionJob: { TranscriptionJobName: 'job-001', TranscriptionJobStatus: 'IN_PROGRESS' } });
    const result = await TranscribeService.startJob({ jobName: 'job-001', mediaUri: 's3://bucket/audio.mp3' });
    expect(result.jobName).toBe('job-001');
    expect(result.status).toBe('IN_PROGRESS');
  });

  it('getJob() returns transcript URI on COMPLETED', async () => {
    mockSend.mockResolvedValueOnce({
      TranscriptionJob: {
        TranscriptionJobName: 'job-001', TranscriptionJobStatus: 'COMPLETED',
        Transcript: { TranscriptFileUri: 's3://bucket/transcripts/job-001.json' },
        LanguageCode: 'en-US',
      },
    });
    const job = await TranscribeService.getJob('job-001');
    expect(job.status).toBe('COMPLETED');
    expect(job.transcriptUri).toContain('s3://');
  });

  it('listJobs() maps job summaries', async () => {
    mockSend.mockResolvedValueOnce({
      TranscriptionJobSummaries: [
        { TranscriptionJobName: 'j1', TranscriptionJobStatus: 'COMPLETED', LanguageCode: 'en-US', CreationTime: new Date(), CompletionTime: new Date() },
        { TranscriptionJobName: 'j2', TranscriptionJobStatus: 'FAILED',    LanguageCode: 'en-US', CreationTime: new Date() },
      ],
    });
    const jobs = await TranscribeService.listJobs();
    expect(jobs).toHaveLength(2);
    expect(jobs[0].status).toBe('COMPLETED');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Lex v2
// ─────────────────────────────────────────────────────────────────────────────
describe('LexService', () => {
  const { LexService } = require('../src/services/speech.service');

  it('recognizeText() returns messages and top intent', async () => {
    mockSend.mockResolvedValueOnce({
      messages: [{ content: 'What city?', contentType: 'PlainText' }],
      sessionState: { dialogAction: { type: 'ElicitSlot' } },
      interpretations: [
        { intent: { name: 'BookFlight', state: 'InProgress' }, nluConfidence: { score: 0.97 } },
        { intent: { name: 'BookHotel',  state: 'ReadyForFulfillment' }, nluConfidence: { score: 0.12 } },
      ],
    });
    const result = await LexService.recognizeText({
      botId: 'ABCXYZ', botAliasId: 'TSTALIASID', sessionId: 'sess-1', text: 'I want to book a flight',
    });
    expect(result.messages[0].content).toBe('What city?');
    expect(result.topIntent).toBe('BookFlight');
    expect(result.topIntentScore).toBeCloseTo(0.97);
    expect(result.allIntents).toHaveLength(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Athena
// ─────────────────────────────────────────────────────────────────────────────
describe('AthenaService', () => {
  const { AthenaService } = require('../src/services/analytics.service');

  it('startQuery() returns queryExecutionId', async () => {
    mockSend.mockResolvedValueOnce({ QueryExecutionId: 'qeid-abc-123' });
    const id = await AthenaService.startQuery({ sql: 'SELECT 1', database: 'mydb', outputBucket: 'results-bucket' });
    expect(id).toBe('qeid-abc-123');
  });

  it('getQueryStatus() maps fields', async () => {
    mockSend.mockResolvedValueOnce({
      QueryExecution: {
        QueryExecutionId: 'qeid-abc-123',
        Status: { State: 'SUCCEEDED', SubmissionDateTime: new Date(), CompletionDateTime: new Date() },
        Statistics: { DataScannedInBytes: 1024, TotalExecutionTimeInMillis: 450 },
      },
    });
    const status = await AthenaService.getQueryStatus('qeid-abc-123');
    expect(status.state).toBe('SUCCEEDED');
    expect(status.scannedBytes).toBe(1024);
    expect(status.executionMs).toBe(450);
  });

  it('getResults() parses columns and rows, skipping header', async () => {
    mockSend.mockResolvedValueOnce({
      ResultSet: {
        ResultSetMetadata: { ColumnInfo: [{ Name: 'id', Type: 'integer' }, { Name: 'name', Type: 'varchar' }] },
        Rows: [
          { Data: [{ VarCharValue: 'id' }, { VarCharValue: 'name' }] },        // header
          { Data: [{ VarCharValue: '1' },  { VarCharValue: 'Alice' }] },
          { Data: [{ VarCharValue: '2' },  { VarCharValue: 'Bob' }] },
        ],
      },
    });
    const { columns, rows } = await AthenaService.getResults('qeid-abc-123');
    expect(columns).toHaveLength(2);
    expect(rows).toHaveLength(2);
    expect(rows[0].name).toBe('Alice');
    expect(rows[1].id).toBe('2');
  });

  it('listDatabases() maps names', async () => {
    mockSend.mockResolvedValueOnce({ DatabaseList: [{ Name: 'raw', Description: 'Raw data' }, { Name: 'curated', Description: 'Curated' }] });
    const dbs = await AthenaService.listDatabases();
    expect(dbs.map((d) => d.name)).toEqual(['raw', 'curated']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Glue
// ─────────────────────────────────────────────────────────────────────────────
describe('GlueService', () => {
  const { GlueService } = require('../src/services/analytics.service');

  it('startJob() returns runId', async () => {
    mockSend.mockResolvedValueOnce({ JobRunId: 'jr-abc123' });
    const runId = await GlueService.startJob({ jobName: 'etl-job', arguments: { env: 'prod' } });
    expect(runId).toBe('jr-abc123');
  });

  it('getJobRun() maps status and timing', async () => {
    mockSend.mockResolvedValueOnce({ JobRun: { Id: 'jr-abc123', JobRunState: 'SUCCEEDED', StartedOn: new Date(), CompletedOn: new Date(), ExecutionTime: 45, DPUSeconds: 90 } });
    const run = await GlueService.getJobRun({ jobName: 'etl-job', runId: 'jr-abc123' });
    expect(run.status).toBe('SUCCEEDED');
    expect(run.executionTime).toBe(45);
  });

  it('listCrawlers() returns crawler names', async () => {
    mockSend.mockResolvedValueOnce({ CrawlerNames: ['s3-raw-crawler', 'rds-crawler'] });
    const crawlers = await GlueService.listCrawlers();
    expect(crawlers).toContain('s3-raw-crawler');
  });

  it('listDatabases() maps Glue catalog databases', async () => {
    mockSend.mockResolvedValueOnce({ DatabaseList: [{ Name: 'raw', Description: 'Raw S3 data', LocationUri: 's3://raw-bucket/' }] });
    const dbs = await GlueService.listDatabases();
    expect(dbs[0].name).toBe('raw');
    expect(dbs[0].location).toBe('s3://raw-bucket/');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  GuardDuty
// ─────────────────────────────────────────────────────────────────────────────
describe('GuardDutyService', () => {
  const { GuardDutyService } = require('../src/services/devops.service');

  it('listDetectors() returns detector IDs', async () => {
    mockSend.mockResolvedValueOnce({ DetectorIds: ['d1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6'] });
    const ids = await GuardDutyService.listDetectors();
    expect(ids).toHaveLength(1);
  });

  it('listFindings() fetches IDs then gets details', async () => {
    mockSend
      .mockResolvedValueOnce({ FindingIds: ['finding-001'] })
      .mockResolvedValueOnce({
        Findings: [{
          Id: 'finding-001', Type: 'Recon:IAMUser/MaliciousIPCaller',
          Severity: 5.0, Title: 'IP reconnaissance', Description: 'Malicious IP',
          Region: 'ap-south-1', AccountId: '123456789012',
          Resource: { ResourceType: 'AccessKey' },
          CreatedAt: '2025-01-01', UpdatedAt: '2025-01-02',
          Service: { Count: 3 },
        }],
      });
    const findings = await GuardDutyService.listFindings({ detectorId: 'd1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6' });
    expect(findings).toHaveLength(1);
    expect(findings[0].type).toContain('IAMUser');
    expect(findings[0].severity).toBe(5.0);
    expect(findings[0].count).toBe(3);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  CodePipeline
// ─────────────────────────────────────────────────────────────────────────────
describe('CodePipelineService', () => {
  const { CodePipelineService } = require('../src/services/devops.service');

  it('listPipelines() maps pipeline summaries', async () => {
    mockSend.mockResolvedValueOnce({ pipelines: [{ name: 'deploy-prod', version: 3, created: new Date(), updated: new Date() }] });
    const pipelines = await CodePipelineService.listPipelines();
    expect(pipelines[0].name).toBe('deploy-prod');
    expect(pipelines[0].version).toBe(3);
  });

  it('getPipelineState() maps stage and action states', async () => {
    mockSend.mockResolvedValueOnce({
      stageStates: [{
        stageName: 'Build',
        inboundTransitionState: { enabled: true },
        latestExecution: { status: 'Succeeded', pipelineExecutionId: 'exec-1' },
        actionStates: [{ actionName: 'CodeBuild', latestExecution: { status: 'Succeeded', lastStatusChange: new Date(), token: 'tok-1' } }],
      }],
    });
    const state = await CodePipelineService.getPipelineState('deploy-prod');
    expect(state[0].stage).toBe('Build');
    expect(state[0].latestExecution.status).toBe('Succeeded');
    expect(state[0].actionStates[0].action).toBe('CodeBuild');
  });

  it('startExecution() returns executionId', async () => {
    mockSend.mockResolvedValueOnce({ pipelineExecutionId: 'exec-new-1' });
    const id = await CodePipelineService.startExecution('deploy-prod');
    expect(id).toBe('exec-new-1');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  SES v2
// ─────────────────────────────────────────────────────────────────────────────
describe('SESv2Service', () => {
  const { SESv2Service } = require('../src/services/devops.service');

  it('send() returns messageId', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'sesv2-msg-001' });
    const id = await SESv2Service.send({ to: 'test@test.com', subject: 'Hello', html: '<p>Hi</p>' });
    expect(id).toBe('sesv2-msg-001');
  });

  it('getAccount() maps sending quota', async () => {
    mockSend.mockResolvedValueOnce({ SendingEnabled: true, ProductionAccessEnabled: true, SendQuota: { MaxSendRate: 14, Max24HourSend: 50000, SentLast24Hours: 1500 } });
    const acc = await SESv2Service.getAccount();
    expect(acc.sendingEnabled).toBe(true);
    expect(acc.max24HourSend).toBe(50000);
    expect(acc.sentLast24Hours).toBe(1500);
  });

  it('listTemplates() maps template names', async () => {
    mockSend.mockResolvedValueOnce({ TemplatesMetadata: [{ TemplateName: 'welcome-v2', CreatedTimestamp: new Date() }, { TemplateName: 'reset-v2', CreatedTimestamp: new Date() }] });
    const templates = await SESv2Service.listTemplates();
    expect(templates.map((t) => t.name)).toContain('welcome-v2');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Backup
// ─────────────────────────────────────────────────────────────────────────────
describe('BackupService', () => {
  const { BackupService } = require('../src/services/devops.service');

  it('listPlans() maps backup plan fields', async () => {
    mockSend.mockResolvedValueOnce({
      BackupPlansList: [{ BackupPlanId: 'plan-1', BackupPlanName: 'daily-backup', VersionId: 'v1', CreationDate: new Date(), LastExecutionDate: new Date() }],
    });
    const plans = await BackupService.listPlans();
    expect(plans[0].name).toBe('daily-backup');
    expect(plans[0].id).toBe('plan-1');
  });

  it('listVaults() maps vault fields', async () => {
    mockSend.mockResolvedValueOnce({
      BackupVaultList: [{ BackupVaultName: 'Default', BackupVaultArn: 'arn:aws:backup:ap-south-1:123:backup-vault:Default', CreationDate: new Date(), NumberOfRecoveryPoints: 15, EncryptionKeyArn: 'arn:kms:...' }],
    });
    const vaults = await BackupService.listVaults();
    expect(vaults[0].name).toBe('Default');
    expect(vaults[0].recoveryPoints).toBe(15);
    expect(vaults[0].encrypted).toBe(true);
  });

  it('startBackupJob() returns jobId', async () => {
    mockSend.mockResolvedValueOnce({ BackupJobId: 'backup-job-xyz', CreationDate: new Date() });
    const result = await BackupService.startBackupJob({
      vaultName: 'Default',
      resourceArn: 'arn:aws:rds:ap-south-1:123:db:prod-db',
      roleArn: 'arn:aws:iam::123:role/BackupRole',
    });
    expect(result.jobId).toBe('backup-job-xyz');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  API Gateway
// ─────────────────────────────────────────────────────────────────────────────
describe('APIGatewayService', () => {
  const { APIGatewayService } = require('../src/services/devops.service');

  it('listAPIs() maps REST API fields', async () => {
    mockSend.mockResolvedValueOnce({ items: [{ id: 'abc123', name: 'My API', description: 'Test', createdDate: new Date(), endpointConfiguration: { types: ['REGIONAL'] } }] });
    const apis = await APIGatewayService.listAPIs();
    expect(apis[0].id).toBe('abc123');
    expect(apis[0].endpointType).toBe('REGIONAL');
  });

  it('listStages() maps stage fields', async () => {
    mockSend.mockResolvedValueOnce({ item: [{ stageName: 'prod', description: 'Production', deploymentId: 'dep-1', cacheClusterEnabled: false, lastUpdatedDate: new Date() }] });
    const stages = await APIGatewayService.listStages('abc123');
    expect(stages[0].name).toBe('prod');
    expect(stages[0].deploymentId).toBe('dep-1');
  });

  it('createDeployment() returns deployment id', async () => {
    mockSend.mockResolvedValueOnce({ id: 'dep-new-1' });
    const id = await APIGatewayService.createDeployment({ restApiId: 'abc123', stageName: 'prod', description: 'v2 release' });
    expect(id).toBe('dep-new-1');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Organizations
// ─────────────────────────────────────────────────────────────────────────────
describe('OrganizationsService', () => {
  const { OrganizationsService } = require('../src/services/devops.service');

  it('listAccounts() maps account fields', async () => {
    mockSend.mockResolvedValueOnce({
      Accounts: [
        { Id: '111111111111', Name: 'prod',    Email: 'prod@company.com',    Status: 'ACTIVE', JoinedMethod: 'CREATED',  JoinedTimestamp: new Date() },
        { Id: '222222222222', Name: 'staging', Email: 'staging@company.com', Status: 'ACTIVE', JoinedMethod: 'INVITED',  JoinedTimestamp: new Date() },
      ],
    });
    const accounts = await OrganizationsService.listAccounts();
    expect(accounts).toHaveLength(2);
    expect(accounts[0].name).toBe('prod');
    expect(accounts[1].joinedMethod).toBe('INVITED');
  });

  it('describeOrg() returns master account info', async () => {
    mockSend.mockResolvedValueOnce({
      Organization: {
        Id: 'o-abc123', Arn: 'arn:aws:organizations::123:organization/o-abc123',
        MasterAccountArn: 'arn:aws:iam::123456789012:root',
        MasterAccountEmail: 'root@company.com',
        AvailablePolicyTypes: [{ Type: 'SERVICE_CONTROL_POLICY', Status: 'ENABLED' }],
      },
    });
    const org = await OrganizationsService.describeOrg();
    expect(org.id).toBe('o-abc123');
    expect(org.masterEmail).toBe('root@company.com');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  AWS Config
// ─────────────────────────────────────────────────────────────────────────────
describe('ConfigService', () => {
  const { ConfigService } = require('../src/services/devops.service');

  it('listRules() maps config rule fields', async () => {
    mockSend.mockResolvedValueOnce({
      ConfigRules: [
        { ConfigRuleName: 's3-bucket-ssl-only', ConfigRuleArn: 'arn:...', Description: 'SSL only', ConfigRuleState: 'ACTIVE' },
        { ConfigRuleName: 'root-mfa-enabled',   ConfigRuleArn: 'arn:...', Description: 'MFA',      ConfigRuleState: 'ACTIVE' },
      ],
    });
    const rules = await ConfigService.listRules();
    expect(rules).toHaveLength(2);
    expect(rules[0].name).toBe('s3-bucket-ssl-only');
    expect(rules[0].state).toBe('ACTIVE');
  });

  it('getNonCompliantResources() filters by NON_COMPLIANT', async () => {
    mockSend.mockResolvedValueOnce({
      EvaluationResults: [
        { EvaluationResultIdentifier: { EvaluationResultQualifier: { ResourceType: 'AWS::S3::Bucket', ResourceId: 'my-public-bucket' } }, ComplianceType: 'NON_COMPLIANT', Annotation: 'SSL not enforced', ConfigRuleInvokedTime: new Date() },
      ],
    });
    const resources = await ConfigService.getNonCompliantResources('s3-bucket-ssl-only');
    expect(resources[0].resourceId).toBe('my-public-bucket');
    expect(resources[0].compliance).toBe('NON_COMPLIANT');
  });
});
