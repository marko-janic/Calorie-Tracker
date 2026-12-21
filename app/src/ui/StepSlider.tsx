import { Pressable, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

interface Props<T extends string> {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}

const DOT = 18;

/** A slider with labelled steps; tap a step to select it. */
export function StepSlider<T extends string>({ options, value, onChange, label }: Props<T>) {
  const theme = useTheme();
  const index = options.findIndex((option) => option.id === value);

  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      <View style={styles.row}>
        <View style={[styles.line, { backgroundColor: theme.colors.outlineVariant, left: `${50 / options.length}%`, right: `${50 / options.length}%` }]} />
        {options.map((option, position) => {
          const selected = option.id === value;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ selected }}
              onPress={() => onChange(option.id)}
              style={styles.step}
            >
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: position <= index ? theme.colors.primary : theme.colors.surfaceVariant,
                    borderColor: theme.colors.primary,
                    transform: [{ scale: selected ? 1.35 : 1 }]
                  }
                ]}
              />
              <Text variant="labelMedium" style={[styles.label, selected && { color: theme.colors.primary, fontWeight: '700' }]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', paddingTop: 4 },
  line: { position: 'absolute', top: 4 + DOT / 2 - 1, height: 2 },
  step: { flex: 1, alignItems: 'center', paddingVertical: 8, minHeight: 48 },
  dot: { width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 2 },
  label: { marginTop: 6 }
});
