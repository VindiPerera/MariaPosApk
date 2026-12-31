import { useApp } from '@/stores/app';
import { SETTING_DEFAULTS } from '@/services/settings';

/** The desktop app's white and red colors. */
export const colors = {
  background: '#f5f5f5',
  /** Fill of inputs and unselected chips. */
  fill: '#fafafa',
  surface: '#ffffff',
  text: '#1a1a1a',
  textSecondary: '#424242',
  textMuted: '#757575',
  border: '#ececec',
  inputBorder: '#d6d6d6',
  danger: '#d32f2f',
  onAccent: '#ffffff',
};

export const space = { xs: 4, sm: 8, md: 16, lg: 24 };
export const TOUCH_HEIGHT = 52;
/** Without the phone's own status bar above it. */
export const TOP_BAR_HEIGHT = 60;
export const radius = { md: 12, lg: 16 };
/** A soft lift for cards and tiles. */
export const shadow = { boxShadow: '0px 2px 8px rgba(0, 0, 0, 0.07)' };
/** A pale shade of a #rrggbb color, for icon backgrounds. */
export const tint = (color: string) => `${color}17`;

/** A darker shade of a #rrggbb color. */
export const shade = (color: string) =>
  `#${[1, 3, 5].map((i) => Math.round(parseInt(color.slice(i, i + 2), 16) * 0.65).toString(16).padStart(2, '0')).join('')}`;

/** Accent colors dark enough for white button text. */
export const ACCENTS = ['#c62828', '#ad1457', '#6a1b9a', '#283593', '#1565c0', '#00695c', '#2e7d32', '#4e342e'];

export const useAccent = () =>
  useApp((s) => (s.phase.status === 'ready' ? s.phase.settings.theme_accent : SETTING_DEFAULTS.theme_accent));

/** Light enough for every dark text below. */
export const BACKGROUNDS = ['#f5f5f5', '#ffffff', '#fbf5e9', '#eaf2fb', '#ebf5ec', '#fbeef1', '#f2edf9', '#e4e7ea'];
export const TEXTS = ['#1a1a1a', '#000000', '#1a2a4a', '#1b3a24', '#4a1a1a', '#3e2723'];

export const useBackground = () =>
  useApp((s) => (s.phase.status === 'ready' ? s.phase.settings.theme_background : colors.background));
export const useTextColor = () => useApp((s) => (s.phase.status === 'ready' ? s.phase.settings.theme_text : colors.text));
