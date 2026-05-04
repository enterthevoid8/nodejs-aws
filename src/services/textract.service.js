'use strict';

const {
  DetectDocumentTextCommand, AnalyzeDocumentCommand,
  AnalyzeExpenseCommand, AnalyzeIDCommand,
  StartDocumentAnalysisCommand, GetDocumentAnalysisCommand,
  StartDocumentTextDetectionCommand, GetDocumentTextDetectionCommand,
} = require('@aws-sdk/client-textract');
const { textractClient } = require('../config/aws');
const logger             = require('../utils/logger');

/**
 * Textract Service
 * Patterns: OCR text detection, form/table extraction, expense reports,
 *           ID document analysis, async processing for large documents
 */
const TextractService = {

  _imageParam: (source) => source.s3Key
    ? { S3Object: { Bucket: source.bucket, Name: source.s3Key } }
    : { Bytes: source.buffer || Buffer.from(source.base64 || '', 'base64') },

  // ── Simple text detection (OCR) ───────────────────────────────────────────
  async detectText(docSource) {
    const { Blocks } = await textractClient.send(new DetectDocumentTextCommand({
      Document: TextractService._imageParam(docSource),
    }));

    const lines = (Blocks || [])
      .filter((b) => b.BlockType === 'LINE')
      .map((b) => ({ text: b.Text, confidence: b.Confidence, geometry: b.Geometry }));

    return {
      lines,
      fullText: lines.map((l) => l.text).join('\n'),
      wordCount: lines.reduce((acc, l) => acc + l.text.split(' ').length, 0),
    };
  },

  // ── Analyze document — forms AND tables ───────────────────────────────────
  async analyzeDocument(docSource, features = ['FORMS', 'TABLES']) {
    const { Blocks } = await textractClient.send(new AnalyzeDocumentCommand({
      Document:         TextractService._imageParam(docSource),
      FeatureTypes:     features,
    }));

    const result = { forms: {}, tables: [], text: [] };
    const blockMap = {};

    for (const block of (Blocks || [])) {
      blockMap[block.Id] = block;
    }

    for (const block of (Blocks || [])) {
      if (block.BlockType === 'KEY_VALUE_SET' && block.EntityTypes?.includes('KEY')) {
        const keyText   = TextractService._getText(block, blockMap);
        const valueBlock = block.Relationships?.find((r) => r.Type === 'VALUE')?.Ids
          ?.map((id) => blockMap[id])[0];
        const valueText = valueBlock ? TextractService._getText(valueBlock, blockMap) : '';
        if (keyText) result.forms[keyText.trim()] = valueText.trim();
      }
      if (block.BlockType === 'LINE') {
        result.text.push(block.Text);
      }
    }

    return result;
  },

  // ── Expense / receipt analysis ────────────────────────────────────────────
  async analyzeExpense(docSource) {
    const { ExpenseDocuments } = await textractClient.send(new AnalyzeExpenseCommand({
      Document: TextractService._imageParam(docSource),
    }));

    return (ExpenseDocuments || []).map((doc) => ({
      summaryFields: (doc.SummaryFields || []).reduce((acc, f) => {
        acc[f.Type?.Text || f.LabelDetection?.Text || ''] = f.ValueDetection?.Text || '';
        return acc;
      }, {}),
      lineItems: (doc.LineItemGroups || []).flatMap((g) =>
        (g.LineItems || []).map((item) =>
          (item.LineItemExpenseFields || []).reduce((acc, f) => {
            acc[f.Type?.Text || ''] = f.ValueDetection?.Text || '';
            return acc;
          }, {}),
        ),
      ),
    }));
  },

  // ── ID document analysis (passport, driver's licence) ─────────────────────
  async analyzeID(docSource) {
    const { IdentityDocuments } = await textractClient.send(new AnalyzeIDCommand({
      DocumentPages: [TextractService._imageParam(docSource)],
    }));

    return (IdentityDocuments || []).map((doc) => ({
      fields: (doc.IdentityDocumentFields || []).reduce((acc, f) => {
        acc[f.Type?.Text || ''] = f.ValueDetection?.Text || '';
        return acc;
      }, {}),
    }));
  },

  // ── Async processing (for multi-page PDFs) ────────────────────────────────
  async startAnalysis({ s3Bucket, s3Key, features = ['FORMS', 'TABLES'], snsTopicArn, snsRoleArn }) {
    const { JobId } = await textractClient.send(new StartDocumentAnalysisCommand({
      DocumentLocation: { S3Object: { Bucket: s3Bucket, Name: s3Key } },
      FeatureTypes: features,
      ...(snsTopicArn && {
        NotificationChannel: { SNSTopicArn: snsTopicArn, RoleArn: snsRoleArn },
      }),
    }));
    logger.info('Textract async analysis started', { jobId: JobId, s3Key });
    return JobId;
  },

  async getAnalysisResult(jobId) {
    const { JobStatus, Blocks, NextToken } = await textractClient.send(
      new GetDocumentAnalysisCommand({ JobId: jobId }),
    );
    return { status: JobStatus, blocks: Blocks, nextToken: NextToken };
  },

  // ── Util: extract text from a block ──────────────────────────────────────
  _getText(block, blockMap) {
    if (!block.Relationships) return block.Text || '';
    return block.Relationships
      .filter((r) => r.Type === 'CHILD')
      .flatMap((r) => r.Ids)
      .map((id) => blockMap[id])
      .filter((b) => b?.BlockType === 'WORD')
      .map((b) => b.Text)
      .join(' ');
  },
};

module.exports = TextractService;
