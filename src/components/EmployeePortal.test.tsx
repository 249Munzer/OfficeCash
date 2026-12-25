import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EmployeePortal } from './EmployeePortal';
import { ToastProvider } from './Toast/ToastProvider';
import { ToastContainer } from './Toast/ToastContainer';
import { translations } from '../lib/i18n';
import {
  Employee,
  Service,
  FinancialEntry,
  OfficeSettings,
  AttendanceRecord,
  Settlement,
  PaymentMethod,
} from '../types';
import { getPaymentMethodLabel, getTodayDateString } from '../lib/formatters';

const ar = translations.ar;
const en = translations.en;
const today = getTodayDateString();

const settings: OfficeSettings = {
  officeName: 'مكتب الاختبار',
  licenseNumber: '12345678',
  phone: '0500000000',
  address: 'الرياض',
  currency: 'ر.س',
  autoLockClosedDays: true,
  soundEffects: false,
  language: 'ar',
  theme: 'light',
};

const ahmed: Employee = {
  id: 'emp-1',
  name: 'أحمد',
  username: 'ahmed',
  passwordPin: '1111',
  color: '#2563eb',
  isActive: true,
  createdAt: '2026-01-01',
};

const sara: Employee = {
  id: 'emp-2',
  name: 'سارة',
  username: 'sara',
  passwordPin: '2222',
  color: '#db2777',
  isActive: true,
  createdAt: '2026-01-01',
};

const service: Service = {
  id: 'svc-1',
  name: 'حلاقة',
  defaultPrice: 100,
  category: 'خدمات',
  isActive: true,
  createdAt: '2026-01-01',
};

const entry = (
  id: string,
  empId: string,
  empName: string,
  amount: number,
  method: PaymentMethod,
  serviceName: string
): FinancialEntry => ({
  id,
  date: today,
  time: '10:00:00',
  employeeId: empId,
  employeeName: empName,
  serviceId: 'svc-1',
  serviceName,
  amount,
  paymentMethod: method,
  statement: '',
  createdAt: new Date().toISOString(),
});

// today's entries: أحمد (100 كاش + 50 شبكة) and سارة (200 كاش)
const entries: FinancialEntry[] = [
  entry('e1', 'emp-1', 'أحمد', 100, 'cash', 'حلاقة'),
  entry('e2', 'emp-1', 'أحمد', 50, 'card', 'تنظيف'),
  entry('e3', 'emp-2', 'سارة', 200, 'cash', 'خدمة سارة'),
];

const noProps = {
  services: [service],
  attendance: [] as AttendanceRecord[],
  settlements: [] as Settlement[],
  isTodayClosed: false,
  currentRole: 'employee' as const,
  onSelectEmployee: vi.fn(),
  onVerifyEmployeePin: vi.fn(),
  onAddEntry: vi.fn(),
  onAddAttendance: vi.fn(),
  onUpdateAttendance: vi.fn(),
  onAddSettlement: vi.fn(),
  onUpdateSettlement: vi.fn(),
  onChangePin: vi.fn(),
  onUpdatePrefs: vi.fn(),
  onSwitchToAdmin: vi.fn(),
  onLogout: vi.fn(),
};

const cardAmount = (label: string): number => {
  const labelEl = screen.getByText(label, { selector: '[data-ledger-row] *' });
  const valueEl = labelEl.closest('[data-ledger-row]')!.querySelector('[data-amount]') as HTMLElement;
  const txt = valueEl.textContent || '';
  // تحويل الأرقام العربية-الهندية (١٥٠) إلى غربية (150) لمقارنة المبالغ
  const western = txt.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const m = western.match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
};

function renderPortal(activeEmployee: Employee | null, employeeList: Employee[]) {
  render(
    <ToastProvider>
      <EmployeePortal
        activeEmployee={activeEmployee}
        employees={employeeList}
        entries={entries}
        settings={settings}
        {...noProps}
      />
      <ToastContainer />
    </ToastProvider>
  );
}

