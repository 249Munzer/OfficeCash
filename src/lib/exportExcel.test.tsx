import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type React from 'react';
import { TransactionsTable } from '../components/TransactionsTable';
import { ExpensesManager } from '../components/ExpensesManager';
import { ReportsScreen } from '../components/ReportsScreen';
import { ToastProvider } from '../components/Toast/ToastProvider';
import { readXlsx } from '../test/readXlsx';
import { getDateStringFrom, getTodayDateString } from './formatters';
import { translations, type Language } from './i18n';
import type { AttendanceRecord, Employee, Expense, FinancialEntry, OfficeSettings, Service } from '../types';

const today = getTodayDateString();
const monthStart = `${today.slice(0, 7)}-01`;
const yesterday = getDateStringFrom(new Date(Date.now() - 86_400_000));
const serial = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000 + 25569;
const settingsFor = (language: Language) =>
  ({ officeName: 'مكتب الأمل', currency: language === 'ar' ? 'ر.ق' : 'QAR', language, autoLockClosedDays: true }) as OfficeSettings;

const entry = (over: Partial<FinancialEntry>): FinancialEntry => ({
  id: Math.random().toString(), date: today, time: '09:30:15', employeeId: 'e1', employeeName: 'أحمد', serviceId: 's1', serviceName: 'New visa تأشيرة',
  amount: 1250.5, paymentMethod: 'cash', createdAt: today, ...over,
});
// معاملتان بلا خدمة، سُجّلت كل واحدة بلغة واجهة مختلفة
const entries = [
  entry({ statement: '=1+1', notes: '@note' }),
  entry({ serviceId: 'ad-hoc', serviceName: 'New ad-hoc transaction', amount: 100, paymentMethod: 'card' }),
  entry({ serviceId: 'ad-hoc', serviceName: 'معاملة مستحدثة', amount: 50, paymentMethod: 'transfer' }),
];
const employees = [{ id: 'e1', name: 'أحمد', isActive: true, createdAt: today } as Employee];
const services = [{ id: 's1', name: 'New visa تأشيرة', category: 'تأشيرات', defaultPrice: 200, isActive: true, createdAt: today } as Service];

let downloaded: { name: string; blob: Blob } | null;
let blob: Blob;

