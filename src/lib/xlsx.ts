/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * مولّد ملف Excel (‎.xlsx) لتقرير من ورقة واحدة: سطر المكتب، سطر التقرير، جدول، وصف إجمالي.
 * الملف أرشيف ZIP بلا ضغط يحوي XML. دالة نقية بلا مكتبات.
 * النص يُكتب دائماً كنص (inlineStr)، فلا يصبح معادلة مهما كان أوله.
 * @module lib/xlsx
 */

export type CellValue = string | number | null | undefined;
export type ColumnType = 'text' | 'date' | 'time' | 'money' | 'count' | 'percent';

export interface XlsxColumn {
  header: string;
  type: ColumnType;
  /** يُجمع في صف الإجمالي */
  total?: boolean;
}

export interface XlsxReport {
  title: string;
  subtitle: string;
  sheetName: string;
  totalLabel: string;
  rtl: boolean;
  /** الخانات العشرية للمبالغ، وهي 2 عند غيابها */
  moneyDecimals?: number;
  columns: XlsxColumn[];
  /** التاريخ `YYYY-MM-DD` والوقت `HH:MM[:SS]` نصاً، ويُحوَّلان إلى قيم Excel */
  rows: CellValue[][];
}

const HEADER_ROW = 4;
const MAX_TEXT_WIDTH = 45;
const MAX_CELL_LENGTH = 32767;
const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE_NS = 'http://schemas.openxmlformats.org/package/2006';

// ===== النص =====

/** يحذف المحارف التي لا يقبلها XML */
function stripControls(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
}

function xmlText(value: string): string {
  return stripControls(value.slice(0, MAX_CELL_LENGTH).replace(/\r\n?/g, '\n'))
    // Excel يفك ‎_xHHHH_‎ داخل النص إلى حرف
    .replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sheetNameOf(name: string): string {
  return name.replace(/[:\\/?*[\]\u0000-\u001f]/g, '').slice(0, 31).replace(/^'+|'+$/g, '').trim() || 'Sheet1';
}

// ===== القيم =====

/** رقم اليوم في Excel، أو null إن لم يكن تاريخاً صحيحاً */
function dateSerial(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date.getTime() / 86_400_000 + 25569;
}

/** الوقت ككسر من اليوم، أو null إن لم يكن وقتاً صحيحاً */
function timeFraction(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value);
  if (!match) return null;
  return (Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0)) / 86_400;
}

function cellValue(value: CellValue, type: ColumnType): string | number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (type === 'date') return dateSerial(value) ?? value;
  if (type === 'time') return timeFraction(value) ?? value;
  return value;
}

/** طول ما يظهر في الخلية، لحساب عرض العمود */
function displayLength(value: string | number, type: ColumnType, moneyDecimals: number): number {
  if (typeof value === 'string') return Math.max(...value.split('\n').map((line) => line.length));
  if (type === 'date') return 10;
  if (type === 'time') return 5;
  if (type === 'percent') return 5;
  const digits = type === 'money' ? moneyDecimals : 0;
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).length;
}

// ===== التنسيق =====

/** ألوان الهوية من DESIGN.md */
const COLOR = { ink: 'FF1F1C18', muted: 'FF5E574C', charcoal: 'FF26241F', gold: 'FFC0A080', panel: 'FFF8F5EF', line: 'FFE4DDD0' };
const FONT = 'Segoe UI';
const NUMBER_FORMAT: Record<ColumnType, number> = { text: 0, date: 164, time: 165, money: 166, count: 3, percent: 9 };
const TYPES = Object.keys(NUMBER_FORMAT) as ColumnType[];
const STYLE = { title: 1, subtitle: 2, quotedText: 3 };
const FIRST_COLUMN_STYLE = 4;
const cellStyle = (type: ColumnType, part: 'header' | 'body' | 'total') =>
  FIRST_COLUMN_STYLE + TYPES.indexOf(type) * 3 + ['header', 'body', 'total'].indexOf(part);

