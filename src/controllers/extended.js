'use strict';

const Joi = require('joi');
const { asyncHandler, success } = require('../utils/helpers');
const { ApiError } = require('../utils/helpers');

const CognitoService       = require('../services/cognito.service');
const KMSService           = require('../services/kms.service');
const STSService           = require('../services/sts.service');
const StepFunctionsService = require('../services/stepfunctions.service');
const KinesisService       = require('../services/kinesis.service');
const FirehoseService      = require('../services/firehose.service');
const CloudFrontService    = require('../services/cloudfront.service');
const RekognitionService   = require('../services/rekognition.service');
const TextractService      = require('../services/textract.service');
const ComprehendService    = require('../services/comprehend.service');
const TranslateService     = require('../services/translate.service');
const BedrockService       = require('../services/bedrock.service');
const PinpointService      = require('../services/pinpoint.service');
const {
  CloudTrailService, CostExplorerService, ECRService,
  AppConfigService, Route53Service, WAFService,
} = require('../services/infra.service');

// ─────────────────────────────────────────────────────────────────────────────
//  Cognito Controller
// ─────────────────────────────────────────────────────────────────────────────
const CognitoCtrl = {
  signUp: asyncHandler(async (req, res) => {
    const result = await CognitoService.signUp(req.body);
    success(res, result, 201);
  }),
  confirmSignUp: asyncHandler(async (req, res) => {
    await CognitoService.confirmSignUp(req.body);
    success(res, { message: 'Account confirmed.' });
  }),
  signIn: asyncHandler(async (req, res) => {
    const result = await CognitoService.signIn(req.body);
    success(res, result);
  }),
  forgotPassword: asyncHandler(async (req, res) => {
    await CognitoService.forgotPassword(req.body.username);
    success(res, { message: 'Reset code sent.' });
  }),
  confirmForgotPassword: asyncHandler(async (req, res) => {
    await CognitoService.confirmForgotPassword(req.body);
    success(res, { message: 'Password reset complete.' });
  }),
  listUsers: asyncHandler(async (req, res) => {
    const users = await CognitoService.listUsers({ filter: req.query.filter });
    success(res, users);
  }),
  getUser: asyncHandler(async (req, res) => {
    const user = await CognitoService.adminGetUser(req.params.username);
    success(res, user);
  }),
  disableUser: asyncHandler(async (req, res) => {
    await CognitoService.adminDisableUser(req.params.username);
    success(res, { message: 'User disabled.' });
  }),
  listGroups: asyncHandler(async (req, res) => {
    const groups = await CognitoService.listGroups();
    success(res, groups);
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  KMS Controller
// ─────────────────────────────────────────────────────────────────────────────
const encryptSchema = Joi.object({ plaintext: Joi.string().required(), keyId: Joi.string() });
const decryptSchema = Joi.object({ ciphertext: Joi.string().required() });
const signSchema    = Joi.object({ message: Joi.string().required(), keyId: Joi.string() });

const KMSCtrl = {
  encrypt: asyncHandler(async (req, res) => {
    const ciphertext = await KMSService.encrypt(req.body.plaintext, req.body.keyId);
    success(res, { ciphertext });
  }),
  decrypt: asyncHandler(async (req, res) => {
    const plaintext = await KMSService.decrypt(req.body.ciphertext);
    success(res, { plaintext });
  }),
  generateDataKey: asyncHandler(async (req, res) => {
    const { encryptedKey } = await KMSService.generateDataKey(req.query.keyId);
    success(res, { encryptedKey, note: 'plaintextKey not returned for security — use client-side for encryption.' });
  }),
  sign: asyncHandler(async (req, res) => {
    const signature = await KMSService.sign(req.body);
    success(res, { signature });
  }),
  verify: asyncHandler(async (req, res) => {
    const valid = await KMSService.verify(req.body);
    success(res, { valid });
  }),
  listKeys: asyncHandler(async (req, res) => {
    success(res, await KMSService.listKeys());
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  STS Controller
// ─────────────────────────────────────────────────────────────────────────────
const assumeRoleSchema = Joi.object({
  roleArn:     Joi.string().required(),
  sessionName: Joi.string().required(),
  durationSeconds: Joi.number().integer().min(900).max(43200).default(3600),
  externalId:  Joi.string(),
});

const STSCtrl = {
  whoAmI: asyncHandler(async (req, res) => {
    success(res, await STSService.getCallerIdentity());
  }),
  assumeRole: asyncHandler(async (req, res) => {
    const creds = await STSService.assumeRole(req.body);
    success(res, creds);
  }),
  getSessionToken: asyncHandler(async (req, res) => {
    const creds = await STSService.getSessionToken({ durationSeconds: parseInt(req.query.duration, 10) || 900 });
    success(res, creds);
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Step Functions Controller
// ─────────────────────────────────────────────────────────────────────────────
const startExecSchema = Joi.object({
  stateMachineArn: Joi.string().required(),
  input:           Joi.object().required(),
  name:            Joi.string(),
});

const SFNCtrl = {
  start: asyncHandler(async (req, res) => {
    const result = await StepFunctionsService.startExecution(req.body);
    success(res, result, 202);
  }),
  describe: asyncHandler(async (req, res) => {
    const exec = await StepFunctionsService.describeExecution(req.params.executionArn);
    success(res, exec);
  }),
  list: asyncHandler(async (req, res) => {
    const execs = await StepFunctionsService.listExecutions({
      stateMachineArn: req.query.stateMachineArn,
      statusFilter:    req.query.status,
    });
    success(res, execs);
  }),
  history: asyncHandler(async (req, res) => {
    const events = await StepFunctionsService.getHistory(req.params.executionArn);
    success(res, events);
  }),
  listMachines: asyncHandler(async (req, res) => {
    success(res, await StepFunctionsService.listStateMachines());
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Kinesis Controller
// ─────────────────────────────────────────────────────────────────────────────
const putEventSchema = Joi.object({
  type:         Joi.string().required(),
  source:       Joi.string().required(),
  payload:      Joi.object().required(),
  partitionKey: Joi.string(),
});

const KinesisCtrl = {
  putEvent: asyncHandler(async (req, res) => {
    const result = await KinesisService.putEvent(req.body);
    success(res, result, 202);
  }),
  putMetric: asyncHandler(async (req, res) => {
    const result = await KinesisService.putMetric(req.body);
    success(res, result, 202);
  }),
  describeStream: asyncHandler(async (req, res) => {
    const info = await KinesisService.describeStream(req.params.streamName);
    success(res, info);
  }),
  listShards: asyncHandler(async (req, res) => {
    const shards = await KinesisService.listShards(req.params.streamName);
    success(res, shards);
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  AI/ML Controllers
// ─────────────────────────────────────────────────────────────────────────────
const textSchema     = Joi.object({ text: Joi.string().min(1).max(50000).required(), language: Joi.string().default('en') });
const translateSchema= Joi.object({ text: Joi.string().required(), targetLanguage: Joi.string().required(), sourceLanguage: Joi.string().default('auto') });
const promptSchema   = Joi.object({ prompt: Joi.string().min(1).max(10000).required(), model: Joi.string(), maxTokens: Joi.number().integer().min(1).max(4096).default(512), system: Joi.string() });
const imageSchema    = Joi.object({ s3Key: Joi.string(), bucket: Joi.string(), base64: Joi.string() });

const AICtrl = {
  // Comprehend
  sentiment: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.detectSentiment(req.body.text, req.body.language));
  }),
  entities: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.detectEntities(req.body.text, req.body.language));
  }),
  keyPhrases: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.detectKeyPhrases(req.body.text, req.body.language));
  }),
  detectLanguage: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.detectLanguage(req.body.text));
  }),
  fullNLP: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.fullAnalysis(req.body.text, req.body.language));
  }),
  detectPII: asyncHandler(async (req, res) => {
    success(res, await ComprehendService.detectPII(req.body.text, req.body.language));
  }),

  // Translate
  translate: asyncHandler(async (req, res) => {
    success(res, await TranslateService.translateText(req.body));
  }),
  translateMany: asyncHandler(async (req, res) => {
    const { text, targetLanguages, sourceLanguage } = req.body;
    success(res, await TranslateService.translateToMany({ text, targetLanguages, sourceLanguage }));
  }),
  supportedLanguages: asyncHandler(async (_req, res) => {
    success(res, TranslateService.LANGUAGES);
  }),

  // Rekognition
  detectLabels: asyncHandler(async (req, res) => {
    success(res, await RekognitionService.detectLabels(req.body));
  }),
  detectFaces: asyncHandler(async (req, res) => {
    success(res, await RekognitionService.detectFaces(req.body));
  }),
  detectText: asyncHandler(async (req, res) => {
    success(res, await RekognitionService.detectText(req.body));
  }),
  moderateContent: asyncHandler(async (req, res) => {
    const result = await RekognitionService.moderateContent(req.body);
    success(res, result);
  }),
  compareFaces: asyncHandler(async (req, res) => {
    const { sourceImage, targetImage } = req.body;
    success(res, await RekognitionService.compareFaces({ sourceImage, targetImage }));
  }),
  recognizeCelebs: asyncHandler(async (req, res) => {
    success(res, await RekognitionService.recognizeCelebrities(req.body));
  }),

  // Textract
  extractText: asyncHandler(async (req, res) => {
    success(res, await TextractService.detectText(req.body));
  }),
  analyzeDoc: asyncHandler(async (req, res) => {
    success(res, await TextractService.analyzeDocument(req.body, req.body.features));
  }),
  analyzeExpense: asyncHandler(async (req, res) => {
    success(res, await TextractService.analyzeExpense(req.body));
  }),
  analyzeID: asyncHandler(async (req, res) => {
    success(res, await TextractService.analyzeID(req.body));
  }),

  // Bedrock
  chat: asyncHandler(async (req, res) => {
    const result = await BedrockService.invokeClaudeMessages(req.body);
    success(res, result);
  }),
  embed: asyncHandler(async (req, res) => {
    const result = await BedrockService.generateEmbeddings(req.body.text, req.body.model);
    success(res, result);
  }),
  generateImage: asyncHandler(async (req, res) => {
    const result = await BedrockService.generateImage(req.body);
    success(res, result);
  }),
  rag: asyncHandler(async (req, res) => {
    const result = await BedrockService.ragQuery(req.body);
    success(res, result);
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Pinpoint Controller
// ─────────────────────────────────────────────────────────────────────────────
const smsSchema = Joi.object({ phoneNumber: Joi.string().required(), message: Joi.string().required() });
const otpSchema = Joi.object({ phoneNumber: Joi.string().required(), brandName: Joi.string(), referenceId: Joi.string().required() });

const PinpointCtrl = {
  sendSMS:     asyncHandler(async (req, res) => { success(res, await PinpointService.sendSMS(req.body), 202); }),
  sendOTP:     asyncHandler(async (req, res) => { success(res, await PinpointService.sendOTP(req.body), 202); }),
  verifyOTP:   asyncHandler(async (req, res) => {
    const valid = await PinpointService.verifyOTP(req.body);
    success(res, { valid });
  }),
  trackEvent:  asyncHandler(async (req, res) => { await PinpointService.trackEvent(req.body); success(res, { tracked: true }); }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Infrastructure / Ops Controllers
// ─────────────────────────────────────────────────────────────────────────────
const InfraCtrl = {
  // CloudTrail
  auditEvents: asyncHandler(async (req, res) => {
    const events = await CloudTrailService.lookupEvents({
      attributeKey:   req.query.attributeKey,
      attributeValue: req.query.attributeValue,
      maxResults:     parseInt(req.query.limit, 10) || 50,
    });
    success(res, events);
  }),
  userAudit: asyncHandler(async (req, res) => {
    success(res, await CloudTrailService.lookupUserEvents(req.params.username));
  }),

  // Cost Explorer
  costs: asyncHandler(async (req, res) => {
    const { start, end, groupBy } = req.query;
    success(res, await CostExplorerService.getCostAndUsage({
      startDate: start || new Date(Date.now() - 30 * 86400_000).toISOString().split('T')[0],
      endDate:   end   || new Date().toISOString().split('T')[0],
      groupBy,
    }));
  }),
  costForecast: asyncHandler(async (req, res) => {
    const start = new Date().toISOString().split('T')[0];
    const end   = new Date(Date.now() + 30 * 86400_000).toISOString().split('T')[0];
    success(res, await CostExplorerService.getForecast({ startDate: start, endDate: end }));
  }),
  monthToDate: asyncHandler(async (req, res) => {
    success(res, await CostExplorerService.getMonthToDate());
  }),
  serviceBreakdown: asyncHandler(async (req, res) => {
    const start = new Date(Date.now() - 30 * 86400_000).toISOString().split('T')[0];
    const end   = new Date().toISOString().split('T')[0];
    success(res, await CostExplorerService.getServiceBreakdown(start, end));
  }),

  // ECR
  ecrRepos:     asyncHandler(async (req, res) => { success(res, await ECRService.listRepositories()); }),
  ecrImages:    asyncHandler(async (req, res) => { success(res, await ECRService.describeImages(req.params.repo)); }),
  ecrAuthToken: asyncHandler(async (req, res) => { success(res, await ECRService.getAuthToken()); }),

  // AppConfig / Feature flags
  featureFlags: asyncHandler(async (req, res) => { success(res, await AppConfigService.getConfiguration()); }),
  flagEnabled:  asyncHandler(async (req, res) => {
    const enabled = await AppConfigService.isFeatureEnabled(req.params.flag);
    success(res, { flag: req.params.flag, enabled });
  }),

  // Route53
  dnsZones:    asyncHandler(async (req, res) => { success(res, await Route53Service.listZones()); }),
  dnsRecords:  asyncHandler(async (req, res) => { success(res, await Route53Service.listRecords(req.query.zoneId)); }),

  // WAF
  webAcls:      asyncHandler(async (req, res) => { success(res, await WAFService.listWebACLs()); }),
  wafRequests:  asyncHandler(async (req, res) => {
    success(res, await WAFService.getSampledRequests({ webAclArn: req.query.aclArn }));
  }),
  wafIPSets:    asyncHandler(async (req, res) => { success(res, await WAFService.listIPSets()); }),

  // CloudFront
  cfDistributions: asyncHandler(async (req, res) => { success(res, await CloudFrontService.listDistributions()); }),
  cfInvalidate:    asyncHandler(async (req, res) => {
    success(res, await CloudFrontService.invalidate({ paths: req.body.paths }), 202);
  }),
  cfSignedUrl:     asyncHandler(async (req, res) => {
    const url = CloudFrontService.getSignedUrl({ key: req.query.key, expiresIn: parseInt(req.query.expiresIn, 10) || 3600 });
    success(res, { url });
  }),
};

// ─────────────────────────────────────────────────────────────────────────────
//  Schemas exports
// ─────────────────────────────────────────────────────────────────────────────
module.exports = {
  CognitoCtrl, KMSCtrl, encryptSchema, decryptSchema, signSchema,
  STSCtrl, assumeRoleSchema,
  SFNCtrl, startExecSchema,
  KinesisCtrl, putEventSchema,
  AICtrl, textSchema, translateSchema, promptSchema, imageSchema,
  PinpointCtrl, smsSchema, otpSchema,
  InfraCtrl,
};
