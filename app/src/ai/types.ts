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
  /** What the provider or the network layer said, with the key removed. For a "Details" view. */
  providerDetail?: string;
}

/** A photo that is ready to send: re-encoded as JPEG, held in memory only. */
export interface AIPhoto {
  id: string;
  base64: string;
  mimeType: 'image/jpeg';
}

/** The user checked a first estimate and asks for a correction. */
export interface Refinement {
  /** The current estimate, with the numbers the user edited. */
  items: AIItem[];
  instruction: string;
}

export type AIOutcome<T> = { ok: true; value: T } | { ok: false; error: AIError };

export interface AskAISuccess {
  items: AIItem[];
  hadExtraKeys: boolean;
}

export interface KeyTestSuccess {
  /** null when the models could not be listed, e.g. because the key lacks that permission. The key still works. */
  models: ModelInfo[] | null;
}
