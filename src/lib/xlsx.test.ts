import { describe, expect, it } from 'vitest';
import { buildXlsx, type XlsxReport } from './xlsx';
import { readXlsx, unzip } from '../test/readXlsx';

const base: XlsxReport = {
  title: 'مكتب الأمل',
  subtitle: 'المعاملات: 1 ديسمبر 2026',
  sheetName: 'المعاملات',
  totalLabel: 'الإجمالي',
  rtl: true,
  columns: [
    { header: 'التاريخ', type: 'date' },
    { header: 'الوقت', type: 'time' },
    { header: 'البيان', type: 'text' },
    { header: 'المبلغ (ر.ق)', type: 'money', total: true },
    { header: 'العدد', type: 'count', total: true },
    { header: 'النسبة', type: 'percent' },
  ],
  rows: [
    ['2026-12-01', '09:30:00', 'تجديد إقامة', 1234.5, 3, 0.25],
    ['2026-12-26', '14:05', 'Visa', 100, 4, 0.75],
  ],
};
const build = (over: Partial<XlsxReport> = {}) => readXlsx(buildXlsx({ ...base, ...over }));
const oneText = (value: string) =>
  build({ columns: [{ header: 'x', type: 'text' }], rows: [[value]] }).cell('A5');

describe('buildXlsx', () => {
  it('puts the office, the report line, the headers, the rows and the total in order', () => {
    const x = build();
    expect(x.cell('A1').value).toBe('مكتب الأمل');
    expect(x.cell('A2').value).toBe('المعاملات: 1 ديسمبر 2026');
    expect(x.row(4)).toEqual(['التاريخ', 'الوقت', 'البيان', 'المبلغ (ر.ق)', 'العدد', 'النسبة']);
    expect(x.cell('C5').value).toBe('تجديد إقامة');
    expect(x.cell('A8').value).toBe('الإجمالي');
    expect(x.frozenRows).toBe(4);
    expect(x.filter).toBe('A4:F6');
    // صف فاصل: بدونه يوسّع Excel الفلتر ليشمل الإجمالي، فيتحرك عند الترتيب
    expect(x.row(7)).toEqual([null, null, null, null, null, null]);
  });

  it('stores dates, times, amounts, counts and shares as formatted numbers', () => {
    const x = build();
    // 2026-12-01 هو اليوم 46357 في Excel
    expect(x.cell('A5')).toEqual({ value: 46357, formula: null, format: 'yyyy-mm-dd' });
    expect(x.cell('A6').value).toBe(46382);
    expect(x.cell('B5').value).toBeCloseTo(9.5 / 24, 10);
    expect(x.cell('B5').format).toBe('hh:mm');
    expect(x.cell('B6').value).toBeCloseTo((14 * 60 + 5) / 1440, 10);
    expect(x.cell('D5')).toEqual({ value: 1234.5, formula: null, format: '#,##0.00' });
    expect(x.cell('E5')).toEqual({ value: 3, formula: null, format: '#,##0' });
    expect(x.cell('F5')).toEqual({ value: 0.25, formula: null, format: '0%' });
  });

  it('shows three decimals for a currency that has them', () => {
    const x = build({ moneyDecimals: 3, rows: [1.234, 2.345, 0.005, 10.125].map((n) => ['2026-12-01', '09:30', 'x', n, 1, 1]) });
    expect(x.cell('D5')).toEqual({ value: 1.234, formula: null, format: '#,##0.000' });
    expect(x.cell('D10')).toEqual({ value: expect.closeTo(13.709, 9), formula: 'SUM(D5:D8)', format: '#,##0.000' });
    const wide = (moneyDecimals: 2 | 3) => build({ moneyDecimals, rows: [['2026-12-01', '09:30', 'x', 123456789012.5, 1, 1]] }).widths[3];
    expect(wide(3)).toBeGreaterThan(wide(2));
  });

  it('sums only the total columns, with the result stored beside the formula', () => {
    const x = build();
    expect(x.cell('D8')).toEqual({ value: 1334.5, formula: 'SUM(D5:D6)', format: '#,##0.00' });
    expect(x.cell('E8')).toEqual({ value: 7, formula: 'SUM(E5:E6)', format: '#,##0' });
    expect(x.cell('F8').value).toBeNull();
  });

  it('leaves missing values empty, and keeps an unreadable date as text', () => {
    const x = build({ rows: [['', '', undefined, null, null, null], ['2026-02-31', '25:00', 'x', 0, 0, 0]] });
    expect(x.row(5)).toEqual([null, null, null, null, null, null]);
    expect(x.row(6)).toEqual(['2026-02-31', '25:00', 'x', 0, 0, 0]);
    expect(x.cell('D8').value).toBe(0);
  });

  it('opens right to left in Arabic and left to right in English', () => {
    expect(build().rtl).toBe(true);
    expect(build({ rtl: false }).rtl).toBe(false);
  });

  it('sizes each column to its content, up to a limit for long text', () => {
    const x = build({ rows: [['2026-12-01', '09:30', 'نص طويل '.repeat(60), 123456789012.5, 1, 1]] });
    const [date, time, text, money] = x.widths;
    expect(date).toBeGreaterThanOrEqual('yyyy-mm-dd'.length + 1);
    expect(time).toBeGreaterThanOrEqual('hh:mm'.length + 1);
    expect(text).toBeGreaterThan(30);
    expect(text).toBeLessThanOrEqual(50);
    expect(money).toBeGreaterThanOrEqual('123,456,789,012.50'.length + 1);
    expect(x.files['xl/styles.xml']).toContain('wrapText="1"');
  });

  it('writes formula-like text as text, never as a formula', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\n', '"=', ';=']) {
      expect(oneText(`${lead}1+1`)).toMatchObject({ value: `${lead}1+1`, formula: null });
    }
    expect(oneText('=HYPERLINK("http://x","y")')).toMatchObject({ value: '=HYPERLINK("http://x","y")', formula: null });
    const x = build({ title: '=1+1', subtitle: '@x', columns: [{ header: '=2+2', type: 'text' }], rows: [] });
    expect([x.cell('A1'), x.cell('A2'), x.cell('A4')].map((c) => [c.value, c.formula])).toEqual([['=1+1', null], ['@x', null], ['=2+2', null]]);
  });

  it('keeps formula-like text as text after it is edited in Excel', () => {
    const styleOf = (value: string) => {
      const files = readXlsx(buildXlsx({ ...base, columns: [{ header: 'x', type: 'text' }], rows: [[value]] })).files;
      const s = Number(/<c r="A5" s="(\d+)"/.exec(files['xl/worksheets/sheet1.xml'])![1]);
      return new DOMParser().parseFromString(files['xl/styles.xml'], 'application/xml').querySelectorAll('cellXfs > xf')[s];
    };
    expect(styleOf('=1+1').getAttribute('quotePrefix')).toBe('1');
    expect(styleOf('  @SUM(A1)').getAttribute('quotePrefix')).toBe('1');
    // محارف التحكم تُحذف من الملف، فلا تخفي ما بعدها
    for (const hidden of ['\u0001=1+1', '\u0000\u001f=2+2', '\ufffe\uffff=3']) {
      expect(styleOf(hidden).getAttribute('quotePrefix')).toBe('1');
    }
    expect(styleOf('تجديد').getAttribute('quotePrefix')).toBeNull();
  });

  it('escapes markup and drops characters XML does not allow', () => {
    expect(oneText(`<b a="1">&'x'</b>`).value).toBe(`<b a="1">&'x'</b>`);
    expect(oneText('a\u0000\u0008\u000b\u001f\ufffeb').value).toBe('ab');
    expect(oneText('  سطر\r\nثانٍ  ').value).toBe('  سطر\nثانٍ  ');
    // Excel يقرأ _x0041_ كحرف A، فيُكتب مهروباً
    expect(oneText('_x0041_').value).toBe('_x005F_x0041_');
    expect((oneText('أ'.repeat(40000)).value as string).length).toBe(32767);
  });

  it('gives the sheet a name Excel accepts', () => {
    expect(build({ sheetName: 'تقرير: [a/b]\\*?' }).sheetName).toBe('تقرير ab');
    expect(build({ sheetName: 'م'.repeat(40) }).sheetName).toHaveLength(31);
    expect(build({ sheetName: `'x'` }).sheetName).toBe('x');
    expect(build({ sheetName: '///' }).sheetName).toBe('Sheet1');
  });

  it('builds a valid file for an empty report', () => {
    const x = build({ rows: [] });
    expect(x.rowCount).toBe(5);
    expect(x.filter).toBe('A4:F4');
    expect(x.cell('A6')).toMatchObject({ value: 'الإجمالي' });
    expect(x.cell('D6')).toMatchObject({ value: 0, formula: null });
  });

  it('handles 5000 mixed rows quickly', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => ['2026-12-01', '09:30', `خدمة Visa ${i} <&>`, i + 0.5, 1, 0.1]);
    const started = performance.now();
    const bytes = buildXlsx({ ...base, rows });
    expect(performance.now() - started).toBeLessThan(2000);
    const sheet = unzip(bytes)['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('خدمة Visa 4999 &lt;&amp;&gt;');
    expect(sheet).toContain('<f>SUM(D5:D5004)</f><v>12500000</v>');
  });
});
