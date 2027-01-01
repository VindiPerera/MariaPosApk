import { strFromU8, unzipSync } from 'fflate';

/** Much more than any attendance sheet. A broken or hostile file must not fill the memory. */
const MAX_BYTES = 30_000_000;

export const isXlsx = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;
/** The Excel format from before 2007. */
export const isOldExcel = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf;

const unescapeXml = (text: string) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  if (dec || hex) return String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16));
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[name] ?? all;
});
const attribute = (tag: string, name: string) => unescapeXml(new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
/** All text in a cell or shared string, without the reading help for Asian letters. */
const textIn = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescapeXml(m[1])).join('');

/** 'B7' → 1 */
const columnOf = (ref: string) => [...(/^[A-Z]+/.exec(ref)?.[0] ?? 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export interface SheetCell { text: string; /** A number in Excel, which is also how it keeps dates and times. */ isNumber: boolean }
export interface Sheet { rows: { line: number; cells: (SheetCell | undefined)[] }[]; /** Days are counted from 1904 in files of old Macs. */ from1904: boolean }

/** The sheet that was open when the file was saved. Empty rows are left out. */
export function readXlsx(bytes: Uint8Array): Sheet {
  let files: Record<string, Uint8Array>;
  let size = 0;
  try {
    files = unzipSync(bytes, {
      filter: (f) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(f.name) && (size += f.originalSize) <= MAX_BYTES,
    });
  } catch {
    throw new Error('This Excel file cannot be read. Save it again in Excel, or save it as CSV.');
  }
  if (size > MAX_BYTES) throw new Error('This Excel file is too big.');
  const open = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  const workbook = open('xl/workbook.xml');
  const sheets = workbook.match(/<(?:\w+:)?sheet\s[^>]*>/g) ?? [];
  const active = Number(attribute(/<(?:\w+:)?workbookView\s[^>]*>/.exec(workbook)?.[0] ?? '', 'activeTab')) || 0;
  const id = attribute(sheets[active] ?? sheets[0] ?? '', 'r:id');
  const link = (open('xl/_rels/workbook.xml.rels').match(/<Relationship\s[^>]*>/g) ?? []).find((r) => attribute(r, 'Id') === id);
  const target = attribute(link ?? '', 'Target').replace(/^\/?(xl\/)?/, 'xl/');
  const sheet = open(target);
  if (!sheet) throw new Error('This Excel file has no sheet that can be read.');
  const shared = (open('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>|<si\/>/g) ?? []).map(textIn);

  const rows: Sheet['rows'] = [];
  for (const row of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: (SheetCell | undefined)[] = [];
    for (const [, tag, inside = ''] of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const type = attribute(tag, 't');
      const value = unescapeXml(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inside)?.[1] ?? '');
      const text = (type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? textIn(inside) : value).trim();
      const ref = attribute(tag, 'r');
      if (text) cells[ref ? columnOf(ref) : cells.length] = { text, isNumber: type === '' || type === 'n' };
    }
    if (cells.some(Boolean)) rows.push({ line: Number(attribute(row[1], 'r')) || rows.length + 1, cells });
  }
  return { rows, from1904: /date1904="(1|true)"/.test(workbook) };
}

/** 46175.375 → '2026-06-02' */
export const excelDay = (serial: number, from1904: boolean) =>
  new Date(Math.round((Math.floor(serial) - (from1904 ? 24107 : 25569)) * 86_400_000)).toISOString().slice(0, 10);
/** 46175.375 → '09:00' */
export const excelTime = (serial: number) => {
  const minutes = Math.round((serial - Math.floor(serial)) * 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};