describe.each(['ar', 'en'] as const)('Excel export (%s)', (lang) => {
  const t = translations[lang];
  const settings = settingsFor(lang);
  const money = (label: string) => `${label} (${settings.currency})`;

  beforeEach(() => {
    downloaded = null;
    URL.createObjectURL = vi.fn((b: Blob) => ((blob = b), 'blob:x'));
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = { name: this.download, blob };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const file = async () => {
    fireEvent.click(screen.getByText(t.exportExcel));
    const bytes = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.readAsArrayBuffer(downloaded!.blob);
    });
    const x = readXlsx(new Uint8Array(bytes));
    expect(x.rtl).toBe(lang === 'ar');
    expect(x.cell('A1').value).toBe('مكتب الأمل');
    expect(Object.values(x.files).join('')).not.toMatch(/ر\.س|SAR/);
    return x;
  };
  const table = (list: FinancialEntry[]) =>
    render(
      <ToastProvider>
        <TransactionsTable entries={list} employees={employees} services={services} settings={settings} searchQuery="" onOpenFastEntry={vi.fn()} onUpdateEntry={vi.fn()} onDeleteEntry={vi.fn()} />
      </ToastProvider>
    );
  const reports = (over: Partial<React.ComponentProps<typeof ReportsScreen>> = {}) =>
    render(
      <ToastProvider>
        <ReportsScreen entries={entries} expenses={[]} employees={employees} services={services} attendance={[]} settlements={[]} settings={settings} onUpdateAttendance={vi.fn()} onPrintReport={vi.fn()} {...over} />
      </ToastProvider>
    );

  it('exports the transactions on screen with the office currency and one ad-hoc name', async () => {
    table(entries);
    // الشاشة نفسها تعرض الاسم بلغتها
    expect(screen.getAllByText(t.feUntitledService)).toHaveLength(2);
    const x = await file();
    expect(downloaded!.name).toBe(`${t.exportTxName.replace(/ /g, '_')}_${today}.xlsx`);
    expect(x.row(4)[5]).toBe(money(t.amount));
    expect(x.row(5)).toEqual([serial(today), expect.closeTo((9 * 3600 + 30 * 60 + 15) / 86400, 8), 'أحمد', 'New visa تأشيرة', '=1+1', 1250.5, lang === 'ar' ? 'نقداً' : 'Cash', '@note']);
    expect([x.cell('D6').value, x.cell('D7').value]).toEqual([t.feUntitledService, t.feUntitledService]);
    expect(x.cell('E6').value).toBeNull();
    expect([...x.cells.values()].filter((c) => c.formula).map((c) => [c.formula, c.value])).toEqual([['SUM(F5:F7)', 1400.5]]);
  });

  it('exports an empty list as a valid file', async () => {
    table([]);
    const x = await file();
    expect(x.cell('F6').value).toBe(0);
  });

  it('orders rows by date then time, not by when they were recorded, and leaves the screen as it is', async () => {
    // بترتيب التسجيل، الأحدث تسجيلاً أولاً كما تعيده قاعدة البيانات
    const list = [
      entry({ date: yesterday, time: '08:00:00', statement: 'late', createdAt: `${today}T12:00` }),
      entry({ time: '15:00:00', statement: 'c' }),
      entry({ time: '09:00', statement: 'b2', createdAt: `${today}T10:00` }),
      entry({ time: '09:00', statement: 'b1', createdAt: `${today}T09:00` }),
    ];
    const onScreen = () => [...screen.getByRole('table').querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[4].textContent);
    const { unmount } = table(list);
    fireEvent.change(screen.getByDisplayValue(new RegExp(t.filterToday.split(' ')[0])), { target: { value: 'all' } });
    let x = await file();
    expect([5, 6, 7, 8].map((n) => x.row(n)[4])).toEqual(['late', 'b1', 'b2', 'c']);
    expect(onScreen()).toEqual(['late', 'c', 'b2', 'b1']);
    unmount();
    const attendance = [today, yesterday].map((date) => ({ id: date, employeeId: 'e1', date, clockIn: '08:00', clockOut: '09:00', breaks: [], status: 'done', createdAt: date })) as unknown as AttendanceRecord[];
    reports({ entries: list, attendance });
    fireEvent.click(screen.getByText(t.last7Days));
    x = await file();
    expect([5, 6, 7, 8].map((n) => x.row(n)[4])).toEqual(['late', 'b1', 'b2', 'c']);
    fireEvent.click(screen.getByRole('button', { name: t.tabAttendance }));
    x = await file();
    expect([x.row(5)[1], x.row(6)[1]]).toEqual([serial(yesterday), serial(today)]);
  });

  it('exports expenses under the period they cover', async () => {
    const expense = (date: string, amount: number) => ({ id: date, date, time: '10:00', category: 'ضيافة', statement: 'قهوة', amount, createdAt: date }) as Expense;
    render(
      <ToastProvider>
        <ExpensesManager expenses={[expense(today, 20), expense(yesterday, 5)]} settings={settings} onAddExpense={vi.fn()} onDeleteExpense={vi.fn()} />
      </ToastProvider>
    );
    const x = await file();
    expect(downloaded!.name).toBe(`${t.exportExpenseName.replace(/ /g, '_')}_${yesterday}_${today}.xlsx`);
    expect(x.cell('A2').value).toContain(t.exportExpenseName);
    expect(x.row(4)[4]).toBe(money(t.amount));
    expect([x.row(5)[0], x.row(6)[0]]).toEqual([serial(yesterday), serial(today)]);
    expect(x.cell('E8')).toMatchObject({ value: 25, formula: 'SUM(E5:E6)' });
  });

  it('exports every reports tab', async () => {
    const attendance = [
      { id: 'r', employeeId: 'e1', date: today, clockIn: '08:00:00', clockOut: '16:00:00', breaks: [{ start: '12:00:00', end: '12:30:00' }], status: 'done', createdAt: today },
    ] as AttendanceRecord[];
    reports({ attendance });

    let x = await file();
    expect(x.sheetName).toBe(t.exportSummaryName);
    expect(x.row(4)[5]).toBe(money(t.amount));
    expect(x.cell('D6').value).toBe(t.feUntitledService);
    expect(x.cell('F9').value).toBe(1400.5);

    fireEvent.click(screen.getByText(t.tabSettlement));
    x = await file();
    expect(x.sheetName).toBe(t.exportMonthlyName);
    expect(downloaded!.name).toBe(`${t.exportMonthlyName.replace(/ /g, '_')}${monthStart === today ? '' : `_${monthStart}`}_${today}.xlsx`);

    fireEvent.click(screen.getByText(t.tabEmployees));
    x = await file();
    expect(x.row(4).slice(2, 6).every((h) => String(h).endsWith(`(${settings.currency})`))).toBe(true);
    expect(x.row(5)).toEqual(['أحمد', 3, 1400.5, 1250.5, 100, 50, 1]);
    expect(x.cell('G5').format).toBe('0%');
    expect(x.row(7).slice(1)).toEqual([3, 1400.5, 1250.5, 100, 50, null]);

    fireEvent.click(screen.getByText(t.tabServices));
    x = await file();
    expect(x.row(4).slice(3).every((h) => String(h).endsWith(`(${settings.currency})`))).toBe(true);
    expect(x.row(5)).toEqual([t.feUntitledService, null, 2, null, 150]);
    expect(x.row(6)).toEqual(['New visa تأشيرة', 'تأشيرات', 1, 200, 1250.5]);
    // السعر الافتراضي لا يُجمع
    expect(x.row(8).slice(2)).toEqual([3, null, 1400.5]);

    fireEvent.click(screen.getByRole('button', { name: t.tabAttendance }));
    x = await file();
    expect(x.row(5)).toEqual(['أحمد', serial(today), expect.closeTo(8 / 24, 8), expect.closeTo(16 / 24, 8), 30, 450]);
    expect(x.row(7).slice(4)).toEqual([30, 450]);
  });

  describe('totals cover every entry of the period', () => {
    const revenue = (list: FinancialEntry[]) => list.reduce((sum, e) => sum + e.amount, 0);
    const screenRows = () => [...screen.getByRole('table').querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
    const adHoc = entry({ serviceId: 'ad-hoc', serviceName: 'New ad-hoc transaction', amount: 100 });

    it('lists ad-hoc entries when the office has no services', async () => {
      const list = [adHoc, entry({ serviceId: 'ad-hoc', serviceName: 'معاملة مستحدثة', amount: 50 })];
      reports({ services: [], entries: list });
      fireEvent.click(screen.getByText(t.tabServices));
      expect(screenRows()).toEqual([[t.feUntitledService, '—', '—', t.timesUnit.replace('{count}', '2'), `150 ${settings.currency}`]]);
      const x = await file();
      expect(x.row(5)).toEqual([t.feUntitledService, null, 2, null, 150]);
      expect([x.cell('C7').value, x.cell('E7').value]).toEqual([2, revenue(list)]);
    });

    it('keeps deleted services apart, even when they share a name with a current one', async () => {
      const list = [
        entry({ amount: 10 }),
        // خدمة محذوفة بنفس اسم الخدمة الحالية، وأخرى تغيّر اسمها قبل حذفها
        entry({ serviceId: 'gone-1', amount: 20 }),
        entry({ serviceId: 'gone-2', serviceName: 'الاسم الأخير', amount: 30, date: today }),
        entry({ serviceId: 'gone-2', serviceName: 'الاسم القديم', amount: 40, date: yesterday }),
        adHoc,
      ];
      reports({ entries: list });
      fireEvent.click(screen.getByText(t.last7Days));
      fireEvent.click(screen.getByText(t.tabServices));
      expect(screenRows()).toHaveLength(4);
      const x = await file();
      const rows = [5, 6, 7, 8].map((n) => x.row(n));
      expect(rows).toContainEqual(['New visa تأشيرة', 'تأشيرات', 1, 200, 10]);
      expect(rows).toContainEqual(['New visa تأشيرة', null, 1, null, 20]);
      expect(rows).toContainEqual(['الاسم الأخير', null, 2, null, 70]);
      expect(rows).toContainEqual([t.feUntitledService, null, 1, null, 100]);
      expect([x.cell('C10').value, x.cell('E10').value]).toEqual([5, revenue(list)]);
    });

    it('lists deleted employees by their saved name', async () => {
      const list = [entry({ amount: 300 }), entry({ employeeId: 'gone', employeeName: 'سالم', amount: 100, paymentMethod: 'card' }), entry({ employeeId: 'gone-2', employeeName: 'أحمد', amount: 100 })];
      reports({ entries: list });
      fireEvent.click(screen.getByText(t.tabEmployees));
      expect(screenRows().map((r) => r[0])).toEqual(['أحمد', 'سالم', 'أحمد']);
      const x = await file();
      expect(x.row(5)).toEqual(['أحمد', 1, 300, 300, 0, 0, 0.6]);
      expect(x.row(6)).toEqual(['سالم', 1, 100, 0, 100, 0, 0.2]);
      expect([x.cell('B9').value, x.cell('C9').value]).toEqual([3, revenue(list)]);
    });

    it('shows the empty message only without entries and without records', () => {
      const { unmount } = reports({ services: [], employees: [], entries: [] });
      fireEvent.click(screen.getByText(t.tabServices));
      expect(screen.getByText(t.reportServicesEmpty)).toBeTruthy();
      fireEvent.click(screen.getByText(t.tabEmployees));
      expect(screen.getByText(t.reportEmployeesEmpty)).toBeTruthy();
      unmount();
      reports({ entries: [] });
      fireEvent.click(screen.getByText(t.tabServices));
      expect(screenRows()).toHaveLength(1);
      expect(screen.queryByText(t.reportServicesEmpty)).toBeNull();
    });
  });
});
