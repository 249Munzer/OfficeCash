import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DayClosingManager } from './DayClosingManager';
import { ToastProvider } from './Toast/ToastProvider';
import { translations } from '../lib/i18n';
import { getTodayDateString } from '../lib/formatters';
import { Employee, FinancialEntry, OfficeSettings, Settlement } from '../types';

const ar = translations.ar;
const today = getTodayDateString();
const settings = { officeName: 'x', currency: 'ر.ق', language: 'ar' } as OfficeSettings;
const emp = (id: string, over: Partial<Employee>): Employee => ({
  id, name: id, username: id, passwordPin: 'x', color: '#000', isActive: true, createdAt: today, ...over,
});
const entry = (id: string, employeeId: string, amount: number): FinancialEntry => ({
  id, date: today, time: '10:00:00', employeeId, employeeName: employeeId, serviceId: 's', serviceName: 'x', amount, paymentMethod: 'cash', createdAt: today,
});

const show = (currency: string, amounts: number[], over: Partial<React.ComponentProps<typeof DayClosingManager>> = {}) => {
  const onSaveDayClosing = vi.fn();
  render(
    <ToastProvider>
      <DayClosingManager
        entries={amounts.map((a, i) => entry(`e${i}`, 'x', a))} expenses={[]} dayClosings={[]} employees={[]} settlements={[]}
        settings={{ ...settings, currency }} onSaveDayClosing={onSaveDayClosing} onAddSettlement={vi.fn()} {...over}
      />
    </ToastProvider>
  );
  return { onSaveDayClosing, count: screen.getByLabelText(ar.physicalCashLabel) as HTMLInputElement };
};

it('reconciles a dinar drawer to the fils and words it in the office currency', () => {
  const { count } = show('د.ك', [4.645, 7.108, 5.922]);
  expect(count.value).toBe('17.675');
  expect(screen.getByText('مطابقة متساوية بالضبط (0.000 د.ك)')).toBeInTheDocument();
  fireEvent.change(count, { target: { value: '16.675' } });
  expect(screen.getByText('عجز نقد قدره: 1.000 د.ك')).toBeInTheDocument();
  fireEvent.change(count, { target: { value: '17.691' } });
  expect(screen.getByText('فائض نقد قدره: +0.016 د.ك')).toBeInTheDocument();
});

it('closes the day and issues its vouchers when an imported voucher has no id', () => {
  const onAddSettlement = vi.fn();
  const nameless = [undefined, null, 7].map((id) => ({ id, employeeId: 'other', type: 'daily_commission', periodEnd: '2020-01-01', amount: 1, status: 'paid' }) as unknown as Settlement);
  const { onSaveDayClosing } = show('ر.ق', [1000], { employees: [emp('x', {})], settlements: nameless, onAddSettlement });
  fireEvent.click(screen.getByRole('button', { name: ar.approveCloseToday }));
  fireEvent.click(screen.getByRole('button', { name: ar.confirmCloseBtn }));
  expect(onSaveDayClosing).toHaveBeenCalledTimes(1);
  expect(onAddSettlement.mock.calls.map(([s]) => [s.id, s.amount])).toEqual([[`set-x-${today}`, 250]]);
});

it('saves a commission equal to the vouchers of that day', () => {
  const voucher: Settlement = {
    id: `set-raised-${today}`, employeeId: 'raised', employeeName: 'raised', type: 'daily_commission', periodStart: today, periodEnd: today,
    grossRevenue: 1000, amount: 250, commissionRate: 0.25, status: 'paid', voucherNo: 'V', createdAt: today, createdBy: 'raised',
  };
  const onSave = vi.fn();
  const onAdd = vi.fn();
  render(
    <ToastProvider>
      <DayClosingManager
        entries={[entry('a', 'raised', 1000), entry('b', 'raised', 400), entry('c', 'stopped', 200)]}
        expenses={[]}
        dayClosings={[]}
        employees={[emp('raised', { contract: { mode: 'percentage', commissionRate: 0.5 } }), emp('stopped', { isActive: false })]}
        settlements={[voucher]}
        settings={settings}
        onSaveDayClosing={onSave}
        onAddSettlement={onAdd}
      />
    </ToastProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: ar.approveCloseToday }));
  fireEvent.click(screen.getByRole('button', { name: ar.confirmCloseBtn }));
  const created = onAdd.mock.calls.map(([s]: [Settlement]) => s.amount);
  expect(created).toEqual([200, 50]);
  expect(onSave.mock.calls[0][0]).toMatchObject({ employeeCommission: 500, netIncome: 1100 });
});
