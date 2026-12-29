import { useEffect, useRef, useState } from 'react';

import type { AISettingsSnapshot } from '../ai/aiSettings';
import { askAI, type AskAIParams } from '../ai/client';
import { aiSettings } from '../ai/settings';
import type { AIError, AskAISuccess } from '../ai/types';

/** The settings say that there is a key, but it is missing or the device could not decrypt it. */
const KEY_UNREADABLE: AIError = { kind: 'badKey', message: 'The saved key could not be read. Enter it again in the AI settings.' };

/** The first question, or the adjustment of the preview. */
type RequestKind = 'ask' | 'refine';

/** Sends the requests of the AI import to the active provider, one at a time. A running request is stopped when the screen closes. */
export function useAIRequest(settings: AISettingsSnapshot | null) {
  const [busy, setBusy] = useState<RequestKind | null>(null);
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  /** The AI's answer, or null if there is none: setError then has the reason, unless the user cancelled or a request was already running. */
  const run = async (
    kind: RequestKind,
    setError: (error: AIError | null) => void,
    input: Pick<AskAIParams, 'description' | 'photos' | 'refinement'>
  ): Promise<AskAISuccess | null> => {
    // Claimed before the first await, so a second tap can not start another request
    if (!settings || request.current) {
      return null;
    }
    const { provider, model } = settings;
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    setBusy(kind);
    try {
      const apiKey = await aiSettings.getApiKey(provider).catch(() => null);
      const acknowledged = await aiSettings.isAcknowledged(provider).catch(() => false);
      if (!apiKey || signal.aborted) {
        setError(signal.aborted ? null : KEY_UNREADABLE);
        return null;
      }
      setError(null);
      const result = await askAI({ ...input, provider, apiKey, acknowledged, model, signal });
      if (!result.ok) {
        // Cancelling is the user's own choice, nothing to report
        setError(result.error.kind === 'cancelled' ? null : result.error);
        return null;
      }
      return result.value;
    } finally {
      request.current = null;
      setBusy(null);
    }
  };

  return { busy, run, cancel: () => request.current?.abort() };
}
