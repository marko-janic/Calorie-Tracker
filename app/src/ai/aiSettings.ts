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

const MAX_MASK_LENGTH = 24;

export interface AISettingsSnapshot {
  provider: AIProvider;
  hasKey: Record<AIProvider, boolean>;
  /** The model that is used: the user's choice, or the app default. */
  model: string;
  modelIsOverride: boolean;
  compression: CompressionStep;
  acknowledged: boolean;
}

export function createAISettings(storage: KeyValueStorage) {
  const keyOf = (provider: AIProvider) => `${STORAGE_PREFIX}key.${provider}`;
  const modelKeyOf = (provider: AIProvider) => `${STORAGE_PREFIX}model.${provider}`;
  const PROVIDER_KEY = `${STORAGE_PREFIX}provider`;
  const COMPRESSION_KEY = `${STORAGE_PREFIX}compression`;
  const ACK_KEY = `${STORAGE_PREFIX}ack`;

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

    async setApiKey(provider: AIProvider, apiKey: string): Promise<void> {
      await storage.setItem(keyOf(provider), apiKey.trim());
    },

    removeApiKey(provider: AIProvider): Promise<void> {
      return storage.removeItem(keyOf(provider));
    },

    /** The key as asterisks only, e.g. to show that one is saved. The key itself stays in storage. */
    async getMaskedKey(provider: AIProvider): Promise<string | null> {
      const apiKey = await api.getApiKey(provider);
      return apiKey ? maskKey(apiKey) : null;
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

    async isAcknowledged(): Promise<boolean> {
      return (await storage.getItem(ACK_KEY)) === '1';
    },

    setAcknowledged(): Promise<void> {
      return storage.setItem(ACK_KEY, '1');
    },

    async getSnapshot(): Promise<AISettingsSnapshot> {
      const provider = await api.getActiveProvider();
      const keys = await Promise.all(AI_PROVIDERS.map(async (other) => [other, Boolean(await api.getApiKey(other))] as const));
      const override = await api.getModelOverride(provider);
      return {
        provider,
        hasKey: Object.fromEntries(keys) as Record<AIProvider, boolean>,
        model: override ?? DEFAULT_MODELS[provider],
        modelIsOverride: override !== null,
        compression: await api.getCompression(),
        acknowledged: await api.isAcknowledged()
      };
    }
  };
  return api;
}

export function maskKey(apiKey: string): string {
  return '*'.repeat(Math.min(apiKey.length, MAX_MASK_LENGTH));
}

export type AISettings = ReturnType<typeof createAISettings>;
