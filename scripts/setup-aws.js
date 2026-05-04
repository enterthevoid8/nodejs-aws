'use strict';

/**
 * scripts/setup-aws.js
 * Creates all required AWS resources.
 * Works against LocalStack (set AWS_ENDPOINT_URL=http://localhost:4566)
 * or real AWS.
 */

require('dotenv').config();

const { CreateBucketCommand, PutBucketVersioningCommand, PutBucketEncryptionCommand }
  = require('@aws-sdk/client-s3');
const { CreateQueueCommand, SetQueueAttributesCommand, GetQueueUrlCommand }
  = require('@aws-sdk/client-sqs');
const { CreateTopicCommand, SubscribeCommand } = require('@aws-sdk/client-sns');
const { CreateTableCommand } = require('@aws-sdk/client-dynamodb');
const { s3Client, sqsClient, snsClient, dynamoRaw } = require('../src/config/aws');
const config = require('../src/config/env');

const log = (msg, data = '') => console.log(`  ${msg}`, data);

// ── S3 Buckets ────────────────────────────────────────────────────────────────
async function setupS3() {
  console.log('\n📦  S3 Buckets');
  for (const bucket of [config.s3.bucketUploads, config.s3.bucketReports]) {
    try {
      await s3Client.send(new CreateBucketCommand({ Bucket: bucket }));
      log(`✅  Created: ${bucket}`);
    } catch (e) {
      if (['BucketAlreadyExists', 'BucketAlreadyOwnedByYou'].includes(e.name)) {
        log(`ℹ️   Exists:  ${bucket}`);
      } else { throw e; }
    }
  }
}

// ── SQS Queues ────────────────────────────────────────────────────────────────
async function setupSQS() {
  console.log('\n📬  SQS Queues');

  // DLQ first
  const { QueueUrl: dlqUrl } = await sqsClient.send(new CreateQueueCommand({
    QueueName: 'app-jobs-dlq',
    Attributes: { MessageRetentionPeriod: '1209600' }, // 14 days
  }));
  log(`✅  DLQ: ${dlqUrl}`);

  // Main job queue with DLQ
  const { QueueUrl } = await sqsClient.send(new CreateQueueCommand({
    QueueName: 'app-jobs',
    Attributes: {
      VisibilityTimeout:       '30',
      MessageRetentionPeriod:  '86400',
      RedrivePolicy: JSON.stringify({ deadLetterTargetArn: dlqUrl.replace('/queue/', ':'), maxReceiveCount: '3' }),
    },
  }));
  log(`✅  Jobs queue: ${QueueUrl}`);

  await sqsClient.send(new CreateQueueCommand({ QueueName: 'app-notifications' }));
  log(`✅  Notifications queue created`);
}

// ── SNS Topics ────────────────────────────────────────────────────────────────
async function setupSNS() {
  console.log('\n📢  SNS Topics');
  for (const name of ['app-alerts', 'app-notifications']) {
    const { TopicArn } = await snsClient.send(new CreateTopicCommand({ Name: name }));
    log(`✅  Topic: ${TopicArn}`);
  }
}

// ── DynamoDB Tables ───────────────────────────────────────────────────────────
async function setupDynamoDB() {
  console.log('\n🗄️   DynamoDB Tables');

  const tables = [
    {
      TableName:    config.dynamo.tables.users,
      BillingMode:  'PAY_PER_REQUEST',
      KeySchema:    [{ AttributeName: 'id', KeyType: 'HASH' }],
      AttributeDefinitions: [
        { AttributeName: 'id',    AttributeType: 'S' },
        { AttributeName: 'email', AttributeType: 'S' },
      ],
      GlobalSecondaryIndexes: [{
        IndexName:  'email-index',
        KeySchema:  [{ AttributeName: 'email', KeyType: 'HASH' }],
        Projection: { ProjectionType: 'ALL' },
      }],
    },
    {
      TableName:    config.dynamo.tables.sessions,
      BillingMode:  'PAY_PER_REQUEST',
      KeySchema:    [{ AttributeName: 'token', KeyType: 'HASH' }],
      AttributeDefinitions: [{ AttributeName: 'token', AttributeType: 'S' }],
    },
    {
      TableName:    config.dynamo.tables.events,
      BillingMode:  'PAY_PER_REQUEST',
      KeySchema:    [
        { AttributeName: 'pk',   KeyType: 'HASH'  },
        { AttributeName: 'sk',   KeyType: 'RANGE' },
      ],
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'sk', AttributeType: 'S' },
      ],
    },
  ];

  for (const schema of tables) {
    try {
      await dynamoRaw.send(new CreateTableCommand(schema));
      log(`✅  Created: ${schema.TableName}`);
    } catch (e) {
      if (e.name === 'ResourceInUseException') log(`ℹ️   Exists:  ${schema.TableName}`);
      else throw e;
    }
  }
}

async function main() {
  console.log('🔧  AWS Infrastructure Setup');
  console.log(`   Region:   ${config.aws.region}`);
  console.log(`   Endpoint: ${config.aws.endpoint || 'AWS default'}`);

  await setupS3();
  await setupSQS();
  await setupSNS();
  await setupDynamoDB();

  console.log('\n✅  All resources ready.\n');
}

main().catch((err) => { console.error('Setup failed:', err.message); process.exit(1); });
