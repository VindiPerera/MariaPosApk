import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button, Card, Message, Screen } from '@/ui/components';
import { Text } from '@/ui/Text';
import { ACCENTS, BACKGROUNDS, colors, space, TEXTS } from '@/ui/theme';
import { useSettingsForm } from '@/ui/useSettingsForm';

const KEYS = ['theme_accent', 'theme_background', 'theme_text'] as const;

export default function AppearanceSettings() {
  const { values, set, save, busy, error } = useSettingsForm(KEYS);
  return (
    <Screen>
      <Swatches title="App color" name="Color" options={ACCENTS} value={values.theme_accent} tick={colors.onAccent} onChange={(c) => set('theme_accent', c)} />
      <Swatches title="Background color" name="Background" options={BACKGROUNDS} value={values.theme_background} tick="#1a1a1a" onChange={(c) => set('theme_background', c)} />
      <Swatches title="Text color" name="Text" options={TEXTS} value={values.theme_text} tick={colors.onAccent} onChange={(c) => set('theme_text', c)} />
      <View style={[styles.sample, { backgroundColor: values.theme_background }]}>
        <Text style={[styles.sampleText, { color: values.theme_text }]}>This is how it will look</Text>
      </View>
      <Message text={error} />
      <Button title="Save" onPress={save} busy={busy} />
    </Screen>
  );
}

function Swatches({ title, name, options, value, tick, onChange }: {
  title: string; name: string; options: readonly string[]; value: string; tick: string; onChange: (color: string) => void;
}) {
  return (
    <Card title={title}>
      <View style={styles.swatches} accessibilityRole="radiogroup">
        {options.map((color, i) => (
          <Pressable
            key={color} onPress={() => onChange(color)} accessibilityRole="radio" accessibilityLabel={`${name} ${i + 1}`}
            accessibilityState={{ checked: value === color }} style={[styles.swatch, { backgroundColor: color }]}
          >
            {value === color ? <Ionicons name="checkmark" size={28} color={tick} /> : null}
          </Pressable>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  swatch: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: colors.inputBorder, alignItems: 'center', justifyContent: 'center' },
  sample: { borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: space.lg, alignItems: 'center' },
  sampleText: { fontSize: 17, fontWeight: '600' },
});
