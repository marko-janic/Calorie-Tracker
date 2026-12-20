import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { askAI, photoLimitProblem } from '../ai/client';
import { MAX_PHOTOS, PROVIDER_LABELS } from '../ai/constants';
import { extractAIImport } from '../ai/extract';
import { getModelFlags } from '../ai/models';
import { AttachedPhoto, formatBytes, pickPhotos, photoBytes, PhotoSource } from '../ai/photos';
import { buildPrompt } from '../ai/prompt';
import type { AIItem } from '../ai/schema';
import { aiSettings } from '../ai/settings';
import type { AIError } from '../ai/types';
import { createEntries } from '../db/entries';
import { DEFAULT_PORTION_UNIT, NutrientField, NutrientFields, parseNutrientFields } from '../domain/entryForm';
import type { FieldErrors } from '../domain/formParser';
import { changeEatenDate, getNowLocal, getTodayLocalDate, isLocalDate } from '../domain/time';
import type { EntryInput, MealType } from '../domain/types';
import { DateTimeChips } from '../ui/DateTimeChips';
import { useDatabase } from '../ui/DatabaseProvider';
import { MealTypeChips } from '../ui/MealTypeChips';
import { NutrientInputs } from '../ui/NutrientInputs';
import { useSnackbar } from '../ui/SnackbarProvider';
import { INPUT_THEME } from '../ui/theme';
import { useAISettings } from '../ui/useAISettings';

/** The description is kept as a draft until the import is saved (10.1). */
let descriptionDraft = '';

interface PreviewItem {
  key: number;
  fields: NutrientFields;
  /** The meal type the AI provided, used when the batch meal type is Auto. */
  mealType: MealType | null;
  errors: FieldErrors<NutrientField>;
}

function toPreviewItem(item: AIItem, key: number): PreviewItem {
  const numberField = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));
  return {
    key,
    fields: {
      name: item.name,
      kcal: String(item.kcal),
      proteinG: numberField(item.protein_g),
      carbsG: numberField(item.carbs_g),
      fatG: numberField(item.fat_g),
      fibreG: numberField(item.fibre_g),
      quantity: '1',
      portionSize: numberField(item.portionSize),
      portionUnit: item.portionUnit ?? DEFAULT_PORTION_UNIT,
      notes: item.notes ?? ''
    },
    mealType: item.mealType ?? null,
    errors: {}
  };
}

