import { Ionicons } from '@expo/vector-icons';
import { useRef, useState, type ComponentProps, type ReactNode } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Switch, TextInput, View, type TextInputProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { errorMessage } from '@/stores/app';
import { Text } from './Text';
import { colors, radius, shadow, space, tint, TOP_BAR_HEIGHT, TOUCH_HEIGHT, useAccent, useTextColor } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** Scrolling page that stays clear of the keyboard and is not too wide on tablets. */
export function Screen({ children, centered }: { children: ReactNode; centered?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView style={styles.flex} behavior="padding" keyboardVerticalOffset={centered ? 0 : TOP_BAR_HEIGHT + insets.top}>
      <ScrollView
        style={styles.flex}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.page,
          centered && { flexGrow: 1, justifyContent: 'center', paddingTop: insets.top + space.lg },
          { paddingBottom: insets.bottom + space.lg },
        ]}
      >
        <View style={styles.column}>{children}</View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      {title ? <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text> : null}
      {children}
    </View>
  );
}

interface FieldProps extends TextInputProps {
  label: string;
  hint?: string;
  /** Shows a red asterisk after the label. */
  required?: boolean;
}

export function Field({ label, hint, required, secureTextEntry, style, ...input }: FieldProps) {
  const [hidden, setHidden] = useState(true);
  const [focused, setFocused] = useState(false);
  const accent = useAccent();
  const color = useTextColor();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>
        {label}
        {required ? <Text style={styles.required}> *</Text> : null}
      </Text>
      <View style={[styles.inputBox, focused && { borderColor: accent }]}>
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.textMuted}
          {...input}
          secureTextEntry={secureTextEntry && hidden}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { color }, input.multiline && styles.multiline, style]}
        />
        {secureTextEntry ? (
          <Pressable
            onPress={() => setHidden(!hidden)}
            style={styles.eye}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          >
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={22} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  disabled?: boolean;
  icon?: IconName;
}

export function Button({ title, onPress, variant = 'primary', busy, disabled, icon }: ButtonProps) {
  const accent = useAccent();
  const color = variant === 'primary' ? colors.onAccent : variant === 'danger' ? colors.danger : colors.text;
  const off = busy || disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [
        styles.button,
        variant === 'primary' ? { backgroundColor: accent, borderColor: accent } : null,
        variant === 'danger' ? { borderColor: colors.danger } : null,
        off && { opacity: 0.5 },
        pressed && styles.pressed,
      ]}
    >
      {busy ? <ActivityIndicator color={color} /> : (
        <>
          {icon ? <Ionicons name={icon} size={20} color={color} /> : null}
          <Text style={[styles.buttonText, { color }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const accent = useAccent();
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <ScrollView
        horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.chips} accessibilityRole="radiogroup"
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onChange(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              style={[styles.chip, selected && { backgroundColor: accent, borderColor: accent }]}
            >
              <Text style={[styles.chipText, selected && { color: colors.onAccent }]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

export function Toggle({ label, value, onChange, disabled }: {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const accent = useAccent();
  return (
    <View style={styles.toggle}>
      <Text style={[styles.toggleLabel, disabled && { color: colors.textMuted }]}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        accessibilityLabel={label}
        trackColor={{ true: accent }}
        thumbColor={colors.surface}
      />
    </View>
  );
}

export function Row({ title, subtitle, icon, onPress }: {
  title: string;
  subtitle?: string;
  icon?: IconName;
  onPress: () => void;
}) {
  const accent = useAccent();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {icon ? <View style={[styles.rowIcon, { backgroundColor: tint(accent) }]}><Ionicons name={icon} size={22} color={accent} /></View> : null}
      <View style={styles.flex}>
        <Text style={styles.rowTitle}>{title}</Text>
        {subtitle ? <Text style={styles.hint}>{subtitle}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
    </Pressable>
  );
}

export function Message({ text, kind = 'error' }: { text: string; kind?: 'error' | 'info' }) {
  if (!text) return null;
  return (
    <Text accessibilityLiveRegion="polite" style={[styles.message, kind === 'error' ? styles.error : styles.info]}>
      {text}
    </Text>
  );
}

export const Body = ({ children }: { children: ReactNode }) => <Text style={styles.body}>{children}</Text>;

/**
 * Runs a button's work once at a time and keeps its error text for the screen.
 * With `everyTap`, a tap during the work counts too. Only for work that waits its own turn, such as the cart's.
 */
export function useAction({ everyTap = false } = {}) {
  const [busy, setBusy] = useState(false);
  // State only changes on the next redraw, which is too late to stop a fast double tap
  const running = useRef(0);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<void>) => {
    if (running.current && !everyTap) return;
    running.current += 1;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      running.current -= 1;
      setBusy(running.current > 0);
    }
  };
  return { busy, error, run };
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { padding: space.md },
  column: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: space.md },
  card: {
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: space.md, gap: space.md, ...shadow,
  },
  cardTitle: { fontSize: 18, fontWeight: '700', color: colors.text },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  required: { color: colors.danger },
  inputBox: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: colors.inputBorder,
    borderRadius: radius.md, backgroundColor: colors.fill,
  },
  input: { flex: 1, minHeight: TOUCH_HEIGHT, paddingHorizontal: 12, fontSize: 16, color: colors.text },
  multiline: { minHeight: 88, paddingVertical: 12, textAlignVertical: 'top' },
  eye: { width: TOUCH_HEIGHT, height: TOUCH_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  hint: { fontSize: 13, color: colors.textMuted },
  body: { fontSize: 15, lineHeight: 22, color: colors.textSecondary },
  button: {
    minHeight: TOUCH_HEIGHT, flexDirection: 'row', gap: space.sm, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.inputBorder,
    alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md, backgroundColor: colors.surface,
  },
  buttonText: { fontSize: 16, fontWeight: '700' },
  chips: { flexDirection: 'row', gap: space.sm },
  chip: {
    minHeight: 44, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: 22,
    borderWidth: 1.5, borderColor: colors.inputBorder, backgroundColor: colors.surface,
  },
  chipText: { fontSize: 15, color: colors.text },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  toggleLabel: { flex: 1, fontSize: 15, color: colors.text },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, paddingHorizontal: space.md,
    paddingVertical: 12, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, ...shadow,
  },
  rowTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7, transform: [{ scale: 0.98 }] },
  message: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  error: { color: colors.danger, backgroundColor: '#fdecec', borderRadius: radius.md, overflow: 'hidden', padding: 12 },
  info: { textAlign: 'center', paddingVertical: space.sm },
});
