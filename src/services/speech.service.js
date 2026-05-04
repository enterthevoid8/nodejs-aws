'use strict';

// ─────────────────────────────────────────────────────────────────────────────
//  Polly Service — text-to-speech synthesis
// ─────────────────────────────────────────────────────────────────────────────
const {
  SynthesizeSpeechCommand, StartSpeechSynthesisTaskCommand,
  GetSpeechSynthesisTaskCommand, ListSpeechSynthesisTasksCommand,
  DescribeVoicesCommand,
} = require('@aws-sdk/client-polly');
const { pollyClient } = require('../config/aws');
const logger          = require('../utils/logger');

const PollyService = {
  /** Synthesize speech — returns an audio stream */
  async synthesize({
    text,
    voiceId       = 'Joanna',
    engine        = 'neural', // 'neural' | 'standard'
    outputFormat  = 'mp3',
    sampleRate    = '24000',
    languageCode  = 'en-US',
    speechMarkTypes,
    textType      = 'text', // 'text' | 'ssml'
  }) {
    const { AudioStream, ContentType, RequestCharacters } = await pollyClient.send(
      new SynthesizeSpeechCommand({
        Text:         text,
        VoiceId:      voiceId,
        Engine:       engine,
        OutputFormat: outputFormat,
        SampleRate:   sampleRate,
        LanguageCode: languageCode,
        TextType:     textType,
        ...(speechMarkTypes && { SpeechMarkTypes: speechMarkTypes }),
      }),
    );
    logger.debug('Polly speech synthesized', { voiceId, chars: RequestCharacters, contentType: ContentType });
    return { stream: AudioStream, contentType: ContentType, characters: RequestCharacters };
  },

  /** Async synthesis task — for long texts, saves to S3 */
  async startSynthesisTask({
    text, voiceId = 'Joanna', engine = 'neural', outputFormat = 'mp3',
    s3Bucket, s3KeyPrefix, languageCode = 'en-US', snsTopicArn,
  }) {
    const { SynthesisTask } = await pollyClient.send(new StartSpeechSynthesisTaskCommand({
      Text:             text,
      VoiceId:          voiceId,
      Engine:           engine,
      OutputFormat:     outputFormat,
      OutputS3BucketName: s3Bucket,
      OutputS3KeyPrefix:  s3KeyPrefix,
      LanguageCode:     languageCode,
      ...(snsTopicArn && { SnsTopicArn: snsTopicArn }),
    }));
    logger.info('Polly synthesis task started', { taskId: SynthesisTask?.TaskId });
    return { taskId: SynthesisTask?.TaskId, status: SynthesisTask?.TaskStatus, outputUri: SynthesisTask?.OutputUri };
  },

  async getTaskStatus(taskId) {
    const { SynthesisTask } = await pollyClient.send(new GetSpeechSynthesisTaskCommand({ TaskId: taskId }));
    return { taskId: SynthesisTask?.TaskId, status: SynthesisTask?.TaskStatus, outputUri: SynthesisTask?.OutputUri };
  },

  async listVoices({ languageCode, engine = 'neural' } = {}) {
    const { Voices } = await pollyClient.send(new DescribeVoicesCommand({
      Engine: engine,
      ...(languageCode && { LanguageCode: languageCode }),
    }));
    return (Voices || []).map((v) => ({
      id:              v.Id,
      name:            v.Name,
      gender:          v.Gender,
      languageCode:    v.LanguageCode,
      languageName:    v.LanguageName,
      engines:         v.SupportedEngines,
    }));
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Transcribe Service — speech-to-text
// ─────────────────────────────────────────────────────────────────────────────
const {
  StartTranscriptionJobCommand, GetTranscriptionJobCommand,
  ListTranscriptionJobsCommand, DeleteTranscriptionJobCommand,
  StartMedicalTranscriptionJobCommand,
  CreateVocabularyCommand, GetVocabularyCommand,
  ListVocabulariesCommand, UpdateVocabularyCommand, DeleteVocabularyCommand,
  StartStreamTranscriptionCommand,
} = require('@aws-sdk/client-transcribe');
const { transcribeClient } = require('../config/aws');

const TranscribeService = {
  async startJob({
    jobName, mediaUri, mediaFormat = 'mp3', languageCode = 'en-US',
    vocabularyName, outputBucket, outputKey, settings = {}, identifySpeakers = false,
  }) {
    const { TranscriptionJob } = await transcribeClient.send(new StartTranscriptionJobCommand({
      TranscriptionJobName: jobName,
      Media:                { MediaFileUri: mediaUri },
      MediaFormat:          mediaFormat,
      LanguageCode:         languageCode,
      ...(vocabularyName && { Settings: { VocabularyName: vocabularyName, ...settings } }),
      ...(outputBucket   && { OutputBucketName: outputBucket, OutputKey: outputKey }),
      Settings: {
        ...settings,
        ShowSpeakerLabels: identifySpeakers,
        MaxSpeakerLabels:  identifySpeakers ? 10 : undefined,
      },
    }));
    logger.info('Transcribe job started', { jobName });
    return { jobName: TranscriptionJob?.TranscriptionJobName, status: TranscriptionJob?.TranscriptionJobStatus };
  },

  async getJob(jobName) {
    const { TranscriptionJob } = await transcribeClient.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobName }));
    return {
      jobName:   TranscriptionJob?.TranscriptionJobName,
      status:    TranscriptionJob?.TranscriptionJobStatus,
      transcriptUri: TranscriptionJob?.Transcript?.TranscriptFileUri,
      failureReason: TranscriptionJob?.FailureReason,
      completedAt:   TranscriptionJob?.CompletionTime,
      languageCode:  TranscriptionJob?.LanguageCode,
    };
  },

  async listJobs({ status, jobNameContains } = {}) {
    const { TranscriptionJobSummaries } = await transcribeClient.send(new ListTranscriptionJobsCommand({
      ...(status          && { Status: status }),
      ...(jobNameContains && { JobNameContains: jobNameContains }),
    }));
    return (TranscriptionJobSummaries || []).map((j) => ({
      jobName:    j.TranscriptionJobName,
      status:     j.TranscriptionJobStatus,
      language:   j.LanguageCode,
      created:    j.CreationTime,
      completed:  j.CompletionTime,
    }));
  },

  async waitForJob(jobName, { pollIntervalMs = 5000, timeoutMs = 300_000 } = {}) {
    const start = Date.now();
    const terminal = new Set(['COMPLETED', 'FAILED']);
    while (Date.now() - start < timeoutMs) {
      const job = await TranscribeService.getJob(jobName);
      if (terminal.has(job.status)) {
        if (job.status === 'FAILED') throw new Error(`Transcription failed: ${job.failureReason}`);
        return job;
      }
      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }
    throw new Error(`Transcription job timed out after ${timeoutMs}ms`);
  },

  async createVocabulary({ name, languageCode, phrases }) {
    const { VocabularyName, VocabularyState } = await transcribeClient.send(new CreateVocabularyCommand({
      VocabularyName: name,
      LanguageCode:   languageCode,
      Phrases:        phrases,
    }));
    logger.info('Transcribe vocabulary created', { name });
    return { name: VocabularyName, state: VocabularyState };
  },
};

