import type React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PrintableReport } from './PrintableReport';
import { translations } from '../lib/i18n';
import type { DayClosing, Employee, Expense, FinancialEntry, OfficeSettings } from '../types';

const t = translations.ar;
const settings = { officeName: 'مكتب الأمل', currency: 'ر.ق', language: 'ar', theme: 'light' } as OfficeSettings;
const onClose = vi.fn();
const reportPdf = vi.fn();
const saveReportPdf = vi.fn();
const offEscape = vi.fn();

const show = (over: Partial<React.ComponentProps<typeof PrintableReport>> = {}) =>
  render(<PrintableReport settings={settings} title="تقرير" entries={[]} employees={[]} settlements={[]} onClosePrint={onClose} {...over} />);
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('PrintableReport preview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    Object.assign(window, { electronAPI: { reportPdf, saveReportPdf, onReportEscape: () => offEscape } });
    Object.assign(document, { fonts: [] });
    URL.createObjectURL = vi.fn(() => 'blob:report');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete window.electronAPI;
  });

  it('shows progress, then the generated PDF, and frees it on close', async () => {
    let finish!: (bytes: Uint8Array) => void;
    reportPdf.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { unmount } = show();
    expect(screen.getByText(t.previewPreparing)).toBeTruthy();
    expect(button(t.print).disabled).toBe(true);
    expect(button(t.savePdfBtn).disabled).toBe(true);
    await waitFor(() => expect(reportPdf).toHaveBeenCalled());
    finish(new Uint8Array([1]));
    expect((await screen.findByTitle('تقرير')).getAttribute('src')).toMatch(/^blob:report#/);
    expect(button(t.print).disabled).toBe(false);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:report');
    expect(offEscape).toHaveBeenCalled();
  });

  it('keeps a spaced phone number in left-to-right order', () => {
    reportPdf.mockReturnValue(new Promise(() => {}));
    show({ settings: { ...settings, phone: '+974 3312 3456' } });
    expect(screen.getByText('+974 3312 3456').getAttribute('dir')).toBe('ltr');
  });

  it('explains a failed preview, keeps printing available, and retries', async () => {
    reportPdf.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce(new Uint8Array([1]));
    show();
    expect((await screen.findByRole('alert')).textContent).toContain(t.previewFailed);
    expect(button(t.print).disabled).toBe(false);
    fireEvent.click(button(t.previewRetry));
    expect(await screen.findByTitle('تقرير')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reports a failed save', async () => {
    reportPdf.mockResolvedValue(new Uint8Array([1]));
    saveReportPdf.mockRejectedValue(new Error('EBUSY'));
    show();
    await screen.findByTitle('تقرير');
    fireEvent.click(button(t.savePdfBtn));
    expect(await screen.findByText(t.savePdfFailed)).toBeTruthy();
  });

  it('stays open while the PDF is being saved, then closes again whatever the result', async () => {
    let viewerEscape!: () => void;
    window.electronAPI!.onReportEscape = (callback) => ((viewerEscape = callback), offEscape);
    reportPdf.mockResolvedValue(new Uint8Array([1]));
    show();
    await screen.findByTitle('تقرير');
    const tryToClose = () => {
      fireEvent.click(button(t.close));
      fireEvent.keyDown(window, { key: 'Escape' });
      viewerEscape();
    };
    for (const [finish, message] of [
      ['saved', t.savePdfDone],
      ['cancelled', t.printPreviewHint],
      ['failed', t.savePdfFailed],
    ]) {
      onClose.mockClear();
      let settle!: () => void;
      saveReportPdf.mockReturnValueOnce(new Promise((resolve, reject) => (settle = () => (finish === 'failed' ? reject(new Error('EBUSY')) : resolve(finish === 'saved')))));
      fireEvent.click(button(t.savePdfBtn));
      expect(screen.getByText(t.savePdfSaving)).toBeTruthy();
      expect(button(t.close).disabled).toBe(true);
      tryToClose();
      expect(onClose).not.toHaveBeenCalled();
      // المتصفح يسحب التركيز من الزر حين يُعطَّل
      (document.activeElement as HTMLElement).blur();
      settle();
      await screen.findByText(message);
      await waitFor(() => expect(document.activeElement).toBe(button(t.savePdfBtn)));
      tryToClose();
      expect(onClose).toHaveBeenCalledTimes(3);
    }
  });

  it('starts on the close button and closes with Escape', () => {
    reportPdf.mockReturnValue(new Promise(() => {}));
    show();
    expect(document.activeElement).toBe(button(t.close));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the sheet itself in a browser, without PDF saving', () => {
    delete window.electronAPI;
    show();
    expect(screen.queryByRole('button', { name: t.savePdfBtn })).toBeNull();
    expect(screen.queryByText(t.previewPreparing)).toBeNull();
    expect(document.querySelector('.print-paper')!.classList.contains('print-only')).toBe(false);
  });
});