describe('EmployeePortal personal totals', () => {
  it('totals ONLY the active employee entries in all three cards', () => {
    renderPortal(ahmed, [ahmed, sara]);

    // أحمد: 100 كاش + 50 شبكة = 150 مبيعات اليوم
    expect(cardAmount(ar.mySalesToday)).toBe(150);
    expect(cardAmount(ar.cashWithMe)).toBe(100);
    expect(cardAmount(getPaymentMethodLabel('card'))).toBe(50);

    // سجل معاملاتي يعرض معاملات أحمد فقط ولا يعرض معاملة سارة
    expect(screen.getByText('تنظيف')).toBeInTheDocument();
    expect(screen.queryByText('خدمة سارة')).not.toBeInTheDocument();
  });

  it('switches totals when another employee opens the screen', () => {
    renderPortal(sara, [ahmed, sara]);

    // سارة: 200 كاش فقط
    expect(cardAmount(ar.mySalesToday)).toBe(200);
    expect(cardAmount(ar.cashWithMe)).toBe(200);
    expect(cardAmount(getPaymentMethodLabel('card'))).toBe(0);

    expect(screen.getByText('خدمة سارة')).toBeInTheDocument();
    expect(screen.queryByText('تنظيف')).not.toBeInTheDocument();
  });

  it('shows zero totals when no employee is active', () => {
    renderPortal(null, [ahmed, sara]);

    expect(cardAmount(ar.mySalesToday)).toBe(0);
    expect(cardAmount(ar.cashWithMe)).toBe(0);
    expect(cardAmount(getPaymentMethodLabel('card'))).toBe(0);
  });
});

describe('EmployeePortal ad-hoc entry (no service chosen)', () => {
  it('records "معاملة مستحدثة" when the employee types an amount without picking a service', async () => {
    const onAddEntry = vi.fn();
    render(
      <ToastProvider>
        <EmployeePortal
          activeEmployee={ahmed}
          employees={[ahmed]}
          entries={[]}
          settings={settings}
          {...noProps}
          services={[]}
          onAddEntry={onAddEntry}
        />
        <ToastContainer />
      </ToastProvider>
    );
    expect(screen.getByText(ar.noServicesYet)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '50' } });
    fireEvent.change(screen.getByPlaceholderText(ar.portalStatementPlaceholder), { target: { value: 'نسختين CV' } });
    fireEvent.submit(screen.getByPlaceholderText('0.00').closest('form')!);
    expect(onAddEntry).toHaveBeenCalledTimes(1);
    expect(onAddEntry.mock.calls[0][0]).toMatchObject({
      serviceId: 'ad-hoc',
      serviceName: ar.feUntitledService,
      amount: 50,
      statement: 'نسختين CV',
      employeeId: 'emp-1',
    });
  });
});

const portal = (over: Partial<React.ComponentProps<typeof EmployeePortal>> = {}) =>
  render(
    <ToastProvider>
      <EmployeePortal activeEmployee={ahmed} employees={[ahmed, sara]} entries={entries} settings={settings} {...noProps} {...over} />
      <ToastContainer />
    </ToastProvider>
  );
const openTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

const due = (id: string, over: Partial<Settlement> = {}): Settlement => ({
  id, employeeId: 'emp-1', employeeName: 'أحمد', type: 'daily_commission', periodStart: today, periodEnd: today,
  grossRevenue: 100, amount: 25, commissionRate: 0.25, status: 'pending', voucherNo: id, createdAt: `${today}T10:00:00.000Z`, createdBy: 'admin', ...over,
});

describe('EmployeePortal workday', () => {
  it('lets a salary-only employee clock in', () => {
    portal({ activeEmployee: { ...ahmed, contract: { mode: 'salary', salaryAmount: 3000 } } });
    expect(screen.getByRole('button', { name: ar.clockInBtn })).toBeEnabled();
  });

  it('still allows clocking out after the office closed the day', () => {
    portal({ isTodayClosed: true, attendance: [{ id: 'r', employeeId: 'emp-1', date: today, clockIn: '08:00:00', breaks: [], status: 'working', createdAt: 'x' }] });
    expect(screen.getByRole('button', { name: ar.finishDayBtn })).toBeEnabled();
  });
});

