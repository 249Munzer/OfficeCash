/** تنزيل جدول من الشاشة كملف Excel باسم المكتب وعملته وفترة التقرير. */
import type { OfficeSettings } from '../types';
import { currencyDecimals, formatPeriod, getTodayDateString } from './formatters';
import { getTranslation } from './i18n';
import { buildXlsx, type CellValue, type XlsxColumn } from './xlsx';

type Column = Omit<XlsxColumn, 'header'>;

export const TEXT: Column = { type: 'text' };
export const DATE: Column = { type: 'date' };
export const TIME: Column = { type: 'time' };
export const MONEY: Column = { type: 'money' };
export const MONEY_TOTAL: Column = { type: 'money', total: true };
export const COUNT_TOTAL: Column = { type: 'count', total: true };
export const PERCENT: Column = { type: 'percent' };

interface ExcelExport {
  /** اسم التقرير: للعنوان والورقة والملف */
  name: string;
  /** عند غيابها تُؤخذ من أول وآخر تاريخ في الصفوف */
  period?: { start: string; end: string };
  /** `{currency}` في العنوان يُستبدل بعملة المكتب */
  headers: string[];
  columns: Column[];
  rows: CellValue[][];
}

function periodOf(columns: Column[], rows: CellValue[][]) {
  const dates = rows.map((row) => row[columns.indexOf(DATE)] as string).sort();
  return dates.length > 0 ? { start: dates[0], end: dates[dates.length - 1] } : null;
}

export function exportToExcel(settings: OfficeSettings, report: ExcelExport): void {
  const { name, headers, columns, rows } = report;
  const lang = settings.language ?? 'ar';
  const period = report.period ?? periodOf(columns, rows);
  const bytes = buildXlsx({
    title: settings.officeName,
    subtitle: period ? `${name}: ${formatPeriod(period.start, period.end, lang)}` : name,
    sheetName: name,
    totalLabel: getTranslation(lang, 'totalLabel'),
    rtl: lang === 'ar',
    moneyDecimals: currencyDecimals(settings.currency),
    columns: columns.map((column, i) => ({ ...column, header: headers[i].replace('{currency}', () => settings.currency) })),
    rows,
  });

  const dates = period ? [...new Set([period.start, period.end])].filter(Boolean) : [getTodayDateString()];
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${[name.replace(/ /g, '_'), ...dates].join('_')}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // التنزيل يبدأ بعد انتهاء هذه الدالة، فلا يُحرَّر الرابط فوراً
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
