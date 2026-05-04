'use strict';

const { mockSend } = require('./setup');
let S3Service;

beforeEach(() => {
  jest.clearAllMocks();
  jest.resetModules();
  // Need to re-require after mock reset
  S3Service = require('../src/services/s3.service');
});

describe('S3Service', () => {
  describe('upload()', () => {
    it('calls PutObjectCommand with correct params', async () => {
      mockSend.mockResolvedValueOnce({});
      const result = await S3Service.upload({ key: 'test/file.txt', body: 'content', contentType: 'text/plain' });
      expect(mockSend).toHaveBeenCalledTimes(1);
      expect(result.key).toBe('test/file.txt');
      expect(result).toHaveProperty('url');
    });
  });

  describe('download()', () => {
    it('returns stream and metadata', async () => {
      const mockBody = { pipe: jest.fn() };
      mockSend.mockResolvedValueOnce({ Body: mockBody, ContentType: 'image/png', ContentLength: 1024 });
      const result = await S3Service.download({ key: 'test/image.png' });
      expect(result.stream).toBe(mockBody);
      expect(result.contentType).toBe('image/png');
    });
  });

  describe('head()', () => {
    it('returns exists: true for found object', async () => {
      mockSend.mockResolvedValueOnce({ ContentType: 'text/plain', ContentLength: 100 });
      const result = await S3Service.head({ key: 'exists.txt' });
      expect(result.exists).toBe(true);
      expect(result.contentType).toBe('text/plain');
    });

    it('returns exists: false for NotFound error', async () => {
      const err  = new Error('Not Found');
      err.name   = 'NotFound';
      mockSend.mockRejectedValueOnce(err);
      const result = await S3Service.head({ key: 'missing.txt' });
      expect(result.exists).toBe(false);
    });
  });

  describe('list()', () => {
    it('returns objects array and pagination info', async () => {
      mockSend.mockResolvedValueOnce({
        Contents:      [{ Key: 'a.txt', Size: 100, LastModified: new Date(), ETag: '"abc"' }],
        IsTruncated:   false,
      });
      const result = await S3Service.list({ prefix: '' });
      expect(result.objects).toHaveLength(1);
      expect(result.objects[0].key).toBe('a.txt');
      expect(result.isTruncated).toBe(false);
    });
  });

  describe('buildKey()', () => {
    it('builds a safe, namespaced key', () => {
      const key = S3Service.buildKey({ prefix: 'uploads', filename: 'my file (1).jpg', userId: 'u1' });
      expect(key).toMatch(/^uploads\/\d{4}-\d{2}-\d{2}\/u1\//);
      expect(key).not.toContain(' ');
      expect(key).not.toContain('(');
    });
  });

  describe('delete()', () => {
    it('calls DeleteObjectCommand', async () => {
      mockSend.mockResolvedValueOnce({});
      await expect(S3Service.delete({ key: 'to-delete.txt' })).resolves.not.toThrow();
      expect(mockSend).toHaveBeenCalledTimes(1);
    });
  });
});