function stylesXml(rtl: boolean, moneyDecimals: number): string {
  const start = rtl ? 'right' : 'left';
  const xf = (format: number, font: number, fill: number, border: number, horizontal: string, { wrap = false, indent = horizontal !== 'center', quote = false } = {}) =>
    `<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"${quote ? ' quotePrefix="1"' : ''}>` +
    `<alignment horizontal="${horizontal}" vertical="center"${indent ? ' indent="1"' : ''}${wrap ? ' wrapText="1"' : ''}/></xf>`;
  const font = (size: number, color: string, bold = false) =>
    `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="${color}"/><name val="${FONT}"/><family val="2"/></font>`;
  const fill = (color: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const side = (name: string, style: string, color: string) => `<${name} style="${style}"><color rgb="${color}"/></${name}>`;
  const box = (top: string, bottom: string) =>
    `<border>${side('left', 'thin', COLOR.line)}${side('right', 'thin', COLOR.line)}${top}${bottom}<diagonal/></border>`;
  const fonts = [font(11, COLOR.ink), font(16, COLOR.ink, true), font(11, COLOR.muted), font(11, COLOR.panel, true), font(11, COLOR.ink, true)];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', fill(COLOR.charcoal), fill(COLOR.panel)];
  const thin = (name: string) => side(name, 'thin', COLOR.line);
  const borders = [
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    box(thin('top'), thin('bottom')),
    box(thin('top'), side('bottom', 'medium', COLOR.gold)),
    box(side('top', 'medium', COLOR.charcoal), thin('bottom')),
  ];
  const cellXfs = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // المكتب والتقرير على حافة الجدول
    xf(0, 1, 0, 0, start, { indent: false }),
    xf(0, 2, 0, 0, start, { indent: false }),
    // تعديل الخلية في Excel يبقيها نصاً
    xf(0, 0, 0, 1, start, { wrap: true, quote: true }),
    ...TYPES.flatMap((type) => {
      const align = type === 'text' ? start : type === 'date' || type === 'time' ? 'center' : 'right';
      return [
        xf(0, 3, 2, 2, align, { wrap: true }),
        xf(NUMBER_FORMAT[type], 0, 0, 1, align, { wrap: type === 'text' }),
        xf(NUMBER_FORMAT[type], 4, 3, 3, align),
      ];
    }),
  ];
  const list = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
  return (
    `${DECLARATION}<styleSheet xmlns="${SHEET_NS}">` +
    `<numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="hh:mm"/><numFmt numFmtId="166" formatCode="#,##0.${'0'.repeat(moneyDecimals)}"/></numFmts>` +
    list('fonts', fonts) +
    list('fills', fills) +
    list('borders', borders) +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    list('cellXfs', cellXfs) +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
  );
}

// ===== الورقة =====

function columnName(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : columnName(Math.floor(index / 26) - 1) + columnName(index % 26);
}

function cellXml(ref: string, value: string | number | null, style: number): string {
  if (value === null) return `<c r="${ref}" s="${style}"/>`;
  if (typeof value === 'number') return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
}

