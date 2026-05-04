'use strict';

const router = require('express').Router();
const config = require('../config/env');
const { authenticate, authorize, validate } = require('../middleware');
const {
  CognitoCtrl, KMSCtrl, encryptSchema, decryptSchema, signSchema,
  STSCtrl, assumeRoleSchema,
  SFNCtrl, startExecSchema,
  KinesisCtrl, putEventSchema,
  AICtrl, textSchema, translateSchema, promptSchema, imageSchema,
  PinpointCtrl, smsSchema, otpSchema,
  InfraCtrl,
} = require('../controllers/extended');

const B = `/api/${config.app.version}`;

// ── Cognito ───────────────────────────────────────────────────────────────────
router.post(`${B}/cognito/signup`,                  CognitoCtrl.signUp);
router.post(`${B}/cognito/confirm`,                 CognitoCtrl.confirmSignUp);
router.post(`${B}/cognito/signin`,                  CognitoCtrl.signIn);
router.post(`${B}/cognito/forgot-password`,         CognitoCtrl.forgotPassword);
router.post(`${B}/cognito/confirm-forgot-password`, CognitoCtrl.confirmForgotPassword);
router.get(`${B}/cognito/users`,                    authenticate, authorize('admin'), CognitoCtrl.listUsers);
router.get(`${B}/cognito/users/:username`,          authenticate, authorize('admin'), CognitoCtrl.getUser);
router.post(`${B}/cognito/users/:username/disable`, authenticate, authorize('admin'), CognitoCtrl.disableUser);
router.get(`${B}/cognito/groups`,                   authenticate, CognitoCtrl.listGroups);

// ── KMS ───────────────────────────────────────────────────────────────────────
router.post(`${B}/kms/encrypt`,            authenticate, validate(encryptSchema), KMSCtrl.encrypt);
router.post(`${B}/kms/decrypt`,            authenticate, validate(decryptSchema), KMSCtrl.decrypt);
router.get(`${B}/kms/data-key`,            authenticate, KMSCtrl.generateDataKey);
router.post(`${B}/kms/sign`,               authenticate, validate(signSchema),    KMSCtrl.sign);
router.post(`${B}/kms/verify`,             authenticate, KMSCtrl.verify);
router.get(`${B}/kms/keys`,                authenticate, authorize('admin'),       KMSCtrl.listKeys);

// ── STS ───────────────────────────────────────────────────────────────────────
router.get(`${B}/sts/whoami`,              authenticate, STSCtrl.whoAmI);
router.post(`${B}/sts/assume-role`,        authenticate, authorize('admin'), validate(assumeRoleSchema), STSCtrl.assumeRole);
router.get(`${B}/sts/session-token`,       authenticate, STSCtrl.getSessionToken);

// ── Step Functions ────────────────────────────────────────────────────────────
router.post(`${B}/sfn/executions`,         authenticate, validate(startExecSchema), SFNCtrl.start);
router.get(`${B}/sfn/executions`,          authenticate, SFNCtrl.list);
router.get(`${B}/sfn/executions/:executionArn`, authenticate, SFNCtrl.describe);
router.get(`${B}/sfn/executions/:executionArn/history`, authenticate, SFNCtrl.history);
router.get(`${B}/sfn/state-machines`,      authenticate, SFNCtrl.listMachines);

// ── Kinesis ───────────────────────────────────────────────────────────────────
router.post(`${B}/kinesis/event`,          authenticate, validate(putEventSchema), KinesisCtrl.putEvent);
router.post(`${B}/kinesis/metric`,         authenticate, KinesisCtrl.putMetric);
router.get(`${B}/kinesis/streams/:streamName`, authenticate, KinesisCtrl.describeStream);
router.get(`${B}/kinesis/streams/:streamName/shards`, authenticate, KinesisCtrl.listShards);

// ── AI / ML ───────────────────────────────────────────────────────────────────
// Comprehend NLP
router.post(`${B}/ai/sentiment`,           authenticate, validate(textSchema), AICtrl.sentiment);
router.post(`${B}/ai/entities`,            authenticate, validate(textSchema), AICtrl.entities);
router.post(`${B}/ai/key-phrases`,         authenticate, validate(textSchema), AICtrl.keyPhrases);
router.post(`${B}/ai/detect-language`,     authenticate, AICtrl.detectLanguage);
router.post(`${B}/ai/nlp`,                 authenticate, validate(textSchema), AICtrl.fullNLP);
router.post(`${B}/ai/pii`,                 authenticate, validate(textSchema), AICtrl.detectPII);

// Translate
router.post(`${B}/ai/translate`,           authenticate, validate(translateSchema), AICtrl.translate);
router.post(`${B}/ai/translate-many`,      authenticate, AICtrl.translateMany);
router.get(`${B}/ai/languages`,            AICtrl.supportedLanguages);

