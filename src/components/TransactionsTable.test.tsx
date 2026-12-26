import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TransactionsTable, type TransactionsPrint } from './TransactionsTable';
import { ToastProvider } from './Toast/ToastProvider';
import { readXlsx } from '../test/readXlsx';
import { formatCurrency, formatShortDate, getDateStringFrom, getTodayDateString } from '../lib/formatters';
import { translations } from '../lib/i18n';
import type { Employee, FinancialEntry, OfficeSettings, Service } from '../types';

const t = translations.ar;
const settings = { officeName: 'مكتب', currency: 'ر.ق', language: 'ar' } as OfficeSettings;
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return getDateStringFrom(d);
};
const today = getTodayDateString();
const yesterday = daysAgo(1);
const entry = (id: string, date: string, amount: number, over: Partial<FinancialEntry> = {}) =>
  ({ id, date, time: '10:00', employeeId: 'e1', employeeName: 'أحمد', serviceId: 's1', serviceName: 'تجديد', amount, paymentMethod: 'cash', createdAt: date, ...over }) as FinancialEntry;
const entries = [
  entry('today', today, 50),
  entry('yesterday', yesterday, 70),
  entry('card', yesterday, 7, { paymentMethod: 'card', employeeId: 'e2', employeeName: 'سالم' }),
  entry('old', daysAgo(10), 300, { serviceId: 's2', serviceName: 'تأشيرة', statement: 'Visa' }),
];
const employees = [{ id: 'e1', name: 'أحمد' }, { id: 'e2', name: 'سالم' }, { id: 'e3', name: 'خالد' }] as Employee[];
const services = [{ id: 's1', name: 'تجديد' }, { id: 's2', name: 'تأشيرة' }] as Service[];

let blob: Blob;

describe('TransactionsTable print', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn((b: Blob) => ((blob = b), 'blob:x'));
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  type Filters = { removed?: boolean; date?: string; from?: string; to?: string; employee?: string; service?: string; payment?: string; search?: string };
  /** يضبط الفلاتر ثم يطبع، ويتحقق أن الشاشة والورقة وExcel على إجمالي واحد */
  const print = async ({ removed = false, date, from, to, employee, service, payment, search = '' }: Filters) => {
    const onPrintReport = vi.fn<(report: TransactionsPrint) => void>();
    const table = (staff: Employee[], offered: Service[]) => (
      <ToastProvider>
        <TransactionsTable entries={entries} employees={staff} services={offered} settings={settings} searchQuery={search} onOpenFastEntry={vi.fn()} onUpdateEntry={vi.fn()} onDeleteEntry={vi.fn()} onPrintReport={onPrintReport} />
      </ToastProvider>
    );
    const { rerender } = render(table(employees, services));
    [date, employee, service, payment].forEach((value, i) => value && fireEvent.change(screen.getAllByRole('combobox')[i], { target: { value } }));
    const dates = document.querySelectorAll('input[type="date"]');
    [from, to].forEach((value, i) => value !== undefined && fireEvent.change(dates[i], { target: { value } }));
    // جهاز آخر حذف الموظف والخدمة بعد اختيارهما
    if (removed) rerender(table([], []));
    fireEvent.click(screen.getByText(t.printLog));
    fireEvent.click(screen.getByText(t.exportExcel));
    const report = onPrintReport.mock.calls[0][0];
    const bytes = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(blob);
    });
    const total = report.entries.reduce((sum, e) => sum + e.amount, 0);
    const x = readXlsx(new Uint8Array(bytes));
    expect(x.row(4 + report.entries.length + 2)[5]).toBe(total);
    expect(screen.getByText(t.grandTotal).parentElement!.textContent).toContain(formatCurrency(total, 'ر.ق'));
    return { subtitle: x.cell('A2').value, ids: report.entries.map((e) => e.id), period: report.period, filters: report.filters, covers: [today, yesterday, daysAgo(10)].map(report.covers) };
  };

  it('prints the day on screen, not always today', async () => {
    expect(await print({ date: 'yesterday' })).toMatchObject({ ids: ['yesterday', 'card'], period: { start: yesterday, end: yesterday }, filters: [], covers: [false, true, false] });
  });

  it('prints today by default', async () => {
    expect(await print({})).toMatchObject({ ids: ['today'], period: { start: today, end: today }, filters: [], covers: [true, false, false] });
  });

  it('prints the whole history, and leaves its dates to the rows', async () => {
    expect(await print({ date: 'all' })).toMatchObject({ ids: ['today', 'yesterday', 'card', 'old'], period: undefined, filters: [], covers: [true, true, true] });
  });

  it('prints a custom period', async () => {
    expect(await print({ date: 'custom', from: daysAgo(10), to: yesterday })).toMatchObject({ ids: ['yesterday', 'card', 'old'], period: { start: daysAgo(10), end: yesterday }, filters: [], covers: [false, true, true] });
  });

  it('names the employee, service, payment method and search text', async () => {
    expect(await print({ date: 'all', employee: 'e2', payment: 'card' })).toMatchObject({ ids: ['card'], filters: [{ label: t.employee, value: 'سالم' }, { label: t.paymentMethod, value: 'بطاقة (جهاز الدفع)' }] });
  });

  it('names a deleted employee and service from the entries', async () => {
    expect(await print({ removed: true, date: 'all', employee: 'e1', service: 's2' })).toMatchObject({ ids: ['old'], filters: [{ label: t.employee, value: 'أحمد' }, { label: t.service, value: 'تأشيرة' }] });
  });

  it('writes a dash for a deleted name no entry holds', async () => {
    expect(await print({ removed: true, date: 'all', employee: 'e3' })).toMatchObject({ ids: [], filters: [{ label: t.employee, value: '—' }] });
  });

  it('states an incomplete period in Excel as it was chosen', async () => {
    expect(await print({ date: 'custom', from: '', to: yesterday })).toMatchObject({ ids: ['yesterday', 'card', 'old'], subtitle: `${t.exportTxName}: حتى ${formatShortDate(yesterday)}` });
    cleanup();
    expect(await print({ date: 'custom', from: yesterday, to: '' })).toMatchObject({ ids: [], subtitle: `${t.exportTxName}: من ${formatShortDate(yesterday)}` });
    cleanup();
    expect(await print({ date: 'custom', from: '', to: '' })).toMatchObject({ ids: [], subtitle: `${t.exportTxName}: غير محددة` });
  });

  it('follows the service and the search', async () => {
    expect(await print({ date: 'all', service: 's2', search: ' visa'.trim() })).toMatchObject({ ids: ['old'], filters: [{ label: t.service, value: 'تأشيرة' }, { label: t.searchTextLabel, value: 'visa' }] });
  });
});
