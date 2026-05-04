'use strict';

const {
  InvokeModelCommand,
  InvokeModelWithResponseStreamCommand,
} = require('@aws-sdk/client-bedrock-runtime');
const { bedrockClient } = require('../config/aws');
const config            = require('../config/env');
const logger            = require('../utils/logger');

/**
 * AWS Bedrock Service
 * Patterns: text generation, streaming responses, embeddings,
 *           structured outputs, multi-model routing, image generation
 *
 * Supported models: Claude 3 (Haiku/Sonnet/Opus), Llama 2/3,
 *                   Amazon Titan, Stable Diffusion, Mistral
 */
const BedrockService = {

  // ── Invoke Claude (Anthropic) ─────────────────────────────────────────────
  async invokeClaudeMessages({
    prompt,
    system,
    messages,
    model    = config.bedrock.defaultModel,
    maxTokens = 1024,
    temperature = 0.7,
    topP,
    stopSequences = [],
  }) {
    // Build messages array
    const msgList = messages || [{ role: 'user', content: prompt }];

    const body = {
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens:         maxTokens,
      temperature,
      messages:           msgList,
      ...(system          && { system }),
      ...(topP            && { top_p: topP }),
      ...(stopSequences.length && { stop_sequences: stopSequences }),
    };

    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId:     model,
      body:        JSON.stringify(body),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    const result = JSON.parse(Buffer.from(response.body).toString('utf8'));

    logger.debug('Bedrock Claude invoked', {
      model,
      inputTokens:  result.usage?.input_tokens,
      outputTokens: result.usage?.output_tokens,
    });

    return {
      text:         result.content?.[0]?.text || '',
      stopReason:   result.stop_reason,
      usage:        result.usage,
      model,
    };
  },

  // ── Stream Claude response ────────────────────────────────────────────────
  async streamClaudeResponse({ prompt, model = config.bedrock.defaultModel, maxTokens = 1024, onChunk }) {
    const body = {
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens:         maxTokens,
      messages:           [{ role: 'user', content: prompt }],
    };

    const response = await bedrockClient.send(new InvokeModelWithResponseStreamCommand({
      modelId:     model,
      body:        JSON.stringify(body),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    let fullText = '';
    for await (const event of response.body) {
      if (event.chunk) {
        const chunk = JSON.parse(Buffer.from(event.chunk.bytes).toString('utf8'));
        if (chunk.type === 'content_block_delta' && chunk.delta?.text) {
          fullText += chunk.delta.text;
          if (onChunk) onChunk(chunk.delta.text);
        }
      }
    }

    return fullText;
  },

  // ── Amazon Titan Text ─────────────────────────────────────────────────────
  async invokeTitan({ prompt, model = 'amazon.titan-text-express-v1', maxTokens = 512 }) {
    const body = {
      inputText: prompt,
      textGenerationConfig: { maxTokenCount: maxTokens, temperature: 0.7, topP: 0.9 },
    };

    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId:     model,
      body:        JSON.stringify(body),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    const result = JSON.parse(Buffer.from(response.body).toString('utf8'));
    return { text: result.results?.[0]?.outputText || '', model };
  },

  // ── Amazon Titan Embeddings ───────────────────────────────────────────────
  async generateEmbeddings(text, model = 'amazon.titan-embed-text-v1') {
    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId:     model,
      body:        JSON.stringify({ inputText: text }),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    const result = JSON.parse(Buffer.from(response.body).toString('utf8'));
    return { embedding: result.embedding, inputTokens: result.inputTextTokenCount };
  },

  // ── Stable Diffusion (image generation) ──────────────────────────────────
  async generateImage({
    prompt,
    negativePrompt,
    model    = 'stability.stable-diffusion-xl-v1',
    width    = 512,
    height   = 512,
    steps    = 30,
    cfgScale = 7,
  }) {
    const body = {
      text_prompts: [
        { text: prompt,          weight: 1.0 },
        ...(negativePrompt ? [{ text: negativePrompt, weight: -1.0 }] : []),
      ],
      cfg_scale: cfgScale,
      steps,
      width,
      height,
      samples: 1,
    };

    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId:     model,
      body:        JSON.stringify(body),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    const result = JSON.parse(Buffer.from(response.body).toString('utf8'));
    const imageBase64 = result.artifacts?.[0]?.base64;

    return {
      imageBase64,
      finishReason: result.artifacts?.[0]?.finishReason,
      model,
    };
  },

  // ── Llama 2/3 ─────────────────────────────────────────────────────────────
  async invokeLlama({ prompt, model = 'meta.llama2-13b-chat-v1', maxGenLen = 512, temperature = 0.7 }) {
    const body = { prompt, max_gen_len: maxGenLen, temperature };

    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId:     model,
      body:        JSON.stringify(body),
      contentType: 'application/json',
      accept:      'application/json',
    }));

    const result = JSON.parse(Buffer.from(response.body).toString('utf8'));
    return { text: result.generation || '', model };
  },

  // ── Generic invoke — pass raw body for any model ──────────────────────────
  async invoke({ modelId, body }) {
    const response = await bedrockClient.send(new InvokeModelCommand({
      modelId,
      body:        typeof body === 'object' ? JSON.stringify(body) : body,
      contentType: 'application/json',
      accept:      'application/json',
    }));
    return JSON.parse(Buffer.from(response.body).toString('utf8'));
  },

  // ── RAG helper — embed query + format prompt ──────────────────────────────
  async ragQuery({ query, context, model = config.bedrock.defaultModel }) {
    const prompt = `Answer the following question based ONLY on the provided context.

Context:
${context}

Question: ${query}

Answer:`;

    return BedrockService.invokeClaudeMessages({ prompt, model, maxTokens: 512 });
  },
};

module.exports = BedrockService;
