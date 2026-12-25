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
