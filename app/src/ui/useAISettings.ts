import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { type AISettingsSnapshot, DEFAULT_AI_SETTINGS } from '../ai/aiSettings';
import { aiSettings } from '../ai/settings';

/**
 * The device's AI settings, reloaded whenever the screen gets focus (e.g. coming back from the AI settings).
 * If they cannot be read, the defaults without a key are used, so the screens still open and the manual import works.
 */
export function useAISettings(): { settings: AISettingsSnapshot | null; reload: () => Promise<void> } {
  const [settings, setSettings] = useState<AISettingsSnapshot | null>(null);

  const reload = useCallback(async () => {
    setSettings(await aiSettings.getSnapshot().catch(() => DEFAULT_AI_SETTINGS));
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  return { settings, reload };
}
