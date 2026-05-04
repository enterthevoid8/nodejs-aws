'use strict';

const {
  EncryptCommand, DecryptCommand, ReEncryptCommand,
  GenerateDataKeyCommand, GenerateDataKeyWithoutPlaintextCommand,
  SignCommand, VerifyCommand,
  CreateKeyCommand, DescribeKeyCommand, ListKeysCommand,
  EnableKeyCommand, DisableKeyCommand, ScheduleKeyDeletionCommand,
  CreateAliasCommand, ListAliasesCommand,
  GenerateRandomCommand,
} = require('@aws-sdk/client-kms');
const { kmsClient } = require('../config/aws');
const config        = require('../config/env');
const logger        = require('../utils/logger');

/**
 * KMS Service
 * Patterns: encrypt/decrypt blobs, envelope encryption with data keys,
 *           signing/verification, random byte generation, key management
 */
const KMSService = {

  // ── Encrypt / Decrypt ─────────────────────────────────────────────────────

  async encrypt(plaintext, keyId = config.kms.keyId) {
    const input = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
    const { CiphertextBlob } = await kmsClient.send(new EncryptCommand({
      KeyId:     keyId,
      Plaintext: input,
    }));
    return Buffer.from(CiphertextBlob).toString('base64');
  },

  async decrypt(ciphertextBase64) {
    const { Plaintext } = await kmsClient.send(new DecryptCommand({
      CiphertextBlob: Buffer.from(ciphertextBase64, 'base64'),
    }));
    return Buffer.from(Plaintext).toString('utf8');
  },

  async reEncrypt({ ciphertextBase64, destinationKeyId }) {
    const { CiphertextBlob } = await kmsClient.send(new ReEncryptCommand({
      CiphertextBlob:   Buffer.from(ciphertextBase64, 'base64'),
      DestinationKeyId: destinationKeyId,
    }));
    return Buffer.from(CiphertextBlob).toString('base64');
  },

  // ── Envelope encryption (best practice for large data) ────────────────────
  /**
   * Generate a data key for envelope encryption.
   * Returns both the plaintext key (use for encryption) and the
   * encrypted key (store alongside data, use to decrypt later).
   */
  async generateDataKey(keyId = config.kms.keyId, keySpec = 'AES_256') {
    const { Plaintext, CiphertextBlob } = await kmsClient.send(new GenerateDataKeyCommand({
      KeyId:   keyId,
      KeySpec: keySpec,
    }));
    return {
      plaintextKey:  Buffer.from(Plaintext),        // use this to encrypt your data
      encryptedKey:  Buffer.from(CiphertextBlob).toString('base64'), // store this
    };
  },

  /** Get only the encrypted data key (for caching / offline encryption). */
  async generateDataKeyWithoutPlaintext(keyId = config.kms.keyId) {
    const { CiphertextBlob } = await kmsClient.send(new GenerateDataKeyWithoutPlaintextCommand({
      KeyId:   keyId,
      KeySpec: 'AES_256',
    }));
    return Buffer.from(CiphertextBlob).toString('base64');
  },

  // ── Signing / Verification ────────────────────────────────────────────────

  async sign({ message, keyId = config.kms.signingKeyId, algorithm = 'RSASSA_PKCS1_V1_5_SHA_256' }) {
    const messageBuffer = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
    const { Signature } = await kmsClient.send(new SignCommand({
      KeyId:            keyId,
      Message:          messageBuffer,
      MessageType:      'RAW',
      SigningAlgorithm: algorithm,
    }));
    return Buffer.from(Signature).toString('base64');
  },

  async verify({ message, signature, keyId = config.kms.signingKeyId, algorithm = 'RSASSA_PKCS1_V1_5_SHA_256' }) {
    const messageBuffer   = typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
    const signatureBuffer = Buffer.from(signature, 'base64');
    const { SignatureValid } = await kmsClient.send(new VerifyCommand({
      KeyId:            keyId,
      Message:          messageBuffer,
      MessageType:      'RAW',
      Signature:        signatureBuffer,
      SigningAlgorithm: algorithm,
    }));
    return SignatureValid;
  },

  // ── Random bytes ─────────────────────────────────────────────────────────
  async generateRandom(numberOfBytes = 32) {
    const { Plaintext } = await kmsClient.send(new GenerateRandomCommand({ NumberOfBytes: numberOfBytes }));
    return Buffer.from(Plaintext);
  },

  // ── Key management ────────────────────────────────────────────────────────

  async createKey({ description, keyUsage = 'ENCRYPT_DECRYPT', origin = 'AWS_KMS', tags = [] }) {
    const { KeyMetadata } = await kmsClient.send(new CreateKeyCommand({
      Description: description,
      KeyUsage:    keyUsage,
      Origin:      origin,
      Tags:        tags.map(([TagKey, TagValue]) => ({ TagKey, TagValue })),
    }));
    logger.info('KMS key created', { keyId: KeyMetadata.KeyId });
    return KeyMetadata;
  },

  async describeKey(keyId) {
    const { KeyMetadata } = await kmsClient.send(new DescribeKeyCommand({ KeyId: keyId }));
    return KeyMetadata;
  },

  async listKeys() {
    const { Keys } = await kmsClient.send(new ListKeysCommand({}));
    return Keys || [];
  },

  async createAlias({ aliasName, keyId }) {
    await kmsClient.send(new CreateAliasCommand({ AliasName: aliasName, TargetKeyId: keyId }));
  },

  async listAliases() {
    const { Aliases } = await kmsClient.send(new ListAliasesCommand({}));
    return Aliases || [];
  },

  async scheduleKeyDeletion({ keyId, pendingWindowDays = 30 }) {
    const { DeletionDate } = await kmsClient.send(new ScheduleKeyDeletionCommand({
      KeyId:               keyId,
      PendingWindowInDays: pendingWindowDays,
    }));
    logger.warn('KMS key scheduled for deletion', { keyId, deletionDate: DeletionDate });
    return DeletionDate;
  },
};

module.exports = KMSService;
