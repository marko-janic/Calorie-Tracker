import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextInput } from 'react-native-paper';

import { INPUT_THEME } from './theme';

interface Props {
  value: string;
  onChange: (value: string) => void;
  label: string;
}

/** The API key field: hidden by the platform's secure text entry, unless the user toggles the visibility to check what was pasted. */
export function KeyInput({ value, onChange, label }: Props) {
  const [visible, setVisible] = useState(false);

  return (
    <View style={styles.container}>
      <TextInput
        mode="outlined"
        theme={INPUT_THEME}
        label={label}
        value={value}
        onChangeText={onChange}
        secureTextEntry={!visible}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        importantForAutofill="no"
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
