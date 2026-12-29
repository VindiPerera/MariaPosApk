import type { Settings } from './settings';

/** '$ 1,234.50', like the desktop: always at least 2 decimals. */
export function formatMoney(amount: number, settings: Pick<Settings, 'currency_symbol' | 'currency_decimals'>): string {
  const decimals = Math.max(Number(settings.currency_decimals) || 0, 2);
  const [whole, fraction] = Math.abs(amount).toFixed(decimals).split('.');
  const sign = amount < 0 && Number(`${whole}.${fraction}`) !== 0 ? '-' : '';
  return `${settings.currency_symbol} ${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`;
}
