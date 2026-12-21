import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import type { AISettingsSnapshot } from '../ai/aiSettings';
import { aiSettings } from '../ai/settings';

/** The device's AI settings, reloaded whenever the screen gets focus (e.g. coming back from the AI settings). */
export function useAISettings(): { settings: AISettingsSnapshot | null; reload: () => Promise<void> } {
  const [settings, setSettings] = useState<AISettingsSnapshot | null>(null);

  const reload = useCallback(async () => {
    setSettings(await aiSettings.getSnapshot());
  }, []);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload])
  );

  return { settings, reload };
}