// Rekognition
router.post(`${B}/ai/image/labels`,        authenticate, validate(imageSchema), AICtrl.detectLabels);
router.post(`${B}/ai/image/faces`,         authenticate, validate(imageSchema), AICtrl.detectFaces);
router.post(`${B}/ai/image/text`,          authenticate, validate(imageSchema), AICtrl.detectText);
router.post(`${B}/ai/image/moderate`,      authenticate, validate(imageSchema), AICtrl.moderateContent);
router.post(`${B}/ai/image/compare-faces`, authenticate, AICtrl.compareFaces);
router.post(`${B}/ai/image/celebrities`,   authenticate, validate(imageSchema), AICtrl.recognizeCelebs);

// Textract
router.post(`${B}/ai/document/text`,       authenticate, AICtrl.extractText);
router.post(`${B}/ai/document/analyze`,    authenticate, AICtrl.analyzeDoc);
router.post(`${B}/ai/document/expense`,    authenticate, AICtrl.analyzeExpense);
router.post(`${B}/ai/document/id`,         authenticate, AICtrl.analyzeID);

// Bedrock (Generative AI)
router.post(`${B}/ai/chat`,                authenticate, validate(promptSchema), AICtrl.chat);
router.post(`${B}/ai/embed`,               authenticate, AICtrl.embed);
router.post(`${B}/ai/image/generate`,      authenticate, AICtrl.generateImage);
router.post(`${B}/ai/rag`,                 authenticate, AICtrl.rag);

// ── Pinpoint (multi-channel messaging) ───────────────────────────────────────
router.post(`${B}/pinpoint/sms`,           authenticate, validate(smsSchema), PinpointCtrl.sendSMS);
router.post(`${B}/pinpoint/otp/send`,      authenticate, validate(otpSchema), PinpointCtrl.sendOTP);
router.post(`${B}/pinpoint/otp/verify`,    authenticate, PinpointCtrl.verifyOTP);
router.post(`${B}/pinpoint/events`,        authenticate, PinpointCtrl.trackEvent);

// ── CloudFront ────────────────────────────────────────────────────────────────
router.get(`${B}/cloudfront/distributions`, authenticate, authorize('admin'), InfraCtrl.cfDistributions);
router.post(`${B}/cloudfront/invalidate`,   authenticate, authorize('admin'), InfraCtrl.cfInvalidate);
router.get(`${B}/cloudfront/signed-url`,    authenticate, InfraCtrl.cfSignedUrl);

// ── CloudTrail (audit) ────────────────────────────────────────────────────────
router.get(`${B}/audit/events`,             authenticate, authorize('admin'), InfraCtrl.auditEvents);
router.get(`${B}/audit/users/:username`,    authenticate, authorize('admin'), InfraCtrl.userAudit);

// ── Cost Explorer ─────────────────────────────────────────────────────────────
router.get(`${B}/costs`,                    authenticate, authorize('admin'), InfraCtrl.costs);
router.get(`${B}/costs/forecast`,           authenticate, authorize('admin'), InfraCtrl.costForecast);
router.get(`${B}/costs/month-to-date`,      authenticate, authorize('admin'), InfraCtrl.monthToDate);
router.get(`${B}/costs/services`,           authenticate, authorize('admin'), InfraCtrl.serviceBreakdown);

// ── ECR ───────────────────────────────────────────────────────────────────────
router.get(`${B}/ecr/repositories`,         authenticate, authorize('admin'), InfraCtrl.ecrRepos);
router.get(`${B}/ecr/repositories/:repo/images`, authenticate, authorize('admin'), InfraCtrl.ecrImages);
router.get(`${B}/ecr/auth-token`,           authenticate, authorize('admin'), InfraCtrl.ecrAuthToken);

// ── AppConfig / Feature Flags ─────────────────────────────────────────────────
router.get(`${B}/config/flags`,             InfraCtrl.featureFlags);
router.get(`${B}/config/flags/:flag`,       InfraCtrl.flagEnabled);

// ── Route53 ───────────────────────────────────────────────────────────────────
router.get(`${B}/dns/zones`,                authenticate, authorize('admin'), InfraCtrl.dnsZones);
router.get(`${B}/dns/records`,              authenticate, authorize('admin'), InfraCtrl.dnsRecords);

// ── WAF ───────────────────────────────────────────────────────────────────────
router.get(`${B}/waf/acls`,                 authenticate, authorize('admin'), InfraCtrl.webAcls);
router.get(`${B}/waf/requests`,             authenticate, authorize('admin'), InfraCtrl.wafRequests);
router.get(`${B}/waf/ip-sets`,              authenticate, authorize('admin'), InfraCtrl.wafIPSets);

module.exports = router;
