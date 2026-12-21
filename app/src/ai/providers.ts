import { ANTHROPIC_MAX_TOKENS, ANTHROPIC_VERSION, AIProvider, KNOWN_MODELS } from './constants';
import { geminiModelInfo, isGeminiChatModel, isOpenAIChatModel, ModelInfo, normalizeModelId, openAIModelInfo } from './models';
import { generateJSONSchema } from './schema';
import type { AIPhoto } from './types';

/** Request shapes and reply parsing of the three providers. Everything else is in client.ts. */
export interface HttpRequest {
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
}

export interface GenerateParams {
  apiKey: string;
  model: string;
  prompt: string;
  photos: AIPhoto[];
  /** Ask the provider for JSON output. Anthropic: native structured output. */
  jsonMode: boolean;
  /** Anthropic only allows calls from a browser with an opt-in header. */
  web: boolean;
}

const OPENAI_URL = 'https://api.openai.com/v1';
const ANTHROPIC_URL = 'https://api.anthropic.com/v1';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta';

/** Whether JSON output is requested for a model: always for OpenAI and Gemini, Anthropic only where it is known to work. */
export function usesJsonMode(provider: AIProvider, model: string): boolean {
  return provider === 'anthropic' ? KNOWN_MODELS.anthropic[normalizeModelId(provider, model)]?.structuredOutputs === true : true;
}

const UNSUPPORTED_BY_ANTHROPIC = ['minimum', 'maximum', 'minLength', 'maxLength', 'maxItems', '$schema'];

/** Anthropic's structured output rejects numeric, string and array size constraints. Zod validates them afterwards. */
export function anthropicSchema(): object {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(strip);
    }
    if (node === null || typeof node !== 'object') {
      return node;
    }
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (!UNSUPPORTED_BY_ANTHROPIC.includes(key)) {
        result[key] = strip(value);
      }
    }
    return result;
  };
  return strip(generateJSONSchema()) as object;
}

export function buildGenerateRequest(provider: AIProvider, params: GenerateParams): HttpRequest {
  const model = normalizeModelId(provider, params.model);
  const json = { 'content-type': 'application/json' };

  if (provider === 'openai') {
    const content = params.photos.length
      ? [
          { type: 'text', text: params.prompt },
          ...params.photos.map((photo) => ({ type: 'image_url', image_url: { url: `data:${photo.mimeType};base64,${photo.base64}` } }))
        ]
      : params.prompt;
    return {
      url: `${OPENAI_URL}/chat/completions`,
      method: 'POST',
      headers: { ...json, authorization: `Bearer ${params.apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content }],
        ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {})
      })
    };
  }

  if (provider === 'anthropic') {
    return {
      url: `${ANTHROPIC_URL}/messages`,
      method: 'POST',
      headers: {
        ...json,
        'x-api-key': params.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        ...(params.web ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {})
      },
      body: JSON.stringify({
        model,
        max_tokens: ANTHROPIC_MAX_TOKENS,
        messages: [
          {
            role: 'user',
            content: [
              ...params.photos.map((photo) => ({
                type: 'image',
                source: { type: 'base64', media_type: photo.mimeType, data: photo.base64 }
              })),
              { type: 'text', text: params.prompt }
            ]
          }
        ],
        ...(params.jsonMode ? { output_config: { format: { type: 'json_schema', schema: anthropicSchema() } } } : {})
      })
    };
  }

  return {
    url: `${GEMINI_URL}/models/${encodeURIComponent(model)}:generateContent`,
    method: 'POST',
    headers: { ...json, 'x-goog-api-key': params.apiKey },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: params.prompt },
            ...params.photos.map((photo) => ({ inline_data: { mime_type: photo.mimeType, data: photo.base64 } }))
          ]
        }
      ],
      ...(params.jsonMode ? { generationConfig: { responseMimeType: 'application/json' } } : {})
    })
  };
}

type Json = Record<string, any> | undefined;

/** The text of the model's reply, or null if the provider answered without any (e.g. blocked). */
export function readReplyText(provider: AIProvider, body: unknown): string | null {
  const data = body as Json;
  if (provider === 'openai') {
    const content = data?.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : null;
  }
  if (provider === 'anthropic') {
    const blocks: any[] = Array.isArray(data?.content) ? data.content : [];
    const text = blocks.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text);
    return text.length ? text.join('\n') : null;
  }
  const parts: any[] = data?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.filter((part) => typeof part?.text === 'string' && part.thought !== true).map((part) => part.text);
  return text.length ? text.join('\n') : null;
}

/** The provider's own error message, if the error body has one. */
export function readErrorMessage(body: unknown): string | null {
  const message = (body as Json)?.error?.message;
  return typeof message === 'string' ? message : null;
}

export function buildListRequest(provider: AIProvider, apiKey: string, web: boolean, pageToken?: string): HttpRequest {
  if (provider === 'openai') {
    return { url: `${OPENAI_URL}/models`, method: 'GET', headers: { authorization: `Bearer ${apiKey}` } };
  }
  if (provider === 'anthropic') {
    return {
      url: `${ANTHROPIC_URL}/models?limit=1000`,
      method: 'GET',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        ...(web ? { 'anthropic-dangerous-direct-browser-access': 'true' } : {})
      }
    };
  }
  const token = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
  return { url: `${GEMINI_URL}/models?pageSize=1000${token}`, method: 'GET', headers: { 'x-goog-api-key': apiKey } };
}

/** The chat models of one page of the model list, and the token of the next page (Gemini). */
export function readModelList(provider: AIProvider, body: unknown): { models: ModelInfo[]; nextPageToken?: string } {
  const data = body as Json;
  if (provider === 'openai') {
    const entries: any[] = Array.isArray(data?.data) ? data.data : [];
    const models = entries
      .filter((entry) => typeof entry?.id === 'string' && isOpenAIChatModel(entry.id))
      .sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id))
      .map((entry) => openAIModelInfo(entry.id));
    return { models };
  }
  if (provider === 'anthropic') {
    const entries: any[] = Array.isArray(data?.data) ? data.data : [];
    const models = entries
      .filter((entry) => typeof entry?.id === 'string' && entry.lifecycle !== 'retired')
      .map((entry): ModelInfo => ({
        id: entry.id,
        vision: typeof entry.capabilities?.image_input?.supported === 'boolean' ? entry.capabilities.image_input.supported : undefined,
        structuredOutputs:
          typeof entry.capabilities?.structured_outputs?.supported === 'boolean' ? entry.capabilities.structured_outputs.supported : undefined
      }));
    return { models };
  }
  const entries: any[] = Array.isArray(data?.models) ? data.models : [];
  const models = entries
    .filter(
      (entry) =>
        typeof entry?.name === 'string' &&
        isGeminiChatModel(normalizeModelId('gemini', entry.name), Array.isArray(entry.supportedGenerationMethods) ? entry.supportedGenerationMethods : [])
    )
    .map((entry) => geminiModelInfo(entry.name));
  return { models, nextPageToken: typeof data?.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : undefined };
}
