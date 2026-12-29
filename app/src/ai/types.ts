import type { ModelInfo } from './models';
import type { AIItem } from './schema';

export type AIErrorKind =
  | 'badKey'
  | 'quota'
  | 'offline'
  | 'corsBlocked'
  | 'modelNotFound'
  | 'photoRejected'
  | 'photosTooLarge'
  | 'timeout'
  | 'cancelled'
  | 'unparseable'
  | 'empty'
  | 'noInput'
  | 'inputTooLong'
  | 'replyTooLarge'
  | 'needsAcknowledgement'
  | 'provider';

export interface AIError {
  kind: AIErrorKind;
  /** Plain-language text for the user. Never contains the key. */
  message: string;
  /** The model's reply, for unparseable results. Never contains the key. */
  rawReply?: string;
  details?: string[];
  /** HTTP status of the provider's answer, when there was one. */
  status?: number;
  /** What the provider or the network layer said, with the key removed. For a "Details" view. */
  providerDetail?: string;
}

/** A photo that is ready to send: re-encoded as JPEG, held in memory only. */
export interface AIPhoto {
  id: string;
  base64: string;
  mimeType: 'image/jpeg';
}

export type AIOutcome<T> = { ok: true; value: T } | { ok: false; error: AIError };

export interface AskAISuccess {
  items: AIItem[];
  hadExtraKeys: boolean;
  /** The photos were left out because the model is known not to read images. */
  photosIgnored: boolean;
}

export interface KeyTestSuccess {
  /** list: the model list was fetched; generate: listing is forbidden, a minimal generation worked. */
  via: 'list' | 'generate';
  models: ModelInfo[];
}
