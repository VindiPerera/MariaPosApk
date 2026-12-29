import { useApp } from '@/stores/app';
import { SETTING_DEFAULTS } from '@/services/settings';

/** The desktop app's white and red colors. */
export const colors = {
  background: '#f5f5f5',
  surface: '#ffffff',
  text: '#1a1a1a',
  textSecondary: '#424242',
  textMuted: '#757575',
  border: '#e0e0e0',
  inputBorder: '#bdbdbd',
  danger: '#d32f2f',
  onAccent: '#ffffff',
};

export const space = { xs: 4, sm: 8, md: 16, lg: 24 };
export const TOUCH_HEIGHT = 50;

/** Accent colors dark enough for white button text. */
export const ACCENTS = ['#c62828', '#ad1457', '#6a1b9a', '#283593', '#1565c0', '#00695c', '#2e7d32', '#4e342e'];

export const useAccent = () =>
  useApp((s) => (s.phase.status === 'ready' ? s.phase.settings.theme_accent : SETTING_DEFAULTS.theme_accent));
