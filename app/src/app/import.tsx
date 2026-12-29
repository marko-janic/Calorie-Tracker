import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, HelperText, IconButton, List, Text, TextInput } from 'react-native-paper';

import { askAI, photoLimitProblem } from '../ai/client';
import { DEFAULT_COMPRESSION, MAX_PHOTOS, PROVIDER_LABELS } from '../ai/constants';
import { extractAIImport, NO_FOOD_MESSAGE } from '../ai/extract';
import { getModelFlags } from '../ai/models';
import { formatBytes, photoBytes } from '../ai/photos';
import { buildPrompt } from '../ai/prompt';
import type { AIItem } from '../ai/schema';
import { aiSettings } from '../ai/settings';
import type { AIError } from '../ai/types';
import { createEntries } from '../db/entries';
import { DEFAULT_PORTION_UNIT, NutrientField, NutrientFields, NutrientValues, parseNutrientFields } from '../domain/entryForm';
import type { FieldErrors } from '../domain/formParser';
import { changeEatenDate, getNowLocal, getTodayLocalDate, isLocalDate } from '../domain/time';
import { roundTo1Decimal } from '../domain/totals';
import { type EntryInput, type MealType, PORTION_SIZE_RANGE } from '../domain/types';
import { DateTimeChips } from '../ui/DateTimeChips';
import { useDatabase } from '../ui/DatabaseProvider';
import { MealTypeChips } from '../ui/MealTypeChips';
import { NutrientInputs } from '../ui/NutrientInputs';
import { useSnackbar } from '../ui/SnackbarProvider';
import { INPUT_THEME } from '../ui/theme';
import { useAISettings } from '../ui/useAISettings';
import { useAttachedPhotos } from '../ui/useAttachedPhotos';

/** The description is kept as a draft until the import is saved (10.1). */
let descriptionDraft = '';

/** The settings say that there is a key, but it is missing or the device could not decrypt it. */
const KEY_UNREADABLE: AIError = { kind: 'badKey', message: 'The saved key could not be read. Enter it again in the AI settings.' };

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

/**
 * The preview item as the AI import schema has it, to send the current numbers back for a refinement.
 * The schema has no quantity and describes the whole amount eaten, so the quantity is multiplied in.
 */
function toAIItem(values: NutrientValues, mealType: MealType | null): AIItem {
  const { quantity } = values;
  const grams = (value: number | null) => (value === null || quantity === 1 ? value : roundTo1Decimal(value * quantity));
  const portionSize = grams(values.portionSize);
  return {
    name: values.name,
    kcal: quantity === 1 ? values.kcal : Math.round(values.kcal * quantity),
    protein_g: grams(values.proteinG),
    carbs_g: grams(values.carbsG),
    fat_g: grams(values.fatG),
    fibre_g: grams(values.fibreG),
    portionSize: portionSize === null ? null : Math.max(portionSize, PORTION_SIZE_RANGE.min),
    portionUnit: values.portionUnit,
    mealType,
    notes: values.notes
  };
}

interface AIErrorBlockProps {
  error: AIError;
  onRetry: () => void;
  onCopyPrompt: () => void;
  onResetModel: () => void;
  /** Only for the first question: edit the description, or retry without the photos. */
  onEditDescription?: () => void;
  onRetryTextOnly?: () => void;
  onChangeCompression?: () => void;
}

