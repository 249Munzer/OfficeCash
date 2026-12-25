import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Dashboard } from './Dashboard';
import { translations } from '../lib/i18n';
import { getTodayDateString } from '../lib/formatters';
import { Employee, FinancialEntry, Expense, OfficeSettings } from '../types';

const ar = translations.ar;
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

const salaried: Employee = {
  id: 'emp-2',
  name: 'خالد',
  username: 'khaled',
  passwordPin: '2222',
  color: '#db2777',
  isActive: true,
  createdAt: '2026-01-01',
  contract: { mode: 'salary' },
};

const entry = (id: string, employeeId: string, employeeName: string, amount: number): FinancialEntry => ({
  id,
  date: today,
  time: '10:00:00',
  employeeId,
  employeeName,
  serviceId: 'svc-1',
  serviceName: 'حلاقة',
  amount,
  paymentMethod: 'cash',
  createdAt: `${today}T10:00:00.000Z`,
});

const expense: Expense = {
  id: 'x1',
  date: today,
  time: '11:00',
  category: 'فواتير',
  statement: 'كهرباء',
  amount: 100,
  createdAt: `${today}T11:00:00.000Z`,
};

const noProps = {
  isTodayClosed: false,
  onNavigate: vi.fn(),
  onOpenFastEntry: vi.fn(),
  onDeleteEntry: vi.fn(),
};

// استخراج الرقم من نص مثل "الصافي: 1,150 ر.س"
const toNumber = (txt: string): number => parseFloat(txt.replace(/[^\d.\-]/g, '')) || 0;

const netCardValue = (): number => toNumber(screen.getByTestId('net-line').textContent || '');

const commissionLine = (): HTMLElement | null => screen.queryByTestId('commission-line');

function renderDashboard(
  entries: FinancialEntry[],
  employees: Employee[],
  extra: Partial<React.ComponentProps<typeof Dashboard>> = {}
) {
  render(
    <Dashboard
      entries={entries}
      expenses={[expense]}
      employees={employees}
      settlements={[]}
      settings={settings}
      {...noProps}
      {...extra}
    />
  );
}

describe('Dashboard net profit after commission', () => {
  it('deducts the commission of percentage-based employees only', () => {
    // أحمد (نسبة افتراضية 25%) بإيراد 1000، وخالد (راتب) بإيراد 500، مصروف 100
    renderDashboard(
      [entry('e1', 'emp-1', 'أحمد', 1000), entry('e2', 'emp-2', 'خالد', 500)],
      [ahmed, salaried]
    );

    // المستحق: 1000×25% = 250 → صافي = 1500 - 100 - 250 = 1150
    expect(netCardValue()).toBe(1150);
    expect(commissionLine()).not.toBeNull();
  });

  it('keeps a settled commission after the employee moves to a salary', () => {
    renderDashboard([entry('e1', 'emp-2', 'خالد', 1000)], [salaried], {
      settlements: [
        { id: 's', employeeId: 'emp-2', employeeName: 'خالد', type: 'daily_commission', periodStart: today, periodEnd: today, grossRevenue: 1000, amount: 250, commissionRate: 0.25, status: 'paid', voucherNo: 'V', createdAt: today, createdBy: 'emp-2' },
      ],
    });
    expect(netCardValue()).toBe(650);
  });

  it('shows no commission deduction when no eligible employee has revenue', () => {
    renderDashboard([entry('e3', 'emp-2', 'خالد', 500)], [salaried]);

    // لا مستحق (راتب فقط) → صافي = 500 - 100 = 400
    expect(netCardValue()).toBe(400);
    expect(commissionLine()).toBeNull();
  });
});

describe('Dashboard design-review states', () => {
  it('abbreviates a multi-million total and keeps the full value on hover', () => {
    renderDashboard([entry('e1', 'emp-2', 'خالد', 2987652.75)], [salaried]);
    const hero = screen.getByTestId('hero-revenue');
    expect(hero.textContent).toBe('2.99 مليون ر.س');
    // العملة في عنصر مستقل أصغر حتى لا تلتصق بما بعدها
    expect(hero.querySelector('bdi span')?.textContent).toBe('ر.س');
    expect(hero.getAttribute('title')).toContain('2,987,652.75');
  });

  it('hides delete / close-day / new-entry actions on a locked day', () => {
    renderDashboard([entry('e1', 'emp-1', 'أحمد', 100)], [ahmed], { isTodayClosed: true, isTodayLocked: true });
    expect(screen.getByText(ar.dayLockedViewOnly)).toBeTruthy();
    expect(screen.queryByText(ar.delete)).toBeNull();
    expect(screen.queryByText(ar.closeDailyBtn)).toBeNull();
    expect(screen.queryByText(ar.newEntryF2)).toBeNull();
  });

  it('keeps editing actions when the day is closed but auto-lock is off', () => {
    renderDashboard([entry('e1', 'emp-1', 'أحمد', 100)], [ahmed], { isTodayClosed: true, isTodayLocked: false });
    expect(screen.queryByText(ar.dayLockedViewOnly)).toBeNull();
    expect(screen.getByText(ar.delete)).toBeTruthy();
    expect(screen.queryByText(ar.closeDailyBtn)).toBeNull();
  });

  it('shows first-run steps instead of zero cards when there are no entries at all', () => {
    renderDashboard([], [ahmed], { services: [] });
    expect(screen.getByTestId('dashboard-onboarding')).toBeTruthy();
    expect(screen.getByText(ar.onboardStepServices)).toBeTruthy();
    expect(screen.queryByTestId('hero-revenue')).toBeNull();
  });

  it('shows first and family name only for long employee names', () => {
    const longName = 'عبدالرحمن بن عبدالعزيز آل عبدالكريم القحطاني';
    renderDashboard([entry('e1', 'emp-1', longName, 100)], [{ ...ahmed, name: longName }]);
    const cells = screen.getAllByTitle(longName);
    expect(cells.length).toBeGreaterThan(0);
    cells.forEach((el) => expect(el.textContent).toBe('عبدالرحمن القحطاني'));
  });
});

describe('Dashboard hero facts layout', () => {
  it('puts net and commission on separate labelled rows with isolated amounts', () => {
    renderDashboard([entry('e1', 'emp-1', 'أحمد', 1000)], [ahmed]);
    const net = screen.getByTestId('net-line');
    const commission = screen.getByTestId('commission-line');
    // كل مبلغ داخل bdi خاص به، وليس في نفس السطر مع الآخر
    expect(net.querySelector('bdi')).not.toBeNull();
    expect(commission.querySelector('bdi')).not.toBeNull();
    expect(net.closest('div')).not.toBe(commission.closest('div'));
  });
});