// ─────────────────────────────────────────────────────────────────────────────
//  Lex v2 Service — chatbot interactions
// ─────────────────────────────────────────────────────────────────────────────
const {
  RecognizeTextCommand, RecognizeUtteranceCommand,
  DeleteSessionCommand, GetSessionCommand,
  PutSessionCommand,
} = require('@aws-sdk/client-lex-runtime-v2');
const { lexClient } = require('../config/aws');

const LexService = {
  /** Send a text message to a Lex bot */
  async recognizeText({ botId, botAliasId, localeId = 'en_US', sessionId, text, sessionAttributes = {}, requestAttributes = {} }) {
    const { messages, sessionState, interpretations, requestAttributes: ra } = await lexClient.send(
      new RecognizeTextCommand({
        botId,
        botAliasId,
        localeId,
        sessionId,
        text,
        sessionState: Object.keys(sessionAttributes).length
          ? { sessionAttributes }
          : undefined,
        requestAttributes: Object.keys(requestAttributes).length ? requestAttributes : undefined,
      }),
    );
    return {
      messages:        (messages || []).map((m) => ({ content: m.content, contentType: m.contentType })),
      sessionState:    sessionState,
      topIntent:       interpretations?.[0]?.intent?.name,
      topIntentScore:  interpretations?.[0]?.nluConfidence?.score,
      allIntents:      (interpretations || []).map((i) => ({
        intent:     i.intent?.name,
        confidence: i.nluConfidence?.score,
        state:      i.intent?.state,
      })),
    };
  },

  /** Get current session state */
  async getSession({ botId, botAliasId, localeId = 'en_US', sessionId }) {
    const session = await lexClient.send(new GetSessionCommand({ botId, botAliasId, localeId, sessionId }));
    return { sessionId: session.sessionId, sessionState: session.sessionState };
  },

  /** Delete a session (end conversation) */
  async deleteSession({ botId, botAliasId, localeId = 'en_US', sessionId }) {
    await lexClient.send(new DeleteSessionCommand({ botId, botAliasId, localeId, sessionId }));
    logger.debug('Lex session deleted', { sessionId });
  },

  /** Inject context or attributes into a session */
  async putSession({ botId, botAliasId, localeId = 'en_US', sessionId, sessionAttributes, activeContexts = [] }) {
    await lexClient.send(new PutSessionCommand({
      botId, botAliasId, localeId, sessionId,
      sessionState: { sessionAttributes, activeContexts },
    }));
  },
};

module.exports = { PollyService, TranscribeService, LexService };