describe('EmployeePortal records', () => {
  it('shows own older entries and never another employee’s', () => {
    portal({ entries: [...entries, { ...entry('old', 'emp-1', 'أحمد', 70, 'cash', 'معاملة قديمة'), date: '2020-01-05' }] });
    openTab(ar.tabRecords);
    expect(screen.queryByText('معاملة قديمة')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(ar.detailPeriod), { target: { value: 'all' } });
    expect(screen.getByText('معاملة قديمة')).toBeInTheDocument();
    expect(screen.queryByText('خدمة سارة')).not.toBeInTheDocument();
    expect(screen.getByTestId('records-total').textContent).toContain('220');
  });

  it('confirms a due that was postponed earlier', () => {
    const onUpdateSettlement = vi.fn();
    portal({ settlements: [due('V-1'), due('V-2', { employeeId: 'emp-2' }), due('V-3', { status: 'paid' })], onUpdateSettlement });
    fireEvent.click(screen.getByRole('button', { name: ar.duesReview }));
    expect(screen.queryByText('V-2')).not.toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: ar.confirmReceiptShort });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: ar.confirmReceiptBtn }));
    expect(onUpdateSettlement.mock.calls[0][0]).toMatchObject({ id: 'V-1', status: 'confirmed', amount: 25 });
  });

  it('closes the receipt dialog with Escape without confirming', () => {
    const onUpdateSettlement = vi.fn();
    portal({ settlements: [due('V-1')], onUpdateSettlement });
    openTab(ar.tabRecords);
    fireEvent.click(screen.getByRole('button', { name: ar.recordsDues }));
    fireEvent.click(screen.getByRole('button', { name: ar.confirmReceiptShort }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onUpdateSettlement).not.toHaveBeenCalled();
  });

  it('always shows unpaid dues, even from before the selected period', () => {
    const old = { periodStart: '2020-01-01', periodEnd: '2020-01-31', type: 'monthly' as const };
    portal({ settlements: [due('V-OLD', old), due('V-OLDPAID', { ...old, status: 'paid' })] });
    fireEvent.click(screen.getByRole('button', { name: ar.duesReview }));
    expect(screen.getByText('V-OLD')).toBeInTheDocument();
    expect(screen.queryByText('V-OLDPAID')).not.toBeInTheDocument();
  });

  it('marks a past day without a clock-out', () => {
    portal({ attendance: [{ id: 'r', employeeId: 'emp-1', date: '2020-01-05', clockIn: '08:00:00', breaks: [], status: 'working', createdAt: 'x' }] });
    openTab(ar.tabRecords);
    fireEvent.click(screen.getByRole('button', { name: ar.recordsAttendance }));
    fireEvent.change(screen.getByLabelText(ar.detailPeriod), { target: { value: 'all' } });
    expect(screen.getByText(new RegExp(ar.clockOutMissing))).toBeInTheDocument();
  });

  it('keeps a half-typed entry when moving between tabs', () => {
    portal();
    fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: '75' } });
    openTab(ar.tabRecords);
    openTab(ar.tabToday);
    expect(screen.getByPlaceholderText('0.00')).toHaveValue(75);
  });
});

describe('EmployeePortal tabs keyboard', () => {
  it.each([
    ['ar', 'ArrowLeft', ar.tabToday, ar.tabRecords],
    ['en', 'ArrowRight', en.tabToday, en.tabRecords],
  ] as const)('in %s, %s moves to the next tab', (language, key, first, second) => {
    portal({ settings: { ...settings, language } });
    fireEvent.keyDown(screen.getByRole('tab', { name: first }), { key });
    expect(screen.getByRole('tab', { name: second })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('EmployeePortal account', () => {
  const fill = (current: string, next: string, repeat: string) => {
    fireEvent.change(screen.getByLabelText(ar.pinCurrent), { target: { value: current } });
    fireEvent.change(screen.getByLabelText(ar.pinNew), { target: { value: next } });
    fireEvent.change(screen.getByLabelText(ar.pinRepeat), { target: { value: repeat } });
    fireEvent.click(screen.getByRole('button', { name: ar.changePinBtn }));
  };

  it('blocks a mismatched or weak PIN before calling the backend', () => {
    const onChangePin = vi.fn();
    portal({ onChangePin });
    openTab(ar.tabAccount);
    fill('7391', '6284', '6285');
    expect(screen.getByRole('alert')).toHaveTextContent(ar.pinMismatch);
    fill('7391', '1111', '1111');
    expect(screen.getByRole('alert')).toHaveTextContent(ar.valErrWeakPin);
    expect(onChangePin).not.toHaveBeenCalled();
  });

  it('reports a wrong current PIN, then clears the fields on success', async () => {
    const onChangePin = vi.fn().mockResolvedValueOnce({ ok: false, error: 'wrong-pin' }).mockResolvedValueOnce({ ok: true });
    portal({ onChangePin });
    openTab(ar.tabAccount);
    fill('0001', '6284', '6284');
    expect(await screen.findByRole('alert')).toHaveTextContent(ar.pinCurrentWrong);
    fill('7391', '6284', '6284');
    await waitFor(() => expect(screen.getByLabelText(ar.pinNew)).toHaveValue(''));
    expect(onChangePin).toHaveBeenLastCalledWith('7391', '6284');
  });

  it('saves the display choice, and hides account controls from an admin', () => {
    const onUpdatePrefs = vi.fn();
    const { unmount } = portal({ onUpdatePrefs });
    openTab(ar.tabAccount);
    fireEvent.click(screen.getByRole('button', { name: 'English' }));
    expect(onUpdatePrefs).toHaveBeenCalledWith({ language: 'en' });
    unmount();
    portal({ currentRole: 'admin' });
    openTab(ar.tabAccount);
    expect(screen.queryByLabelText(ar.pinCurrent)).not.toBeInTheDocument();
    expect(screen.getByText(ar.accountAdminNote)).toBeInTheDocument();
  });
});
