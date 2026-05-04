'use strict';

const {
  SendMessagesCommand, SendOTPMessageCommand, VerifyOTPMessageCommand,
  GetApplicationCommand, CreateSegmentCommand,
  CreateCampaignCommand, GetCampaignCommand,
  PutEventsCommand, UpdateEndpointCommand, GetEndpointCommand,
  CreateAppCommand, GetAppsCommand,
} = require('@aws-sdk/client-pinpoint');
const { pinpointClient } = require('../config/aws');
const config             = require('../config/env');
const logger             = require('../utils/logger');

/**
 * Pinpoint Service
 * Patterns: transactional SMS/email/push, OTP verification,
 *           endpoint tracking, event analytics, campaign targeting
 */
const PinpointService = {

  // ── Send SMS ──────────────────────────────────────────────────────────────
  async sendSMS({ phoneNumber, message, senderId, messageType = 'TRANSACTIONAL' }) {
    const { MessageResponse } = await pinpointClient.send(new SendMessagesCommand({
      ApplicationId: config.pinpoint.appId,
      MessageRequest: {
        Addresses: { [phoneNumber]: { ChannelType: 'SMS' } },
        MessageConfiguration: {
          SMSMessage: {
            Body:        message,
            SenderId:    senderId,
            MessageType: messageType,
          },
        },
      },
    }));

    const result = MessageResponse.Result?.[phoneNumber];
    logger.info('Pinpoint SMS sent', { phoneNumber: phoneNumber.slice(0, -4) + '****', status: result?.DeliveryStatus });
    return { messageId: result?.MessageId, status: result?.DeliveryStatus, statusCode: result?.StatusCode };
  },

  // ── Send Email via Pinpoint ───────────────────────────────────────────────
  async sendEmail({ toAddress, fromAddress, subject, htmlBody, textBody }) {
    const { MessageResponse } = await pinpointClient.send(new SendMessagesCommand({
      ApplicationId: config.pinpoint.appId,
      MessageRequest: {
        Addresses: { [toAddress]: { ChannelType: 'EMAIL' } },
        MessageConfiguration: {
          EmailMessage: {
            FromAddress: fromAddress || `noreply@${process.env.ROUTE53_DOMAIN || 'example.com'}`,
            SimpleEmail: {
              Subject:  { Charset: 'UTF-8', Data: subject },
              HtmlPart: { Charset: 'UTF-8', Data: htmlBody },
              TextPart: { Charset: 'UTF-8', Data: textBody || '' },
            },
          },
        },
      },
    }));

    const result = MessageResponse.Result?.[toAddress];
    logger.info('Pinpoint email sent', { toAddress, status: result?.DeliveryStatus });
    return { messageId: result?.MessageId, status: result?.DeliveryStatus };
  },

  // ── Send push notification ────────────────────────────────────────────────
  async sendPush({ endpoint, title, body, data = {} }) {
    const { MessageResponse } = await pinpointClient.send(new SendMessagesCommand({
      ApplicationId: config.pinpoint.appId,
      MessageRequest: {
        Addresses: { [endpoint]: { ChannelType: 'GCM' } }, // or APNS for iOS
        MessageConfiguration: {
          GCMMessage: {
            Title: title,
            Body:  body,
            Data:  Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])),
          },
        },
      },
    }));
    return MessageResponse.Result?.[endpoint];
  },

  // ── OTP (SMS verification) ────────────────────────────────────────────────
  async sendOTP({ phoneNumber, brandName, referenceId, validityPeriod = 10, codeLength = 6 }) {
    const { MessageResponse } = await pinpointClient.send(new SendOTPMessageCommand({
      ApplicationId: config.pinpoint.appId,
      SendOTPMessageRequestParameters: {
        Channel:         'SMS',
        DestinationIdentity: phoneNumber,
        BrandName:       brandName || 'MyApp',
        ReferenceId:     referenceId,
        ValidityPeriod:  validityPeriod,
        CodeLength:      codeLength,
        Language:        'en-US',
      },
    }));
    logger.info('Pinpoint OTP sent', { referenceId });
    return MessageResponse;
  },

  async verifyOTP({ phoneNumber, referenceId, otp }) {
    const { VerificationResponse } = await pinpointClient.send(new VerifyOTPMessageCommand({
      ApplicationId: config.pinpoint.appId,
      VerifyOTPMessageRequestParameters: {
        DestinationIdentity: phoneNumber,
        ReferenceId:         referenceId,
        Otp:                 otp,
      },
    }));
    return VerificationResponse?.Valid || false;
  },

  // ── Endpoint management ───────────────────────────────────────────────────
  async updateEndpoint({ endpointId, userId, channelType, address, attributes = {} }) {
    await pinpointClient.send(new UpdateEndpointCommand({
      ApplicationId: config.pinpoint.appId,
      EndpointId:    endpointId,
      EndpointRequest: {
        UserId:      userId,
        ChannelType: channelType,
        Address:     address,
        Attributes:  Object.fromEntries(Object.entries(attributes).map(([k, v]) => [k, Array.isArray(v) ? v : [String(v)]])),
        OptOut:      'NONE',
      },
    }));
  },

  async getEndpoint(endpointId) {
    const { EndpointResponse } = await pinpointClient.send(new GetEndpointCommand({
      ApplicationId: config.pinpoint.appId,
      EndpointId:    endpointId,
    }));
    return EndpointResponse;
  },

  // ── Analytics event tracking ──────────────────────────────────────────────
  async trackEvent({ endpointId, eventType, properties = {}, metrics = {} }) {
    await pinpointClient.send(new PutEventsCommand({
      ApplicationId: config.pinpoint.appId,
      EventsRequest: {
        BatchItem: {
          [endpointId]: {
            Endpoint: {},
            Events: {
              [eventType]: {
                EventType:  eventType,
                Timestamp:  new Date().toISOString(),
                Attributes: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, String(v)])),
                Metrics:    metrics,
              },
            },
          },
        },
      },
    }));
    logger.debug('Pinpoint event tracked', { endpointId, eventType });
  },
};

module.exports = PinpointService;
