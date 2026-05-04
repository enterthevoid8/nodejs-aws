'use strict';

require('dotenv').config();

const required = ['AWS_REGION', 'JWT_SECRET'];
const missing  = required.filter((k) => !process.env[k]);
if (missing.length) throw new Error(`Missing env vars: ${missing.join(', ')}`);

module.exports = {
  app: {
    env:     process.env.NODE_ENV   || 'development',
    port:    parseInt(process.env.PORT, 10) || 3000,
    version: process.env.API_VERSION || 'v1',
    isDev:   process.env.NODE_ENV !== 'production',
    isProd:  process.env.NODE_ENV === 'production',
    isTest:  process.env.NODE_ENV === 'test',
  },

  aws: {
    region:          process.env.AWS_REGION,
    accessKeyId:     process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    endpoint:        process.env.AWS_ENDPOINT_URL || null, // LocalStack
  },

  s3: {
    bucketUploads:   process.env.S3_BUCKET_UPLOADS   || 'app-uploads',
    bucketReports:   process.env.S3_BUCKET_REPORTS   || 'app-reports',
    presignedExpiry: parseInt(process.env.S3_PRESIGNED_URL_EXPIRES, 10) || 3600,
  },

  dynamo: {
    tables: {
      users:    process.env.DYNAMO_TABLE_USERS    || 'users',
      sessions: process.env.DYNAMO_TABLE_SESSIONS || 'sessions',
      events:   process.env.DYNAMO_TABLE_EVENTS   || 'events',
    },
  },

  sqs: {
    queueJobs:          process.env.SQS_QUEUE_JOBS,
    queueDLQ:           process.env.SQS_QUEUE_DLQ,
    queueNotifications: process.env.SQS_QUEUE_NOTIFICATIONS,
    visibilityTimeout:  parseInt(process.env.SQS_VISIBILITY_TIMEOUT, 10) || 30,
    maxMessages:        parseInt(process.env.SQS_MAX_MESSAGES, 10) || 10,
    waitTimeSeconds:    parseInt(process.env.SQS_WAIT_TIME_SECONDS, 10) || 20,
  },

  sns: {
    topicAlerts:        process.env.SNS_TOPIC_ALERTS,
    topicNotifications: process.env.SNS_TOPIC_NOTIFICATIONS,
  },

  ses: {
    fromEmail:        process.env.SES_FROM_EMAIL     || 'noreply@example.com',
    fromName:         process.env.SES_FROM_NAME      || 'App',
    replyTo:          process.env.SES_REPLY_TO,
    templates: {
      welcome:  process.env.SES_TEMPLATE_WELCOME || 'WelcomeTemplate',
      reset:    process.env.SES_TEMPLATE_RESET   || 'PasswordResetTemplate',
    },
  },

  secrets: {
    dbCredentials: process.env.SECRET_DB_CREDENTIALS || 'dev/app/db',
    jwt:           process.env.SECRET_JWT             || 'dev/app/jwt',
    apiKeys:       process.env.SECRET_API_KEYS        || 'dev/app/apikeys',
  },

  ssm: {
    path: process.env.SSM_PATH || '/myapp/dev',
  },

  cloudwatch: {
    namespace:  process.env.CW_NAMESPACE  || 'MyApp/API',
    logGroup:   process.env.CW_LOG_GROUP  || '/myapp/api',
    logStream:  process.env.CW_LOG_STREAM || 'api-server',
  },

  eventbridge: {
    bus: process.env.EVENTBRIDGE_BUS || 'default',
  },

  lambda: {
    fnProcessor: process.env.LAMBDA_FUNCTION_PROCESSOR || 'data-processor',
    fnReport:    process.env.LAMBDA_FUNCTION_REPORT    || 'report-generator',
  },

  jwt: {
    secret:    process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN || '15m',
  },
};

// ─── ADDITIONS (appended) ────────────────────────────────────────────────────
module.exports.cognito = {
  userPoolId:   process.env.COGNITO_USER_POOL_ID,
  clientId:     process.env.COGNITO_CLIENT_ID,
  clientSecret: process.env.COGNITO_CLIENT_SECRET,
};

module.exports.kms = {
  keyId:        process.env.KMS_KEY_ID,
  signingKeyId: process.env.KMS_SIGNING_KEY_ID,
};

module.exports.sfn = {
  orderWorkflow:  process.env.SFN_ORDER_WORKFLOW_ARN,
  onboardWorkflow: process.env.SFN_ONBOARD_WORKFLOW_ARN,
};

module.exports.kinesis = {
  streamEvents:   process.env.KINESIS_STREAM_EVENTS  || 'app-events',
  streamMetrics:  process.env.KINESIS_STREAM_METRICS || 'app-metrics',
};

module.exports.firehose = {
  deliveryStream: process.env.FIREHOSE_DELIVERY_STREAM || 'app-delivery',
};

module.exports.cloudfront = {
  distributionId: process.env.CLOUDFRONT_DISTRIBUTION_ID,
  domain:         process.env.CLOUDFRONT_DOMAIN,
  keyPairId:      process.env.CLOUDFRONT_KEY_PAIR_ID,
  privateKey:     process.env.CLOUDFRONT_PRIVATE_KEY,
};

module.exports.pinpoint = {
  appId:  process.env.PINPOINT_APP_ID,
};

module.exports.ecr = {
  registry: process.env.ECR_REGISTRY,
};

module.exports.appconfig = {
  appId:    process.env.APPCONFIG_APP_ID,
  envId:    process.env.APPCONFIG_ENV_ID,
  profileId: process.env.APPCONFIG_PROFILE_ID,
};

module.exports.route53 = {
  hostedZoneId: process.env.ROUTE53_HOSTED_ZONE_ID,
  domain:       process.env.ROUTE53_DOMAIN,
};

module.exports.waf = {
  webAclArn: process.env.WAF_WEB_ACL_ARN,
};

module.exports.bedrock = {
  defaultModel: process.env.BEDROCK_DEFAULT_MODEL || 'anthropic.claude-3-haiku-20240307-v1:0',
};
