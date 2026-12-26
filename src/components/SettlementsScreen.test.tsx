import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SettlementsScreen } from './SettlementsScreen';
import { ToastProvider } from './Toast/ToastProvider';
import { ToastContainer } from './Toast/ToastContainer';
import { translations } from '../lib/i18n';
import { AttendanceRecord, Employee, FinancialEntry, OfficeSettings, Settlement } from '../types';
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
      attendance={[]}
      onUpdateEmployee={() => {}}
      settings={settings}
      onUpdateSettlement={vi.fn()}
      onAddSettlement={vi.fn()}
      {...over}
    />
    <ToastContainer />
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

const lastMonth = (() => {
  const d = new Date();
  d.setDate(0);
  return getDateStringFrom(d);
})();

const settlement = (voucherNo: string, over: Partial<Settlement> = {}): Settlement => ({
  id: voucherNo,
  employeeId: 'emp-1',
  employeeName: 'أحمد',
  type: 'daily_commission',
  periodStart: over.periodEnd ?? today,
  periodEnd: today,
  grossRevenue: 100,
  amount: 25,
  commissionRate: 0.25,
  status: 'pending',
  voucherNo,
  createdAt: `${today}T17:00:00.000Z`,
  createdBy: 'emp-1',
  ...over,
});

describe('SettlementsScreen — history', () => {
  it('defaults to this month and all statuses', () => {
    render(ui({ settlements: [settlement('NOW'), settlement('PAID', { status: 'paid' }), settlement('OLD', { periodEnd: lastMonth, status: 'paid' })] }));
    expect(screen.getByText('NOW')).toBeTruthy();
    expect(screen.getByText('PAID')).toBeTruthy();
    expect(screen.queryByText('OLD')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ar.periodAll }));
    expect(screen.getByText('OLD')).toBeTruthy();
  });

  it('announces unpaid dues outside the period and reveals them', () => {
    render(ui({ settlements: [settlement('OLD', { periodEnd: lastMonth })] }));
    expect(screen.queryByText('OLD')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: ar.showAllUnpaid }));
    expect(screen.getByText('OLD')).toBeTruthy();
    expect(screen.queryByRole('button', { name: ar.showAllUnpaid })).toBeNull();
  });

  it('status filter shows only paid', () => {
    render(ui({ settlements: [settlement('NOW'), settlement('PAID', { status: 'paid' })] }));
    fireEvent.change(screen.getByLabelText(ar.status), { target: { value: 'paid' } });
    expect(screen.queryByText('NOW')).toBeNull();
    expect(screen.getByText('PAID')).toBeTruthy();
  });

  it('employee totals reflect current filter', () => {
    render(
      ui({
        settlements: [
          settlement('A', { amount: 10 }),
          settlement('B', { amount: 5, status: 'confirmed' }),
          settlement('C', { amount: 7, employeeId: 'emp-2', employeeName: 'سارة' }),
        ],
      })
    );
    const totals = screen.getByRole('list', { name: ar.totalsTitle });
    expect(within(totals).getAllByRole('listitem')).toHaveLength(2);
    expect(within(totals).getAllByRole('listitem')[0].textContent).toContain('15');
    fireEvent.change(screen.getByLabelText(ar.employee), { target: { value: 'emp-2' } });
    expect(within(totals).getAllByRole('listitem')).toHaveLength(1);
    expect(totals.textContent).toContain('سارة');
  });

  it('clicking a voucher opens detail with its entries', () => {
    render(
      ui({
        settlements: [settlement('V-1')],
        entries: [entry('a', today), entry('b', today, { serviceName: 'طباعة', amount: 40 }), entry('c', today, { employeeId: 'emp-2', serviceName: 'تصوير' })],
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /V-1/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('V-1')).toBeTruthy();
    expect(within(dialog).getByText('ترجمة')).toBeTruthy();
    expect(within(dialog).getByText('طباعة')).toBeTruthy();
    expect(within(dialog).queryByText('تصوير')).toBeNull();
    expect(within(dialog).getAllByText('—')).toHaveLength(2);
    expect(within(dialog).queryByText(ar.detailSharedDayNote)).toBeNull();
  });

  it('notes when several vouchers share the day', () => {
    render(ui({ settlements: [settlement('V-1'), settlement('V-2')] }));
    fireEvent.click(screen.getByRole('button', { name: /V-1/ }));
    expect(screen.getByText(ar.detailSharedDayNote)).toBeTruthy();
  });

  it('pay from detail marks paid', async () => {
    const onUpdate = vi.fn();
    render(ui({ settlements: [settlement('V-1')], onUpdateSettlement: onUpdate }));
    fireEvent.click(screen.getByRole('button', { name: /V-1/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ar.confirmDisbursementBtn }));
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: ar.markPaidBtn }));
    expect(onUpdate.mock.calls[0][0]).toMatchObject({ id: 'V-1', status: 'paid', adminConfirmedAt: expect.any(String) });
  });

  it('announces a payout only once the database accepted it', async () => {
    const done = ar.disbursementConfirmedToast.replace('{voucher}', 'V-1');
    const pay = async (saved: boolean) => {
      const { unmount } = render(ui({ settlements: [settlement('V-1')], onUpdateSettlement: vi.fn().mockResolvedValue(saved) }));
      fireEvent.click(screen.getByRole('button', { name: ar.confirmDisbursementBtn }));
      fireEvent.click(await screen.findByRole('button', { name: ar.markPaidBtn }));
      await act(async () => {});
      const announced = screen.queryByText(done) !== null;
      unmount();
      return announced;
    };
    expect(await pay(false)).toBe(false);
    expect(await pay(true)).toBe(true);
  });

  it('paid voucher offers no payout', () => {
    render(ui({ settlements: [settlement('V-1', { status: 'paid' })] }));
    fireEvent.click(screen.getByRole('button', { name: /V-1/ }));
    expect(screen.queryByRole('button', { name: ar.confirmDisbursementBtn })).toBeNull();
  });
});

