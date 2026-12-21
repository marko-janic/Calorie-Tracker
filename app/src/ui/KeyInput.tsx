import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextInput } from 'react-native-paper';

import { applyMaskedEdit, maskValue } from '../ai/maskedEdit';
import { INPUT_THEME } from './theme';

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
}

/** The API key field: only "*" is shown, unless the user toggles the visibility to check what was pasted. */
export function KeyInput({ value, onChange, label }: Props) {
  const [visible, setVisible] = useState(false);

  return (
    <View style={styles.container}>
      <TextInput
        mode="outlined"
        theme={INPUT_THEME}
        label={label}
        value={visible ? value : maskValue(value)}
        onChangeText={(text) => onChange(visible ? text : applyMaskedEdit(value, text))}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        importantForAutofill="no"
        keyboardType="visible-password"
        right={
          <TextInput.Icon
            icon={visible ? 'eye-off' : 'eye'}
            accessibilityLabel={visible ? 'Hide key' : 'Show key'}
            onPress={() => setVisible(!visible)}
          />
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginVertical: 8 }
});
