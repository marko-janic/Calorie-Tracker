/**
 * Everything about the AI providers that changes over time lives here: default models, what the
 * models can do, and the limits. Update this file when the providers' docs change. Last checked
 * against the providers' docs in December 2026.
 */
export const AI_CONSTANTS_VERSION = 1;

export type AIProvider = 'openai' | 'anthropic' | 'gemini';

export const AI_PROVIDERS: readonly AIProvider[] = ['openai', 'anthropic', 'gemini'];

export const DEFAULT_PROVIDER: AIProvider = 'openai';

export const PROVIDER_LABELS: Record<AIProvider, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini'
};

/** Cheap, vision-capable models. Users without a model of their own follow these. */
export const DEFAULT_MODELS: Record<AIProvider, string> = {
  openai: 'gpt-6-luna',
  anthropic: 'claude-haiku-5-5',
  gemini: 'gemini-3.5-flash-lite'
};

/** Where users create a key, shown next to the key field. */
export const PROVIDER_KEY_URLS: Record<AIProvider, string> = {
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey'
};

export const MAX_PHOTOS = 3;

export const REQUEST_TIMEOUT_MS = 60_000;

/** Longest description and refinement instruction, in characters. They go into a paid request. */
export const MAX_INPUT_CHARS = 2000;

/** The most of a provider's reply that is read, and the most of an unusable reply that is shown. */
export const MAX_RESPONSE_CHARS = 1_000_000;
export const MAX_RAW_REPLY_CHARS = 3000;

/** Anthropic requires max_tokens. Nothing else gets an output cap, because reasoning tokens count against it. */
export const ANTHROPIC_MAX_TOKENS = 4096;

export const ANTHROPIC_VERSION = '2026-10-21';

export interface ModelFlags {
  /** true: reads photos; false: text only; undefined: unknown, photos are sent anyway. */
  vision?: boolean;
  /** Anthropic only: the model supports native structured output. */
  structuredOutputs?: boolean;
}

const MODERN: ModelFlags = { vision: true, structuredOutputs: true };

/** Models the app knows by name. Everything else goes through the name heuristics in models.ts. */
export const KNOWN_MODELS: Record<AIProvider, Record<string, ModelFlags>> = {
  openai: {
    'gpt-6.3-astra': { vision: true },
    'gpt-6.2-sol': { vision: true },
    'gpt-6.1-terra': { vision: true },
    'gpt-6-luna': { vision: true }
  },
  anthropic: {
    'claude-fable-5-2': MODERN,
    'claude-fable-5-1': MODERN,
    'claude-fable-5': MODERN,
    'claude-mythos-5-2': MODERN,
    'claude-mythos-5-1': MODERN,
    'claude-mythos-5': MODERN,
    'claude-mythos-preview': MODERN,
    'claude-opus-5-5': MODERN,
    'claude-opus-5': MODERN,
    'claude-sonnet-5-5': MODERN,
    'claude-sonnet-5': MODERN,
    'claude-haiku-5-5': MODERN,
    'claude-haiku-4-5-20251001': MODERN,
    'claude-opus-4-8': MODERN,
    'claude-opus-4-7': MODERN,
    'claude-opus-4-6': MODERN,
    'claude-sonnet-4-6': MODERN,
    'claude-opus-4-5-20251101': MODERN
  },
  gemini: {
    'gemini-3.5-flash-lite': { vision: true }
  }
};

/**
 * Size limits per photo and per request, measured on the base64 text that is sent. They are
 * deliberately conservative, e.g. Gemini's inline data limit for a whole request is 20 MB.
 */
export const PHOTO_LIMITS: Record<AIProvider, { perPhotoBytes: number; requestBytes: number }> = {
  openai: { perPhotoBytes: 20 * 1024 * 1024, requestBytes: 50 * 1024 * 1024 },
  anthropic: { perPhotoBytes: 5 * 1024 * 1024, requestBytes: 128 * 1024 * 1024 },
  gemini: { perPhotoBytes: 20 * 1024 * 1024, requestBytes: 20 * 1024 * 1024 }
};

export type CompressionStep = 'original' | 'high' | 'medium' | 'low';

export interface CompressionOption {
  id: CompressionStep;
  label: string;
  hint: string;
  /** Longest edge in pixels, null keeps the size. Photos are never enlarged. */
  maxEdge: number | null;
  /** JPEG quality, 0 to 1. */
  quality: number;
}

/** Vision cost follows the image dimensions, so the steps resize and do not only lower the JPEG quality. */
export const COMPRESSION_OPTIONS: readonly CompressionOption[] = [
  { id: 'original', label: 'Original', hint: 'Full size. Best detail, highest cost and slowest upload.', maxEdge: null, quality: 0.9 },
  { id: 'high', label: 'High', hint: 'Up to 2048 px on the long side. Good for small print on labels.', maxEdge: 2048, quality: 0.85 },
  { id: 'medium', label: 'Medium', hint: 'Up to 1280 px on the long side. A good balance of cost and accuracy.', maxEdge: 1280, quality: 0.8 },
  { id: 'low', label: 'Low', hint: 'Up to 768 px on the long side. Cheapest and fastest, less detail.', maxEdge: 768, quality: 0.7 }
];

export const DEFAULT_COMPRESSION: CompressionStep = 'medium';

export function compressionOption(step: CompressionStep): CompressionOption {
  return COMPRESSION_OPTIONS.find((option) => option.id === step) ?? COMPRESSION_OPTIONS[2];
}
