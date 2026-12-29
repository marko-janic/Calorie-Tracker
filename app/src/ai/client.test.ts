import { askAI, listModels, photoLimitProblem, testKey } from './client';
import { ANTHROPIC_MAX_TOKENS, MAX_RAW_REPLY_CHARS, MAX_RESPONSE_CHARS } from './constants';
import { isBrowserOffline, isWeb } from './runtime';
import type { AIPhoto } from './types';

jest.mock('./runtime', () => ({
  isWeb: jest.fn(() => false),
  isBrowserOffline: jest.fn(() => false)
}));

const fetchMock = jest.fn();
global.fetch = fetchMock as unknown as typeof fetch;

const KEY = 'sk-test-0123456789';
const ITEM = { name: 'Banana', kcal: 105, protein_g: 1.3, carbs_g: 27, fat_g: 0.4, fibre_g: 3.1 };
const GOOD = JSON.stringify({ schemaVersion: 1, items: [ITEM] });
const PHOTO: AIPhoto = { id: '1', base64: 'QUJD', mimeType: 'image/jpeg' };

const respond = (status: number, body: unknown) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const openaiReply = (text: string) => respond(200, { choices: [{ message: { content: text } }] });
const anthropicReply = (text: string) => respond(200, { content: [{ type: 'text', text }] });
const geminiReply = (text: string) => respond(200, { candidates: [{ content: { parts: [{ text }] } }] });

/** The request that was sent, with its body parsed. */
function sent(call = 0) {
  const [url, init] = fetchMock.mock.calls[call];
  return { url: url as string, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(init.body) : undefined };
}

const ask = (overrides: Partial<Parameters<typeof askAI>[0]> = {}) =>
  askAI({ provider: 'openai', apiKey: KEY, acknowledged: true, model: 'gpt-6-luna', description: 'a banana', photos: [], ...overrides });

beforeEach(() => {
  fetchMock.mockReset();
  (isWeb as jest.Mock).mockReturnValue(false);
  (isBrowserOffline as jest.Mock).mockReturnValue(false);
});

