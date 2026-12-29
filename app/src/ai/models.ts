import { AIProvider, KNOWN_MODELS, MODEL_NAME_PATTERNS, ModelFlags } from './constants';

export interface ModelInfo extends ModelFlags {
  id: string;
}

/** Gemini returns "models/gemini-..."; requests and the UI use the bare ID. */
export function normalizeModelId(provider: AIProvider, model: string): string {
  const trimmed = model.trim();
  return provider === 'gemini' ? trimmed.replace(/^models\//, '') : trimmed;
}

/** The chat models of an OpenAI account, from the ids alone. */
export function isOpenAIChatModel(id: string): boolean {
  return MODEL_NAME_PATTERNS.openai.chat.test(id) && !MODEL_NAME_PATTERNS.openai.notChat.test(id);
}

/** Gemini chat models: generateContent models that are not speech, image generation or embedding models. */
export function isGeminiChatModel(id: string, methods: string[]): boolean {
  return methods.includes('generateContent') && !MODEL_NAME_PATTERNS.gemini.notChat.test(id);
}

/** A conservative guess from the name. undefined means unknown, and unknown models get photos. */
function guessVision(provider: AIProvider, id: string): boolean | undefined {
  if (provider === 'openai') {
    if (MODEL_NAME_PATTERNS.openai.noVision.test(id)) {
      return false;
    }
    return MODEL_NAME_PATTERNS.openai.vision.test(id) ? true : undefined;
  }
  if (provider === 'gemini') {
    if (MODEL_NAME_PATTERNS.gemini.unknownVision.test(id)) {
      return undefined;
    }
    return !MODEL_NAME_PATTERNS.gemini.notChat.test(id);
  }
  return undefined;
}

/** What is known about a model without asking the provider: the constants table first, then the name. */
export function getModelFlags(provider: AIProvider, model: string): ModelFlags {
  const id = normalizeModelId(provider, model);
  const known = KNOWN_MODELS[provider][id];
  if (known) {
    return known;
  }
  return { vision: guessVision(provider, id) };
}

export function openAIModelInfo(id: string): ModelInfo {
  return { id, vision: getModelFlags('openai', id).vision };
}

export function geminiModelInfo(name: string): ModelInfo {
  const id = normalizeModelId('gemini', name);
  return { id, vision: getModelFlags('gemini', id).vision };
}
