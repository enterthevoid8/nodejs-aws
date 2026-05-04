'use strict';

const {
  TranslateTextCommand, TranslateDocumentCommand,
  ImportTerminologyCommand, GetTerminologyCommand,
  ListTerminologiesCommand,
} = require('@aws-sdk/client-translate');
const { translateClient } = require('../config/aws');
const logger              = require('../utils/logger');

/**
 * Translate Service
 * Patterns: real-time text translation, document translation,
 *           auto language detection, custom terminology, formality settings
 */
const TranslateService = {

  // ── Translate text ────────────────────────────────────────────────────────
  async translateText({ text, targetLanguage, sourceLanguage = 'auto', terminologyNames = [], formality }) {
    const { TranslatedText, SourceLanguageCode, TargetLanguageCode } = await translateClient.send(
      new TranslateTextCommand({
        Text:             text,
        SourceLanguageCode: sourceLanguage,
        TargetLanguageCode: targetLanguage,
        ...(terminologyNames.length && { TerminologyNames: terminologyNames }),
        ...(formality && { Settings: { Formality: formality } }), // 'FORMAL' | 'INFORMAL'
      }),
    );

    return {
      translatedText:  TranslatedText,
      sourceLanguage:  SourceLanguageCode,
      targetLanguage:  TargetLanguageCode,
    };
  },

  // ── Translate to multiple languages in parallel ───────────────────────────
  async translateToMany({ text, targetLanguages, sourceLanguage = 'auto' }) {
    const results = await Promise.allSettled(
      targetLanguages.map((lang) =>
        TranslateService.translateText({ text, targetLanguage: lang, sourceLanguage }),
      ),
    );

    return targetLanguages.reduce((acc, lang, i) => {
      acc[lang] = results[i].status === 'fulfilled' ? results[i].value.translatedText : null;
      return acc;
    }, {});
  },

  // ── Detect language and translate ─────────────────────────────────────────
  async detectAndTranslate({ text, targetLanguage }) {
    return TranslateService.translateText({ text, targetLanguage, sourceLanguage: 'auto' });
  },

  // ── Translate a document (PDF, Word, HTML, text/plain) ────────────────────
  async translateDocument({ document, mimeType = 'text/plain', targetLanguage, sourceLanguage = 'auto' }) {
    const content = typeof document === 'string' ? Buffer.from(document, 'utf8') : document;

    const { TranslatedDocument, SourceLanguageCode } = await translateClient.send(
      new TranslateDocumentCommand({
        Document:           { Content: content, ContentType: mimeType },
        SourceLanguageCode: sourceLanguage,
        TargetLanguageCode: targetLanguage,
      }),
    );

    return {
      content:        Buffer.from(TranslatedDocument.Content).toString('utf8'),
      sourceLanguage: SourceLanguageCode,
      targetLanguage,
    };
  },

  // ── Custom terminology ────────────────────────────────────────────────────
  /**
   * Import a terminology CSV for domain-specific translations.
   * CSV format: en,<lang>\noriginal,translation
   */
  async importTerminology({ name, csv, description, directionality = 'UNI' }) {
    const content = typeof csv === 'string' ? Buffer.from(csv, 'utf8') : csv;
    await translateClient.send(new ImportTerminologyCommand({
      Name:             name,
      MergeStrategy:    'OVERWRITE',
      Description:      description,
      Directionality:   directionality,
      TerminologyData:  { File: content, Format: 'CSV', Directionality: directionality },
    }));
    logger.info('Translate terminology imported', { name });
  },

  async listTerminologies() {
    const { TerminologyPropertiesList } = await translateClient.send(new ListTerminologiesCommand({}));
    return (TerminologyPropertiesList || []).map((t) => ({
      name:          t.Name,
      description:   t.Description,
      sourceLanguage: t.SourceLanguageCode,
      targetLanguages: t.TargetLanguageCodes,
      termCount:     t.TermCount,
    }));
  },

  // ── Supported languages catalogue (static list of common ones) ───────────
  LANGUAGES: {
    en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
    pt: 'Portuguese', zh: 'Chinese Simplified', ja: 'Japanese', ko: 'Korean',
    ar: 'Arabic', hi: 'Hindi', ru: 'Russian', nl: 'Dutch', sv: 'Swedish',
    pl: 'Polish', tr: 'Turkish', id: 'Indonesian', ms: 'Malay', th: 'Thai',
  },
};

module.exports = TranslateService;
