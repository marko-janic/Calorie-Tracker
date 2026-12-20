import { AIProvider, KNOWN_MODELS, ModelFlags } from './constants';

export interface ModelInfo extends ModelFlags {
  id: string;
}

/** Gemini returns "models/gemini-..."; requests and the UI use the bare ID. */
export function normalizeModelId(provider: AIProvider, model: string): string {
  const trimmed = model.trim();
  return provider === 'gemini' ? trimmed.replace(/^models\//, '') : trimmed;
}

const OPENAI_NOT_CHAT = /embedding|tts|whisper|transcribe|audio|realtime|live|image|dall-e|moderation|sora|instruct|codex|davinci|babbage|search|computer-use|deep-research|translate/i;
const OPENAI_CHAT = /^(gpt-|o\d|chatgpt-)/i;
const OPENAI_NO_VISION = /^(gpt-3\.5|gpt-4(-0\d+|-32k.*)?$|o1-(mini|preview)|o3-mini)/i;
const OPENAI_VISION = /^(gpt-(4o|4\.1|4\.5|4-turbo|4-vision|[5-9])|o[134](?!-mini)|chatgpt-4o)/i;

/** The chat models of an OpenAI account, from the ids alone. */
export function isOpenAIChatModel(id: string): boolean {
  return OPENAI_CHAT.test(id) && !OPENAI_NOT_CHAT.test(id);
}

const GEMINI_NOT_CHAT = /tts|image|imagen|embedding|embed|aqa|veo|live|audio|robotics|lyria|music|translate/i;

/** Gemini chat models: generateContent models that are not speech, image generation or embedding models. */
export function isGeminiChatModel(id: string, methods: string[]): boolean {
  return methods.includes('generateContent') && !GEMINI_NOT_CHAT.test(id);
}

/** A conservative guess from the name. undefined means unknown, and unknown models get photos. */
function guessVision(provider: AIProvider, id: string): boolean | undefined {
  if (provider === 'openai') {
    if (OPENAI_NO_VISION.test(id)) {
      return false;
    }
    return OPENAI_VISION.test(id) ? true : undefined;
  }
  if (provider === 'gemini') {
    // Gemma models are open models, some of them without vision
    if (/^gemma/i.test(id)) {
      return undefined;
    }
    return !GEMINI_NOT_CHAT.test(id);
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
