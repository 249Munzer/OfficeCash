import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettlementsScreen } from './SettlementsScreen';
import { ToastProvider } from './Toast/ToastProvider';
import { translations } from '../lib/i18n';
import { Employee, FinancialEntry, OfficeSettings, Settlement } from '../types';
import { getDateStringFrom, getTodayDateString } from '../lib/formatters';

const ar = translations.ar;
const today = getTodayDateString();
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return getDateStringFrom(d);
};

const settings: OfficeSettings = {
  officeName: 'مكتب الاختبار',
  licenseNumber: '1',
  phone: '1',
  address: 'x',
  currency: 'ر.ق',
  autoLockClosedDays: true,
  soundEffects: false,
  language: 'ar',
};

const employee = (id: string, name: string): Employee => ({
  id,
  name,
  username: id,
  passwordPin: 'x',
  color: '#2563eb',
  isActive: true,
  createdAt: '2026-01-01',
});
const employees = [employee('emp-1', 'أحمد'), employee('emp-2', 'سارة')];

const entry = (id: string, date: string, over: Partial<FinancialEntry> = {}): FinancialEntry => ({
  id,
  date,
  time: '10:00:00',
  employeeId: 'emp-1',
  employeeName: 'أحمد',
  serviceId: 's',
  serviceName: 'ترجمة',
  amount: 100,
  paymentMethod: 'cash',
  createdAt: `${date}T10:00:00.000Z`,
  ...over,
});

type Props = React.ComponentProps<typeof SettlementsScreen>;
const ui = (over: Partial<Props> = {}) => (
  <ToastProvider>
    <SettlementsScreen
      settlements={[]}
      entries={[]}
      employees={employees}
      settings={settings}
      onUpdateSettlement={vi.fn()}
      onAddSettlement={vi.fn()}
      {...over}
    />
  </ToastProvider>
);

describe('SettlementsScreen — unsettled days', () => {
  it('shows backlog card listing unsettled days', () => {
    render(ui({ entries: [entry('a', daysAgo(2))] }));
    const card = screen.getByRole('region', { name: ar.unsettledDaysTitle });
    expect(within(card).getByText('أحمد')).toBeTruthy();
  });

  it('approve all adds one settlement per day and hides the card', async () => {
    const entries = [entry('a', daysAgo(2)), entry('b', daysAgo(3))];
    const onAdd = vi.fn();
    const { rerender } = render(ui({ entries, onAddSettlement: onAdd }));
    fireEvent.click(screen.getByRole('button', { name: ar.approveAllUnsettled }));
    expect(onAdd).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: ar.approveUnsettledConfirmBtn }));
    expect(onAdd).toHaveBeenCalledTimes(2);

    const added = onAdd.mock.calls.map((c) => c[0] as Settlement);
    rerender(ui({ entries, settlements: added, onAddSettlement: onAdd }));
    await waitFor(() => expect(screen.queryByRole('region', { name: ar.unsettledDaysTitle })).toBeNull());
  });

  it('approve single day adds one settlement', () => {
    const onAdd = vi.fn();
    render(ui({ entries: [entry('a', daysAgo(2)), entry('b', daysAgo(3))], onAddSettlement: onAdd }));
    fireEvent.click(screen.getAllByRole('button', { name: ar.approveUnsettled })[0]);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ periodEnd: daysAgo(3), amount: 25, status: 'pending' });
  });

  it('no card when nothing is unsettled', () => {
    render(ui({ entries: [entry('a', today)] }));
    expect(screen.queryByRole('region', { name: ar.unsettledDaysTitle })).toBeNull();
  });
});