/** AI import (10.1): ask an AI with your own key, or copy the prompt and paste the answer. Check, edit the preview, save all. */
export default function AIImport() {
  const { date } = useLocalSearchParams<{ date?: string }>();
  const db = useDatabase();
  const showSnackbar = useSnackbar();
  const { settings, reload } = useAISettings();

  const [description, setDescription] = useState(descriptionDraft);
  const [answer, setAnswer] = useState('');
  const [problems, setProblems] = useState<{ error: string; details: string[] } | null>(null);
  const [extraKeys, setExtraKeys] = useState(false);
  const [items, setItems] = useState<PreviewItem[] | null>(null);
  const [eatenAt, setEatenAt] = useState(() => {
    const now = getNowLocal();
    return date && isLocalDate(date) && date !== getTodayLocalDate() ? changeEatenDate(now, date) : now;
  });
  const [timePicked, setTimePicked] = useState(false);
  const [batchMealType, setBatchMealType] = useState<MealType | null>(null);

  // Photos are held in memory only, and dropped once the AI has answered
  const [photos, setPhotos] = useState<AttachedPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [aiError, setAiError] = useState<AIError | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const request = useRef<AbortController | null>(null);
  const descriptionInput = useRef<{ focus: () => void } | null>(null);

  // A request that is still running when the screen closes is stopped
  useEffect(() => () => request.current?.abort(), []);

  const provider = settings?.provider ?? 'openai';
  const providerLabel = PROVIDER_LABELS[provider];
  const hasKey = settings?.hasKey[provider] ?? false;
  const modelReadsPhotos = settings ? getModelFlags(provider, settings.model).vision !== false : true;
  const photosIgnored = photos.length > 0 && !modelReadsPhotos;
  const sizeProblem = photoLimitProblem(provider, modelReadsPhotos ? photos : []);
  const canAsk = !asking && !picking && sizeProblem === null && (description.trim() !== '' || (photos.length > 0 && modelReadsPhotos));

  const changeDescription = (text: string) => {
    descriptionDraft = text;
    setDescription(text);
  };

  const copyPrompt = async () => {
    await Clipboard.setStringAsync(buildPrompt(description.trim() || undefined));
    showSnackbar('Prompt copied – paste it into your AI chat');
  };

  const copyPromptInstead = async () => {
    await copyPrompt();
    setManualOpen(true);
  };

  const addPhotos = async (source: PhotoSource) => {
    if (!settings) {
      return;
    }
    setPicking(true);
    try {
      const picked = await pickPhotos(source, settings.compression, photos.length);
      if (picked.problem) {
        showSnackbar(picked.problem);
      }
      setPhotos((current) => [...current, ...picked.photos].slice(0, MAX_PHOTOS));
    } finally {
      setPicking(false);
    }
  };

  const ask = async (options: { textOnly?: boolean } = {}) => {
    const apiKey = settings ? await aiSettings.getApiKey(provider) : null;
    if (!settings || !apiKey) {
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setAsking(true);
    setAiError(null);
    const result = await askAI({
      provider,
      apiKey,
      model: settings.model,
      description,
      photos: options.textOnly ? [] : photos,
      signal: controller.signal
    });
    if (request.current !== controller) {
      return;
    }
    request.current = null;
    setAsking(false);
    if (!result.ok) {
      // Cancelling is the user's own choice, nothing to report
      setAiError(result.error.kind === 'cancelled' ? null : result.error);
      return;
    }
    setProblems(null);
    setExtraKeys(result.value.hadExtraKeys);
    setItems(result.value.items.map(toPreviewItem));
    setPhotos([]);
  };

  const cancel = () => request.current?.abort();

  const resetModel = async () => {
    await aiSettings.clearModelOverride(provider);
    await reload();
    setAiError(null);
    showSnackbar('Model reset to the app default');
  };

  const editDescription = () => {
    setAiError(null);
    descriptionInput.current?.focus();
  };

  const check = () => {
    const result = extractAIImport(answer);
    if (!result.success) {
      setProblems({ error: result.error, details: result.details ?? [] });
      setItems(null);
      return;
    }
    setProblems(null);
    setExtraKeys(result.hadExtraKeys);
    setItems(result.items.map(toPreviewItem));
  };

  const updateItem = (key: number, patch: Partial<PreviewItem>) =>
    setItems((current) => current?.map((item) => (item.key === key ? { ...item, ...patch } : item)) ?? null);

  const saveAll = () => {
    if (!items || items.length === 0) {
      return;
    }
    const inputs: EntryInput[] = [];
    const checked = items.map((item) => {
      const result = parseNutrientFields(item.fields);
      if (!result.ok) {
        return { ...item, errors: result.errors };
      }
      // Auto uses the item's meal type if the AI provided one, otherwise the inferred type (10.1)
      inputs.push({ ...result.value, mealType: batchMealType ?? item.mealType, eatenAt });
      return { ...item, errors: {} };
    });
    if (inputs.length < items.length) {
      setItems(checked);
      return;
    }
    createEntries(db, inputs);
    descriptionDraft = '';
    showSnackbar(inputs.length === 1 ? '1 entry saved' : `${inputs.length} entries saved`);
    router.back();
  };

  // The layout depends on whether a key is set, so wait for the settings instead of flashing the wrong one
  if (!settings) {
    return null;
  }

  const manualSection = (
    <View>
      <Button mode="contained-tonal" icon="content-copy" onPress={copyPrompt} style={styles.button}>
        Copy prompt
      </Button>

      <TextInput
        mode="outlined"
        theme={INPUT_THEME}
        label="Paste the AI's answer"
        value={answer}
        onChangeText={setAnswer}
        multiline
        numberOfLines={8}
        style={styles.answer}
      />
      <Button mode="contained" onPress={check} disabled={answer.trim() === ''} style={styles.button}>
        Check
      </Button>
      {problems ? (
        <View>
          <HelperText type="error">{problems.error}</HelperText>
          {problems.details.map((detail) => (
            <HelperText key={detail} type="error">
              {detail}
            </HelperText>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {!hasKey ? (
        <Text variant="bodySmall" style={styles.hint}>
          Have an API key? Let the AI answer in one tap, with photos.{' '}
          <Text variant="bodySmall" style={styles.link} accessibilityRole="link" onPress={() => router.push('/settings/ai')}>
            Set up AI import
          </Text>
        </Text>
      ) : null}
      <TextInput
        ref={(instance: unknown) => {
          descriptionInput.current = instance as { focus: () => void } | null;
        }}
        mode="outlined"
        theme={INPUT_THEME}
        label="What did you eat?"
        value={description}
        onChangeText={changeDescription}
        multiline
      />

      {hasKey ? (
        <View>
          <View style={styles.photoButtons}>
            <Button mode="outlined" icon="camera" onPress={() => void addPhotos('camera')} disabled={picking || asking || photos.length >= MAX_PHOTOS}>
              Take photo
            </Button>
            <Button mode="outlined" icon="image-multiple" onPress={() => void addPhotos('library')} disabled={picking || asking || photos.length >= MAX_PHOTOS}>
              Choose photos
            </Button>
          </View>
          {picking ? <ActivityIndicator style={styles.spinner} /> : null}
          {photos.length > 0 ? (
            <View style={styles.photoStrip}>
              {photos.map((photo, index) => (
                <View key={photo.id} style={styles.photo}>
                  <Image source={{ uri: photo.uri }} style={styles.thumbnail} accessibilityLabel={`Photo ${index + 1}`} />
                  <IconButton
                    icon="close"
                    size={16}
                    mode="contained"
                    style={styles.removePhoto}
                    accessibilityLabel={`Remove photo ${index + 1}`}
                    onPress={() => setPhotos((current) => current.filter((other) => other.id !== photo.id))}
                  />
                  <Text variant="labelSmall" style={styles.photoSize}>
                    {`~${formatBytes(photoBytes(photo))}`}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {photosIgnored ? (
            <HelperText type="info">{`${settings.model} cannot read photos, so they will be ignored. Add a description or choose another model in the AI settings.`}</HelperText>
          ) : null}
          {sizeProblem ? <HelperText type="error">{sizeProblem.message}</HelperText> : null}

          {asking ? (
            <View style={styles.asking}>
              <ActivityIndicator />
              <Text variant="bodyMedium">{`Asking ${providerLabel}…`}</Text>
              <Button onPress={cancel}>Cancel</Button>
            </View>
          ) : (
            <Button mode="contained" icon="creation" onPress={() => void ask()} disabled={!canAsk} style={styles.button}>
              Ask AI
            </Button>
          )}

          {aiError ? (
            <View>
              <HelperText type="error">{aiError.message}</HelperText>
              {aiError.details?.map((detail) => (
                <HelperText key={detail} type="error">
                  {detail}
                </HelperText>
              ))}
              {aiError.rawReply ? (
                <Card style={styles.item}>
                  <Card.Title title="The AI's reply" titleVariant="labelLarge" />
                  <Card.Content>
                    <Text selectable variant="bodySmall">
                      {aiError.rawReply}
                    </Text>
                  </Card.Content>
                </Card>
              ) : null}
              <View style={styles.errorActions}>
                {['unparseable', 'timeout', 'offline', 'provider'].includes(aiError.kind) ? (
                  <Button mode="contained-tonal" icon="refresh" onPress={() => void ask()}>
                    Retry
                  </Button>
                ) : null}
                {aiError.kind === 'empty' ? (
                  <Button mode="contained-tonal" icon="pencil" onPress={editDescription}>
                    Edit description
                  </Button>
                ) : null}
                {aiError.kind === 'photoRejected' ? (
                  <Button mode="contained-tonal" icon="text" onPress={() => void ask({ textOnly: true })} disabled={description.trim() === ''}>
                    Retry with text only
                  </Button>
                ) : null}
                {aiError.kind === 'modelNotFound' ? (
                  <>
                    <Button mode="contained-tonal" icon="restore" onPress={() => void resetModel()}>
                      Reset to default
                    </Button>
                    <Button mode="contained-tonal" icon="menu-down" onPress={() => router.push('/settings/ai')}>
                      Choose another model
                    </Button>
                  </>
                ) : null}
                {aiError.kind === 'badKey' ? (
                  <Button mode="contained-tonal" icon="key" onPress={() => router.push('/settings/ai')}>
                    Open AI settings
                  </Button>
                ) : null}
                <Button icon="content-copy" onPress={() => void copyPromptInstead()}>
                  Copy prompt instead
                </Button>
              </View>
            </View>
          ) : null}

          <List.Accordion title="Manual mode" description="Copy the prompt and paste an answer yourself" expanded={manualOpen} onPress={() => setManualOpen(!manualOpen)}>
            <View style={styles.manual}>{manualSection}</View>
          </List.Accordion>
        </View>
      ) : (
        manualSection
      )}

      {items ? (
        <View>
          {extraKeys ? <HelperText type="info">The answer had extra fields; they were ignored.</HelperText> : null}
          <Text variant="labelLarge" style={styles.label}>
            Eaten at
          </Text>
          <DateTimeChips eatenAt={eatenAt} onChange={setEatenAt} timePicked={timePicked} onTimePicked={() => setTimePicked(true)} />
          <Text variant="labelLarge" style={styles.label}>
            Meal
          </Text>
          <MealTypeChips value={batchMealType} onChange={setBatchMealType} eatenAt={eatenAt} autoLabel="Auto" />
          {items.map((item, index) => (
            <Card key={item.key} style={styles.item}>
              <Card.Title
                title={`Item ${index + 1}`}
                right={() => (
                  <IconButton
                    icon="close"
                    accessibilityLabel="Remove item"
                    onPress={() => setItems(items.filter((other) => other.key !== item.key))}
                  />
                )}
              />
              <Card.Content>
                <NutrientInputs
                  fields={item.fields}
                  errors={item.errors}
                  onChange={(field, value) => updateItem(item.key, { fields: { ...item.fields, [field]: value } })}
                />
              </Card.Content>
            </Card>
          ))}
          <Button mode="contained" onPress={saveAll} disabled={items.length === 0} style={styles.button}>
            Save all
          </Button>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 48 },
  button: { marginVertical: 12 },
  answer: { minHeight: 140 },
  label: { marginTop: 8, marginBottom: 4 },
  item: { marginBottom: 12 },
  hint: { marginBottom: 12 },
  link: { textDecorationLine: 'underline' },
  photoButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  photoStrip: { flexDirection: 'row', gap: 12, marginTop: 12 },
  photo: { width: 88, alignItems: 'center' },
  thumbnail: { width: 88, height: 88, borderRadius: 8 },
  removePhoto: { position: 'absolute', top: -8, right: -8, margin: 0 },
  photoSize: { marginTop: 2 },
  spinner: { marginTop: 8 },
  asking: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 12 },
  errorActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  manual: { paddingHorizontal: 0 }
});
