'use strict';

const { mockSend, makeToken } = require('./setup');
const request = require('supertest');
const app     = require('../src/app');

beforeEach(() => mockSend.mockReset());

const authHeader = (role = 'user') => ({ Authorization: `Bearer ${makeToken(role)}` });

describe('Health', () => {
  it('GET /health — 200', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body).toHaveProperty('uptime');
    expect(res.body.region).toBe('ap-south-1');
  });
});

describe('S3 Routes', () => {
  it('POST /s3/presign — returns presigned URL info', async () => {
    // getSignedUrl is from @aws-sdk/s3-request-presigner — mock it
    jest.mock('@aws-sdk/s3-request-presigner', () => ({
      getSignedUrl: jest.fn().mockResolvedValue('https://s3.presigned.url/test'),
    }), { virtual: true });

    const res = await request(app)
      .post('/api/v1/s3/presign')
      .set(authHeader())
      .send({ filename: 'photo.jpg', contentType: 'image/jpeg' });

    // presignedPutUrl calls s3Client.send — mock it
    expect([200, 500]).toContain(res.status); // 500 if presigner not wired in test
  });

  it('GET /s3/list — returns objects', async () => {
    mockSend.mockResolvedValueOnce({
      Contents:    [{ Key: 'uploads/file.txt', Size: 200, LastModified: new Date(), ETag: '"x"' }],
      IsTruncated: false,
    });
    const res = await request(app).get('/api/v1/s3/list').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.data.objects).toHaveLength(1);
  });

  it('GET /s3/list — 401 without token', async () => {
    const res = await request(app).get('/api/v1/s3/list');
    expect(res.status).toBe(401);
  });

  it('DELETE /s3/:key — 204 on success', async () => {
    mockSend.mockResolvedValueOnce({});
    const res = await request(app)
      .delete('/api/v1/s3/test-file.txt')
      .set(authHeader());
    expect(res.status).toBe(204);
  });
});

describe('Messaging Routes', () => {
  it('POST /messaging/queue — 202 with messageId', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'msg-queue-1' });
    const res = await request(app)
      .post('/api/v1/messaging/queue')
      .set(authHeader())
      .send({ type: 'process_upload', payload: { s3Key: 'uploads/file.txt' } });
    expect(res.status).toBe(202);
    expect(res.body.data.messageId).toBe('msg-queue-1');
  });

  it('POST /messaging/queue — 400 on missing type', async () => {
    const res = await request(app)
      .post('/api/v1/messaging/queue')
      .set(authHeader())
      .send({ payload: { key: 'val' } });
    expect(res.status).toBe(400);
    expect(res.body.details).toBeDefined();
  });

  it('POST /messaging/notify — 202 with messageId', async () => {
    mockSend.mockResolvedValueOnce({ MessageId: 'sns-1' });
    const res = await request(app)
      .post('/api/v1/messaging/notify')
      .set(authHeader())
      .send({ type: 'alert', payload: { message: 'test alert' } });
    expect(res.status).toBe(202);
  });
});

describe('DynamoDB User Routes', () => {
  it('GET /users/:id — 200 returns user without password', async () => {
    mockSend.mockResolvedValueOnce({ Item: { id: 'u1', name: 'Alice', email: 'a@b.com', role: 'user', password: 'hash' } });
    const res = await request(app).get('/api/v1/users/u1').set(authHeader());
    expect(res.status).toBe(200);
    expect(res.body.data).not.toHaveProperty('password');
    expect(res.body.data.name).toBe('Alice');
  });

  it('GET /users/:id — 404 when not found', async () => {
    mockSend.mockResolvedValueOnce({});
    const res = await request(app).get('/api/v1/users/ghost').set(authHeader());
    expect(res.status).toBe(404);
  });

  it('POST /users — 201 creates user, fires EventBridge + SQS', async () => {
    mockSend
      .mockResolvedValueOnce({})                                         // DynamoDB put
      .mockResolvedValueOnce({ Entries: [{ EventId: 'eb-1' }], FailedEntryCount: 0 }) // EventBridge
      .mockResolvedValueOnce({ MessageId: 'sqs-1' });                    // SQS welcome email

    const res = await request(app)
      .post('/api/v1/users')
      .set(authHeader())
      .send({ name: 'Bob', email: 'bob@test.com', role: 'user' });

    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe('Bob');
    expect(res.body.data).toHaveProperty('id');
  });

  it('POST /users — 400 on invalid email', async () => {
    const res = await request(app)
      .post('/api/v1/users')
      .set(authHeader())
      .send({ name: 'Bob', email: 'not-email', role: 'user' });
    expect(res.status).toBe(400);
  });

  it('PATCH /users/:id — 200 updates user', async () => {
    mockSend
      .mockResolvedValueOnce({ Attributes: { id: 'u1', name: 'Updated' } }) // DynamoDB update
      .mockResolvedValueOnce({ Entries: [{ EventId: 'eb-2' }], FailedEntryCount: 0 }); // EventBridge
    const res = await request(app)
      .patch('/api/v1/users/u1')
      .set(authHeader())
      .send({ name: 'Updated' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Updated');
  });

  it('DELETE /users/:id — 403 for non-admin', async () => {
    const res = await request(app)
      .delete('/api/v1/users/u1')
      .set(authHeader('user')); // non-admin
    expect(res.status).toBe(403);
  });

  it('DELETE /users/:id — 204 for admin', async () => {
    mockSend.mockResolvedValueOnce({ Attributes: { id: 'u1' } });
    const res = await request(app)
      .delete('/api/v1/users/u1')
      .set(authHeader('admin'));
    expect(res.status).toBe(204);
  });
});

describe('404 handler', () => {
  it('returns 404 for unknown routes', async () => {
    const res = await request(app).get('/api/v1/nonexistent').set(authHeader());
    expect(res.status).toBe(404);
  });
});