describe('askAI requests', () => {
  it('rejects a key with whitespace as a bad key instead of letting fetch fail as "offline"', async () => {
    const result = await ask({ apiKey: 'sk-test 0123456789' });

    expect(result).toMatchObject({ ok: false, error: { kind: 'badKey', message: 'The key contains spaces or invalid characters.' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing until the user acknowledged this provider', async () => {
    const result = await ask({ acknowledged: false });

    expect(result).toMatchObject({ ok: false, error: { kind: 'needsAcknowledgement' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends OpenAI the loose JSON mode, the prompt and no generation parameters', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));

    const result = await ask();

    const request = sent();
    expect(request.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(request.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request.body.model).toBe('gpt-6-luna');
    expect(request.body.response_format).toEqual({ type: 'json_object' });
    expect(request.body).not.toHaveProperty('temperature');
    expect(request.body).not.toHaveProperty('max_tokens');
    expect(request.body.messages[0].content).toContain('What I ate:\na banana');
    expect(result).toMatchObject({ ok: true, value: { items: [expect.objectContaining({ name: 'Banana', kcal: 105 })] } });
  });

  it('attaches photos to OpenAI as data URIs and switches to the photo-aware prompt', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));

    await ask({ photos: [PHOTO] });

    const content = sent().body.messages[0].content;
    expect(content[0].text).toContain('attached photos');
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } });
  });

  it('sends Anthropic the required max_tokens, images before the text and native structured output for a known model', async () => {
    fetchMock.mockResolvedValue(anthropicReply(GOOD));

    await ask({ provider: 'anthropic', model: 'claude-haiku-5-5', photos: [PHOTO] });

    const request = sent();
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
    expect(request.headers['x-api-key']).toBe(KEY);
    expect(request.headers['anthropic-version']).toBeDefined();
    expect(request.body.max_tokens).toBe(ANTHROPIC_MAX_TOKENS);
    expect(request.body.messages[0].content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } });
    expect(request.body.messages[0].content[1].type).toBe('text');
    expect(request.body.output_config.format.type).toBe('json_schema');
    // Anthropic rejects these constraints; Zod checks them afterwards
    expect(JSON.stringify(request.body.output_config)).not.toMatch(/"(minimum|maximum|maxLength|maxItems)"/);
    // The schema is enforced, so a required item would be made up when there is no food
    expect(JSON.stringify(request.body.output_config)).not.toContain('"minItems"');
  });

  it('uses the prompt only for an Anthropic model that is not known to support structured output', async () => {
    fetchMock.mockResolvedValue(anthropicReply(GOOD));

    await ask({ provider: 'anthropic', model: 'my-custom-model' });

    expect(sent().body).not.toHaveProperty('output_config');
    expect(sent().body.max_tokens).toBe(ANTHROPIC_MAX_TOKENS);
  });

  it('adds the Anthropic browser-access header on the web only', async () => {
    fetchMock.mockResolvedValue(anthropicReply(GOOD));
    await ask({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    expect(sent().headers).not.toHaveProperty('anthropic-dangerous-direct-browser-access');

    fetchMock.mockClear();
    (isWeb as jest.Mock).mockReturnValue(true);
    await ask({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    expect(sent().headers['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('sends Gemini the JSON mime type and photos as inline data, with the key in a header', async () => {
    fetchMock.mockResolvedValue(geminiReply(GOOD));

    await ask({ provider: 'gemini', model: 'models/gemini-3.5-flash-lite', photos: [PHOTO] });

    const request = sent();
    expect(request.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    expect(request.url).not.toContain(KEY);
    expect(request.headers['x-goog-api-key']).toBe(KEY);
    expect(request.body.generationConfig).toEqual({ responseMimeType: 'application/json' });
    expect(request.body.contents[0].parts[1]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } });
  });
});

describe('the single retry without JSON mode', () => {
  it('retries once without the JSON parameter when the provider answers 400', async () => {
    fetchMock
      .mockResolvedValueOnce(respond(400, { error: { message: "Unsupported parameter: 'response_format'" } }))
      .mockResolvedValueOnce(openaiReply(GOOD));

    const result = await ask();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(0).body.response_format).toBeDefined();
    expect(sent(1).body).not.toHaveProperty('response_format');
    expect(result.ok).toBe(true);
  });

  it('does not retry again when the second request fails too', async () => {
    fetchMock.mockResolvedValue(respond(400, { error: { message: 'Bad request' } }));

    const result = await ask();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: false, error: { kind: 'provider' } });
  });

  it('does not retry on other errors, which would only cost money', async () => {
    fetchMock.mockResolvedValue(respond(429, { error: { message: 'Rate limit reached' } }));

    await ask();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('askAI errors', () => {
  const cases: [string, ReturnType<typeof respond>, Parameters<typeof askAI>[0]['provider'], string][] = [
    ['a bad key (401)', respond(401, { error: { message: 'Incorrect API key' } }), 'openai', 'badKey'],
    ['a missing permission (401)', respond(401, { error: { message: 'Missing scopes: model.request.' } }), 'openai', 'provider'],
    ['a rejected Anthropic key', respond(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), 'anthropic', 'badKey'],
    ['a Gemini key that is not valid (400)', respond(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } }), 'gemini', 'badKey'],
    ['a rate limit', respond(429, { error: { message: 'Rate limit reached' } }), 'openai', 'quota'],
    ['an empty Anthropic balance (400)', respond(400, { error: { message: 'Your credit balance is too low to access the Anthropic API' } }), 'anthropic', 'quota'],
    ['a retired model', respond(404, { error: { message: 'The model `gpt-old` does not exist' } }), 'openai', 'modelNotFound'],
    ['a provider outage', respond(503, 'unavailable'), 'openai', 'provider']
  ];

  it.each(cases)('maps %s', async (_name, response, provider, kind) => {
    fetchMock.mockResolvedValue(response);

    const result = await ask({ provider, model: 'gpt-6-luna' });

    expect(result).toMatchObject({ ok: false, error: { kind } });
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('keeps the provider message in the details when photos are rejected after the retry', async () => {
    fetchMock.mockResolvedValue(respond(400, { error: { message: `Invalid parameter for ${KEY}` } }));

    const result = await ask({ photos: [PHOTO] });

    expect(result).toMatchObject({ ok: false, error: { kind: 'photoRejected', status: 400, providerDetail: 'HTTP 400: Invalid parameter for ***' } });
  });

  it('does not call a 403 without a key message a bad key', async () => {
    fetchMock.mockResolvedValue(respond(403, { error: { message: 'Country, region, or territory not supported' } }));
    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'provider', status: 403, providerDetail: expect.stringContaining('region') } });

    fetchMock.mockResolvedValue(respond(403, { error: { message: 'Incorrect API key provided' } }));
    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'badKey' } });
  });

  it('explains a TLS failure instead of calling it offline', async () => {
    fetchMock.mockRejectedValue(new TypeError('SSL handshake failed'));

    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'provider', providerDetail: 'SSL handshake failed' } });
  });

  it('reports offline when the request fails on Android', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'offline' } });
  });

  it('reports a blocked browser request, and offline when the browser has no connection', async () => {
    (isWeb as jest.Mock).mockReturnValue(true);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'corsBlocked' } });

    (isBrowserOffline as jest.Mock).mockReturnValue(true);
    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'offline' } });
  });

  it('times out after 60 seconds', async () => {
    jest.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
      );

      const pending = ask();
      await jest.advanceTimersByTimeAsync(59_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1_000);

      expect(await pending).toMatchObject({ ok: false, error: { kind: 'timeout' } });
    } finally {
      jest.useRealTimers();
    }
  });

  it('stops the request when cancelled', async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))
    );
    const controller = new AbortController();

    const pending = ask({ signal: controller.signal });
    controller.abort();

    expect(await pending).toMatchObject({ ok: false, error: { kind: 'cancelled' } });
  });

  it('needs a description or a photo', async () => {
    expect(await ask({ description: '  ' })).toMatchObject({ ok: false, error: { kind: 'noInput' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a long description and correction in full', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));
    const description = `${'a'.repeat(10_000)} end of description`;
    const instruction = `${'b'.repeat(10_000)} end of correction`;

    expect(await ask({ description, refinement: { items: [], instruction } })).toMatchObject({ ok: true });
    expect(sent().body.messages[0].content).toContain(description);
    expect(sent().body.messages[0].content).toContain(instruction);
  });

  it('discards a reply that is larger than the cap', async () => {
    fetchMock.mockResolvedValueOnce({ ...openaiReply(GOOD), headers: { get: () => String(MAX_RESPONSE_CHARS + 1) } });
    fetchMock.mockResolvedValueOnce(respond(200, 'x'.repeat(MAX_RESPONSE_CHARS + 1)));

    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'replyTooLarge' } });
    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'replyTooLarge' } });
  });
});

