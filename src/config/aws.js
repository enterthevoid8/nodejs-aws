'use strict';

const { S3Client }              = require('@aws-sdk/client-s3');
const { DynamoDBClient }        = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient }= require('@aws-sdk/lib-dynamodb');
const { SQSClient }             = require('@aws-sdk/client-sqs');
const { SNSClient }             = require('@aws-sdk/client-sns');
const { SESClient }             = require('@aws-sdk/client-ses');
const { SecretsManagerClient }  = require('@aws-sdk/client-secrets-manager');
const { SSMClient }             = require('@aws-sdk/client-ssm');
const { CloudWatchClient }      = require('@aws-sdk/client-cloudwatch');
const { CloudWatchLogsClient }  = require('@aws-sdk/client-cloudwatch-logs');
const { EventBridgeClient }     = require('@aws-sdk/client-eventbridge');
const { LambdaClient }          = require('@aws-sdk/client-lambda');
// 11-20
const { CognitoIdentityProviderClient } = require('@aws-sdk/client-cognito-identity-provider');
const { KMSClient }             = require('@aws-sdk/client-kms');
const { STSClient }             = require('@aws-sdk/client-sts');
const { SFNClient }             = require('@aws-sdk/client-sfn');
const { KinesisClient }         = require('@aws-sdk/client-kinesis');
const { FirehoseClient }        = require('@aws-sdk/client-firehose');
const { CloudFrontClient }      = require('@aws-sdk/client-cloudfront');
const { RekognitionClient }     = require('@aws-sdk/client-rekognition');
const { TextractClient }        = require('@aws-sdk/client-textract');
const { ComprehendClient }      = require('@aws-sdk/client-comprehend');
// 21-30
const { TranslateClient }       = require('@aws-sdk/client-translate');
const { BedrockRuntimeClient }  = require('@aws-sdk/client-bedrock-runtime');
const { PinpointClient }        = require('@aws-sdk/client-pinpoint');
const { CloudTrailClient }      = require('@aws-sdk/client-cloudtrail');
const { CostExplorerClient }    = require('@aws-sdk/client-cost-explorer');
const { ECRClient }             = require('@aws-sdk/client-ecr');
const { AppConfigClient }       = require('@aws-sdk/client-appconfig');
const { Route53Client }         = require('@aws-sdk/client-route-53');
const { WAFV2Client }           = require('@aws-sdk/client-wafv2');

const config = require('./env');

function buildConfig(extra = {}) {
  return {
    region: config.aws.region,
    ...(config.aws.accessKeyId && {
      credentials: { accessKeyId: config.aws.accessKeyId, secretAccessKey: config.aws.secretAccessKey },
    }),
    ...(config.aws.endpoint && { endpoint: config.aws.endpoint }),
    ...extra,
  };
}

// ── Original 10 ───────────────────────────────────────────────────────────────
const s3Client      = new S3Client(buildConfig({ forcePathStyle: !!config.aws.endpoint }));
const dynamoRaw     = new DynamoDBClient(buildConfig());
const dynamoDoc     = DynamoDBDocumentClient.from(dynamoRaw, {
  marshallOptions:   { removeUndefinedValues: true, convertEmptyValues: false },
  unmarshallOptions: { wrapNumbers: false },
});
const sqsClient     = new SQSClient(buildConfig());
const snsClient     = new SNSClient(buildConfig());
const sesClient     = new SESClient(buildConfig());
const secretsClient = new SecretsManagerClient(buildConfig());
const ssmClient     = new SSMClient(buildConfig());
const cwClient      = new CloudWatchClient(buildConfig());
const cwLogsClient  = new CloudWatchLogsClient(buildConfig());
const ebClient      = new EventBridgeClient(buildConfig());
const lambdaClient  = new LambdaClient(buildConfig());

// ── New 20 ────────────────────────────────────────────────────────────────────
const cognitoClient   = new CognitoIdentityProviderClient(buildConfig());
const kmsClient       = new KMSClient(buildConfig());
const stsClient       = new STSClient(buildConfig());
const sfnClient       = new SFNClient(buildConfig());
const kinesisClient   = new KinesisClient(buildConfig());
const firehoseClient  = new FirehoseClient(buildConfig());
const cfClient        = new CloudFrontClient(buildConfig());
const rekognitionClient = new RekognitionClient(buildConfig());
const textractClient  = new TextractClient(buildConfig());
const comprehendClient= new ComprehendClient(buildConfig());
const translateClient = new TranslateClient(buildConfig());
const bedrockClient   = new BedrockRuntimeClient(buildConfig());
const pinpointClient  = new PinpointClient(buildConfig());
const cloudtrailClient= new CloudTrailClient(buildConfig());
const costClient      = new CostExplorerClient(buildConfig({ region: 'us-east-1' })); // Cost Explorer is global
const ecrClient       = new ECRClient(buildConfig());
const appConfigClient = new AppConfigClient(buildConfig());
const route53Client   = new Route53Client(buildConfig({ region: 'us-east-1' })); // Route53 is global
const wafClient       = new WAFV2Client(buildConfig());

