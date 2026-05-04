'use strict';

const {
  DetectLabelsCommand, DetectFacesCommand, DetectTextCommand,
  DetectModerationLabelsCommand, CompareFacesCommand,
  RecognizeCelebritiesCommand, DetectCustomLabelsCommand,
  IndexFacesCommand, SearchFacesByImageCommand,
  CreateCollectionCommand, DeleteCollectionCommand,
  ListCollectionsCommand,
} = require('@aws-sdk/client-rekognition');
const { rekognitionClient } = require('../config/aws');
const logger                = require('../utils/logger');

/**
 * Rekognition Service
 * Patterns: object/scene detection, face analysis, text extraction,
 *           content moderation, face comparison, celebrity recognition,
 *           face collections for identity search
 */
const RekognitionService = {

  // ── Build image params (S3 or raw bytes) ──────────────────────────────────
  _imageParam(source) {
    if (source.s3Key) {
      return { S3Object: { Bucket: source.bucket, Name: source.s3Key } };
    }
    if (source.buffer) {
      return { Bytes: source.buffer };
    }
    if (source.base64) {
      return { Bytes: Buffer.from(source.base64, 'base64') };
    }
    throw new Error('Image source must have s3Key, buffer, or base64');
  },

  // ── Detect labels (objects, scenes, concepts) ─────────────────────────────
  async detectLabels(imageSource, { maxLabels = 20, minConfidence = 70 } = {}) {
    const { Labels } = await rekognitionClient.send(new DetectLabelsCommand({
      Image:          { ...RekognitionService._imageParam(imageSource) },
      MaxLabels:      maxLabels,
      MinConfidence:  minConfidence,
    }));

    return (Labels || []).map((l) => ({
      name:        l.Name,
      confidence:  l.Confidence,
      categories:  l.Categories?.map((c) => c.Name),
      parents:     l.Parents?.map((p) => p.Name),
      instances:   l.Instances?.map((i) => ({ confidence: i.Confidence, box: i.BoundingBox })),
    }));
  },

  // ── Detect and analyze faces ──────────────────────────────────────────────
  async detectFaces(imageSource, { attributes = ['ALL'] } = {}) {
    const { FaceDetails } = await rekognitionClient.send(new DetectFacesCommand({
      Image:      { ...RekognitionService._imageParam(imageSource) },
      Attributes: attributes,
    }));

    return (FaceDetails || []).map((f) => ({
      confidence:   f.Confidence,
      boundingBox:  f.BoundingBox,
      age:          f.AgeRange,
      gender:       f.Gender,
      emotions:     f.Emotions?.sort((a, b) => b.Confidence - a.Confidence).slice(0, 3),
      smile:        f.Smile,
      eyesOpen:     f.EyesOpen,
      sunglasses:   f.Sunglasses,
      quality:      f.Quality,
    }));
  },

  // ── Detect text in images ─────────────────────────────────────────────────
  async detectText(imageSource) {
    const { TextDetections } = await rekognitionClient.send(new DetectTextCommand({
      Image: { ...RekognitionService._imageParam(imageSource) },
    }));

    const lines = (TextDetections || [])
      .filter((t) => t.Type === 'LINE')
      .map((t) => ({ text: t.DetectedText, confidence: t.Confidence, geometry: t.Geometry }));

    return {
      lines,
      fullText: lines.map((l) => l.text).join('\n'),
    };
  },

  // ── Content moderation ────────────────────────────────────────────────────
  async moderateContent(imageSource, { minConfidence = 60 } = {}) {
    const { ModerationLabels } = await rekognitionClient.send(new DetectModerationLabelsCommand({
      Image:         { ...RekognitionService._imageParam(imageSource) },
      MinConfidence: minConfidence,
    }));

    const labels = (ModerationLabels || []).map((l) => ({
      name:       l.Name,
      confidence: l.Confidence,
      parent:     l.ParentName,
    }));

    return {
      isSafe: labels.length === 0,
      labels,
      topLabel: labels.sort((a, b) => b.confidence - a.confidence)[0] || null,
    };
  },

  // ── Compare faces (identity verification) ────────────────────────────────
  async compareFaces({ sourceImage, targetImage, similarityThreshold = 80 }) {
    const { FaceMatches, UnmatchedFaces, SourceImageFace } = await rekognitionClient.send(
      new CompareFacesCommand({
        SourceImage:         { ...RekognitionService._imageParam(sourceImage) },
        TargetImage:         { ...RekognitionService._imageParam(targetImage) },
        SimilarityThreshold: similarityThreshold,
      }),
    );

    return {
      matches:       (FaceMatches || []).map((m) => ({ similarity: m.Similarity, face: m.Face })),
      unmatched:     UnmatchedFaces?.length || 0,
      sourceConfidence: SourceImageFace?.Confidence,
      isMatch:       (FaceMatches?.length || 0) > 0,
    };
  },

  // ── Celebrity recognition ─────────────────────────────────────────────────
  async recognizeCelebrities(imageSource) {
    const { CelebrityFaces, UnrecognizedFaces } = await rekognitionClient.send(
      new RecognizeCelebritiesCommand({ Image: { ...RekognitionService._imageParam(imageSource) } }),
    );

    return {
      celebrities: (CelebrityFaces || []).map((c) => ({
        name:        c.Name,
        confidence:  c.MatchConfidence,
        id:          c.Id,
        urls:        c.Urls,
        boundingBox: c.Face?.BoundingBox,
      })),
      unknownFaces: UnrecognizedFaces?.length || 0,
    };
  },

  // ── Face collections (for identity search at scale) ───────────────────────
  async createCollection(collectionId) {
    await rekognitionClient.send(new CreateCollectionCommand({ CollectionId: collectionId }));
    logger.info('Rekognition collection created', { collectionId });
  },

  async indexFace({ collectionId, imageSource, externalImageId }) {
    const { FaceRecords } = await rekognitionClient.send(new IndexFacesCommand({
      CollectionId:    collectionId,
      Image:           { ...RekognitionService._imageParam(imageSource) },
      ExternalImageId: externalImageId,
      DetectionAttributes: ['ALL'],
    }));
    return (FaceRecords || []).map((r) => ({ faceId: r.Face?.FaceId, confidence: r.Face?.Confidence }));
  },

  async searchFacesByImage({ collectionId, imageSource, maxFaces = 5, threshold = 80 }) {
    const { FaceMatches } = await rekognitionClient.send(new SearchFacesByImageCommand({
      CollectionId:       collectionId,
      Image:              { ...RekognitionService._imageParam(imageSource) },
      MaxFaces:           maxFaces,
      FaceMatchThreshold: threshold,
    }));
    return (FaceMatches || []).map((m) => ({
      faceId:     m.Face?.FaceId,
      similarity: m.Similarity,
      imageId:    m.Face?.ExternalImageId,
    }));
  },
};

module.exports = RekognitionService;