/** An error of the AI request, with what the user can do about it. */
function AIErrorBlock({ error, onRetry, onCopyPrompt, onResetModel, onEditDescription, onRetryTextOnly, onChangeCompression }: AIErrorBlockProps) {
  const [showDetails, setShowDetails] = useState(false);
  return (
    <View>
      <HelperText type="error">{error.message}</HelperText>
      {error.providerDetail ? (
        <>
          <Button compact icon={showDetails ? 'chevron-up' : 'chevron-down'} onPress={() => setShowDetails((shown) => !shown)} style={styles.detailsToggle}>
            Details
          </Button>
          {showDetails ? (
            <Text selectable variant="bodySmall">
              {error.providerDetail}
            </Text>
          ) : null}
        </>
      ) : null}
      {error.details?.map((detail) => (
        <HelperText key={detail} type="error">
          {detail}
        </HelperText>
      ))}
      {error.rawReply ? (
        <Card style={styles.item}>
          <Card.Title title="The AI's reply" titleVariant="labelLarge" />
          <Card.Content>
            <Text selectable variant="bodySmall">
              {error.rawReply}
            </Text>
          </Card.Content>
        </Card>
      ) : null}
      <View style={styles.errorActions}>
        {['unparseable', 'timeout', 'offline', 'provider'].includes(error.kind) ? (
          <Button mode="contained-tonal" icon="refresh" onPress={onRetry}>
            Retry
          </Button>
        ) : null}
        {error.kind === 'empty' && onEditDescription ? (
          <Button mode="contained-tonal" icon="pencil" onPress={onEditDescription}>
            Edit description
          </Button>
        ) : null}
        {error.kind === 'photoRejected' && onRetryTextOnly ? (
          <Button mode="contained-tonal" icon="text" onPress={onRetryTextOnly}>
            Retry with text only
          </Button>
        ) : null}
        {error.kind === 'photosTooLarge' && onChangeCompression ? (
          <Button mode="contained-tonal" icon="image-size-select-large" onPress={onChangeCompression}>
            Open AI settings
          </Button>
        ) : null}
        {error.kind === 'modelNotFound' ? (
          <>
            <Button mode="contained-tonal" icon="restore" onPress={onResetModel}>
              Reset to default
            </Button>
            <Button mode="contained-tonal" icon="menu-down" onPress={() => router.push('/settings/ai')}>
              Choose another model
            </Button>
          </>
        ) : null}
        {error.kind === 'badKey' || error.kind === 'needsAcknowledgement' ? (
          <Button mode="contained-tonal" icon="key" onPress={() => router.push('/settings/ai')}>
            Open AI settings
          </Button>
        ) : null}
        <Button icon="content-copy" onPress={onCopyPrompt}>
          Copy prompt instead
        </Button>
      </View>
    </View>
  );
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

  // Photos are never saved, and dropped once the AI has answered
  const { photos, preparing, addPhotos, removePhoto, clearPhotos } = useAttachedPhotos(settings?.compression ?? DEFAULT_COMPRESSION);
  // One request at a time: the first question, or the adjustment of the preview
  const [busy, setBusy] = useState<'ask' | 'refine' | null>(null);
  const [aiError, setAiError] = useState<AIError | null>(null);
  const [refineText, setRefineText] = useState('');
  const [refineError, setRefineError] = useState<AIError | null>(null);
  // The preview before the last adjustment, for Undo
  const [previousItems, setPreviousItems] = useState<PreviewItem[] | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const request = useRef<AbortController | null>(null);
  const descriptionInput = useRef<{ focus: () => void } | null>(null);

  // A request that is still running when the screen closes is stopped
  useEffect(() => () => request.current?.abort(), []);

  const asking = busy === 'ask';
  const refining = busy === 'refine';
  const working = busy !== null;
  const provider = settings?.provider ?? 'openai';
  const providerLabel = PROVIDER_LABELS[provider];
  const hasKey = settings?.hasKey[provider] ?? false;
  const modelReadsPhotos = settings ? getModelFlags(provider, settings.model).vision !== false : true;
  const photosIgnored = photos.length > 0 && !modelReadsPhotos;
  const sizeProblem = photoLimitProblem(provider, modelReadsPhotos ? photos : []);
  const canAsk = !working && !preparing && sizeProblem === null && (description.trim() !== '' || (photos.length > 0 && modelReadsPhotos));
  const canRefine = !working && refineText.trim() !== '' && (items?.length ?? 0) > 0;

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

  const ask = async (options: { textOnly?: boolean } = {}) => {
    // Claimed before the first await, so a second tap can not start another request
    if (!settings || request.current) {
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy('ask');
    const apiKey = await aiSettings.getApiKey(provider).catch(() => null);
    const acknowledged = await aiSettings.isAcknowledged(provider).catch(() => false);
    if (!apiKey || controller.signal.aborted) {
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
      setAiError(controller.signal.aborted ? null : KEY_UNREADABLE);
      return;
    }
    setAiError(null);
    const result = await askAI({
      provider,
      apiKey,
      acknowledged,
      model: settings.model,
      description,
      photos: options.textOnly ? [] : photos,
      signal: controller.signal
    });
    if (request.current !== controller) {
      return;
    }
    request.current = null;
    setBusy(null);
    if (!result.ok) {
      // Cancelling is the user's own choice, nothing to report
      setAiError(result.error.kind === 'cancelled' ? null : result.error);
      return;
    }
    setProblems(null);
    setExtraKeys(result.value.hadExtraKeys);
    setItems(result.value.items.map(toPreviewItem));
    setPreviousItems(null);
    setRefineError(null);
    clearPhotos();
  };

  /** The preview as AI items, or null (with the problems marked) while a field is invalid. */
  const currentAIItems = (): AIItem[] | null => {
    if (!items) {
      return null;
    }
    const current: AIItem[] = [];
    const checked = items.map((item) => {
      const result = parseNutrientFields(item.fields);
      if (!result.ok) {
        return { ...item, errors: result.errors };
      }
      current.push(toAIItem(result.value, item.mealType));
      return { ...item, errors: {} };
    });
    if (current.length < items.length) {
      setItems(checked);
      showSnackbar('Fix the marked fields first');
      return null;
    }
    return current;
  };

  /** Sends the preview, with the numbers as the user edited them, and the correction back to the AI. */
  const refine = async () => {
    if (!settings || request.current) {
      return;
    }
    const current = currentAIItems();
    if (!current || !items) {
      return;
    }
    // Claimed before the first await, so a second tap can not start another request
    const controller = new AbortController();
    request.current = controller;
    setBusy('refine');
    const apiKey = await aiSettings.getApiKey(provider).catch(() => null);
    const acknowledged = await aiSettings.isAcknowledged(provider).catch(() => false);
    if (!apiKey || controller.signal.aborted) {
      if (request.current === controller) {
        request.current = null;
        setBusy(null);
      }
      setRefineError(controller.signal.aborted ? null : KEY_UNREADABLE);
      return;
    }
    setRefineError(null);
    const result = await askAI({
      provider,
      apiKey,
      acknowledged,
      model: settings.model,
      description,
      photos: [],
      refinement: { items: current, instruction: refineText },
      signal: controller.signal
    });
    if (request.current !== controller) {
      return;
    }
    request.current = null;
    setBusy(null);
    if (!result.ok) {
      setRefineError(result.error.kind === 'cancelled' ? null : result.error);
      return;
    }
    setPreviousItems(items);
    setExtraKeys(result.value.hadExtraKeys);
    setItems(result.value.items.map(toPreviewItem));
    setRefineText('');
  };

  const undoRefinement = () => {
    setItems(previousItems);
    setPreviousItems(null);
    setRefineError(null);
  };

  const copyRefinementInstead = async () => {
    const current = currentAIItems();
    if (!current) {
      return;
    }
    await Clipboard.setStringAsync(buildPrompt(description.trim() || undefined, { refinement: { items: current, instruction: refineText } }));
    showSnackbar('Prompt copied – paste it into your AI chat, then paste the answer under Manual mode');
    setManualOpen(true);
  };

  const cancel = () => request.current?.abort();

  const resetModel = async () => {
    await aiSettings.clearModelOverride(provider);
    await reload();
    setAiError(null);
    setRefineError(null);
    showSnackbar('Model reset to the app default');
  };

  /** This screen stays open below the settings, so the photos are encoded again when the user comes back. */
  const changeCompression = () => {
    setAiError(null);
    router.push('/settings/ai');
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
    if (result.items.length === 0) {
      setProblems({ error: NO_FOOD_MESSAGE, details: [] });
      setItems(null);
      return;
    }
    setProblems(null);
    setExtraKeys(result.hadExtraKeys);
    setItems(result.items.map(toPreviewItem));
    setPreviousItems(null);
    setRefineError(null);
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
      <Button mode="contained" onPress={check} disabled={working || answer.trim() === ''} style={styles.button}>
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
            <Button mode="outlined" icon="camera" onPress={() => void addPhotos('camera')} disabled={preparing || working || photos.length >= MAX_PHOTOS}>
              Take photo
            </Button>
            <Button mode="outlined" icon="image-multiple" onPress={() => void addPhotos('library')} disabled={preparing || working || photos.length >= MAX_PHOTOS}>
              Choose photos
            </Button>
          </View>
          {preparing ? <ActivityIndicator style={styles.spinner} /> : null}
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
                    onPress={() => removePhoto(photo.id)}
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
          {sizeProblem && !preparing ? (
            <View>
              <HelperText type="error">{sizeProblem.message}</HelperText>
              <Button compact icon="image-size-select-large" onPress={changeCompression} style={styles.detailsToggle}>
                Open AI settings
              </Button>
            </View>
          ) : null}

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
            <AIErrorBlock
              error={aiError}
              onRetry={() => void ask()}
              onCopyPrompt={() => void copyPromptInstead()}
              onResetModel={() => void resetModel()}
              onEditDescription={editDescription}
              onRetryTextOnly={description.trim() === '' ? undefined : () => void ask({ textOnly: true })}
              onChangeCompression={changeCompression}
            />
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
                    disabled={working}
                    onPress={() => setItems(items.filter((other) => other.key !== item.key))}
                  />
                )}
              />
              <Card.Content>
                <NutrientInputs
                  fields={item.fields}
                  errors={item.errors}
                  // The reply replaces the preview, so an edit made while waiting would be lost
                  disabled={working}
                  onChange={(field, value) => updateItem(item.key, { fields: { ...item.fields, [field]: value } })}
                />
              </Card.Content>
            </Card>
          ))}
          {hasKey ? (
            <Card style={styles.item}>
              <Card.Title title="Not right? Ask the AI to adjust it" titleVariant="titleSmall" />
              <Card.Content>
                <TextInput
                  mode="outlined"
                  theme={INPUT_THEME}
                  label="What should change?"
                  placeholder="e.g. That was much less salmon, about 100 g"
                  value={refineText}
                  onChangeText={setRefineText}
                  multiline
                  editable={!working}
                />
                {refining ? (
                  <View style={styles.asking}>
                    <ActivityIndicator />
                    <Text variant="bodyMedium">{`Asking ${providerLabel}…`}</Text>
                    <Button onPress={cancel}>Cancel</Button>
                  </View>
                ) : (
                  <View style={styles.errorActions}>
                    <Button mode="contained-tonal" icon="creation" onPress={() => void refine()} disabled={!canRefine} style={styles.button}>
                      Adjust
                    </Button>
                    {previousItems ? (
                      <Button icon="undo" onPress={undoRefinement} disabled={working} style={styles.button}>
                        Undo last adjustment
                      </Button>
                    ) : null}
                  </View>
                )}
                <HelperText type="info" visible>
                  Your edits above are sent along. Photos are not sent again.
                </HelperText>
                {refineError ? (
                  <AIErrorBlock
                    error={refineError}
                    onRetry={() => void refine()}
                    onCopyPrompt={() => void copyRefinementInstead()}
                    onResetModel={() => void resetModel()}
                  />
                ) : null}
              </Card.Content>
            </Card>
          ) : null}
          <Button mode="contained" onPress={saveAll} disabled={items.length === 0 || working} style={styles.button}>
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
  detailsToggle: { alignSelf: 'flex-start' },
  manual: { paddingHorizontal: 0 }
});
