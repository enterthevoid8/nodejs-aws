'use strict';

const {
  AssumeRoleCommand, AssumeRoleWithWebIdentityCommand,
  GetCallerIdentityCommand, GetSessionTokenCommand,
  GetFederationTokenCommand, DecodeAuthorizationMessageCommand,
} = require('@aws-sdk/client-sts');
const { stsClient } = require('../config/aws');
const logger        = require('../utils/logger');

/**
 * STS Service
 * Patterns: assume role (cross-account, CI/CD), caller identity,
 *           web identity federation, MFA session tokens,
 *           decode authorization failure messages
 */
const STSService = {

  // ── Get current caller identity ───────────────────────────────────────────
  async getCallerIdentity() {
    const { Account, Arn, UserId } = await stsClient.send(new GetCallerIdentityCommand({}));
    return { account: Account, arn: Arn, userId: UserId };
  },

  // ── Assume a role ─────────────────────────────────────────────────────────
  async assumeRole({ roleArn, sessionName, durationSeconds = 3600, externalId, sessionTags = [], policy }) {
    const { Credentials, AssumedRoleUser } = await stsClient.send(new AssumeRoleCommand({
      RoleArn:         roleArn,
      RoleSessionName: sessionName || `session-${Date.now()}`,
      DurationSeconds: durationSeconds,
      ...(externalId   && { ExternalId: externalId }),
      ...(policy       && { Policy: typeof policy === 'object' ? JSON.stringify(policy) : policy }),
      ...(sessionTags.length && {
        Tags: sessionTags.map(([Key, Value]) => ({ Key, Value })),
      }),
    }));

    logger.info('STS role assumed', { roleArn, sessionName: AssumedRoleUser?.Arn });
    return {
      accessKeyId:     Credentials.AccessKeyId,
      secretAccessKey: Credentials.SecretAccessKey,
      sessionToken:    Credentials.SessionToken,
      expiration:      Credentials.Expiration,
      roleArn:         AssumedRoleUser?.Arn,
    };
  },

  // ── Assume role via OIDC/web identity (Cognito, GitHub Actions, etc.) ─────
  async assumeRoleWithWebIdentity({ roleArn, sessionName, webIdentityToken, durationSeconds = 3600 }) {
    const { Credentials } = await stsClient.send(new AssumeRoleWithWebIdentityCommand({
      RoleArn:          roleArn,
      RoleSessionName:  sessionName,
      WebIdentityToken: webIdentityToken,
      DurationSeconds:  durationSeconds,
    }));
    logger.info('STS web identity role assumed', { roleArn });
    return {
      accessKeyId:     Credentials.AccessKeyId,
      secretAccessKey: Credentials.SecretAccessKey,
      sessionToken:    Credentials.SessionToken,
      expiration:      Credentials.Expiration,
    };
  },

  // ── Get MFA-enforced session token ────────────────────────────────────────
  async getSessionToken({ durationSeconds = 900, mfaSerial, mfaToken }) {
    const { Credentials } = await stsClient.send(new GetSessionTokenCommand({
      DurationSeconds: durationSeconds,
      ...(mfaSerial && mfaToken && {
        SerialNumber: mfaSerial,
        TokenCode:    mfaToken,
      }),
    }));
    return {
      accessKeyId:     Credentials.AccessKeyId,
      secretAccessKey: Credentials.SecretAccessKey,
      sessionToken:    Credentials.SessionToken,
      expiration:      Credentials.Expiration,
    };
  },

  // ── Federation token (for granting temporary AWS console access) ──────────
  async getFederationToken({ name, durationSeconds = 3600, policy }) {
    const { Credentials, FederatedUser } = await stsClient.send(new GetFederationTokenCommand({
      Name:            name,
      DurationSeconds: durationSeconds,
      ...(policy && { Policy: typeof policy === 'object' ? JSON.stringify(policy) : policy }),
    }));
    return {
      accessKeyId:     Credentials.AccessKeyId,
      secretAccessKey: Credentials.SecretAccessKey,
      sessionToken:    Credentials.SessionToken,
      expiration:      Credentials.Expiration,
      federatedUser:   FederatedUser?.Arn,
    };
  },

  // ── Decode access denied error message ────────────────────────────────────
  async decodeAuthorizationMessage(encodedMessage) {
    const { DecodedMessage } = await stsClient.send(
      new DecodeAuthorizationMessageCommand({ EncodedMessage: encodedMessage }),
    );
    try { return JSON.parse(DecodedMessage); } catch { return DecodedMessage; }
  },

  // ── Helper: build an AWS client using assumed-role credentials ────────────
  buildClientConfig(credentials) {
    return {
      credentials: {
        accessKeyId:     credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
        sessionToken:    credentials.sessionToken,
      },
    };
  },
};

module.exports = STSService;
