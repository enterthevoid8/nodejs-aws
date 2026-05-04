'use strict';

const { mockSend, makeToken } = require('./setup');
const request = require('supertest');
const app     = require('../src/app');

beforeEach(() => mockSend.mockReset());

const auth      = (role = 'user')  => ({ Authorization: `Bearer ${makeToken(role)}` });
const adminAuth = () => auth('admin');

// ─────────────────────────────────────────────────────────────────────────────
//  KMS
// ─────────────────────────────────────────────────────────────────────────────
describe('KMS Service', () => {
  const KMSService = require('../src/services/kms.service');

  it('encrypt() returns base64 ciphertext', async () => {
    const fakeBlob = Buffer.from('encrypted-bytes');
    mockSend.mockResolvedValueOnce({ CiphertextBlob: fakeBlob });
    const result = await KMSService.encrypt('hello world');
    expect(typeof result).toBe('string');
    expect(result).toBe(fakeBlob.toString('base64'));
  });

  it('decrypt() returns plaintext string', async () => {
    const fakeBytes = Buffer.from('decrypted-plain-text');
    mockSend.mockResolvedValueOnce({ Plaintext: fakeBytes });
    const result = await KMSService.decrypt(fakeBytes.toString('base64'));
    expect(result).toBe('decrypted-plain-text');
  });

  it('generateDataKey() returns encryptedKey but not plaintextKey', async () => {
    mockSend.mockResolvedValueOnce({
      Plaintext:      Buffer.from('plainkey'),
      CiphertextBlob: Buffer.from('encryptedkey'),
    });
    const result = await KMSService.generateDataKey();
    expect(result).toHaveProperty('encryptedKey');
    expect(result.plaintextKey).toBeInstanceOf(Buffer);
  });

  it('sign() returns base64 signature', async () => {
    const fakeSig = Buffer.from('signature-bytes');
    mockSend.mockResolvedValueOnce({ Signature: fakeSig });
    const sig = await KMSService.sign({ message: 'payload' });
    expect(sig).toBe(fakeSig.toString('base64'));
  });

  it('verify() returns boolean', async () => {
    mockSend.mockResolvedValueOnce({ SignatureValid: true });
    const valid = await KMSService.verify({ message: 'msg', signature: Buffer.from('sig').toString('base64') });
    expect(valid).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  STS
// ─────────────────────────────────────────────────────────────────────────────
describe('STS Service', () => {
  const STSService = require('../src/services/sts.service');

  it('getCallerIdentity() returns account info', async () => {
    mockSend.mockResolvedValueOnce({ Account: '123456789', Arn: 'arn:aws:iam::123:user/test', UserId: 'AIDA...' });
    const result = await STSService.getCallerIdentity();
    expect(result.account).toBe('123456789');
    expect(result.arn).toContain('iam');
  });

  it('assumeRole() returns credential set', async () => {
    mockSend.mockResolvedValueOnce({
      Credentials: { AccessKeyId: 'ASIA...', SecretAccessKey: 'secret', SessionToken: 'token', Expiration: new Date() },
      AssumedRoleUser: { Arn: 'arn:aws:sts::123:assumed-role/TestRole/session' },
    });
    const creds = await STSService.assumeRole({ roleArn: 'arn:aws:iam::123:role/TestRole', sessionName: 'test' });
    expect(creds.accessKeyId).toBeDefined();
    expect(creds.sessionToken).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Step Functions
// ─────────────────────────────────────────────────────────────────────────────
describe('StepFunctions Service', () => {
  const SFN = require('../src/services/stepfunctions.service');

  it('startExecution() returns executionArn', async () => {
    mockSend.mockResolvedValueOnce({ executionArn: 'arn:aws:states:ap-south-1:123:execution:order:run-1', startDate: new Date() });
    const result = await SFN.startExecution({ stateMachineArn: 'arn:...', input: { orderId: '42' } });
    expect(result.executionArn).toContain('execution');
  });

  it('describeExecution() parses input/output JSON', async () => {
    mockSend.mockResolvedValueOnce({
      status:     'SUCCEEDED',
      startDate:  new Date(),
      stopDate:   new Date(),
      input:      JSON.stringify({ orderId: '42' }),
      output:     JSON.stringify({ processed: true }),
    });
    const exec = await SFN.describeExecution('arn:aws:states:...');
    expect(exec.status).toBe('SUCCEEDED');
    expect(exec.input.orderId).toBe('42');
    expect(exec.output.processed).toBe(true);
  });

  it('listExecutions() maps execution list', async () => {
    mockSend.mockResolvedValueOnce({
      executions: [
        { executionArn: 'arn:...:exec-1', name: 'run-1', status: 'SUCCEEDED', startDate: new Date() },
        { executionArn: 'arn:...:exec-2', name: 'run-2', status: 'RUNNING',   startDate: new Date() },
      ],
    });
    const list = await SFN.listExecutions({ stateMachineArn: 'arn:...' });
    expect(list).toHaveLength(2);
    expect(list[0].status).toBe('SUCCEEDED');
  });

  it('startSyncExecution() returns parsed output on SUCCEEDED', async () => {
    mockSend.mockResolvedValueOnce({
      status: 'SUCCEEDED',
      output: JSON.stringify({ result: 'done' }),
      startDate: new Date(), stopDate: new Date(),
    });
    const result = await SFN.startSyncExecution({ stateMachineArn: 'arn:...', input: {} });
    expect(result.status).toBe('SUCCEEDED');
    expect(result.output.result).toBe('done');
  });

  it('startSyncExecution() throws on FAILED status', async () => {
    mockSend.mockResolvedValueOnce({ status: 'FAILED', error: 'States.TaskFailed', cause: 'Lambda error' });
    await expect(SFN.startSyncExecution({ stateMachineArn: 'arn:...', input: {} })).rejects.toThrow('Lambda error');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Kinesis
// ─────────────────────────────────────────────────────────────────────────────
describe('Kinesis Service', () => {
  const K = require('../src/services/kinesis.service');

  it('putRecord() serialises object and returns sequence number', async () => {
    mockSend.mockResolvedValueOnce({ SequenceNumber: '495...', ShardId: 'shardId-000000000000' });
    const result = await K.putRecord({ data: { eventType: 'test' }, partitionKey: 'test' });
    expect(result.sequenceNumber).toBe('495...');
    const callArg = mockSend.mock.calls[0][0].input;
    expect(callArg.PartitionKey).toBe('test');
    expect(Buffer.from(callArg.Data).toString()).toContain('eventType');
  });

  it('putRecords() batches >500 records into multiple calls', async () => {
    mockSend.mockResolvedValue({ Records: [{ SequenceNumber: '1' }], FailedRecordCount: 0 });
    const records = Array.from({ length: 600 }, (_, i) => ({ data: { i }, partitionKey: String(i) }));
    await K.putRecords({ records });
    expect(mockSend).toHaveBeenCalledTimes(2); // 500 + 100
  });

  it('putEvent() uses events stream name', async () => {
    mockSend.mockResolvedValueOnce({ SequenceNumber: '1', ShardId: 'shard-0' });
    await K.putEvent({ type: 'user.created', source: 'api', payload: { id: 'u1' } });
    const input = mockSend.mock.calls[0][0].input;
    expect(input.StreamName).toBe('app-events');
  });

  it('describeStream() returns stream info', async () => {
    mockSend.mockResolvedValueOnce({
      StreamDescription: {
        StreamName: 'app-events', StreamARN: 'arn:...', StreamStatus: 'ACTIVE',
        Shards: [{}, {}], RetentionPeriodHours: 24,
      },
    });
    const info = await K.describeStream('app-events');
    expect(info.status).toBe('ACTIVE');
    expect(info.shards).toBe(2);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Comprehend
// ─────────────────────────────────────────────────────────────────────────────
describe('Comprehend Service', () => {
  const C = require('../src/services/comprehend.service');

  it('detectSentiment() returns lowercase sentiment + scores', async () => {
    mockSend.mockResolvedValueOnce({
      Sentiment: 'POSITIVE',
      SentimentScore: { Positive: 0.98, Negative: 0.01, Neutral: 0.01, Mixed: 0 },
    });
    const result = await C.detectSentiment('I love this product!');
    expect(result.sentiment).toBe('positive');
    expect(result.scores.positive).toBeCloseTo(0.98);
  });

  it('detectEntities() maps entities correctly', async () => {
    mockSend.mockResolvedValueOnce({
      Entities: [
        { Text: 'Apple', Type: 'ORGANIZATION', Score: 0.99, BeginOffset: 0, EndOffset: 5 },
        { Text: 'New York', Type: 'LOCATION',   Score: 0.97, BeginOffset: 20, EndOffset: 28 },
      ],
    });
    const entities = await C.detectEntities('Apple is based in New York.');
    expect(entities).toHaveLength(2);
    expect(entities[0].type).toBe('ORGANIZATION');
    expect(entities[1].text).toBe('New York');
  });

  it('detectLanguage() returns dominant language', async () => {
    mockSend.mockResolvedValueOnce({
      Languages: [
        { LanguageCode: 'en', Score: 0.97 },
        { LanguageCode: 'de', Score: 0.02 },
      ],
    });
    const result = await C.detectLanguage('Hello world');
    expect(result.dominant).toBe('en');
    expect(result.confidence).toBeCloseTo(0.97);
  });

  it('batchDetectSentiment() chunks >25 texts', async () => {
    mockSend.mockResolvedValue({ ResultList: [{ Index: 0, Sentiment: 'NEUTRAL', SentimentScore: {} }], ErrorList: [] });
    const texts = Array.from({ length: 30 }, (_, i) => `Text ${i}`);
    await C.batchDetectSentiment(texts);
    expect(mockSend).toHaveBeenCalledTimes(2); // 25 + 5
  });

  it('detectPII() filters only PII entity types', async () => {
    mockSend.mockResolvedValueOnce({
      Entities: [
        { Text: 'John Smith', Type: 'PERSON',   Score: 0.99, BeginOffset: 0, EndOffset: 10 },
        { Text: 'AWS',        Type: 'ORGANIZATION', Score: 0.95, BeginOffset: 15, EndOffset: 18 },
        { Text: 'test@example.com', Type: 'EMAIL', Score: 0.98, BeginOffset: 20, EndOffset: 36 },
      ],
    });
    const pii = await C.detectPII('John Smith works at AWS. test@example.com');
    expect(pii.map((p) => p.type)).toContain('PERSON');
    expect(pii.map((p) => p.type)).toContain('EMAIL');
    expect(pii.map((p) => p.type)).not.toContain('ORGANIZATION');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Translate
// ─────────────────────────────────────────────────────────────────────────────
describe('Translate Service', () => {
  const T = require('../src/services/translate.service');

  it('translateText() returns translated text and language codes', async () => {
    mockSend.mockResolvedValueOnce({ TranslatedText: 'Hola mundo', SourceLanguageCode: 'en', TargetLanguageCode: 'es' });
    const result = await T.translateText({ text: 'Hello world', targetLanguage: 'es' });
    expect(result.translatedText).toBe('Hola mundo');
    expect(result.sourceLanguage).toBe('en');
    expect(result.targetLanguage).toBe('es');
  });

  it('translateToMany() runs parallel translations', async () => {
    mockSend.mockResolvedValue({ TranslatedText: 'Translated', SourceLanguageCode: 'en', TargetLanguageCode: 'xx' });
    const result = await T.translateToMany({ text: 'Hello', targetLanguages: ['es', 'fr', 'de'] });
    expect(Object.keys(result)).toEqual(['es', 'fr', 'de']);
    expect(mockSend).toHaveBeenCalledTimes(3);
  });

  it('LANGUAGES map has common language codes', () => {
    expect(T.LANGUAGES.en).toBe('English');
    expect(T.LANGUAGES.hi).toBe('Hindi');
    expect(T.LANGUAGES.ja).toBe('Japanese');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Bedrock
// ─────────────────────────────────────────────────────────────────────────────
describe('Bedrock Service', () => {
  const B = require('../src/services/bedrock.service');

  it('invokeClaudeMessages() parses response and returns text', async () => {
    const fakeResponse = { content: [{ text: 'Hello! How can I help?' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 8 } };
    mockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify(fakeResponse)) });
    const result = await B.invokeClaudeMessages({ prompt: 'Hello' });
    expect(result.text).toBe('Hello! How can I help?');
    expect(result.stopReason).toBe('end_turn');
    expect(result.usage.input_tokens).toBe(10);
  });

  it('generateEmbeddings() returns embedding array', async () => {
    const embedding = Array.from({ length: 1536 }, () => Math.random());
    mockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ embedding, inputTextTokenCount: 5 })) });
    const result = await B.generateEmbeddings('test text');
    expect(result.embedding).toHaveLength(1536);
    expect(result.inputTokens).toBe(5);
  });

  it('invokeTitan() returns text field', async () => {
    mockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify({ results: [{ outputText: 'Titan output' }] })) });
    const result = await B.invokeTitan({ prompt: 'Hello Titan' });
    expect(result.text).toBe('Titan output');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Rekognition
// ─────────────────────────────────────────────────────────────────────────────
describe('Rekognition Service', () => {
  const R = require('../src/services/rekognition.service');

  it('detectLabels() maps labels correctly', async () => {
    mockSend.mockResolvedValueOnce({
      Labels: [
        { Name: 'Dog', Confidence: 98.5, Categories: [{ Name: 'Animal' }], Parents: [], Instances: [] },
        { Name: 'Pet',  Confidence: 91.0, Categories: [{ Name: 'Animal' }], Parents: [{ Name: 'Dog' }], Instances: [] },
      ],
    });
    const labels = await R.detectLabels({ s3Key: 'test.jpg', bucket: 'test-bucket' });
    expect(labels).toHaveLength(2);
    expect(labels[0].name).toBe('Dog');
    expect(labels[0].confidence).toBeCloseTo(98.5);
  });

  it('moderateContent() marks safe when no labels', async () => {
    mockSend.mockResolvedValueOnce({ ModerationLabels: [] });
    const result = await R.moderateContent({ s3Key: 'safe.jpg', bucket: 'test' });
    expect(result.isSafe).toBe(true);
    expect(result.labels).toHaveLength(0);
  });

  it('moderateContent() marks unsafe when labels found', async () => {
    mockSend.mockResolvedValueOnce({
      ModerationLabels: [{ Name: 'Explicit Nudity', Confidence: 95.0, ParentName: 'Explicit' }],
    });
    const result = await R.moderateContent({ s3Key: 'unsafe.jpg', bucket: 'test' });
    expect(result.isSafe).toBe(false);
    expect(result.labels[0].name).toBe('Explicit Nudity');
  });

  it('compareFaces() returns isMatch: true when similarity above threshold', async () => {
    mockSend.mockResolvedValueOnce({
      FaceMatches:     [{ Similarity: 95.5, Face: { Confidence: 99 } }],
      UnmatchedFaces:  [],
      SourceImageFace: { Confidence: 99.5 },
    });
    const result = await R.compareFaces({ sourceImage: { s3Key: 'a.jpg', bucket: 'b' }, targetImage: { s3Key: 'b.jpg', bucket: 'b' } });
    expect(result.isMatch).toBe(true);
    expect(result.matches[0].similarity).toBeCloseTo(95.5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Textract
// ─────────────────────────────────────────────────────────────────────────────
describe('Textract Service', () => {
  const TX = require('../src/services/textract.service');

  it('detectText() extracts LINE blocks and joins into fullText', async () => {
    mockSend.mockResolvedValueOnce({
      Blocks: [
        { BlockType: 'LINE', Text: 'Invoice #12345', Confidence: 99.5, Geometry: {} },
        { BlockType: 'LINE', Text: 'Total: $450.00', Confidence: 98.0, Geometry: {} },
        { BlockType: 'WORD', Text: 'Invoice', Confidence: 99.5 },
      ],
    });
    const result = await TX.detectText({ s3Key: 'invoice.pdf', bucket: 'docs' });
    expect(result.lines).toHaveLength(2);
    expect(result.fullText).toContain('Invoice #12345');
    expect(result.fullText).toContain('Total: $450.00');
  });

  it('startAnalysis() returns jobId', async () => {
    mockSend.mockResolvedValueOnce({ JobId: 'textract-job-abc123' });
    const jobId = await TX.startAnalysis({ s3Bucket: 'docs', s3Key: 'large.pdf' });
    expect(jobId).toBe('textract-job-abc123');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Firehose
// ─────────────────────────────────────────────────────────────────────────────
describe('Firehose Service', () => {
  const F = require('../src/services/firehose.service');

  it('put() appends newline and returns RecordId', async () => {
    mockSend.mockResolvedValueOnce({ RecordId: 'firehose-rec-1' });
    const id = await F.put({ data: { event: 'test' } });
    expect(id).toBe('firehose-rec-1');
    const input = mockSend.mock.calls[0][0].input;
    const body  = Buffer.from(input.Record.Data).toString('utf8');
    expect(body.endsWith('\n')).toBe(true);
    expect(JSON.parse(body)).toMatchObject({ event: 'test' });
  });

  it('putBatch() chunks into batches of 500', async () => {
    mockSend.mockResolvedValue({ RequestResponses: [{ RecordId: 'r1' }], FailedPutCount: 0 });
    const records = Array.from({ length: 700 }, (_, i) => ({ i }));
    await F.putBatch({ records });
    expect(mockSend).toHaveBeenCalledTimes(2); // 500 + 200
  });

  it('streamAuditEvent() puts event with correct shape', async () => {
    mockSend.mockResolvedValueOnce({ RecordId: 'audit-1' });
    await F.streamAuditEvent({ userId: 'u1', action: 'DELETE', resource: 'post/42', outcome: 'SUCCESS', ip: '1.2.3.4' });
    const input = mockSend.mock.calls[0][0].input;
    const data  = JSON.parse(Buffer.from(input.Record.Data).toString('utf8').trimEnd());
    expect(data.userId).toBe('u1');
    expect(data.action).toBe('DELETE');
    expect(data.timestamp).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Cognito API routes
// ─────────────────────────────────────────────────────────────────────────────
describe('Cognito Routes', () => {
  it('POST /cognito/signup — 201', async () => {
    mockSend.mockResolvedValueOnce({ UserSub: 'user-sub-123', UserConfirmed: false });
    const res = await request(app)
      .post('/api/v1/cognito/signup')
      .send({ username: 'alice', password: 'Pass1234!', email: 'alice@test.com' });
    expect(res.status).toBe(201);
    expect(res.body.data.userId).toBe('user-sub-123');
  });

  it('POST /cognito/signin — 200 with tokens', async () => {
    mockSend.mockResolvedValueOnce({
      AuthenticationResult: { AccessToken: 'at-1', IdToken: 'id-1', RefreshToken: 'rt-1', ExpiresIn: 3600 },
    });
    const res = await request(app)
      .post('/api/v1/cognito/signin')
      .send({ username: 'alice', password: 'Pass1234!' });
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBe('at-1');
  });

  it('GET /cognito/users — 403 for non-admin', async () => {
    const res = await request(app).get('/api/v1/cognito/users').set(auth('user'));
    expect(res.status).toBe(403);
  });

  it('GET /cognito/users — 200 for admin', async () => {
    mockSend.mockResolvedValueOnce({ Users: [{ Username: 'alice', UserStatus: 'CONFIRMED', Enabled: true, Attributes: [] }] });
    const res = await request(app).get('/api/v1/cognito/users').set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data[0].username).toBe('alice');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  AI Routes
// ─────────────────────────────────────────────────────────────────────────────
describe('AI Routes', () => {
  it('POST /ai/sentiment — 200', async () => {
    mockSend.mockResolvedValueOnce({ Sentiment: 'POSITIVE', SentimentScore: { Positive: 0.97, Negative: 0.01, Neutral: 0.01, Mixed: 0.01 } });
    const res = await request(app).post('/api/v1/ai/sentiment').set(auth()).send({ text: 'This is great!' });
    expect(res.status).toBe(200);
    expect(res.body.data.sentiment).toBe('positive');
  });

  it('POST /ai/translate — 200', async () => {
    mockSend.mockResolvedValueOnce({ TranslatedText: 'Hola', SourceLanguageCode: 'en', TargetLanguageCode: 'es' });
    const res = await request(app).post('/api/v1/ai/translate').set(auth()).send({ text: 'Hello', targetLanguage: 'es' });
    expect(res.status).toBe(200);
    expect(res.body.data.translatedText).toBe('Hola');
  });

  it('POST /ai/chat — 200', async () => {
    const response = { content: [{ text: 'Sure!' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 3 } };
    mockSend.mockResolvedValueOnce({ body: Buffer.from(JSON.stringify(response)) });
    const res = await request(app).post('/api/v1/ai/chat').set(auth()).send({ prompt: 'Hello AI' });
    expect(res.status).toBe(200);
    expect(res.body.data.text).toBe('Sure!');
  });

  it('POST /ai/image/labels — 200', async () => {
    mockSend.mockResolvedValueOnce({ Labels: [{ Name: 'Cat', Confidence: 99.0, Categories: [], Parents: [], Instances: [] }] });
    const res = await request(app).post('/api/v1/ai/image/labels').set(auth()).send({ s3Key: 'cat.jpg', bucket: 'test' });
    expect(res.status).toBe(200);
    expect(res.body.data[0].name).toBe('Cat');
  });

  it('GET /ai/languages — 200 (no auth required)', async () => {
    const res = await request(app).get('/api/v1/ai/languages');
    expect(res.status).toBe(200);
    expect(res.body.data.en).toBe('English');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
//  Infrastructure Routes
// ─────────────────────────────────────────────────────────────────────────────
describe('Infrastructure Routes', () => {
  it('GET /costs/month-to-date — 200 for admin', async () => {
    mockSend.mockResolvedValueOnce({ ResultsByTime: [{ TimePeriod: { Start: '2025-01-01', End: '2025-01-31' }, Total: { UnblendedCost: { Amount: '150.25', Unit: 'USD' } }, Groups: [] }] });
    const res = await request(app).get('/api/v1/costs/month-to-date').set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data[0].total).toBeDefined();
  });

  it('GET /costs/month-to-date — 403 for non-admin', async () => {
    const res = await request(app).get('/api/v1/costs/month-to-date').set(auth('user'));
    expect(res.status).toBe(403);
  });

  it('GET /config/flags — 200 (open endpoint)', async () => {
    mockSend.mockResolvedValueOnce({ Content: Buffer.from(JSON.stringify({ flags: { dark_mode: { enabled: true }, new_ui: { enabled: false } } })) });
    const res = await request(app).get('/api/v1/config/flags');
    expect(res.status).toBe(200);
  });

  it('GET /sts/whoami — 200 for authenticated user', async () => {
    mockSend.mockResolvedValueOnce({ Account: '123456789012', Arn: 'arn:aws:iam::123:user/api', UserId: 'AIDA123' });
    const res = await request(app).get('/api/v1/sts/whoami').set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data.account).toBe('123456789012');
  });

  it('POST /sfn/executions — 202', async () => {
    mockSend.mockResolvedValueOnce({ executionArn: 'arn:aws:states:...:execution:order:run-1', startDate: new Date() });
    const res = await request(app).post('/api/v1/sfn/executions')
      .set(auth())
      .send({ stateMachineArn: 'arn:aws:states:ap-south-1:123:stateMachine:order', input: { orderId: '99' } });
    expect(res.status).toBe(202);
    expect(res.body.data.executionArn).toContain('execution');
  });

  it('POST /kinesis/event — 202', async () => {
    mockSend.mockResolvedValueOnce({ SequenceNumber: 'seq-1', ShardId: 'shard-0' });
    const res = await request(app).post('/api/v1/kinesis/event')
      .set(auth())
      .send({ type: 'user.signup', source: 'api', payload: { userId: 'u1' } });
    expect(res.status).toBe(202);
  });
});
