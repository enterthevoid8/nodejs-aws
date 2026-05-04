'use strict';

const router = require('express').Router();
const config = require('../config/env');
const { authenticate, authorize, validate } = require('../middleware');
const {
  S3Ctrl, presignSchema,
  MessagingCtrl, messageSchema,
  DynamoCtrl, userCreateSchema, userUpdateSchema,
  LambdaCtrl,
  AdminCtrl,
} = require('../controllers');

const B = `/api/${config.app.version}`;

// ── S3 ────────────────────────────────────────────────────────────────────────
router.post(`${B}/s3/presign`,          authenticate, validate(presignSchema), S3Ctrl.presignUpload);
router.get(`${B}/s3/presign/:key`,      authenticate, S3Ctrl.presignDownload);
router.get(`${B}/s3/list`,              authenticate, S3Ctrl.list);
router.delete(`${B}/s3/:key`,           authenticate, S3Ctrl.delete);

// ── Messaging (SQS + SNS + EventBridge) ──────────────────────────────────────
router.post(`${B}/messaging/queue`,     authenticate, validate(messageSchema), MessagingCtrl.sendToQueue);
router.post(`${B}/messaging/notify`,    authenticate, validate(messageSchema), MessagingCtrl.publish);
router.post(`${B}/messaging/event`,     authenticate, MessagingCtrl.putEvent);
router.get(`${B}/messaging/queue/stats`, authenticate, MessagingCtrl.queueStats);

// ── DynamoDB users ────────────────────────────────────────────────────────────
router.get(`${B}/users`,                authenticate, DynamoCtrl.list);
router.get(`${B}/users/:id`,            authenticate, DynamoCtrl.getOne);
router.post(`${B}/users`,               authenticate, validate(userCreateSchema), DynamoCtrl.create);
router.patch(`${B}/users/:id`,          authenticate, validate(userUpdateSchema), DynamoCtrl.update);
router.delete(`${B}/users/:id`,         authenticate, authorize('admin'), DynamoCtrl.delete);

// ── Lambda ────────────────────────────────────────────────────────────────────
router.post(`${B}/lambda/process`,      authenticate, LambdaCtrl.process);
router.post(`${B}/lambda/report`,       authenticate, LambdaCtrl.generateReport);
router.get(`${B}/lambda/functions`,     authenticate, authorize('admin'), LambdaCtrl.list);

// ── Admin (admin-only) ────────────────────────────────────────────────────────
router.get(`${B}/admin/metrics`,        authenticate, authorize('admin'), AdminCtrl.metrics);
router.get(`${B}/admin/secrets`,        authenticate, authorize('admin'), AdminCtrl.secrets);
router.get(`${B}/admin/config`,         authenticate, authorize('admin'), AdminCtrl.config);
router.get(`${B}/admin/eb-rules`,       authenticate, authorize('admin'), AdminCtrl.ebRules);

// ── Extended AWS routes (20 new services) ────────────────────────────────────
router.use(require('./extended'));

// ── Health ────────────────────────────────────────────────────────────────────
router.get('/health', AdminCtrl.health);

// ── 404 ───────────────────────────────────────────────────────────────────────
router.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found.' }));

module.exports = router;
