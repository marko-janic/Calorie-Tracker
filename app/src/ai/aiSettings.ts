import {
  AI_PROVIDERS,
  AIProvider,
  COMPRESSION_OPTIONS,
  CompressionStep,
  DEFAULT_COMPRESSION,
  DEFAULT_MODELS,
  DEFAULT_PROVIDER
} from './constants';

/**
 * Device-local AI settings. Keys and preferences share one storage backend (SecureStore on Android,
 * localStorage on the web). Nothing here touches the database, so nothing syncs, and disconnecting
 * from the sync server does not clear it. Only removeApiKey removes a key.
 */
export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** SecureStore keys may only contain letters, digits, ".", "-" and "_". */
export const STORAGE_PREFIX = 'kcal.ai.';

/** Fixed, so the mask does not reveal the length of the key. */
const KEY_MASK = '*'.repeat(16);

export interface AISettingsSnapshot {
  provider: AIProvider;
  hasKey: Record<AIProvider, boolean>;
  /** The model that is used: the user's choice, or the app default. */
  model: string;
  modelIsOverride: boolean;
  compression: CompressionStep;
  /** Whether the user agreed to send data to the active provider. */
  acknowledged: boolean;
}

/** The settings of a device where nothing is stored. Also used when the storage cannot be read. */
export const DEFAULT_AI_SETTINGS: AISettingsSnapshot = {
  provider: DEFAULT_PROVIDER,
  hasKey: { openai: false, anthropic: false, gemini: false },
  model: DEFAULT_MODELS[DEFAULT_PROVIDER],
  modelIsOverride: false,
  compression: DEFAULT_COMPRESSION,
  acknowledged: false
};

export function createAISettings(storage: KeyValueStorage) {
  const keyOf = (provider: AIProvider) => `${STORAGE_PREFIX}key.${provider}`;
  // Non-secret presence marker, so showing that a key exists never has to read the key itself
  const hasKeyOf = (provider: AIProvider) => `${STORAGE_PREFIX}haskey.${provider}`;
  const modelKeyOf = (provider: AIProvider) => `${STORAGE_PREFIX}model.${provider}`;
  const PROVIDER_KEY = `${STORAGE_PREFIX}provider`;
  const COMPRESSION_KEY = `${STORAGE_PREFIX}compression`;
  // Consent names one provider, so it is stored for that provider only
  const ackKeyOf = (provider: AIProvider) => `${STORAGE_PREFIX}ack.${provider}`;

  const api = {
    async getActiveProvider(): Promise<AIProvider> {
      const stored = await storage.getItem(PROVIDER_KEY);
      return AI_PROVIDERS.find((provider) => provider === stored) ?? DEFAULT_PROVIDER;
    },

    setActiveProvider(provider: AIProvider): Promise<void> {
      return storage.setItem(PROVIDER_KEY, provider);
    },

    getApiKey(provider: AIProvider): Promise<string | null> {
      return storage.getItem(keyOf(provider));
    },

    /** Whether a key is saved, without reading it. */
    async hasApiKey(provider: AIProvider): Promise<boolean> {
      return (await storage.getItem(hasKeyOf(provider))) === '1';
    },

    async setApiKey(provider: AIProvider, apiKey: string): Promise<void> {
      // An unreadable marker counts as missing, so it is written again
      const marked = await api.hasApiKey(provider).catch(() => false);
      await storage.setItem(keyOf(provider), apiKey.trim());
      if (marked) {
        return;
      }
      try {
        await storage.setItem(hasKeyOf(provider), '1');
      } catch (cause) {
        // Without the marker the app would say there is no key, so none may stay behind
        await storage.removeItem(keyOf(provider)).catch(() => undefined);
        throw cause;
      }
    },

    /** The key goes first: if that fails, the marker still says that a key is stored and it can be removed again. */
    async removeApiKey(provider: AIProvider): Promise<void> {
      await storage.removeItem(keyOf(provider));
      await storage.removeItem(hasKeyOf(provider));
    },

    /** A fixed-length mask to show that a key is saved. The key itself is never read. */
    async getMaskedKey(provider: AIProvider): Promise<string | null> {
      return (await api.hasApiKey(provider)) ? KEY_MASK : null;
    },

    async getModelOverride(provider: AIProvider): Promise<string | null> {
      return (await storage.getItem(modelKeyOf(provider))) || null;
    },

    setModelOverride(provider: AIProvider, model: string): Promise<void> {
      return storage.setItem(modelKeyOf(provider), model.trim());
    },

    /** "Reset to app default": the provider follows the app's default model again. */
    clearModelOverride(provider: AIProvider): Promise<void> {
      return storage.removeItem(modelKeyOf(provider));
    },

    async getModel(provider: AIProvider): Promise<string> {
      return (await api.getModelOverride(provider)) ?? DEFAULT_MODELS[provider];
    },

    async getCompression(): Promise<CompressionStep> {
      const stored = await storage.getItem(COMPRESSION_KEY);
      return COMPRESSION_OPTIONS.find((option) => option.id === stored)?.id ?? DEFAULT_COMPRESSION;
    },

    setCompression(step: CompressionStep): Promise<void> {
      return storage.setItem(COMPRESSION_KEY, step);
    },

    async isAcknowledged(provider: AIProvider): Promise<boolean> {
      return (await storage.getItem(ackKeyOf(provider))) === '1';
    },

    setAcknowledged(provider: AIProvider): Promise<void> {
      return storage.setItem(ackKeyOf(provider), '1');
    },

    async getSnapshot(): Promise<AISettingsSnapshot> {
      const provider = await api.getActiveProvider();
      const keys = await Promise.all(AI_PROVIDERS.map(async (other) => [other, await api.hasApiKey(other)] as const));
      const override = await api.getModelOverride(provider);
      return {
        provider,
        hasKey: Object.fromEntries(keys) as Record<AIProvider, boolean>,
        model: override ?? DEFAULT_MODELS[provider],
        modelIsOverride: override !== null,
        compression: await api.getCompression(),
        acknowledged: await api.isAcknowledged(provider)
      };
    }
  };
  return api;
}

export type AISettings = ReturnType<typeof createAISettings>;
