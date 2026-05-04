'use strict';

const {
  SignUpCommand, ConfirmSignUpCommand, InitiateAuthCommand,
  RespondToAuthChallengeCommand, ForgotPasswordCommand,
  ConfirmForgotPasswordCommand, ChangePasswordCommand,
  AdminCreateUserCommand, AdminDeleteUserCommand,
  AdminGetUserCommand, AdminDisableUserCommand, AdminEnableUserCommand,
  AdminAddUserToGroupCommand, AdminRemoveUserFromGroupCommand,
  AdminListGroupsForUserCommand, AdminResetUserPasswordCommand,
  AdminUpdateUserAttributesCommand, ListUsersCommand,
  CreateGroupCommand, DeleteGroupCommand, ListGroupsCommand,
  GlobalSignOutCommand, RevokeTokenCommand,
  SetUserMFAPreferenceCommand, AssociateSoftwareTokenCommand,
  VerifySoftwareTokenCommand, GetUserCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { cognitoClient } = require('../config/aws');
const config            = require('../config/env');
const logger            = require('../utils/logger');

/**
 * Cognito Service
 * Patterns: sign-up/confirm, sign-in (SRP + tokens), MFA, forgot password,
 *           admin user management, groups, token revocation
 */
const CognitoService = {

  // ── Self-service auth ──────────────────────────────────────────────────────

  async signUp({ username, password, email, name, phone }) {
    const { UserSub, UserConfirmed } = await cognitoClient.send(new SignUpCommand({
      ClientId: config.cognito.clientId,
      Username: username,
      Password: password,
      UserAttributes: [
        { Name: 'email', Value: email },
        ...(name  ? [{ Name: 'name',         Value: name  }] : []),
        ...(phone ? [{ Name: 'phone_number', Value: phone }] : []),
      ],
    }));
    logger.info('Cognito user registered', { username, confirmed: UserConfirmed });
    return { userId: UserSub, confirmed: UserConfirmed };
  },

  async confirmSignUp({ username, code }) {
    await cognitoClient.send(new ConfirmSignUpCommand({
      ClientId:         config.cognito.clientId,
      Username:         username,
      ConfirmationCode: code,
    }));
    logger.info('Cognito sign-up confirmed', { username });
  },

  async signIn({ username, password }) {
    const { AuthenticationResult, ChallengeName, Session } = await cognitoClient.send(
      new InitiateAuthCommand({
        ClientId:  config.cognito.clientId,
        AuthFlow:  'USER_PASSWORD_AUTH',
        AuthParameters: { USERNAME: username, PASSWORD: password },
      }),
    );

    if (ChallengeName) {
      return { challenge: ChallengeName, session: Session };
    }

    logger.info('Cognito sign-in success', { username });
    return {
      accessToken:  AuthenticationResult.AccessToken,
      idToken:      AuthenticationResult.IdToken,
      refreshToken: AuthenticationResult.RefreshToken,
      expiresIn:    AuthenticationResult.ExpiresIn,
    };
  },

  async refreshTokens(refreshToken) {
    const { AuthenticationResult } = await cognitoClient.send(new InitiateAuthCommand({
      ClientId:  config.cognito.clientId,
      AuthFlow:  'REFRESH_TOKEN_AUTH',
      AuthParameters: { REFRESH_TOKEN: refreshToken },
    }));
    return {
      accessToken: AuthenticationResult.AccessToken,
      idToken:     AuthenticationResult.IdToken,
      expiresIn:   AuthenticationResult.ExpiresIn,
    };
  },

  async respondToChallenge({ username, challengeName, session, responses }) {
    const { AuthenticationResult } = await cognitoClient.send(
      new RespondToAuthChallengeCommand({
        ClientId:          config.cognito.clientId,
        ChallengeName:     challengeName,
        Session:           session,
        ChallengeResponses: { USERNAME: username, ...responses },
      }),
    );
    return {
      accessToken: AuthenticationResult?.AccessToken,
      idToken:     AuthenticationResult?.IdToken,
      refreshToken: AuthenticationResult?.RefreshToken,
    };
  },

  async forgotPassword(username) {
    await cognitoClient.send(new ForgotPasswordCommand({
      ClientId: config.cognito.clientId,
      Username: username,
    }));
    logger.info('Cognito forgot password initiated', { username });
  },

  async confirmForgotPassword({ username, code, newPassword }) {
    await cognitoClient.send(new ConfirmForgotPasswordCommand({
      ClientId:         config.cognito.clientId,
      Username:         username,
      ConfirmationCode: code,
      Password:         newPassword,
    }));
    logger.info('Cognito password reset complete', { username });
  },

  async changePassword({ accessToken, oldPassword, newPassword }) {
    await cognitoClient.send(new ChangePasswordCommand({
      AccessToken:      accessToken,
      PreviousPassword: oldPassword,
      ProposedPassword: newPassword,
    }));
  },

  async globalSignOut(accessToken) {
    await cognitoClient.send(new GlobalSignOutCommand({ AccessToken: accessToken }));
  },

  async revokeToken(token) {
    await cognitoClient.send(new RevokeTokenCommand({ ClientId: config.cognito.clientId, Token: token }));
  },

  // ── MFA ───────────────────────────────────────────────────────────────────

  async setupTOTP(accessToken) {
    const { SecretCode } = await cognitoClient.send(
      new AssociateSoftwareTokenCommand({ AccessToken: accessToken }),
    );
    return SecretCode;
  },

  async verifyTOTP({ accessToken, code, deviceName }) {
    const { Status } = await cognitoClient.send(new VerifySoftwareTokenCommand({
      AccessToken:   accessToken,
      UserCode:      code,
      FriendlyDeviceName: deviceName,
    }));
    return Status === 'SUCCESS';
  },

  async setMFAPreference({ accessToken, totpEnabled = true }) {
    await cognitoClient.send(new SetUserMFAPreferenceCommand({
      AccessToken: accessToken,
      SoftwareTokenMfaSettings: { Enabled: totpEnabled, PreferredMfa: totpEnabled },
    }));
  },

  // ── Admin ops ─────────────────────────────────────────────────────────────

  async adminCreateUser({ username, email, tempPassword, groups = [] }) {
    const { User } = await cognitoClient.send(new AdminCreateUserCommand({
      UserPoolId:        config.cognito.userPoolId,
      Username:          username,
      TemporaryPassword: tempPassword,
      UserAttributes:    [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
      MessageAction:     'SUPPRESS', // don't send Cognito welcome email (SES does it)
    }));
    logger.info('Cognito admin user created', { username });

    for (const group of groups) {
      await CognitoService.adminAddToGroup({ username, group });
    }
    return User;
  },

  async adminGetUser(username) {
    const user = await cognitoClient.send(new AdminGetUserCommand({
      UserPoolId: config.cognito.userPoolId,
      Username:   username,
    }));
    return {
      username:   user.Username,
      status:     user.UserStatus,
      enabled:    user.Enabled,
      created:    user.UserCreateDate,
      attributes: Object.fromEntries((user.UserAttributes || []).map((a) => [a.Name, a.Value])),
    };
  },

  async adminUpdateUser({ username, attributes }) {
    await cognitoClient.send(new AdminUpdateUserAttributesCommand({
      UserPoolId:     config.cognito.userPoolId,
      Username:       username,
      UserAttributes: Object.entries(attributes).map(([Name, Value]) => ({ Name, Value })),
    }));
  },

  async adminDisableUser(username) {
    await cognitoClient.send(new AdminDisableUserCommand({ UserPoolId: config.cognito.userPoolId, Username: username }));
    logger.info('Cognito user disabled', { username });
  },

  async adminEnableUser(username) {
    await cognitoClient.send(new AdminEnableUserCommand({ UserPoolId: config.cognito.userPoolId, Username: username }));
  },

  async adminDeleteUser(username) {
    await cognitoClient.send(new AdminDeleteUserCommand({ UserPoolId: config.cognito.userPoolId, Username: username }));
    logger.warn('Cognito user deleted', { username });
  },

  async adminResetPassword(username) {
    await cognitoClient.send(new AdminResetUserPasswordCommand({ UserPoolId: config.cognito.userPoolId, Username: username }));
  },

  async listUsers({ filter, limit = 60 } = {}) {
    const { Users } = await cognitoClient.send(new ListUsersCommand({
      UserPoolId: config.cognito.userPoolId,
      Filter:     filter,
      Limit:      limit,
    }));
    return (Users || []).map((u) => ({
      username:   u.Username,
      status:     u.UserStatus,
      enabled:    u.Enabled,
      created:    u.UserCreateDate,
      attributes: Object.fromEntries((u.Attributes || []).map((a) => [a.Name, a.Value])),
    }));
  },

  // ── Groups ────────────────────────────────────────────────────────────────

  async adminAddToGroup({ username, group }) {
    await cognitoClient.send(new AdminAddUserToGroupCommand({
      UserPoolId: config.cognito.userPoolId, Username: username, GroupName: group,
    }));
  },

  async adminRemoveFromGroup({ username, group }) {
    await cognitoClient.send(new AdminRemoveUserFromGroupCommand({
      UserPoolId: config.cognito.userPoolId, Username: username, GroupName: group,
    }));
  },

  async adminListUserGroups(username) {
    const { Groups } = await cognitoClient.send(new AdminListGroupsForUserCommand({
      UserPoolId: config.cognito.userPoolId, Username: username,
    }));
    return (Groups || []).map((g) => g.GroupName);
  },

  async createGroup({ name, description, roleArn, precedence = 0 }) {
    await cognitoClient.send(new CreateGroupCommand({
      UserPoolId:  config.cognito.userPoolId,
      GroupName:   name,
      Description: description,
      RoleArn:     roleArn,
      Precedence:  precedence,
    }));
  },

  async listGroups() {
    const { Groups } = await cognitoClient.send(new ListGroupsCommand({ UserPoolId: config.cognito.userPoolId }));
    return (Groups || []).map((g) => ({ name: g.GroupName, description: g.Description, precedence: g.Precedence }));
  },
};

module.exports = CognitoService;
