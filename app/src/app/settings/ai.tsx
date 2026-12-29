import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Checkbox, HelperText, List, Menu, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { AI_PROVIDERS, AIProvider, compressionOption, COMPRESSION_OPTIONS, DEFAULT_MODELS, PROVIDER_KEY_URLS, PROVIDER_LABELS } from '../../ai/constants';
import { listModels, testKey } from '../../ai/client';
import { apiKeyProblem } from '../../ai/keyFormat';
import type { ModelInfo } from '../../ai/models';
import { aiSettings } from '../../ai/settings';
import { KeyInput } from '../../ui/KeyInput';
import { useSnackbar } from '../../ui/SnackbarProvider';
import { StepSlider } from '../../ui/StepSlider';
import { INPUT_THEME } from '../../ui/theme';
import { useAISettings } from '../../ui/useAISettings';

const IS_WEB = Platform.OS === 'web';

type Status = { kind: 'idle' } | { kind: 'running' } | { kind: 'ok' | 'error'; text: string };

/** AI settings: keys per provider, the active provider, the model and the photo compression. All of it stays on this device. */
export default function AISettingsScreen() {
  const { settings, reload } = useAISettings();
  const showSnackbar = useSnackbar();

  const [draft, setDraft] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [maskedKey, setMaskedKey] = useState<string | null>(null);
  const [ackChecked, setAckChecked] = useState(false);
  const [test, setTest] = useState<Status>({ kind: 'idle' });
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [modelsStatus, setModelsStatus] = useState<Status>({ kind: 'idle' });
  const [modelMenu, setModelMenu] = useState(false);
  const [modelDraft, setModelDraft] = useState('');
  // Stops the key test and the model list when the panel is reset, so a late reply can not show up under another provider
  const requests = useRef<AbortController | null>(null);

  const provider = settings?.provider ?? 'openai';
  const label = PROVIDER_LABELS[provider];
  const hasKey = settings?.hasKey[provider] ?? false;
  const entering = !hasKey || replacing;

  const resetPanel = () => {
    // Everything here belongs to one provider's key
    requests.current?.abort();
    requests.current = null;
    setDraft('');
    setReplacing(false);
    setTest({ kind: 'idle' });
    setModels(null);
    setModelsStatus({ kind: 'idle' });
    setModelMenu(false);
    setModelDraft('');
  };

  // Requests that are still running when the screen closes are stopped
  useEffect(
    () => () => {
      requests.current?.abort();
      requests.current = null;
    },
    []
  );

  useEffect(() => {
    let current = true;
    void aiSettings.getMaskedKey(provider).then((masked) => current && setMaskedKey(masked));
    return () => {
      current = false;
    };
  }, [provider, hasKey]);

  const chooseProvider = async (next: string) => {
    await aiSettings.setActiveProvider(next as AIProvider);
    setAckChecked(false);
    resetPanel();
    await reload();
  };

  const needsAcknowledgement = settings !== null && !settings.acknowledged;
  const keyProblem = draft.trim() === '' ? null : apiKeyProblem(draft);
  const canSave = draft.trim() !== '' && keyProblem === null && (!needsAcknowledgement || ackChecked);

  const save = async () => {
    try {
      await aiSettings.setApiKey(provider, draft);
      // Only after the key was stored, so a failed write does not leave a consent without a key
      if (needsAcknowledgement) {
        await aiSettings.setAcknowledged(provider);
      }
    } catch {
      // The entered key stays in the field, so the user can try again
      showSnackbar("Couldn't save the key. Try again.");
      return;
    }
    setAckChecked(false);
    resetPanel();
    await reload();
    showSnackbar(`${label} key saved`);
  };

  const confirmAcknowledgement = async () => {
    await aiSettings.setAcknowledged(provider);
    setAckChecked(false);
    await reload();
  };

  const remove = async () => {
    try {
      await aiSettings.removeApiKey(provider);
    } catch {
      showSnackbar("Couldn't remove the key. It may still be on this device. Try again.");
      return;
    }
    resetPanel();
    await reload();
    showSnackbar(`${label} key removed`);
  };

  const runTest = async () => {
    const { signal } = (requests.current ??= new AbortController());
    const apiKey = draft.trim() || (await aiSettings.getApiKey(provider));
    if (signal.aborted) {
      return;
    }
    if (!apiKey) {
      setTest({ kind: 'error', text: 'Enter a key first.' });
      return;
    }
    setTest({ kind: 'running' });
    const result = await testKey(provider, apiKey, settings?.model ?? DEFAULT_MODELS[provider], signal);
    if (signal.aborted) {
      return;
    }
    if (!result.ok) {
      setTest({ kind: 'error', text: result.error.providerDetail ? `${result.error.message}\n${result.error.providerDetail}` : result.error.message });
      return;
    }
    if (result.value.models) {
      setModels(result.value.models);
      setTest({ kind: 'ok', text: `The key works. ${result.value.models.length} chat models are available.` });
    } else {
      setTest({ kind: 'ok', text: "The key works, but its models couldn't be listed. Enter a model ID yourself under Advanced if you want a different one." });
    }
  };

  const loadModels = useCallback(async () => {
    const { signal } = (requests.current ??= new AbortController());
    const apiKey = await aiSettings.getApiKey(provider);
    if (!apiKey || signal.aborted) {
      return;
    }
    setModelsStatus({ kind: 'running' });
    const result = await listModels(provider, apiKey, signal);
    if (signal.aborted) {
      return;
    }
    if (result.ok) {
      setModels(result.value);
      setModelsStatus({ kind: 'idle' });
    } else {
      setModelsStatus({ kind: 'error', text: `${result.error.message} Enter the model ID yourself instead.` });
    }
  }, [provider]);

  const chooseModel = async (model: string) => {
    setModelMenu(false);
    await aiSettings.setModelOverride(provider, model);
    await reload();
  };

  const resetModel = async () => {
    await aiSettings.clearModelOverride(provider);
    setModelDraft('');
    await reload();
  };

  if (!settings) {
    return null;
  }
  const option = compressionOption(settings.compression);
  const listedModel = models?.find((model) => model.id === settings.model);

  const acknowledgement = (
    <Checkbox.Item
      label={`I understand that my text and photos go directly to ${label} under its terms and never to this app's server.`}
      status={ackChecked ? 'checked' : 'unchecked'}
      onPress={() => setAckChecked(!ackChecked)}
      position="leading"
      labelVariant="bodySmall"
      labelStyle={styles.checkboxLabel}
    />
  );

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text variant="bodyMedium" style={styles.text}>
        Add your own API key to log food with one tap, and with photos. Your text and photos go straight from this device to the provider.
      </Text>

      <SegmentedButtons
        value={provider}
        onValueChange={(value) => void chooseProvider(value)}
        buttons={AI_PROVIDERS.map((id) => ({ value: id, label: PROVIDER_LABELS[id], accessibilityLabel: PROVIDER_LABELS[id] }))}
        style={styles.block}
      />

      <Card style={styles.block}>
        <Card.Content>
          <Text variant="titleSmall">Before you add a key</Text>
          <Text variant="bodySmall" style={styles.bullet}>
            • Use a scoped key with a spend limit, created just for this app. If it leaks, the damage stays limited.
          </Text>
          {provider === 'openai' ? (
            <Text variant="bodySmall" style={styles.bullet}>
              • A restricted OpenAI key needs the permission &quot;Model capabilities: Request&quot;. &quot;List models: Read&quot; is optional and fills the model menu.
            </Text>
          ) : null}
          <Text variant="bodySmall" style={styles.bullet}>
            • Keys stay on this device. They are never synced and the sync server never sees them, nor your prompts or photos.
          </Text>
          <Text variant="bodySmall" style={styles.bullet}>
            • Your text and photos go directly to {label} under its terms, and never to this app&apos;s server.
          </Text>
          {IS_WEB ? (
            <Text variant="bodySmall" style={styles.bullet}>
              • In the browser the key is kept in the browser storage, which is weaker than the secure storage of the Android app. Any script on this site could read it.
            </Text>
          ) : null}
          <Button compact icon="open-in-new" onPress={() => void Linking.openURL(PROVIDER_KEY_URLS[provider])} style={styles.linkButton}>
            {`Create a ${label} key`}
          </Button>
        </Card.Content>
      </Card>

      {entering ? (
        <View>
          <KeyInput label={`${label} API key`} value={draft} onChange={setDraft} />
          {keyProblem ? <HelperText type="error">{keyProblem}</HelperText> : null}
          {needsAcknowledgement ? acknowledgement : null}
          <Button mode="contained" onPress={() => void save()} disabled={!canSave} style={styles.button}>
            Save key
          </Button>
          {replacing ? (
            <Button
              onPress={() => {
                setReplacing(false);
                setDraft('');
              }}
              style={styles.button}
            >
              Cancel
            </Button>
          ) : null}
        </View>
      ) : (
        <View>
          <TextInput mode="outlined" theme={INPUT_THEME} label={`${label} API key`} value={maskedKey ?? ''} editable={false} style={styles.block} />
          <Button icon="swap-horizontal" onPress={() => setReplacing(true)} style={styles.button}>
            Replace key
          </Button>
          {needsAcknowledgement ? (
            <View>
              {acknowledgement}
              <Button mode="contained" onPress={() => void confirmAcknowledgement()} disabled={!ackChecked} style={styles.button}>
                Confirm
              </Button>
            </View>
          ) : null}
        </View>
      )}

      <Button
        mode="contained-tonal"
        icon="key-check"
        onPress={() => void runTest()}
        disabled={test.kind === 'running' || (entering && draft.trim() === '')}
        style={styles.button}
      >
        Test key
      </Button>
      {test.kind === 'running' ? <ActivityIndicator style={styles.block} /> : null}
      {test.kind === 'ok' || test.kind === 'error' ? <HelperText type={test.kind === 'ok' ? 'info' : 'error'}>{test.text}</HelperText> : null}
      {hasKey ? (
        <Button icon="delete-outline" onPress={() => void remove()} style={styles.button}>
          Remove key
        </Button>
      ) : null}

      <List.Section>
        <List.Subheader>Photo compression</List.Subheader>
        <View style={styles.block}>
          <StepSlider
            label="Photo compression"
            options={COMPRESSION_OPTIONS}
            value={settings.compression}
            onChange={async (step) => {
              await aiSettings.setCompression(step);
              await reload();
            }}
          />
          <Text variant="bodySmall" style={styles.hint}>
            {option.hint}
          </Text>
        </View>
      </List.Section>

      <List.Accordion title="Advanced" description={`Model: ${settings.model}${settings.modelIsOverride ? '' : ' (app default)'}`}>
        <View style={styles.block}>
          <Text variant="bodySmall" style={styles.hint}>
            {settings.modelIsOverride
              ? 'This is your choice. It stays until you reset it.'
              : 'The app picks this model and may change it in updates.'}
          </Text>
          {listedModel?.vision === false ? <HelperText type="info">This model cannot read photos.</HelperText> : null}

          {models ? (
            <Menu
              visible={modelMenu}
              onDismiss={() => setModelMenu(false)}
              anchor={
                <Button mode="outlined" icon="menu-down" onPress={() => setModelMenu(true)} style={styles.button}>
                  Choose model
                </Button>
              }
            >
              <ScrollView style={styles.menu}>
                {models.map((model) => (
                  <Menu.Item
                    key={model.id}
                    title={`${model.id}${model.vision === true ? ' · photos' : model.vision === false ? ' · text only' : ''}`}
                    onPress={() => void chooseModel(model.id)}
                  />
                ))}
              </ScrollView>
            </Menu>
          ) : (
            <View>
              {hasKey ? (
                <Button mode="outlined" onPress={() => void loadModels()} disabled={modelsStatus.kind === 'running'} style={styles.button}>
                  Load model list
                </Button>
              ) : null}
              {modelsStatus.kind === 'running' ? <ActivityIndicator style={styles.block} /> : null}
              {modelsStatus.kind === 'error' ? <HelperText type="error">{modelsStatus.text}</HelperText> : null}
              <TextInput
                mode="outlined"
                theme={INPUT_THEME}
                label="Model ID"
                value={modelDraft}
                onChangeText={setModelDraft}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={DEFAULT_MODELS[provider]}
              />
              <Button onPress={() => void chooseModel(modelDraft)} disabled={modelDraft.trim() === ''} style={styles.button}>
                Use this model
              </Button>
            </View>
          )}

          {settings.modelIsOverride ? (
            <Button icon="restore" onPress={() => void resetModel()} style={styles.button}>
              Reset to app default
            </Button>
          ) : null}
        </View>
      </List.Accordion>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 48 },
  text: { marginBottom: 12 },
  block: { marginVertical: 8 },
  bullet: { marginTop: 6 },
  linkButton: { alignSelf: 'flex-start', marginTop: 8 },
  button: { marginVertical: 4 },
  checkboxLabel: { textAlign: 'left' },
  hint: { marginTop: 4 },
  menu: { maxHeight: 320 }
});
