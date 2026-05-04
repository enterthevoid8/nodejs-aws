'use strict';

const { mockSend } = require('./setup');

beforeEach(() => jest.clearAllMocks());

// ── SQS ───────────────────────────────────────────────────────────────────────
describe('SQSService', () => {
  const SQSService = require('../src/services/sqs.service');

  it('send() returns MessageId', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'msg-123' });
    const id = await SQSService.send({ queueUrl: 'https://sqs/queue', body: { type: 'test' } });
    expect(id).toBe('msg-123');
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('send() serialises object body to string', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'msg-456' });
    await SQSService.send({ queueUrl: 'https://sqs/queue', body: { type: 'test', data: 42 } });
    const callArg = mockSend.mock.calls[0][0].input;
    expect(typeof callArg.MessageBody).toBe('string');
    expect(JSON.parse(callArg.MessageBody)).toMatchObject({ type: 'test', data: 42 });
  });

  it('receive() parses JSON bodies and returns structured messages', async () => {
    mockSend.mockResolvedValueOnce({
      Messages: [{
        MessageId: 'recv-1', ReceiptHandle: 'rh-1',
        Body: JSON.stringify({ type: 'welcome', userId: 'u1' }),
        Attributes: { ApproximateReceiveCount: '1' },
      }],
    });
    const msgs = await SQSService.receive({ queueUrl: 'https://sqs/queue' });
    expect(msgs).toHaveLength(1);
    expect(msgs[0].messageId).toBe('recv-1');
    expect(msgs[0].body.type).toBe('welcome');
    expect(msgs[0].receiveCount).toBe(1);
  });

  it('receive() returns empty array when no messages', async () => {
    mockSend.mockResolvedValueOnce({ Messages: [] });
    const msgs = await SQSService.receive({ queueUrl: 'https://sqs/queue' });
    expect(msgs).toEqual([]);
  });

  it('getAttributes() returns queue depth info', async () => {
    mockSend.mockResolvedValueOnce({
      Attributes: {
        ApproximateNumberOfMessages: '5',
        ApproximateNumberOfMessagesNotVisible: '2',
        ApproximateNumberOfMessagesDelayed: '0',
      },
    });
    const stats = await SQSService.getAttributes('https://sqs/queue');
    expect(stats.approximateMessages).toBe(5);
    expect(stats.approximateNotVisible).toBe(2);
  });

  it('sendBatch() returns successful and failed arrays', async () => {
    mockSend.mockResolvedValueOnce({ Successful: [{ Id: '0', MessageId: 'batch-1' }], Failed: [] });
    const result = await SQSService.sendBatch({
      queueUrl: 'https://sqs/queue',
      messages: [{ body: { type: 'job_a' } }],
    });
    expect(result.successful).toHaveLength(1);
    expect(result.failed).toHaveLength(0);
  });
});

// ── SNS ───────────────────────────────────────────────────────────────────────
describe('SNSService', () => {
  const SNSService = require('../src/services/sns.service');

  it('publish() returns MessageId', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'sns-msg-1' });
    const id = await SNSService.publish({ topicArn: 'arn:aws:sns:ap-south-1:123:topic', message: 'hello' });
    expect(id).toBe('sns-msg-1');
  });

  it('publishEvent() wraps payload in envelope', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'sns-event-1' });
    const id = await SNSService.publishEvent({
      topicArn: 'arn:aws:sns:ap-south-1:123:topic',
      eventType: 'UserCreated',
      source: 'api',
      payload: { userId: 'u1' },
    });
    expect(id).toBe('sns-event-1');
    const input = mockSend.mock.calls[0][0].input;
    const msg   = JSON.parse(input.Message);
    expect(msg.eventType).toBe('UserCreated');
    expect(msg.payload.userId).toBe('u1');
    expect(msg.timestamp).toBeDefined();
  });
});

