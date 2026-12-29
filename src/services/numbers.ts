/** Stock is kept to 6 decimals, like the desktop, so adding up weights never drifts. */
export const round6 = (value: number) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;

/** Reads what someone typed. Empty counts as 0; anything that is not a plain number is an error. */
export function parseNumber(value: string, label: string, max = 999_999.99): number {
  const text = value.trim().replace(/,/g, '');
  if (!text) return 0;
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error(`${label} must be a number.`);
  if (Number(text) > max) throw new Error(`${label} is too large.`);
  return Number(text);
}

export const formatQuantity = (value: number) => String(Math.round(value * 1000) / 1000);
