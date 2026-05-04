'use strict';

// ── Test env vars ─────────────────────────────────────────────────────────────
const envVars = {
  NODE_ENV:'test', PORT:'4004', AWS_REGION:'ap-south-1',
  AWS_ACCESS_KEY_ID:'test', AWS_SECRET_ACCESS_KEY:'test',
  JWT_SECRET:'test-jwt-secret-at-least-32-chars-here!',
  S3_BUCKET_UPLOADS:'test-uploads', S3_BUCKET_REPORTS:'test-reports',
  DYNAMO_TABLE_USERS:'users', DYNAMO_TABLE_SESSIONS:'sessions', DYNAMO_TABLE_EVENTS:'events',
  SQS_QUEUE_JOBS:'https://sqs.ap-south-1.amazonaws.com/123/app-jobs',
  SQS_QUEUE_DLQ:'https://sqs.ap-south-1.amazonaws.com/123/app-dlq',
  SQS_QUEUE_NOTIFICATIONS:'https://sqs.ap-south-1.amazonaws.com/123/app-notifs',
  SNS_TOPIC_ALERTS:'arn:aws:sns:ap-south-1:123:app-alerts',
  SNS_TOPIC_NOTIFICATIONS:'arn:aws:sns:ap-south-1:123:app-notifications',
  EVENTBRIDGE_BUS:'test-bus',
  LAMBDA_FUNCTION_PROCESSOR:'test-processor',
  LAMBDA_FUNCTION_REPORT:'test-report',
  SECRET_JWT:'test/app/jwt', SSM_PATH:'/test/app',
  CW_NAMESPACE:'Test/API', CW_LOG_GROUP:'/test/api', CW_LOG_STREAM:'test-stream',
  COGNITO_USER_POOL_ID:'ap-south-1_testPool', COGNITO_CLIENT_ID:'test-client-id',
  KMS_KEY_ID:'test-kms-key', KMS_SIGNING_KEY_ID:'test-signing-key',
  SFN_ORDER_WORKFLOW_ARN:'arn:aws:states:ap-south-1:123:stateMachine:order',
  SFN_ONBOARD_WORKFLOW_ARN:'arn:aws:states:ap-south-1:123:stateMachine:onboard',
  KINESIS_STREAM_EVENTS:'app-events', KINESIS_STREAM_METRICS:'app-metrics',
  FIREHOSE_DELIVERY_STREAM:'app-delivery',
  CLOUDFRONT_DISTRIBUTION_ID:'TESTDISTRIB123', CLOUDFRONT_DOMAIN:'test.cloudfront.net',
  PINPOINT_APP_ID:'test-pinpoint-app',
  BEDROCK_DEFAULT_MODEL:'anthropic.claude-3-haiku-20240307-v1:0',
  APPCONFIG_APP_ID:'test-app', APPCONFIG_ENV_ID:'test-env', APPCONFIG_PROFILE_ID:'test-profile',
  ROUTE53_HOSTED_ZONE_ID:'Z1234567890', LOG_LEVEL:'silent',
};
Object.assign(process.env, envVars);

jest.mock('../src/utils/logger', () => ({
  info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), http: jest.fn(),
}));

const mockSend = jest.fn();
const client   = () => ({ send: mockSend });

jest.mock('../src/config/aws', () => ({
  // Original 10
  s3Client: client(), dynamoDoc: client(), dynamoRaw: client(),
  sqsClient: client(), snsClient: client(), sesClient: client(),
  secretsClient: client(), ssmClient: client(), cwClient: client(),
  cwLogsClient: client(), ebClient: client(), lambdaClient: client(),
  // New 20 (batch 1)
  cognitoClient: client(), kmsClient: client(), stsClient: client(),
  sfnClient: client(), kinesisClient: client(), firehoseClient: client(),
  cfClient: client(), rekognitionClient: client(), textractClient: client(),
  comprehendClient: client(), translateClient: client(), bedrockClient: client(),
  pinpointClient: client(), cloudtrailClient: client(), costClient: client(),
  ecrClient: client(), appConfigClient: client(), route53Client: client(),
  wafClient: client(),
  // New 20 (batch 2)
  ec2Client: client(), ecsClient: client(), rdsClient: client(),
  elastiCacheClient: client(), iamClient: client(), acmClient: client(),
  pollyClient: client(), transcribeClient: client(), lexClient: client(),
  athenaClient: client(), glueClient: client(), apiGwClient: client(),
  guarddutyClient: client(), secHubClient: client(), macieClient: client(),
  configClient: client(), orgsClient: client(), codepipelineClient: client(),
  sesv2Client: client(), backupClient: client(),
}));

jest.mock('aws-xray-sdk-core', () => ({
  express: { openSegment: jest.fn(() => (_r, _s, n) => n()), closeSegment: jest.fn(() => (_r, _s, n) => n()) },
  resolveSegment: jest.fn(() => null),
}), { virtual: true });

const jwt = require('jsonwebtoken');
const makeToken = (role = 'user') =>
  jwt.sign({ id: 'user-test-1', email: 'test@test.com', role }, process.env.JWT_SECRET);

module.exports = { mockSend, makeToken };
