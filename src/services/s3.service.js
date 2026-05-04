'use strict';

const {
  PutObjectCommand, GetObjectCommand, DeleteObjectCommand,
  DeleteObjectsCommand, ListObjectsV2Command, CopyObjectCommand,
  HeadObjectCommand,
} = require('@aws-sdk/client-s3');
const { Upload }          = require('@aws-sdk/lib-storage');
const { getSignedUrl }    = require('@aws-sdk/s3-request-presigner');
const { s3Client }        = require('../config/aws');
const config              = require('../config/env');
const logger              = require('../utils/logger');

/**
 * S3 Service
 * Patterns: upload, stream upload, presigned GET/PUT, multipart, list, delete, copy
 */
const S3Service = {

  // ── Simple upload (≤5 MB) ─────────────────────────────────────────────────
  async upload({ bucket = config.s3.bucketUploads, key, body, contentType, metadata = {} }) {
    await s3Client.send(new PutObjectCommand({
      Bucket:      bucket,
      Key:         key,
      Body:        body,
      ContentType: contentType,
      Metadata:    metadata,
      ServerSideEncryption: 'AES256',
    }));
    logger.debug('S3 upload complete', { bucket, key });
    return { bucket, key, url: `https://${bucket}.s3.${config.aws.region}.amazonaws.com/${key}` };
  },

  // ── Multipart upload (large files, streams) ───────────────────────────────
  async uploadMultipart({ bucket = config.s3.bucketUploads, key, body, contentType, onProgress }) {
    const upload = new Upload({
      client: s3Client,
      params: {
        Bucket:      bucket,
        Key:         key,
        Body:        body,
        ContentType: contentType,
        ServerSideEncryption: 'AES256',
      },
      queueSize:    4,   // concurrent parts
      partSize:     5 * 1024 * 1024, // 5 MB per part
      leavePartsOnError: false,
    });

    if (onProgress) upload.on('httpUploadProgress', onProgress);

    const result = await upload.done();
    logger.info('S3 multipart upload complete', { bucket, key, location: result.Location });
    return result;
  },

  // ── Download (returns stream) ─────────────────────────────────────────────
  async download({ bucket = config.s3.bucketUploads, key }) {
    const response = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return {
      stream:      response.Body,
      contentType: response.ContentType,
      contentLength: response.ContentLength,
      metadata:    response.Metadata,
      lastModified: response.LastModified,
    };
  },

  // ── Head (metadata only, no body) ────────────────────────────────────────
  async head({ bucket = config.s3.bucketUploads, key }) {
    try {
      const r = await s3Client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { exists: true, contentType: r.ContentType, contentLength: r.ContentLength, metadata: r.Metadata, lastModified: r.LastModified };
    } catch (err) {
      if (err.name === 'NotFound') return { exists: false };
      throw err;
    }
  },

  // ── Presigned GET URL (share private files) ───────────────────────────────
  async getPresignedGetUrl({ bucket = config.s3.bucketUploads, key, expiresIn = config.s3.presignedExpiry }) {
    const url = await getSignedUrl(
      s3Client,
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn },
    );
    logger.debug('Presigned GET URL generated', { bucket, key, expiresIn });
    return url;
  },

  // ── Presigned PUT URL (client-side direct uploads) ────────────────────────
  async getPresignedPutUrl({ bucket = config.s3.bucketUploads, key, contentType, expiresIn = config.s3.presignedExpiry }) {
    const url = await getSignedUrl(
      s3Client,
      new PutObjectCommand({
        Bucket:      bucket,
        Key:         key,
        ContentType: contentType,
        ServerSideEncryption: 'AES256',
      }),
      { expiresIn },
    );
    logger.debug('Presigned PUT URL generated', { bucket, key, expiresIn });
    return { url, key, expiresIn };
  },

  // ── List objects with prefix ──────────────────────────────────────────────
  async list({ bucket = config.s3.bucketUploads, prefix = '', maxKeys = 100, continuationToken }) {
    const response = await s3Client.send(new ListObjectsV2Command({
      Bucket:            bucket,
      Prefix:            prefix,
      MaxKeys:           maxKeys,
      ContinuationToken: continuationToken,
    }));

    return {
      objects:             (response.Contents || []).map((o) => ({
        key:          o.Key,
        size:         o.Size,
        lastModified: o.LastModified,
        etag:         o.ETag,
      })),
      isTruncated:       response.IsTruncated,
      nextContinuationToken: response.NextContinuationToken,
    };
  },

  // ── Delete single object ──────────────────────────────────────────────────
  async delete({ bucket = config.s3.bucketUploads, key }) {
    await s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    logger.debug('S3 object deleted', { bucket, key });
  },

  // ── Batch delete (up to 1000 keys) ───────────────────────────────────────
  async deleteBatch({ bucket = config.s3.bucketUploads, keys }) {
    if (!keys.length) return;
    const chunks = [];
    for (let i = 0; i < keys.length; i += 1000) chunks.push(keys.slice(i, i + 1000));

    const results = [];
    for (const chunk of chunks) {
      const r = await s3Client.send(new DeleteObjectsCommand({
        Bucket: bucket,
        Delete: { Objects: chunk.map((k) => ({ Key: k })), Quiet: false },
      }));
      results.push(...(r.Deleted || []), ...(r.Errors || []));
    }
    logger.info('S3 batch delete complete', { bucket, deleted: keys.length });
    return results;
  },

  // ── Copy object ──────────────────────────────────────────────────────────
  async copy({ sourceBucket, sourceKey, destBucket, destKey }) {
    await s3Client.send(new CopyObjectCommand({
      CopySource:          `${sourceBucket}/${sourceKey}`,
      Bucket:              destBucket,
      Key:                 destKey,
      ServerSideEncryption: 'AES256',
    }));
    logger.debug('S3 object copied', { from: `${sourceBucket}/${sourceKey}`, to: `${destBucket}/${destKey}` });
  },

  // ── Generate a unique S3 key ──────────────────────────────────────────────
  buildKey({ prefix = 'uploads', filename, userId }) {
    const date = new Date().toISOString().split('T')[0];
    const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    return `${prefix}/${date}/${userId}/${Date.now()}-${safe}`;
  },
};

module.exports = S3Service;
