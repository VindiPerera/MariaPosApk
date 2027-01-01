import type { Settings } from './settings';

/**
 * As on the desktop, the scale (or its network adapter) connects to this phone and sends one line for each weight.
 * The weight in kg of one line such as 'ST,GS,   0.500kg', or null without one. `unit` is for lines that do not say kg or g.
 */
export function parseWeight(line: string, unit: Settings['scale_unit']): number | null {
  const found = /[-+]?\d+(?:[.,]\d+)?/.exec(line);
  if (!found) return null;
  const value = Number(found[0].replace(',', '.'));
  const grams = /\d\s*kg\b/i.test(line) ? false : /\d\s*g\b/i.test(line) || unit === 'g';
  const kg = Math.round((grams ? value / 1000 : value) * 1000) / 1000;
  return kg >= 0 ? kg : null;
}

/** Only products sold by the kilogram take their quantity from the scale. */
export const usesScale = (unit: string | null) => ['kg', 'kgs', 'kilogram', 'kilograms'].includes((unit ?? '').trim().toLowerCase());
