import { AIProvider, MAX_RAW_REPLY_CHARS, MAX_RESPONSE_CHARS, PHOTO_LIMITS, PROVIDER_LABELS, REQUEST_TIMEOUT_MS } from './constants';
import { extractAIImport, NO_FOOD_MESSAGE } from './extract';
import { getModelFlags, ModelInfo } from './models';
import { apiKeyProblem } from './keyFormat';
import { buildPrompt } from './prompt';
import { buildGenerateRequest, buildListRequest, HttpRequest, readErrorMessage, readModelList, readReplyText, usesJsonMode } from './providers';
import { isBrowserOffline, isWeb } from './runtime';
import type { AIItem } from './schema';
import type { AIError, AIOutcome, AIPhoto, AskAISuccess, KeyTestSuccess } from './types';

/**
 * The AI client: sends the description and photos straight from the device to the provider and
 * returns validated import items or a typed error. There are no automatic retries except one
 * without JSON mode, when the provider rejects the JSON parameter.
 */
export interface AskAIParams {
  provider: AIProvider;
  apiKey: string;
  /** Whether the user agreed to send data to this provider. Nothing is sent without it. */
  acknowledged: boolean;
  model: string;
  description: string;
  photos: AIPhoto[];
  /** Adjusts a first estimate. Always sent as text only: the photos are not kept after the first answer. */
  refinement?: { items: AIItem[]; instruction: string };
  signal?: AbortSignal;
}

const MB = 1024 * 1024;

interface HttpResult {
  status: number;
  body: unknown;
  text: string;
}

function fail(kind: AIError['kind'], message: string, extra: Partial<AIError> = {}): { ok: false; error: AIError } {
  return { ok: false, error: { kind, message, ...extra } };
}

/** Keys must not leak through error messages or the raw reply. */
function redact(text: string, apiKey: string): string {
  return apiKey.length >= 8 ? text.split(apiKey).join('***') : text;
}

