/** One-tap weights, in grams or millilitres. Same list as the desktop's Negombo version. */
const SIZES = [50, 100, 150, 200, 250, 300, 500, 1000, 1250, 1500, 2000, 3000];
/** unit: [small unit, big unit, small units in one of this unit] */
const UNITS: Record<string, [string, string, number]> = {
  kg: ['g', 'KG', 1000], kgs: ['g', 'KG', 1000], kilogram: ['g', 'KG', 1000], kilograms: ['g', 'KG', 1000],
  g: ['g', 'KG', 1], gram: ['g', 'KG', 1], grams: ['g', 'KG', 1],
  l: ['ml', 'L', 1000], ltr: ['ml', 'L', 1000], liter: ['ml', 'L', 1000], litre: ['ml', 'L', 1000], ml: ['ml', 'L', 1],
};

/** Empty for units that are not a weight or a volume. */
export function weightTiles(unit: string | null): { label: string; quantity: number }[] {
  const found = UNITS[(unit ?? '').trim().toLowerCase()];
  if (!found) return [];
  const [small, big, each] = found;
  return SIZES.map((n) => ({ label: n >= 1000 ? `${n / 1000} ${big}` : `${n} ${small}`, quantity: n / each }));
}

/** How much an amount of money buys, to 3 decimals. */
export const quantityForPrice = (amount: number, unitPrice: number) => Math.round((amount / unitPrice) * 1000) / 1000;