// ── EventBridge ───────────────────────────────────────────────────────────────
describe('EventBridgeService', () => {
  const EBService = require('../src/services/eventbridge.service');

  it('publish() returns EventId on success', async () => {
    mockSend.mockResolvedValueOnce({ Entries: [{ EventId: 'eb-evt-1' }], FailedEntryCount: 0 });
    const id = await EBService.publish({ source: 'myapp', detailType: 'UserCreated', detail: { id: 'u1' } });
    expect(id).toBe('eb-evt-1');
  });

  it('publish() throws on FailedEntryCount > 0', async () => {
    mockSend.mockResolvedValueOnce({
      Entries:          [{ ErrorCode: 'InternalFailure', ErrorMessage: 'oops' }],
      FailedEntryCount: 1,
    });
    await expect(EBService.publish({ source: 'x', detailType: 'Y', detail: {} })).rejects.toThrow('oops');
  });

  it('publishBatch() handles chunking for >10 events', async () => {
    mockSend.mockResolvedValue({ Entries: [{ EventId: 'x' }], FailedEntryCount: 0 });
    const events = Array.from({ length: 15 }, (_, i) => ({ source: 'src', detailType: 'T', detail: { i } }));
    const results = await EBService.publishBatch(events);
    expect(mockSend).toHaveBeenCalledTimes(2); // 10 + 5 → 2 calls
  });

  it('userCreated() publishes with correct detailType', async () => {
    mockSend.mockResolvedValueOnce({ Entries: [{ EventId: 'uc-1' }], FailedEntryCount: 0 });
    await EBService.userCreated({ id: 'u1', email: 'a@b.com' });
    const input = mockSend.mock.calls[0][0].input;
    expect(input.Entries[0].DetailType).toBe('UserCreated');
    expect(input.Entries[0].Source).toBe('myapp.users');
  });
});

// ── DynamoDB ──────────────────────────────────────────────────────────────────
describe('DynamoService', () => {
  const DynamoService = require('../src/services/dynamodb.service');

  it('get() returns item', async () => {
    mockSend.mockResolvedValueOnce({ Item: { id: 'u1', name: 'Alice' } });
    const item = await DynamoService.get({ table: 'users', key: { id: 'u1' } });
    expect(item).toEqual({ id: 'u1', name: 'Alice' });
  });

  it('get() returns null when item missing', async () => {
    mockSend.mockResolvedValueOnce({});
    const item = await DynamoService.get({ table: 'users', key: { id: 'ghost' } });
    expect(item).toBeNull();
  });

  it('create() throws DUPLICATE on ConditionalCheckFailedException', async () => {
    const err  = new Error('Conditional check failed');
    err.name   = 'ConditionalCheckFailedException';
    mockSend.mockRejectedValueOnce(err);
    await expect(DynamoService.create({ table: 'users', item: { id: 'u1' } })).rejects.toMatchObject({ code: 'DUPLICATE' });
  });

  it('update() builds correct UpdateExpression', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: { id: 'u1', name: 'Bob' } });
    const result = await DynamoService.update({ table: 'users', key: { id: 'u1' }, fields: { name: 'Bob' } });
    expect(result.name).toBe('Bob');
    const input = mockSend.mock.calls[0][0].input;
    expect(input.UpdateExpression).toContain('SET');
    expect(input.UpdateExpression).toContain('#name = :name');
    expect(input.UpdateExpression).toContain('#updatedAt = :updatedAt');
    expect(input.ExpressionAttributeNames['#name']).toBe('name');
  });

  it('query() passes indexName and limit', async () => {
    mockSend.mockResolvedValueOnce({ Items: [{ id: 'u2' }], LastEvaluatedKey: null });
    await DynamoService.query({
      table: 'users', indexName: 'email-index',
      keyCondition: '#email = :email',
      expressionValues: { ':email': 'a@b.com' },
      limit: 5,
    });
    const input = mockSend.mock.calls[0][0].input;
    expect(input.IndexName).toBe('email-index');
    expect(input.Limit).toBe(5);
  });

  it('encodeCursor / decodeCursor round-trips', () => {
    const key    = { userId: 'u1', id: 'post-1' };
    const cursor = DynamoService.encodeCursor(key);
    expect(DynamoService.decodeCursor(cursor)).toEqual(key);
  });
});

// ── Secrets Manager ───────────────────────────────────────────────────────────
describe('SecretsService', () => {
  const SecretsService = require('../src/services/secrets.service');

  beforeEach(() => SecretsService.invalidateAll());

  it('get() fetches and parses JSON secret', async () => {
    mockSend.mockResolvedValueOnce({ SecretString: JSON.stringify({ jwt: 'my-secret' }) });
    const val = await SecretsService.get('test/secret');
    expect(val).toEqual({ jwt: 'my-secret' });
  });

  it('get() returns cached value on second call', async () => {
    mockSend.mockResolvedValueOnce({ SecretString: JSON.stringify({ key: 'val' }) });
    await SecretsService.get('cached/secret');
    await SecretsService.get('cached/secret'); // second call — uses cache
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it('get() with forceRefresh: true bypasses cache', async () => {
    mockSend.mockResolvedValue({ SecretString: JSON.stringify({ key: 'new-val' }) });
    await SecretsService.get('force/secret');
    await SecretsService.get('force/secret', { forceRefresh: true });
    expect(mockSend).toHaveBeenCalledTimes(2);
  });
});