async function send(request: HttpRequest, apiKey: string, signal?: AbortSignal): Promise<AIOutcome<HttpResult>> {
  // An invalid header value makes fetch throw, which would look like a network problem
  const keyProblem = apiKeyProblem(apiKey);
  if (keyProblem) {
    return fail('badKey', keyProblem);
  }
  if (signal?.aborted) {
    return fail('cancelled', 'Cancelled.');
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);

  try {
    const response = await fetch(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      signal: controller.signal
    });
    const declaredLength = Number(response.headers?.get?.('content-length'));
    if (declaredLength > MAX_RESPONSE_CHARS) {
      void response.body?.cancel?.().catch(() => undefined);
      return fail('replyTooLarge', 'The provider sent an unexpectedly large reply, so it was discarded.');
    }
    const rawText = await response.text();
    if (rawText.length > MAX_RESPONSE_CHARS) {
      return fail('replyTooLarge', 'The provider sent an unexpectedly large reply, so it was discarded.');
    }
    const text = redact(rawText, apiKey);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = undefined;
    }
    return { ok: true, value: { status: response.status, body, text } };
  } catch (cause) {
    if (timedOut) {
      return fail('timeout', `The request took longer than ${REQUEST_TIMEOUT_MS / 1000} seconds and was stopped.`);
    }
    if (signal?.aborted) {
      return fail('cancelled', 'Cancelled.');
    }
    const reason = cause instanceof Error && cause.message ? redact(cause.message, apiKey).slice(0, 300) : undefined;
    const extra = { providerDetail: reason };
    if (reason && /ssl|tls|certificate|handshake/i.test(reason)) {
      return fail('provider', 'A secure connection to the provider could not be made. Check the date and time of the device and whether a proxy or a captive portal is in the way.', extra);
    }
    if (reason && /header|invalid url/i.test(reason)) {
      return fail('provider', 'The request could not be built, so nothing was sent.', extra);
    }
    // fetch only says "failed" for both. In a browser, a blocked cross-origin request looks like a dead connection.
    if (isWeb() && !isBrowserOffline()) {
      return fail('corsBlocked', 'This provider is not available in the browser. Use the Android app or the copy/paste flow.', extra);
    }
    return fail('offline', 'You seem to be offline. Check your connection and try again.', extra);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

type Classified = { error: AIError } | { badRequest: string; providerDetail: string; status: number };

/** A 403 can also mean region, permission or billing, so it only counts as a bad key when the provider says so. */
const KEY_REJECTED_TEXT = /api key not valid|API_KEY_INVALID|incorrect api key|invalid (x-)?api[- ]?key|invalid key|api key.{0,40}(revoked|disabled|expired|deleted)/i;

/** A valid key without the needed permission. OpenAI sends this with 401 as well as 403, so the status can not tell it from a bad key. */
const MISSING_PERMISSION_TEXT = /missing scopes|insufficient permissions/i;

/** Maps a failed HTTP response to an error. A plain 400 is left to the caller, which may retry. */
function classify(provider: AIProvider, result: HttpResult, context: { model: string; photos: boolean; listing?: boolean }): Classified {
  const label = PROVIDER_LABELS[provider];
  const message = readErrorMessage(result.body) ?? result.text.slice(0, 200);
  const { status, text } = result;
  const providerDetail = `HTTP ${status}: ${message}`.slice(0, 500);
  const error = (kind: AIError['kind'], text: string): Classified => ({ error: { kind, message: text, status, providerDetail } });

  const missingPermission = (status === 401 || status === 403) && MISSING_PERMISSION_TEXT.test(message);
  const keyRejected =
    (status === 401 && !missingPermission) || (provider === 'gemini' && /api key not valid|API_KEY_INVALID/i.test(text)) || (status === 403 && KEY_REJECTED_TEXT.test(text));
  if (keyRejected) {
    return error('badKey', `${label} rejected the API key. Check the key in the AI settings.`);
  }
  if (status === 429 || status === 402 || /credit balance|insufficient_quota|exceeded your current quota/i.test(text)) {
    return error('quota', `${label} says the quota or rate limit is used up. Check your ${label} account and try again later.`);
  }
  if (context.listing) {
    return error('provider', `${label} did not list the models (${status}).`);
  }
  if (missingPermission) {
    const hint = provider === 'openai' ? ' Turn on the "Model capabilities" permission for it at OpenAI.' : '';
    return error('provider', `The key is valid but isn't allowed to send requests to models.${hint}`);
  }
  if (status === 403) {
    return error('provider', `${label} refused the request (403). The key may lack a permission, or the region or billing of the account may be the problem: ${message}`.slice(0, 300));
  }
  if (status === 413) {
    return error('photosTooLarge', `${label} says the request is too large. Lower the photo compression in the AI settings or remove a photo.`);
  }
  if (status === 404 || (status === 400 && /model.{0,60}(not found|does not exist|not available)|(not found|does not exist).{0,60}model/i.test(text))) {
    return error('modelNotFound', `The model "${context.model}" was not found. It may have been retired.`);
  }
  if (status === 400 || status === 415 || status === 422) {
    if (context.photos && /image|photo|vision|multimodal|inline_data|mime/i.test(text)) {
      return error('photoRejected', 'This model may not support photos. You can retry with text only.');
    }
    return { badRequest: message, providerDetail, status };
  }
  if (status >= 500) {
    return error('provider', `${label} had a problem (${status}). Try again later.`);
  }
  return error('provider', `${label} answered with an error (${status}): ${message}`.slice(0, 300));
}

type BadRequest = { ok: false; badRequest: string; providerDetail: string; status: number };
type GenerateResult = { ok: true; text: string | null } | { ok: false; error: AIError } | BadRequest;

async function generate(
  provider: AIProvider,
  params: { apiKey: string; model: string; prompt: string; photos: AIPhoto[]; jsonMode: boolean; signal?: AbortSignal }
): Promise<GenerateResult> {
  const request = buildGenerateRequest(provider, { ...params, web: isWeb() });
  const sent = await send(request, params.apiKey, params.signal);
  if (!sent.ok) {
    return sent;
  }
  const { value } = sent;
  if (value.status >= 200 && value.status < 300) {
    return { ok: true, text: readReplyText(provider, value.body) };
  }
  const classified = classify(provider, value, { model: params.model, photos: params.photos.length > 0 });
  return 'error' in classified ? { ok: false, error: classified.error } : { ok: false, ...classified };
}

/** The error for a 400 that stayed after the retry. The provider's own message is kept for the details. */
function badRequestError(provider: AIProvider, bad: BadRequest, withPhotos: boolean): { ok: false; error: AIError } {
  const extra = { status: bad.status, providerDetail: bad.providerDetail };
  return withPhotos
    ? fail('photoRejected', 'The request with photos was rejected. The model may not support photos, or something else was wrong: see the details. You can retry with text only.', extra)
    : fail('provider', `${PROVIDER_LABELS[provider]} rejected the request: ${bad.badRequest}`.slice(0, 300), extra);
}

/** The size problem of the photos for a provider, or null. Runs before anything is sent. */
export function photoLimitProblem(provider: AIProvider, photos: AIPhoto[]): AIError | null {
  const limits = PHOTO_LIMITS[provider];
  const label = PROVIDER_LABELS[provider];
  const sizes = photos.map((photo) => photo.base64.length);
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (sizes.some((size) => size > limits.perPhotoBytes) || total > limits.requestBytes) {
    const limit = sizes.some((size) => size > limits.perPhotoBytes) ? `${limits.perPhotoBytes / MB} MB per photo` : `${limits.requestBytes / MB} MB in total`;
    return {
      kind: 'photosTooLarge',
      message: `Your photos are too large for ${label} (limit: ${limit}). Lower the photo compression in the AI settings or remove a photo.`
    };
  }
  return null;
}

export async function askAI(params: AskAIParams): Promise<AIOutcome<AskAISuccess>> {
  const { provider, apiKey, model, signal, refinement } = params;
  if (!params.acknowledged) {
    return fail('needsAcknowledgement', `Confirm in the AI settings that your text and photos may go to ${PROVIDER_LABELS[provider]}.`);
  }
  const description = params.description.trim();
  const visionKnownMissing = getModelFlags(provider, model).vision === false;
  const photos = refinement || visionKnownMissing ? [] : params.photos;
  const photosIgnored = !refinement && visionKnownMissing && params.photos.length > 0;

  if (refinement) {
    if (!refinement.instruction.trim()) {
      return fail('noInput', 'Write what the AI should change.');
    }
  } else if (!description && photos.length === 0) {
    return fail('noInput', photosIgnored ? 'This model cannot read photos. Add a description.' : 'Add a description or a photo first.');
  }
  const tooLarge = photoLimitProblem(provider, photos);
  if (tooLarge) {
    return { ok: false, error: tooLarge };
  }

  const prompt = buildPrompt(description || undefined, { withPhotos: photos.length > 0, refinement });
  const jsonMode = usesJsonMode(provider, model);
  let result = await generate(provider, { apiKey, model, prompt, photos, jsonMode, signal });
  if ('badRequest' in result && jsonMode) {
    result = await generate(provider, { apiKey, model, prompt, photos, jsonMode: false, signal });
  }
  if ('badRequest' in result) {
    return badRequestError(provider, result, photos.length > 0);
  }
  if (!result.ok) {
    return result;
  }

  const text = result.text ?? '';
  const extracted = extractAIImport(text);
  if (extracted.success) {
    if (extracted.items.length === 0) {
      return fail('empty', NO_FOOD_MESSAGE);
    }
    return { ok: true, value: { items: extracted.items, hadExtraKeys: extracted.hadExtraKeys, photosIgnored } };
  }
  return fail('unparseable', text.trim() ? extracted.error : 'The AI sent an empty reply', {
    rawReply: redact(text, apiKey).slice(0, MAX_RAW_REPLY_CHARS),
    details: extracted.details
  });
}

/** The chat models available to a key, with vision flags where known. */
export async function listModels(provider: AIProvider, apiKey: string, signal?: AbortSignal): Promise<AIOutcome<ModelInfo[]>> {
  const models: ModelInfo[] = [];
  let pageToken: string | undefined;
  // Gemini pages its list; the others return everything at once
  for (let page = 0; page < 5; page++) {
    const sent = await send(buildListRequest(provider, apiKey, isWeb(), pageToken), apiKey, signal);
    if (!sent.ok) {
      return sent;
    }
    if (sent.value.status < 200 || sent.value.status >= 300) {
      const classified = classify(provider, sent.value, { model: '', photos: false, listing: true });
      return 'error' in classified ? { ok: false, error: classified.error } : badRequestError(provider, { ok: false, ...classified }, false);
    }
    const read = readModelList(provider, sent.value.body);
    models.push(...read.models);
    pageToken = read.nextPageToken;
    if (!pageToken) {
      break;
    }
  }
  return { ok: true, value: models };
}

/**
 * Checks a key with a minimal generation call to the selected model, because that is what Ask AI needs.
 * Listing models is a separate permission: it says nothing about generating, so it only fills the model
 * menu and does not decide the result.
 */
export async function testKey(provider: AIProvider, apiKey: string, model: string, signal?: AbortSignal): Promise<AIOutcome<KeyTestSuccess>> {
  const result = await generate(provider, { apiKey, model, prompt: 'Reply with the word OK.', photos: [], jsonMode: false, signal });
  if ('badRequest' in result) {
    return badRequestError(provider, result, false);
  }
  if (!result.ok) {
    return result;
  }
  const listed = await listModels(provider, apiKey, signal);
  return { ok: true, value: { models: listed.ok ? listed.value : null } };
}