function sheetXml({ title, subtitle, totalLabel, rtl, moneyDecimals = 2, columns, rows }: XlsxReport): string {
  const firstRow = HEADER_ROW + 1;
  const lastRow = HEADER_ROW + rows.length;
  // صف فاصل قبل الإجمالي: بدونه يوسّع Excel الفلتر ليشمله، فيتحرك مع الترتيب
  const totalRow = lastRow + 2;
  const lastColumn = columnName(columns.length - 1);
  const sums = columns.map(() => 0);
  // هامش لأزرار الفلتر في العناوين، وللخط العريض
  const widths = columns.map((c) => c.header.length + 6);

  const body = rows.map((row, r) => {
    const cells = columns.map((column, c) => {
      const raw = row[c];
      // ما يُفحص هو ما يُكتب: محرف محذوف أول النص لا يخفي علامة المعادلة
      const value = cellValue(typeof raw === 'string' ? stripControls(raw) : raw, column.type);
      if (typeof value === 'number') sums[c] += value;
      if (value !== null) widths[c] = Math.max(widths[c], displayLength(value, column.type, moneyDecimals) * 1.1 + 3);
      const looksLikeFormula = typeof value === 'string' && /^[\s"']*[=+\-@]/.test(value);
      return cellXml(`${columnName(c)}${firstRow + r}`, value, looksLikeFormula ? STYLE.quotedText : cellStyle(column.type, 'body'));
    });
    return `<row r="${firstRow + r}">${cells.join('')}</row>`;
  });

  const totals = columns.map((column, c) => {
    const ref = `${columnName(c)}${totalRow}`;
    const style = cellStyle(column.type, 'total');
    if (!column.total) return cellXml(ref, c === 0 ? totalLabel : null, style);
    widths[c] = Math.max(widths[c], displayLength(sums[c], column.type, moneyDecimals) * 1.2 + 3);
    if (rows.length === 0) return cellXml(ref, 0, style);
    const range = `${columnName(c)}${firstRow}:${columnName(c)}${lastRow}`;
    return `<c r="${ref}" s="${style}"><f>SUM(${range})</f><v>${sums[c]}</v></c>`;
  });

  const cols = columns.map((column, c) => {
    // الأرقام لا يُختصر عرضها، وإلا ظهرت ####
    const width = column.type === 'text' ? Math.min(widths[c], MAX_TEXT_WIDTH) : Math.min(widths[c], 255);
    return `<col min="${c + 1}" max="${c + 1}" width="${width.toFixed(1)}" customWidth="1"/>`;
  });

  return (
    `${DECLARATION}<worksheet xmlns="${SHEET_NS}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<dimension ref="A1:${lastColumn}${totalRow}"/>` +
    `<sheetViews><sheetView showGridLines="0"${rtl ? ' rightToLeft="1"' : ''} workbookViewId="0">` +
    `<pane ySplit="${HEADER_ROW}" topLeftCell="A${firstRow}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${firstRow}" sqref="A${firstRow}"/></sheetView></sheetViews>` +
    '<sheetFormatPr defaultRowHeight="18"/>' +
    `<cols>${cols.join('')}</cols><sheetData>` +
    `<row r="1" ht="28" customHeight="1">${cellXml('A1', title, STYLE.title)}</row>` +
    `<row r="2" ht="20" customHeight="1">${cellXml('A2', subtitle, STYLE.subtitle)}</row>` +
    `<row r="${HEADER_ROW}" ht="26" customHeight="1">${columns.map((column, c) => cellXml(`${columnName(c)}${HEADER_ROW}`, column.header, cellStyle(column.type, 'header'))).join('')}</row>` +
    body.join('') +
    `<row r="${lastRow + 1}" ht="6" customHeight="1"/>` +
    `<row r="${totalRow}" ht="24" customHeight="1">${totals.join('')}</row></sheetData>` +
    `<autoFilter ref="A${HEADER_ROW}:${lastColumn}${lastRow}"/>` +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToHeight="0"/></worksheet>'
  );
}

// ===== الأرشيف =====

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

/** أرشيف ZIP بلا ضغط */
function zip(files: [name: string, content: string][]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const record = (fields: [size: 2 | 4, value: number][], tail: Uint8Array) => {
    const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0) + tail.length);
    const view = new DataView(bytes.buffer);
    let at = 0;
    for (const [size, value] of fields) {
      if (size === 2) view.setUint16(at, value, true);
      else view.setUint32(at, value, true);
      at += size;
    }
    bytes.set(tail, at);
    return bytes;
  };
  for (const [path, content] of files) {
    const name = encoder.encode(path);
    const data = encoder.encode(content);
    // الإصدار، الأعلام، بلا ضغط، الوقت، التاريخ (1980-01-01)، البصمة، الحجمان، طول الاسم، بلا حقول إضافية
    const common: [2 | 4, number][] = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 0x21], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const local = record([[4, 0x04034b50], ...common], name);
    directory.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]], name));
    parts.push(local, data);
    offset += local.length + data.length;
  }
  const directorySize = directory.reduce((sum, d) => sum + d.length, 0);
  const end = record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, directorySize], [4, offset], [2, 0]], new Uint8Array());
  const out = new Uint8Array(offset + directorySize + end.length);
  let at = 0;
  for (const part of [...parts, ...directory, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function buildXlsx(report: XlsxReport): Uint8Array {
  const name = sheetNameOf(report.sheetName);
  const quoted = xmlText(`'${name.replace(/'/g, "''")}'`);
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  return zip([
    [
      '[Content_Types].xml',
      `${DECLARATION}<Types xmlns="${PACKAGE_NS}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    ],
    ['_rels/.rels', `${DECLARATION}<Relationships xmlns="${PACKAGE_NS}/relationships"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    [
      'xl/workbook.xml',
      // صف العناوين يتكرر عند طباعة الورقة
      `${DECLARATION}<workbook xmlns="${SHEET_NS}" xmlns:r="${REL_NS}"><sheets><sheet name="${xmlText(name)}" sheetId="1" r:id="rId1"/></sheets>` +
        `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">${quoted}!$${HEADER_ROW}:$${HEADER_ROW}</definedName></definedNames></workbook>`,
    ],
    [
      'xl/_rels/workbook.xml.rels',
      `${DECLARATION}<Relationships xmlns="${PACKAGE_NS}/relationships"><Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    ],
    ['xl/worksheets/sheet1.xml', sheetXml(report)],
    ['xl/styles.xml', stylesXml(report.rtl, report.moneyDecimals ?? 2)],
  ]);
}