describe('vision gating', () => {
  it('drops photos for a model that is known not to read them and says so', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));

    const result = await ask({ model: 'gpt-3.5-turbo', photos: [PHOTO] });

    expect(sent().body.messages[0].content).toEqual(expect.any(String));
    expect(sent().body.messages[0].content).not.toContain('attached photos');
    expect(result).toMatchObject({ ok: true, value: { photosIgnored: true } });
  });

  it('does not send a photo-only request to a model that cannot read photos', async () => {
    const result = await ask({ model: 'gpt-3.5-turbo', description: '', photos: [PHOTO] });

    expect(result).toMatchObject({ ok: false, error: { kind: 'noInput' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends photos to a model it does not recognise', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));

    await ask({ model: 'brand-new-model', description: '', photos: [PHOTO] });

    expect(sent().body.messages[0].content[1].type).toBe('image_url');
  });

  it('turns a rejection of photos by an unrecognised model into "photo rejected"', async () => {
    fetchMock.mockResolvedValue(respond(400, { error: { message: 'Invalid content type. image_url is only supported by certain models.' } }));

    const result = await ask({ model: 'brand-new-model', photos: [PHOTO] });

    expect(result).toMatchObject({ ok: false, error: { kind: 'photoRejected' } });
  });

  it('checks the payload size before sending', async () => {
    const big: AIPhoto = { id: 'big', base64: 'A'.repeat(5 * 1024 * 1024 + 1), mimeType: 'image/jpeg' };

    const result = await ask({ provider: 'anthropic', model: 'claude-haiku-5-5', photos: [big] });

    expect(result).toMatchObject({ ok: false, error: { kind: 'photosTooLarge' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(photoLimitProblem('openai', [big])).toBeNull();
  });
});

describe('askAI replies', () => {
  it.each([
    ['a fenced block', `Here you go:\n\`\`\`json\n${GOOD}\n\`\`\``],
    ['a bare object', GOOD],
    ['a bare array', JSON.stringify([ITEM])]
  ])('accepts %s', async (_name, reply) => {
    fetchMock.mockResolvedValue(openaiReply(reply));

    expect(await ask()).toMatchObject({ ok: true, value: { items: [expect.objectContaining({ name: 'Banana' })] } });
  });

  it('returns the error and the raw reply when the reply cannot be used', async () => {
    fetchMock.mockResolvedValue(openaiReply(`Sorry, ${KEY} I cannot do that`));

    const result = await ask();

    expect(result).toMatchObject({ ok: false, error: { kind: 'unparseable', rawReply: 'Sorry, *** I cannot do that' } });
  });

  it('truncates a long raw reply', async () => {
    fetchMock.mockResolvedValue(openaiReply('x'.repeat(MAX_RAW_REPLY_CHARS + 500)));

    const result = await ask();

    expect(result).toMatchObject({ ok: false, error: { kind: 'unparseable' } });
    expect(!result.ok && result.error.rawReply).toHaveLength(MAX_RAW_REPLY_CHARS);
  });

  it('reports validation problems with the item and field', async () => {
    fetchMock.mockResolvedValue(openaiReply(JSON.stringify({ schemaVersion: 1, items: [{ name: 'Banana' }] })));

    const result = await ask();

    expect(result).toMatchObject({ ok: false, error: { kind: 'unparseable', details: [expect.stringContaining('Item 1, kcal')] } });
  });

  it('tells a reply without food from a malformed one', async () => {
    fetchMock.mockResolvedValue(openaiReply(JSON.stringify({ schemaVersion: 1, items: [] })));

    expect(await ask()).toMatchObject({ ok: false, error: { kind: 'empty' } });
  });
});

describe('refinement', () => {
  const REFINEMENT = { items: [{ name: 'Salmon', kcal: 640, carbs_g: 0 }], instruction: 'It was much less salmon, about 100 g' };

  it('sends the current estimate and the correction as text only, and returns the corrected items', async () => {
    fetchMock.mockResolvedValue(openaiReply(JSON.stringify({ schemaVersion: 1, items: [{ name: 'Salmon', kcal: 210 }] })));

    const result = await ask({ description: 'salmon with rice', photos: [PHOTO], refinement: REFINEMENT });

    const content = sent().body.messages[0].content;
    expect(content).toEqual(expect.any(String));
    expect(content).toContain('What I ate:\nsalmon with rice');
    expect(content).toContain('"kcal": 640');
    expect(content).toContain('Correction from the user:\nIt was much less salmon, about 100 g');
    expect(result).toMatchObject({ ok: true, value: { items: [expect.objectContaining({ kcal: 210 })], photosIgnored: false } });
  });

  it('needs a correction', async () => {
    expect(await ask({ refinement: { ...REFINEMENT, instruction: '  ' } })).toMatchObject({ ok: false, error: { kind: 'noInput' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('works without a description, e.g. after a photo-only first answer', async () => {
    fetchMock.mockResolvedValue(openaiReply(GOOD));

    await ask({ description: '', refinement: REFINEMENT });

    expect(sent().body.messages[0].content).toContain('first estimate came from photos that are not attached now');
  });
});

describe('listModels', () => {
  it('lists the chat models of OpenAI only', async () => {
    fetchMock.mockResolvedValue(
      respond(200, {
        data: ['gpt-6-luna', 'text-embedding-3-small', 'gpt-4o-mini-tts', 'whisper-1', 'gpt-3.5-turbo', 'o3-mini', 'dall-e-3'].map((id, index) => ({ id, created: 100 - index }))
      })
    );

    const result = await listModels('openai', KEY);

    expect(result).toEqual({
      ok: true,
      value: [{ id: 'gpt-6-luna', vision: true }, { id: 'gpt-3.5-turbo', vision: false }, { id: 'o3-mini', vision: false }]
    });
  });

  it('takes the capability flags from Anthropic', async () => {
    fetchMock.mockResolvedValue(
      respond(200, {
        data: [
          { id: 'claude-haiku-5-5', capabilities: { image_input: { supported: true }, structured_outputs: { supported: true } } },
          { id: 'claude-text-only', capabilities: { image_input: { supported: false }, structured_outputs: { supported: false } } }
        ]
      })
    );

    const result = await listModels('anthropic', KEY);

    expect(result).toEqual({
      ok: true,
      value: [
        { id: 'claude-haiku-5-5', vision: true, structuredOutputs: true },
        { id: 'claude-text-only', vision: false, structuredOutputs: false }
      ]
    });
  });

  it('keeps the Gemini models that generate content and are not speech, image or embedding models, across pages', async () => {
    fetchMock
      .mockResolvedValueOnce(
        respond(200, {
          models: [
            { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent', 'countTokens'] },
            { name: 'models/gemini-3.8-flash-tts', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
          ],
          nextPageToken: 'next'
        })
      )
      .mockResolvedValueOnce(
        respond(200, { models: [{ name: 'models/gemini-image-gen', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] }] })
      );

    const result = await listModels('gemini', KEY);

    expect(result).toEqual({ ok: true, value: [{ id: 'gemini-3.5-flash-lite', vision: true }, { id: 'gemini-helium', vision: true }] });
    expect(sent(1).url).toContain('pageToken=next');
  });
});

describe('testKey', () => {
  const MISSING_REQUEST = { error: { message: 'You have insufficient permissions for this operation. Missing scopes: model.request.' } };

  it('sends a minimal request to the selected model, then lists the models', async () => {
    fetchMock.mockResolvedValueOnce(openaiReply('OK')).mockResolvedValueOnce(respond(200, { data: [{ id: 'gpt-6-luna' }] }));

    expect(await testKey('openai', KEY, 'gpt-6-luna')).toEqual({ ok: true, value: { models: [{ id: 'gpt-6-luna', vision: true }] } });
    expect(sent(0).url).toContain('/chat/completions');
    expect(sent(0).body.model).toBe('gpt-6-luna');
    expect(sent(1).url).toContain('/models');
  });

  it.each([401, 403])('accepts a scoped key that cannot list models (%s)', async (status) => {
    fetchMock.mockResolvedValueOnce(openaiReply('OK')).mockResolvedValueOnce(respond(status, { error: { message: 'Missing scopes: api.model.read' } }));

    expect(await testKey('openai', KEY, 'gpt-6-luna')).toEqual({ ok: true, value: { models: null } });
  });

  it.each([401, 403])('says that a key which may not generate lacks a permission, not that it is wrong (%s)', async (status) => {
    fetchMock.mockResolvedValue(respond(status, MISSING_REQUEST));

    expect(await testKey('openai', KEY, 'gpt-6-luna')).toMatchObject({
      ok: false,
      error: { kind: 'provider', status, message: expect.stringContaining('"Model capabilities"') }
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a rejected key without listing the models', async () => {
    fetchMock.mockResolvedValue(respond(401, { error: { message: 'Incorrect API key' } }));

    expect(await testKey('openai', KEY, 'gpt-6-luna')).toMatchObject({ ok: false, error: { kind: 'badKey' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
