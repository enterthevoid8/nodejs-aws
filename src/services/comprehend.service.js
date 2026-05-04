'use strict';

const {
  DetectSentimentCommand, DetectEntitiesCommand,
  DetectKeyPhrasesCommand, DetectDominantLanguageCommand,
  DetectSyntaxCommand, DetectTargetedSentimentCommand,
  BatchDetectSentimentCommand, BatchDetectEntitiesCommand,
  BatchDetectKeyPhrasesCommand,
  StartTopicsDetectionJobCommand, DescribeTopicsDetectionJobCommand,
  ClassifyDocumentCommand, CreateDocumentClassifierCommand,
} = require('@aws-sdk/client-comprehend');
const { comprehendClient } = require('../config/aws');
const logger               = require('../utils/logger');

/**
 * Comprehend Service
 * Patterns: sentiment analysis, NER, key phrases, language detection,
 *           syntax analysis, batch processing, topic modelling
 */
const ComprehendService = {

  // ── Sentiment analysis ────────────────────────────────────────────────────
  async detectSentiment(text, language = 'en') {
    const { Sentiment, SentimentScore } = await comprehendClient.send(new DetectSentimentCommand({
      Text:         text,
      LanguageCode: language,
    }));
    return {
      sentiment: Sentiment.toLowerCase(),  // 'positive' | 'negative' | 'neutral' | 'mixed'
      scores:    {
        positive: SentimentScore.Positive,
        negative: SentimentScore.Negative,
        neutral:  SentimentScore.Neutral,
        mixed:    SentimentScore.Mixed,
      },
    };
  },

  // ── Named entity recognition ──────────────────────────────────────────────
  async detectEntities(text, language = 'en') {
    const { Entities } = await comprehendClient.send(new DetectEntitiesCommand({
      Text:         text,
      LanguageCode: language,
    }));
    return (Entities || []).map((e) => ({
      text:       e.Text,
      type:       e.Type,      // PERSON, LOCATION, ORGANIZATION, DATE, QUANTITY, etc.
      score:      e.Score,
      beginOffset: e.BeginOffset,
      endOffset:   e.EndOffset,
    }));
  },

  // ── Key phrase extraction ─────────────────────────────────────────────────
  async detectKeyPhrases(text, language = 'en') {
    const { KeyPhrases } = await comprehendClient.send(new DetectKeyPhrasesCommand({
      Text:         text,
      LanguageCode: language,
    }));
    return (KeyPhrases || [])
      .sort((a, b) => b.Score - a.Score)
      .map((k) => ({ phrase: k.Text, score: k.Score }));
  },

  // ── Language detection ────────────────────────────────────────────────────
  async detectLanguage(text) {
    const { Languages } = await comprehendClient.send(new DetectDominantLanguageCommand({ Text: text }));
    const sorted = (Languages || []).sort((a, b) => b.Score - a.Score);
    return {
      dominant:   sorted[0]?.LanguageCode,
      confidence: sorted[0]?.Score,
      all:        sorted.map((l) => ({ code: l.LanguageCode, score: l.Score })),
    };
  },

  // ── Syntax analysis ───────────────────────────────────────────────────────
  async detectSyntax(text, language = 'en') {
    const { SyntaxTokens } = await comprehendClient.send(new DetectSyntaxCommand({
      Text:         text,
      LanguageCode: language,
    }));
    return (SyntaxTokens || []).map((t) => ({
      text: t.Text,
      pos:  t.PartOfSpeech?.Tag,  // NOUN, VERB, ADJ, ADV, PROPN, etc.
      score: t.PartOfSpeech?.Score,
    }));
  },

  // ── Full NLP pipeline — run all analyses in parallel ─────────────────────
  async fullAnalysis(text, language = 'en') {
    const [sentiment, entities, keyPhrases, syntax] = await Promise.allSettled([
      ComprehendService.detectSentiment(text, language),
      ComprehendService.detectEntities(text, language),
      ComprehendService.detectKeyPhrases(text, language),
      ComprehendService.detectSyntax(text, language),
    ]);

    return {
      sentiment:  sentiment.status  === 'fulfilled' ? sentiment.value  : null,
      entities:   entities.status   === 'fulfilled' ? entities.value   : [],
      keyPhrases: keyPhrases.status === 'fulfilled' ? keyPhrases.value : [],
      syntax:     syntax.status     === 'fulfilled' ? syntax.value     : [],
    };
  },

  // ── Batch sentiment (up to 25 documents per call) ─────────────────────────
  async batchDetectSentiment(texts, language = 'en') {
    const chunks = [];
    for (let i = 0; i < texts.length; i += 25) chunks.push(texts.slice(i, i + 25));

    const results = [];
    for (const chunk of chunks) {
      const { ResultList, ErrorList } = await comprehendClient.send(new BatchDetectSentimentCommand({
        TextList:     chunk,
        LanguageCode: language,
      }));
      if (ErrorList?.length) logger.warn('Comprehend batch errors', { count: ErrorList.length });
      results.push(...(ResultList || []).map((r) => ({
        index:     r.Index,
        sentiment: r.Sentiment?.toLowerCase(),
        scores:    r.SentimentScore,
      })));
    }
    return results.sort((a, b) => a.index - b.index);
  },

  // ── Batch entity detection ────────────────────────────────────────────────
  async batchDetectEntities(texts, language = 'en') {
    const chunks = [];
    for (let i = 0; i < texts.length; i += 25) chunks.push(texts.slice(i, i + 25));

    const results = [];
    for (const chunk of chunks) {
      const { ResultList } = await comprehendClient.send(new BatchDetectEntitiesCommand({
        TextList:     chunk,
        LanguageCode: language,
      }));
      results.push(...(ResultList || []));
    }
    return results;
  },

  // ── Moderation — detect PII entities ─────────────────────────────────────
  async detectPII(text, language = 'en') {
    const entities = await ComprehendService.detectEntities(text, language);
    const piiTypes = new Set(['PERSON', 'EMAIL', 'PHONE', 'ADDRESS', 'CREDIT_DEBIT_NUMBER', 'SSN', 'DATE_TIME']);
    return entities.filter((e) => piiTypes.has(e.type));
  },
};

module.exports = ComprehendService;
