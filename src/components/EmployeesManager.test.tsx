import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EmployeesManager } from './EmployeesManager';
import { ToastProvider } from './Toast/ToastProvider';
import { translations } from '../lib/i18n';
import { Employee, EmployeeContract, FinancialEntry, OfficeSettings } from '../types';
import { getDateStringFrom, getTodayDateString } from '../lib/formatters';

const ar = translations.ar;
const today = getTodayDateString();
const settings = { officeName: 'x', currency: 'ر.ق', language: 'ar' } as OfficeSettings;

const setup = (contract: EmployeeContract, entries: FinancialEntry[] = []) => {
  const employee: Employee = {
    id: 'emp-1', name: 'أحمد علي', username: 'ahmed', passwordPin: 'x', color: '#2563eb', isActive: true, createdAt: '2026-01-01', contract,
  };
  const onUpdate = vi.fn();
  render(
    <ToastProvider>
      <EmployeesManager
        employees={[employee]}
        entries={entries}
        settlements={[]}
        attendance={[]}
        settings={settings}
        onAddEmployee={vi.fn()}
        onUpdateEmployee={onUpdate}
        onDeleteEmployee={vi.fn()}
      />
    </ToastProvider>
  );
  return onUpdate;
};
const owed = (date: string): FinancialEntry => ({
  id: date, date, time: '10:00:00', employeeId: 'emp-1', employeeName: 'أحمد علي', serviceId: 's', serviceName: 'x',
  amount: 100, paymentMethod: 'cash', createdAt: date,
});
const switchMode = (label: string) => {
  fireEvent.click(screen.getByTitle(ar.edit));
  fireEvent.click(screen.getByRole('button', { name: label }));
};
const save = () => fireEvent.click(screen.getByRole('button', { name: ar.save }));

describe('EmployeesManager — compensation change', () => {
  it('stamps the commission start when a salaried employee moves to a percentage', () => {
    const onUpdate = setup({ mode: 'salary', salaryAmount: 3000, salaryCycle: 'monthly' }, [owed('2026-01-10')]);
    switchMode(ar.compModePercentage);
    save();
    expect(onUpdate.mock.calls[0][0].contract).toMatchObject({ mode: 'percentage', commissionFrom: today });
  });

  it.each([['a past day', '2026-01-10'], ['today', today]])('blocks moving to salary while %s is unsettled', (_n, date) => {
    const onUpdate = setup({ mode: 'percentage', commissionRate: 0.25 }, [owed(date)]);
    switchMode(ar.compModeSalary);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '3000' } });
    save();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('allows moving to salary when nothing is owed', () => {
    const onUpdate = setup({ mode: 'percentage', commissionRate: 0.25 });
    switchMode(ar.compModeSalary);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '3000' } });
    save();
    expect(onUpdate.mock.calls[0][0].contract.mode).toBe('salary');
  });

  it('delete confirmation states the unsettled dues', () => {
    setup({ mode: 'percentage', commissionRate: 0.25 }, [owed('2026-01-10')]);
    fireEvent.click(screen.getByTitle(ar.delete));
    expect(screen.getByText(/مستحقات غير مُصفّاة.*25/)).toBeTruthy();
  });
});

describe('EmployeesManager — salary', () => {
  const yesterdayOf = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    return getDateStringFrom(d);
  };

  it('starts a new salary today by default', () => {
    const onUpdate = setup({ mode: 'percentage', commissionRate: 0.25 });
    switchMode(ar.compModeSalary);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '3000' } });
    save();
    expect(onUpdate.mock.calls[0][0].contract).toMatchObject({ mode: 'salary', salaryFrom: today });
  });

  it('blocks leaving a salary that is still unpaid, and keeps the start date on other edits', () => {
    const contract: EmployeeContract = { mode: 'salary', salaryAmount: 3000, salaryCycle: 'monthly', salaryFrom: yesterdayOf(5) };
    const onUpdate = setup(contract);
    switchMode(ar.compModePercentage);
    save();
    expect(onUpdate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ar.compModeSalary }));
    save();
    expect(onUpdate.mock.calls[0][0].contract).toMatchObject(contract);
  });

  const changeStart = (value: string) => {
    fireEvent.click(screen.getByTitle(ar.edit));
    fireEvent.change(screen.getByLabelText(new RegExp(ar.salaryFromLabel)), { target: { value } });
    save();
  };
  const daily: EmployeeContract = { mode: 'salary', salaryAmount: 3000, salaryCycle: 'monthly', salaryFrom: yesterdayOf(5) };

  it('asks before a later start date drops unpaid salary, and cancelling keeps it', () => {
    const onUpdate = setup(daily);
    changeStart(today);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(screen.getByText(ar.salaryStartDropTitle)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: ar.cancel }).pop()!);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('saves the later start date once confirmed', () => {
    const onUpdate = setup(daily);
    changeStart(today);
    fireEvent.click(screen.getByRole('button', { name: ar.salaryStartDropConfirm }));
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate.mock.calls[0][0].contract.salaryFrom).toBe(today);
  });

  it('saves an earlier start date without asking', () => {
    const onUpdate = setup(daily);
    changeStart(yesterdayOf(9));
    expect(onUpdate.mock.calls[0][0].contract.salaryFrom).toBe(yesterdayOf(9));
  });

  it('records the last salary day when an employee is disabled', () => {
    const onUpdate = setup({ mode: 'salary', salaryAmount: 3000, salaryCycle: 'monthly', salaryFrom: yesterdayOf(5) });
    fireEvent.click(screen.getByRole('button', { name: ar.disableBtn }));
    expect(onUpdate.mock.calls[0][0]).toMatchObject({ isActive: false, contract: { salaryTo: today } });
  });
});
