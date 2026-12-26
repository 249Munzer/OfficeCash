/** قارئ xlsx للاختبارات: يفك الأرشيف من فهرسه، ويتحقق من بصمة كل ملف، ويعيد خلايا الورقة. */
import { crc32 } from 'node:zlib';

export interface ReadCell {
  value: string | number | null;
  formula: string | null;
  /** رمز تنسيق الرقم، مثل `yyyy-mm-dd` */
  format: string;
}

const BUILT_IN_FORMATS: Record<string, string> = { '0': 'General', '3': '#,##0', '4': '#,##0.00', '9': '0%' };

export function unzip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  if (view.getUint32(end, true) !== 0x06054b50) throw new Error('no end of central directory');
  const files: Record<string, string> = {};
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad central directory');
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const local = view.getUint32(at + 42, true);
    if (view.getUint32(local, true) !== 0x04034b50) throw new Error(`bad local header: ${name}`);
    const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(from, from + size);
    if (crc32(data) !== view.getUint32(at + 16, true)) throw new Error(`bad crc: ${name}`);
    files[name] = new TextDecoder('utf-8', { fatal: true }).decode(data);
    at += 46 + nameLength;
  }
  return files;
}

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error(doc.querySelector('parsererror')!.textContent!);
  return doc;
}

export function readXlsx(bytes: Uint8Array) {
  const files = unzip(bytes);
  const sheet = parse(files['xl/worksheets/sheet1.xml']);
  const styles = parse(files['xl/styles.xml']);
  const workbook = parse(files['xl/workbook.xml']);
  const custom = new Map([...styles.querySelectorAll('numFmt')].map((f) => [f.getAttribute('numFmtId')!, f.getAttribute('formatCode')!]));
  const formats = [...styles.querySelectorAll('cellXfs > xf')].map((xf) => {
    const id = xf.getAttribute('numFmtId')!;
    return custom.get(id) ?? BUILT_IN_FORMATS[id];
  });
  const cells = new Map<string, ReadCell>();
  for (const c of sheet.querySelectorAll('c')) {
    const inline = c.getAttribute('t') === 'inlineStr';
    const raw = inline ? c.querySelector('is > t')!.textContent! : c.querySelector('v')?.textContent ?? null;
    cells.set(c.getAttribute('r')!, {
      value: raw === null || inline ? raw : Number(raw),
      formula: c.querySelector('f')?.textContent ?? null,
      format: formats[Number(c.getAttribute('s') ?? 0)],
    });
  }
  const rowCount = sheet.querySelectorAll('row').length;
  const columnCount = sheet.querySelectorAll('col').length;
  const column = (i: number) => String.fromCharCode(65 + i);
  return {
    files,
    cells,
    rowCount,
    cell: (ref: string) => cells.get(ref) ?? { value: null, formula: null, format: '' },
    row: (n: number) => Array.from({ length: columnCount }, (_, i) => cells.get(`${column(i)}${n}`)?.value ?? null),
    widths: [...sheet.querySelectorAll('col')].map((c) => Number(c.getAttribute('width'))),
    rtl: sheet.querySelector('sheetView')!.getAttribute('rightToLeft') === '1',
    frozenRows: Number(sheet.querySelector('pane')?.getAttribute('ySplit')),
    filter: sheet.querySelector('autoFilter')?.getAttribute('ref'),
    sheetName: workbook.querySelector('sheet')!.getAttribute('name')!,
  };
}
