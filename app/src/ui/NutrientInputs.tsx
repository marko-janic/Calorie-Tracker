import { StyleSheet, View } from 'react-native';
import { HelperText, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import type { NutrientField, NutrientFields } from '../domain/entryForm';
import type { FieldErrors } from '../domain/formParser';
import { formatKcal, parseDecimalInput } from '../domain/totals';
import { PortionUnit } from '../domain/types';
import { NumberField } from './NumberField';
import { INPUT_THEME } from './theme';

const UNIT_BUTTONS = PortionUnit.options.map((unit) => ({ value: unit, label: unit }));

interface NutrientInputsProps {
  fields: NutrientFields;
  errors: FieldErrors<NutrientField>;
  onChange: (field: NutrientField, value: string) => void;
  /** A note below the portion size, e.g. that the nutrients follow it. */
  portionHint?: string;
  /** Locks every field, e.g. while a request that replaces the values is running. */
  disabled?: boolean;
}

/**
 * Name, kcal, quantity, portion size with its unit, macros and notes of an entry, with the live total
 * for quantities other than 1 (9.2).
 */
export function NutrientInputs({ fields, errors, onChange, portionHint, disabled }: NutrientInputsProps) {
  const kcal = parseDecimalInput(fields.kcal);
  const quantity = parseDecimalInput(fields.quantity);
  const liveTotal = kcal !== null && quantity !== null && quantity !== 1 ? `= ${formatKcal(kcal * quantity)} kcal` : null;

  return (
    <View>
      <TextInput
        mode="outlined"
        theme={INPUT_THEME}
        label="Name"
        value={fields.name}
        onChangeText={(value) => onChange('name', value)}
        error={errors.name !== undefined}
        disabled={disabled}
        dense
      />
      {errors.name ? <HelperText type="error">{errors.name}</HelperText> : <View style={styles.gap} />}
      <View style={styles.row}>
        <View style={styles.cell}>
          <NumberField label="kcal" value={fields.kcal} onChangeText={(value) => onChange('kcal', value)} error={errors.kcal} disabled={disabled} />
        </View>
        <View style={styles.cell}>
          <NumberField
            label="Quantity"
            value={fields.quantity}
            onChangeText={(value) => onChange('quantity', value)}
            error={errors.quantity}
            disabled={disabled}
          />
        </View>
      </View>
      {liveTotal ? (
        <Text variant="bodyMedium" style={styles.liveTotal}>
          {liveTotal}
        </Text>
      ) : null}
      <View style={styles.row}>
        <View style={styles.cell}>
          <NumberField
            label="Portion size"
            value={fields.portionSize}
            onChangeText={(value) => onChange('portionSize', value)}
            error={errors.portionSize}
            disabled={disabled}
          />
        </View>
        <View style={styles.cell}>
          <SegmentedButtons
            value={fields.portionUnit}
            onValueChange={(value) => onChange('portionUnit', value)}
            buttons={UNIT_BUTTONS.map((button) => ({ ...button, disabled }))}
            density="small"
            style={styles.unit}
          />
          {errors.portionUnit ? <HelperText type="error">{errors.portionUnit}</HelperText> : null}
        </View>
      </View>
      {portionHint ? <HelperText type="info">{portionHint}</HelperText> : null}
      <View style={styles.row}>
        <View style={styles.cell}>
          <NumberField label="Protein" suffix="g" value={fields.proteinG} onChangeText={(value) => onChange('proteinG', value)} error={errors.proteinG} disabled={disabled} />
        </View>
        <View style={styles.cell}>
          <NumberField label="Carbs" suffix="g" value={fields.carbsG} onChangeText={(value) => onChange('carbsG', value)} error={errors.carbsG} disabled={disabled} />
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.cell}>
          <NumberField label="Fat" suffix="g" value={fields.fatG} onChangeText={(value) => onChange('fatG', value)} error={errors.fatG} disabled={disabled} />
        </View>
        <View style={styles.cell}>
          <NumberField label="Fibre" suffix="g" value={fields.fibreG} onChangeText={(value) => onChange('fibreG', value)} error={errors.fibreG} disabled={disabled} />
        </View>
      </View>
      <TextInput
        mode="outlined"
        theme={INPUT_THEME}
        label="Notes"
        value={fields.notes}
        onChangeText={(value) => onChange('notes', value)}
        error={errors.notes !== undefined}
        disabled={disabled}
        multiline
        dense
      />
      {errors.notes ? <HelperText type="error">{errors.notes}</HelperText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  cell: { flex: 1 },
  gap: { height: 8 },
  liveTotal: { marginBottom: 8 },
  unit: { marginTop: 4, marginBottom: 8 }
});
