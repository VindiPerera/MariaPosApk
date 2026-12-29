import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, Card, Message, Screen } from '@/ui/components';
import { ACCENTS, colors, space } from '@/ui/theme';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['theme_accent'] as const;

export default function AppearanceSettings() {
  const { values, set, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Card title="App color">
        <View style={styles.swatches} accessibilityRole="radiogroup">
          {ACCENTS.map((color, i) => (
            <Pressable
              key={color}
              onPress={() => set('theme_accent', color)}
              accessibilityRole="radio"
              accessibilityLabel={`Color ${i + 1}`}
              accessibilityState={{ checked: values.theme_accent === color }}
              style={[styles.swatch, { backgroundColor: color }]}
            >
              {values.theme_accent === color ? <Ionicons name="checkmark" size={28} color={colors.onAccent} /> : null}
            </Pressable>
          ))}
        </View>
      </Card>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  swatch: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
});
