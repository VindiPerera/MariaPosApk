import { formatMoney } from './money';
import type { Settings } from './settings';

// Bar and space widths of Code 128, by value. 105 starts set C, 104 set B, 106 is the end.
const WIDTHS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
  + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 '
  + '132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 '
  + '312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 '
  + '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 '
  + '411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');

/** Widths of bar, space, bar, … in units of the thinnest bar. The same barcode type as the desktop's labels. */
export function code128(value: string, { compact = false } = {}): number[] {
  if (!value || !/^[\x20-\x7e]+$/.test(value)) throw new Error('This barcode has letters that cannot be printed.');
  const digits = /^\d+$/.test(value) && value.length >= 4;
  if (compact) return widths(compactCodes(value));
  const codes = [digits && value.length % 2 === 0 ? 105 : 104];
  let rest = value;
  if (digits) {
    // Two digits per code make a shorter barcode. An odd first digit goes in front.
    if (value.length % 2) {
      codes.push(value.charCodeAt(0) - 32, 99);
      rest = value.slice(1);
    }
    for (let i = 0; i < rest.length; i += 2) codes.push(Number(rest.slice(i, i + 2)));
  } else for (const c of rest) codes.push(c.charCodeAt(0) - 32);
  return widths(codes);
}

function widths(codes: number[]): number[] {
  const check = codes.reduce((sum, code, i) => sum + code * Math.max(i, 1), 0) % 103;
  return [...codes, check, 106].flatMap((code) => [...WIDTHS[code]].map(Number));
}

/** Changes to two digits per code wherever a long number starts, so a bill number fits on narrow paper. */
function compactCodes(value: string): number[] {
  const codes = [104];
  for (const [part] of value.matchAll(/(?:\d\d){2,}|[^]/g)) {
    if (part.length === 1) codes.push(part.charCodeAt(0) - 32);
    else codes.push(99, ...part.match(/../g)!.map(Number), 100);
  }
  // Nothing follows the last number, so it does not need to change back
  if (codes[codes.length - 1] === 100 && /\d{4}$/.test(value)) codes.pop();
  return codes;
}

function barcodeSvg(value: string): string {
  const quiet = 10; // empty space scanners need on both sides
  let x = quiet;
  const bars = code128(value).map((width, i) => {
    const bar = i % 2 ? '' : `<rect x="${x}" y="0" width="${width}" height="10"/>`;
    x += width;
    return bar;
  }).join('');
  return `<svg viewBox="0 0 ${x + quiet} 10" preserveAspectRatio="none" shape-rendering="crispEdges">${bars}</svg>`;
}

export interface LabelItem { name: string; barcode: string; price: number; count: number; /** YYYY-MM-DD */ made?: string; expires?: string }
export const MAX_LABELS = 1000;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const dayFirst = (date: string) => date.slice(0, 10).split('-').reverse().join('/');

/** Paper size in millimetres. On a roll, one row of labels is one page. */
export function labelPage(settings: Settings): { width: number; height: number } {
  if (settings.barcode_paper !== 'roll') return { width: 210, height: 297 };
  const columns = Number(settings.barcode_columns_per_row);
  return { width: columns * Number(settings.barcode_label_width) + (columns - 1) * Number(settings.barcode_gap_x), height: Number(settings.barcode_label_height) };
}

/** Labels in rows. On a label roll every row is its own page; on A4 the rows fill the sheet. */
export function labelsHtml(items: LabelItem[], settings: Settings, showPrice: boolean): string {
  const total = items.reduce((sum, i) => sum + i.count, 0);
  if (!total) throw new Error('Enter how many labels to print.');
  if (total > MAX_LABELS) throw new Error(`Print at most ${MAX_LABELS} labels at a time.`);
  const [width, height, gapX, gapY] = (['barcode_label_width', 'barcode_label_height', 'barcode_gap_x', 'barcode_gap_y'] as const).map((k) => Number(settings[k]));
  const columns = Number(settings.barcode_columns_per_row);
  const roll = settings.barcode_paper === 'roll';
  const rowWidth = columns * width + (columns - 1) * gapX;
  if (!roll && rowWidth > 204) throw new Error('These labels are too wide for A4 paper. Use fewer in a row or a smaller width.');

  const labels = items.flatMap((item) => {
    const dates = [item.made && `MFD: ${dayFirst(item.made)}`, item.expires && `EXP: ${dayFirst(item.expires)}`].filter(Boolean).join('  ');
    const label = `<div class="l"><div class="n">${escapeHtml(item.name)}</div>${barcodeSvg(item.barcode)}<div class="d">${escapeHtml(item.barcode)}</div>${
      showPrice ? `<div class="p">${escapeHtml(formatMoney(item.price, settings))}</div>` : ''}${dates ? `<div class="d">${escapeHtml(dates)}</div>` : ''}</div>`;
    return Array<string>(item.count).fill(label);
  });
  const rows: string[] = [];
  for (let i = 0; i < labels.length; i += columns) rows.push(`<div class="r">${labels.slice(i, i + columns).join('')}</div>`);
  const text = Math.max(1.8, Math.min(height * 0.12, width * 0.08));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: ${roll ? `${rowWidth}mm ${height}mm` : 'A4'}; margin: ${roll ? '0' : '3mm'}; }
* { box-sizing: border-box; margin: 0; } body { color: #000; font: ${text}mm/1.15 sans-serif; }
.r { display: flex; gap: ${gapX}mm; width: ${rowWidth}mm; height: ${height}mm; break-inside: avoid; overflow: hidden; ${
    roll ? '' : `margin-bottom: ${gapY}mm;`} } ${roll ? '.r:not(:last-child) { break-after: page; }' : ''}
.l { width: ${width}mm; height: ${height}mm; padding: 1mm; display: flex; flex-direction: column; align-items: center; overflow: hidden; }
.n { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .p { font-weight: bold; }
svg { width: 100%; flex: 1; min-height: 0; margin: 0.5mm 0; }
</style></head><body>${rows.join('')}</body></html>`;
}
