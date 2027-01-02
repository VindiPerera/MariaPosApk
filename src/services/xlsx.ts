import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Cell, Table } from './reports';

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

const escapeXml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  // Excel refuses a file with these
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
/** 0 → 'A', 27 → 'AB' */
const columnName = (at: number): string => (at >= 26 ? columnName(Math.floor(at / 26) - 1) : '') + String.fromCharCode(65 + (at % 26));

const STYLES = { none: 0, title: 1, head: 2, money: 3, total: 4, totalMoney: 5 };
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const LINKS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

/** An Excel file with all tables under each other on one sheet. Amounts stay numbers, and no text is ever a formula. */
export function writeXlsx(title: string, tables: Table[]): Uint8Array {
  const rows: string[] = [];
  const widths: number[] = [];
  const add = (cells: Cell[], style: (at: number) => number, measure = true) => {
    const line = rows.length + 1;
    rows.push(`<row r="${line}">${cells.map((value, at) => {
      if (value === null || value === '') return '';
      if (measure) widths[at] = Math.min(Math.max(widths[at] ?? 0, String(value).length + 2), 60);
      const start = `<c r="${columnName(at)}${line}" s="${style(at)}"`;
      return typeof value === 'number' ? `${start}><v>${Math.round(value * 1e6) / 1e6}</v></c>` : `${start} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join('')}</row>`);
  };
  add([title], () => STYLES.title, false);
  for (const t of tables) {
    const isMoney = (at: number) => t.columns[at]?.kind === 'money';
    add([], () => 0);
    add([t.title], () => STYLES.title, false);
    if (t.note) add([t.note], () => 0, false);
    add(t.columns.map((c) => c.label), () => STYLES.head);
    for (const row of t.rows) add(row, (at) => (isMoney(at) ? STYLES.money : STYLES.none));
    if (t.total) add(t.total, (at) => (isMoney(at) ? STYLES.totalMoney : STYLES.total));
  }
  const font = (bold: boolean, size: number) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><name val="Calibri"/></font>`;
  const format = (fontId: number, number: number) => `<xf numFmtId="${number}" fontId="${fontId}" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${LINKS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${LINKS}"><sheets><sheet name="Report" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${LINKS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${LINKS}/styles" Target="styles.xml"/></Relationships>`,
    // In the order of STYLES. Number format 4 is #,##0.00
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><fonts count="3">${font(false, 11)}${font(true, 11)}${font(true, 14)}</fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">${[format(0, 0), format(2, 0), format(1, 0), format(0, 4), format(1, 0), format(1, 4)].join('')}</cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}">${widths.length ? `<cols>${Array.from(widths, (w = 9, at) => `<col min="${at + 1}" max="${at + 1}" width="${Math.max(w, 9)}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${rows.join('')}</sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(HEAD + xml)])));
}