describe('PrintableReport sheet', () => {
  const entry = (date: string, time: string, amount: number, over: Partial<FinancialEntry> = {}) =>
    ({ id: `${date}${time}${amount}`, date, time, employeeId: 'e1', employeeName: 'أحمد', serviceId: 's', serviceName: 'خدمة', statement: String(amount), amount, paymentMethod: 'cash', createdAt: date, ...over }) as FinancialEntry;
  const expense = (date: string, time: string, amount: number) => ({ id: `${date}${time}`, date, time, category: 'ضيافة', statement: `m${amount}`, amount, createdAt: date }) as Expense;
  const day = { start: '2026-12-25', end: '2026-12-25' };
  const paper = () => document.querySelector('.print-paper')!;
  const rows = (table: number) => [...paper().querySelectorAll('table')[table].querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));

  it('names the first and last date, and orders both tables from the oldest', () => {
    show({
      period: { start: '2026-12-20', end: '2026-12-26' },
      entries: [entry('2026-12-20', '18:00', 3), entry('2026-12-25', '15:00', 2), entry('2026-12-25', '09:00', 1)],
      expenses: [expense('2026-12-25', '08:00', 20), expense('2026-12-21', '10:00', 10)],
    });
    expect(paper().textContent).toContain('20 ديسمبر 2026 – 26 ديسمبر 2026');
    expect(rows(0).map((r) => [r[1], r[2], r[5]])).toEqual([['2026-12-20', '18:00', '3'], ['2026-12-25', '09:00', '1'], ['2026-12-25', '15:00', '2']]);
    expect(rows(1).map((r) => r[0])).toEqual(['2026-12-21', '2026-12-25']);
  });

  it('takes the dates from the rows when the period is open', () => {
    const { unmount } = show({ entries: [entry('2026-12-03', '09:00', 1)], expenses: [expense('2026-12-01', '09:00', 1)] });
    expect(paper().textContent).toContain('1 ديسمبر 2026 – 3 ديسمبر 2026');
    unmount();
    show();
    expect(paper().textContent).toContain(t.filterAllHistory);
  });

  it('states an incomplete period as it was chosen', () => {
    for (const [start, end, text] of [
      ['2026-12-01', '', 'من 1 ديسمبر 2026'],
      ['', '2026-12-26', 'حتى 26 ديسمبر 2026'],
      ['', '', 'غير محددة'],
    ]) {
      const { unmount } = show({ period: { start, end }, entries: end ? [entry('2026-12-03', '09:00', 1)] : [] });
      expect(paper().textContent).toContain(`${t.periodLabel}: ${text}`);
      expect(paper().textContent).not.toContain(t.filterAllHistory);
      unmount();
    }
  });

  it('names the active filters, and leaves out what belongs to the whole office', () => {
    const employees = [{ id: 'e1', name: 'أحمد', isActive: true, createdAt: '2026-01-01', commissionRate: 0.1 } as unknown as Employee];
    const full = { period: day, entries: [entry('2026-12-25', '09:00', 50)], expenses: [expense('2026-12-25', '10:00', 20)], employees };
    const { unmount } = show(full);
    expect(paper().textContent).toContain(t.netPeriod);
    expect(paper().querySelectorAll('table')).toHaveLength(2);
    unmount();
    show({ ...full, filters: [{ label: t.employee, value: 'أحمد' }, { label: t.paymentMethod, value: 'نقد' }] });
    const text = paper().textContent!;
    expect(text).toContain(`${t.employee}: أحمد`);
    expect(text).toContain(`${t.paymentMethod}: نقد`);
    expect(text).toContain(t.cashCollections);
    expect(text).toContain(t.cardAndTransfer);
    expect(text).not.toContain(t.netPeriod);
    expect(text).not.toContain(t.employeeCommission);
    expect(paper().querySelectorAll('table')).toHaveLength(1);
  });

  it('prints three decimals for a dinar office', () => {
    show({ settings: { ...settings, currency: 'KWD' }, period: day, entries: [1.234, 2.345, 0.005, 10.125].map((n) => entry('2026-12-25', '09:00', n)) });
    expect(rows(0).map((r) => r[5])).toEqual(['1.234 KWD', '2.345 KWD', '0.005 KWD', '10.125 KWD']);
    // الإيراد والنقد والصافي وصف الإجمالي
    expect(paper().textContent!.split('13.709 KWD')).toHaveLength(5);
  });

  describe('line under the total', () => {
    const entries = [entry('2026-12-25', '09:00', 50)];
    const closing = { id: 'c', date: '2026-12-25', totalRevenue: 50, totalCash: 50, totalExpenses: 0, physicalCashDrawer: 50, cashDifference: 0 } as DayClosing;
    const line = (over: Partial<React.ComponentProps<typeof PrintableReport>>) => {
      const { unmount } = show({ period: day, entries, dayClosings: [closing], ...over });
      const total = paper().querySelector('tfoot')!;
      const result = [total.querySelector('[data-rule]')!.getAttribute('data-rule'), total.querySelector('td:last-child')!.textContent];
      unmount();
      return result;
    };

    it('is double for a closed day whose drawer matched', () => {
      expect(line({})).toEqual(['matched', t.drawerMatched]);
    });
    it('is single for an open day, a longer period, a filtered log, or a day changed after closing', () => {
      expect(line({ dayClosings: [] })).toEqual(['open', '']);
      expect(line({ period: { start: '2026-12-24', end: '2026-12-25' } })).toEqual(['open', '']);
      expect(line({ filters: [{ label: 'x', value: 'y' }] })).toEqual(['open', '']);
      expect(line({ dayClosings: [{ ...closing, totalRevenue: 40, totalCash: 40 }] })).toEqual(['open', '']);
      expect(line({ dayClosings: [{ ...closing, cashDifference: undefined }] })).toEqual(['open', '']);
    });
    it('shows the difference and its kind', () => {
      expect(line({ dayClosings: [{ ...closing, physicalCashDrawer: 45, cashDifference: -5 }] })).toEqual(['difference', `${t.drawerDeficit} 5 ر.ق`]);
      expect(line({ dayClosings: [{ ...closing, physicalCashDrawer: 52.5, cashDifference: 2.5 }] })).toEqual(['difference', `${t.drawerSurplus} 2.5 ر.ق`]);
    });
  });
});