describe('SettlementsScreen salaries', () => {
  const salaried = (over: Partial<Employee['contract']> = {}): Employee => ({
    ...employee('emp-1', 'خالد'),
    contract: { mode: 'salary', salaryAmount: 100, salaryCycle: 'daily', salaryFrom: daysAgo(3), ...over },
  });
  const present = (n: number): AttendanceRecord => ({
    id: `a${n}`, employeeId: 'emp-1', date: daysAgo(n), clockIn: '08:00:00', clockOut: '16:00:00', breaks: [], status: 'done', createdAt: 'x',
  });

  it('approves a salary with the amount the admin adjusted', () => {
    const onAdd = vi.fn();
    render(ui({ employees: [salaried()], attendance: [present(1), present(2)], onAddSettlement: onAdd }));
    const card = screen.getByRole('region', { name: ar.salaryDuesTitle });
    expect(within(card).getByTestId('salary-total').textContent).toContain('200');
    fireEvent.click(within(card).getByRole('button', { name: ar.approveUnsettled }));
    const field = screen.getByLabelText(ar.salaryApprovedAmount);
    expect(field).toHaveValue(200);
    fireEvent.change(field, { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: ar.approveUnsettledConfirmBtn }));
    expect(onAdd.mock.calls[0][0]).toMatchObject({ type: 'daily_salary', amount: 150, grossRevenue: 200, status: 'pending' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open with an error for a zero amount', () => {
    const onAdd = vi.fn();
    render(ui({ employees: [salaried()], attendance: [present(1)], onAddSettlement: onAdd }));
    fireEvent.click(screen.getByRole('button', { name: ar.approveUnsettled }));
    fireEvent.change(screen.getByLabelText(ar.salaryApprovedAmount), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: ar.approveUnsettledConfirmBtn }));
    expect(screen.getByRole('alert')).toHaveTextContent(ar.salaryApproveFailed);
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('asks for a start date for salaries saved by an older version', () => {
    const onUpdateEmployee = vi.fn();
    render(ui({ employees: [salaried({ salaryFrom: undefined })], onUpdateEmployee }));
    fireEvent.change(screen.getByLabelText(new RegExp(ar.salaryFromLabel)), { target: { value: '2026-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: ar.save }));
    expect(onUpdateEmployee.mock.calls[0][0].contract).toMatchObject({ salaryAmount: 100, salaryFrom: '2026-01-01' });
  });

  it('salary voucher detail shows attendance instead of transactions', () => {
    render(
      ui({
        settlements: [settlement('V-9', { type: 'daily_salary', periodStart: daysAgo(2), periodEnd: today })],
        attendance: [present(1)],
        entries: [entry('a', today)],
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /V-9/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('8س 0د')).toBeTruthy();
    expect(within(dialog).queryByText('ترجمة')).toBeNull();
    expect(within(dialog).queryByText(ar.detailRate)).toBeNull();
  });
});
