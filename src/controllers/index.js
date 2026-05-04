'use strict';

const Joi      = require('joi');
const { v4: uuidv4 } = require('uuid');
const S3Service   = require('../services/s3.service');
const SQSService  = require('../services/sqs.service');
const SNSService  = require('../services/sns.service');
const SESService  = require('../services/ses.service');
const DynamoService = require('../services/dynamodb.service');
const EventBridgeService = require('../services/eventbridge.service');
const LambdaService      = require('../services/lambda.service');
const SecretsService     = require('../services/secrets.service');
const SSMService         = require('../services/ssm.service');
const { MetricsService } = require('../services/cloudwatch.service');
const { ApiError, asyncHandler, success, paginated } = require('../utils/helpers');
const config    = require('../config/env');

// ─────────────────────────────────────────────────────────────────────────────
//  S3 Controller
// ─────────────────────────────────────────────────────────────────────────────
const presignSchema = Joi.object({
  filename:    Joi.string().required(),
  contentType: Joi.string().required(),
  bucket:      Joi.string(),
});

const S3Ctrl = {
  // GET /s3/presign — get a presigned upload URL for client-side direct upload
  presignUpload: asyncHandler(async (req, res) => {
    const { filename, contentType, bucket } = req.body;
    const key    = S3Service.buildKey({ filename, userId: req.user.id });
    const result = await S3Service.getPresignedPutUrl({ bucket, key, contentType });
    success(res, result);
  }),

  // GET /s3/presign/:key — get presigned download URL
  presignDownload: asyncHandler(async (req, res) => {
    const url = await S3Service.getPresignedGetUrl({ key: req.params.key });
    success(res, { url, key: req.params.key });
  }),

  // POST /s3/upload — server-side file upload
  upload: asyncHandler(async (req, res) => {
    if (!req.body || !req.file) throw ApiError.badRequest('No file provided.');
    const { key } = await S3Service.upload({
      key:         S3Service.buildKey({ filename: req.file.originalname, userId: req.user.id }),
      body:        req.file.buffer,
      contentType: req.file.mimetype,
    });
    await EventBridgeService.fileUploaded({ key, userId: req.user.id, size: req.file.size });
    success(res, { key }, 201);
  }),

  // GET /s3/list — list objects
  list: asyncHandler(async (req, res) => {
    const result = await S3Service.list({ prefix: req.query.prefix || '', maxKeys: parseInt(req.query.limit, 10) || 50 });
    success(res, result);
  }),

  // DELETE /s3/:key — delete object
  delete: asyncHandler(async (req, res) => {
    await S3Service.delete({ key: req.params.key });
    res.status(204).send();
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Messaging Controller (SQS + SNS + EventBridge)
// ─────────────────────────────────────────────────────────────────────────────
const messageSchema = Joi.object({
  type:    Joi.string().required(),
  payload: Joi.object().required(),
  delay:   Joi.number().integer().min(0).max(900).default(0),
});

const MessagingCtrl = {
  // POST /messaging/queue — send message to SQS
  sendToQueue: asyncHandler(async (req, res) => {
    const { type, payload, delay } = req.body;
    const messageId = await SQSService.send({
      queueUrl:     config.sqs.queueJobs,
      body:         { type, payload, userId: req.user.id, timestamp: new Date().toISOString() },
      delaySeconds: delay,
      attributes:   { messageType: type, userId: req.user.id },
    });
    success(res, { messageId, queueType: 'jobs' }, 202);
  }),

  // POST /messaging/notify — publish to SNS topic (fan-out)
  publish: asyncHandler(async (req, res) => {
    const { type, payload } = req.body;
    const messageId = await SNSService.publishEvent({
      topicArn:   config.sns.topicNotifications,
      eventType:  type,
      source:     'api',
      payload:    { ...payload, userId: req.user.id },
    });
    success(res, { messageId }, 202);
  }),

  // POST /messaging/event — put domain event to EventBridge
  putEvent: asyncHandler(async (req, res) => {
    const { source, detailType, detail } = req.body;
    const eventId = await EventBridgeService.publish({ source, detailType, detail: { ...detail, userId: req.user.id } });
    success(res, { eventId }, 202);
  }),

  // GET /messaging/queue/stats — SQS queue depth
  queueStats: asyncHandler(async (req, res) => {
    const [jobs, dlq] = await Promise.all([
      SQSService.getAttributes(config.sqs.queueJobs),
      config.sqs.queueDLQ ? SQSService.getAttributes(config.sqs.queueDLQ) : Promise.resolve(null),
    ]);
    MetricsService.queueDepth('jobs', jobs.approximateMessages);
    success(res, { jobs, dlq });
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  DynamoDB Controller (User entity)
// ─────────────────────────────────────────────────────────────────────────────
const userCreateSchema = Joi.object({
  name:  Joi.string().min(2).max(100).required(),
  email: Joi.string().email().lowercase().required(),
  role:  Joi.string().valid('user', 'admin').default('user'),
});

const userUpdateSchema = Joi.object({
  name:  Joi.string().min(2).max(100),
  email: Joi.string().email().lowercase(),
}).min(1);

const TABLE = config.dynamo.tables.users;

const DynamoCtrl = {
  // GET /users
  list: asyncHandler(async (req, res) => {
    const limit  = Math.min(50, parseInt(req.query.limit, 10) || 20);
    const cursor = DynamoService.decodeCursor(req.query.cursor);
    const { items, lastKey } = await DynamoService.scan({ table: TABLE, limit, cursor });
    success(res, {
      users: items,
      nextCursor: DynamoService.encodeCursor(lastKey),
      hasMore: !!lastKey,
    });
  }),

  // GET /users/:id
  getOne: asyncHandler(async (req, res) => {
    const user = await DynamoService.get({ table: TABLE, key: { id: req.params.id } });
    if (!user) throw ApiError.notFound('User not found.');
    const { password: _, ...safe } = user;
    success(res, safe);
  }),

  // POST /users
  create: asyncHandler(async (req, res) => {
    const now  = new Date().toISOString();
    const user = {
      id:        uuidv4(),
      ...req.body,
      createdAt: now,
      updatedAt: now,
    };
    await DynamoService.create({ table: TABLE, item: user });
    await EventBridgeService.userCreated({ id: user.id, email: user.email, role: user.role });
    // Queue welcome email
    await SQSService.send({ queueUrl: config.sqs.queueJobs, body: { type: 'send_welcome_email', payload: { userId: user.id, email: user.email, name: user.name } } }).catch(() => {});
    success(res, user, 201);
  }),

  // PATCH /users/:id
  update: asyncHandler(async (req, res) => {
    const updated = await DynamoService.update({ table: TABLE, key: { id: req.params.id }, fields: req.body });
    if (!updated) throw ApiError.notFound('User not found.');
    await EventBridgeService.userUpdated({ id: req.params.id, ...req.body });
    success(res, updated);
  }),

  // DELETE /users/:id
  delete: asyncHandler(async (req, res) => {
    await DynamoService.delete({ table: TABLE, key: { id: req.params.id } });
    res.status(204).send();
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Lambda Controller
// ─────────────────────────────────────────────────────────────────────────────
const LambdaCtrl = {
  // POST /lambda/process — invoke data processor
  process: asyncHandler(async (req, res) => {
    const result = await LambdaService.processData(req.body);
    success(res, result);
  }),

  // POST /lambda/report — async report generation
  generateReport: asyncHandler(async (req, res) => {
    const jobId = await LambdaService.generateReport({ ...req.body, requestedBy: req.user.id });
    success(res, { jobId, status: 'queued' }, 202);
  }),

  // GET /lambda/functions — list deployed functions
  list: asyncHandler(async (req, res) => {
    const functions = await LambdaService.listFunctions();
    success(res, functions);
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Admin / observability controller
// ─────────────────────────────────────────────────────────────────────────────
const AdminCtrl = {
  health: asyncHandler(async (_req, res) => {
    res.json({
      status:    'ok',
      region:    config.aws.region,
      env:       config.app.env,
      uptime:    process.uptime(),
      memory:    process.memoryUsage(),
      timestamp: new Date().toISOString(),
    });
  }),

  // GET /admin/metrics — CloudWatch metric stats
  metrics: asyncHandler(async (req, res) => {
    const { metricName = 'RequestCount', period = '300' } = req.query;
    const { MetricsService: CW } = require('../services/cloudwatch.service');
    const stats = await require('../services/cloudwatch.service').MetricsService.getStats({
      metricName,
      period: parseInt(period, 10),
    });
    success(res, stats);
  }),

  // GET /admin/secrets — list (not values)
  secrets: asyncHandler(async (req, res) => {
    const list = await SecretsService.list(req.query.prefix);
    success(res, list);
  }),

  // GET /admin/config — SSM params
  config: asyncHandler(async (req, res) => {
    const params = await SSMService.getByPath(req.query.path || config.ssm.path);
    // Redact values in response
    const redacted = Object.fromEntries(Object.keys(params).map((k) => [k, '***']));
    success(res, { path: req.query.path || config.ssm.path, parameters: redacted, count: Object.keys(params).length });
  }),

  // GET /admin/eb-rules — EventBridge rules
  ebRules: asyncHandler(async (req, res) => {
    const rules = await EventBridgeService.listRules();
    success(res, rules);
  }),
};

module.exports = {
  S3Ctrl, presignSchema,
  MessagingCtrl, messageSchema,
  DynamoCtrl, userCreateSchema, userUpdateSchema,
  LambdaCtrl,
  AdminCtrl,
};
