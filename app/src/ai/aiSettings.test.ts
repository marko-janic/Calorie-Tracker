/**
 * @jest-environment node
 */
import { createAISettings, KeyValueStorage, STORAGE_PREFIX } from './aiSettings';
import { aiStorage as nativeStorage } from './aiStorage.native';
import { aiStorage as webStorage } from './aiStorage.web';
import { DEFAULT_MODELS } from './constants';
import { apiKeyProblem } from './keyFormat';

const mockSecureStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockSecureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    mockSecureStore.delete(key);
  }
}));

const local = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => local.get(key) ?? null,
  setItem: (key: string, value: string) => void local.set(key, value),
  removeItem: (key: string) => void local.delete(key)
};

/** The two real backends, over the mocked SecureStore and a stubbed localStorage. */
(globalThis as { localStorage?: unknown }).localStorage = localStorageStub;
const backends: [string, KeyValueStorage, Map<string, string>][] = [
  ['Android (SecureStore)', nativeStorage, mockSecureStore],
  ['web (localStorage)', webStorage, local]
];

describe.each(backends)('AI settings on %s', (_name, backend, rawStore) => {
  const settings = () => createAISettings(backend);

  beforeEach(() => rawStore.clear());

  it('keeps a separate key per provider', async () => {
    const ai = settings();
    await ai.setApiKey('openai', ' sk-openai ');
    await ai.setApiKey('anthropic', 'sk-ant');

    expect(await ai.getApiKey('openai')).toBe('sk-openai');
    expect(await ai.getApiKey('anthropic')).toBe('sk-ant');
    expect(await ai.getApiKey('gemini')).toBeNull();
    expect((await ai.getSnapshot()).hasKey).toEqual({ openai: true, anthropic: true, gemini: false });
  });

  it('only returns asterisks for display and removes a single key', async () => {
    const ai = settings();
    await ai.setApiKey('openai', 'sk-openai-secret');
    await ai.setApiKey('gemini', 'g-key');

    const mask = await ai.getMaskedKey('openai');
    expect(mask).toMatch(/^\*+$/);
    expect(mask).toBe(await ai.getMaskedKey('gemini'));

    await ai.removeApiKey('openai');

    expect(await ai.getMaskedKey('openai')).toBeNull();
    expect(await ai.hasApiKey('openai')).toBe(false);
    expect(await ai.getApiKey('gemini')).toBe('g-key');
  });

  it('follows the app default model until the user picks one, and resets to it', async () => {
    const ai = settings();
    expect(await ai.getSnapshot()).toMatchObject({ provider: 'openai', model: DEFAULT_MODELS.openai, modelIsOverride: false });

    await ai.setModelOverride('openai', ' gpt-6.2-sol ');
    await ai.setActiveProvider('anthropic');
    expect(await ai.getSnapshot()).toMatchObject({ provider: 'anthropic', model: DEFAULT_MODELS.anthropic, modelIsOverride: false });
    await ai.setActiveProvider('openai');
    expect(await ai.getSnapshot()).toMatchObject({ model: 'gpt-6.2-sol', modelIsOverride: true });

    await ai.clearModelOverride('openai');

    expect(await ai.getSnapshot()).toMatchObject({ model: DEFAULT_MODELS.openai, modelIsOverride: false });
  });

  it('remembers the acknowledgement per provider and the compression step, defaulting to Medium', async () => {
    const ai = settings();
    expect(await ai.getSnapshot()).toMatchObject({ acknowledged: false, compression: 'medium' });

    await ai.setAcknowledged('openai');
    await ai.setCompression('low');

    expect(await settings().getSnapshot()).toMatchObject({ acknowledged: true, compression: 'low' });
    expect(await ai.isAcknowledged('anthropic')).toBe(false);
    await ai.setActiveProvider('anthropic');
    expect(await ai.getSnapshot()).toMatchObject({ acknowledged: false });
  });

  it('ignores stored values it does not know', async () => {
    rawStore.set(`${STORAGE_PREFIX}provider`, 'mystery');
    rawStore.set(`${STORAGE_PREFIX}compression`, 'huge');

    expect(await settings().getSnapshot()).toMatchObject({ provider: 'openai', compression: 'medium' });
  });

  it('keeps every entry under the kcal.ai. prefix, which mockSecureStore accepts as a key', async () => {
    const ai = settings();
    await ai.setApiKey('openai', 'k');
    await ai.setModelOverride('openai', 'm');
    await ai.setActiveProvider('gemini');
    await ai.setCompression('high');
    await ai.setAcknowledged('gemini');

    expect([...rawStore.keys()].length).toBe(6);
    for (const key of rawStore.keys()) {
      expect(key).toMatch(/^kcal\.ai\.[A-Za-z0-9._-]+$/);
    }
  });
});

describe('apiKeyProblem', () => {
  it('accepts a normal key, also with surrounding whitespace that is trimmed on save', () => {
    expect(apiKeyProblem('sk-test-0123456789')).toBeNull();
    expect(apiKeyProblem('  sk-test-0123456789\n')).toBeNull();
  });

  it('accepts short keys and rejects inner whitespace, non-ASCII characters and absurdly long input', () => {
    expect(apiKeyProblem('abc')).toBeNull();
    expect(apiKeyProblem('sk-test 0123456789')).toBe('The key contains spaces or invalid characters.');
    expect(apiKeyProblem('sk-test-\n0123456789')).toBe('The key contains spaces or invalid characters.');
    expect(apiKeyProblem('sk-test-0123456789é')).toBe('The key contains spaces or invalid characters.');
    expect(apiKeyProblem('k'.repeat(513))).toMatch(/longer than 512/);
  });
});
