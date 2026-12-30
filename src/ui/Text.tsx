import { StyleSheet, Text as NativeText, type TextProps } from 'react-native';
import { colors, useTextColor } from './theme';

/** Text in the shop's own text color, wherever a style asks for the normal one. */
export function Text({ style, ...props }: TextProps) {
  const color = useTextColor();
  return <NativeText {...props} style={StyleSheet.flatten(style)?.color === colors.text ? [style, { color }] : style} />;
}