module.exports = {
  // Original 10
  s3Client, dynamoRaw, dynamoDoc, sqsClient, snsClient, sesClient,
  secretsClient, ssmClient, cwClient, cwLogsClient, ebClient, lambdaClient,
  // New 20
  cognitoClient, kmsClient, stsClient, sfnClient, kinesisClient, firehoseClient,
  cfClient, rekognitionClient, textractClient, comprehendClient, translateClient,
  bedrockClient, pinpointClient, cloudtrailClient, costClient, ecrClient,
  appConfigClient, route53Client, wafClient,
};

// ── New 20 (services 31-50) ───────────────────────────────────────────────────
const { EC2Client }            = require('@aws-sdk/client-ec2');
const { ECSClient }            = require('@aws-sdk/client-ecs');
const { RDSClient }            = require('@aws-sdk/client-rds');
const { ElastiCacheClient }    = require('@aws-sdk/client-elasticache');
const { IAMClient }            = require('@aws-sdk/client-iam');
const { ACMClient }            = require('@aws-sdk/client-acm');
const { PollyClient }          = require('@aws-sdk/client-polly');
const { TranscribeClient }     = require('@aws-sdk/client-transcribe');
const { LexRuntimeV2Client }   = require('@aws-sdk/client-lex-runtime-v2');
const { AthenaClient }         = require('@aws-sdk/client-athena');
const { GlueClient }           = require('@aws-sdk/client-glue');
const { APIGatewayClient }     = require('@aws-sdk/client-api-gateway');
const { GuardDutyClient }      = require('@aws-sdk/client-guardduty');
const { SecurityHubClient }    = require('@aws-sdk/client-securityhub');
const { Macie2Client }         = require('@aws-sdk/client-macie2');
const { ConfigServiceClient }  = require('@aws-sdk/client-config-service');
const { OrganizationsClient }  = require('@aws-sdk/client-organizations');
const { CodePipelineClient }   = require('@aws-sdk/client-codepipeline');
const { SESv2Client }          = require('@aws-sdk/client-sesv2');
const { BackupClient }         = require('@aws-sdk/client-backup');

const ec2Client         = new EC2Client(buildConfig());
const ecsClient         = new ECSClient(buildConfig());
const rdsClient         = new RDSClient(buildConfig());
const elastiCacheClient = new ElastiCacheClient(buildConfig());
const iamClient         = new IAMClient(buildConfig({ region: 'us-east-1' })); // IAM is global
const acmClient         = new ACMClient(buildConfig());
const pollyClient       = new PollyClient(buildConfig());
const transcribeClient  = new TranscribeClient(buildConfig());
const lexClient         = new LexRuntimeV2Client(buildConfig());
const athenaClient      = new AthenaClient(buildConfig());
const glueClient        = new GlueClient(buildConfig());
const apiGwClient       = new APIGatewayClient(buildConfig());
const guarddutyClient   = new GuardDutyClient(buildConfig());
const secHubClient      = new SecurityHubClient(buildConfig());
const macieClient       = new Macie2Client(buildConfig());
const configClient      = new ConfigServiceClient(buildConfig());
const orgsClient        = new OrganizationsClient(buildConfig({ region: 'us-east-1' })); // Orgs is global
const codepipelineClient= new CodePipelineClient(buildConfig());
const sesv2Client       = new SESv2Client(buildConfig());
const backupClient      = new BackupClient(buildConfig());

// Re-export everything
Object.assign(module.exports, {
  ec2Client, ecsClient, rdsClient, elastiCacheClient,
  iamClient, acmClient, pollyClient, transcribeClient, lexClient,
  athenaClient, glueClient, apiGwClient,
  guarddutyClient, secHubClient, macieClient, configClient,
  orgsClient, codepipelineClient, sesv2Client, backupClient,
});
