import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Header } from './Header';
import { translations } from '../lib/i18n';
import { OfficeSettings } from '../types';

const props = {
  settings: { officeName: 'x', currency: 'QAR', language: 'ar' } as OfficeSettings,
  currentView: 'employee_portal' as const,
  onNavigate: vi.fn(), onOpenFastEntry: vi.fn(), todayRevenue: 2434.5, todayEntriesCount: 4, isTodayClosed: false, searchQuery: '', onSearchChange: vi.fn(),
};

describe('Header office totals', () => {
  it('shows an employee the day status without the office revenue', () => {
    render(<Header {...props} showOfficeTotals={false} />);
    expect(screen.getByText(translations.ar.todayOpen)).toBeInTheDocument();
    expect(screen.queryByText(/2,434/)).not.toBeInTheDocument();
    expect(screen.queryByText(/4 معاملة/)).not.toBeInTheDocument();
  });

  it('keeps the totals for the admin', () => {
    render(<Header {...props} showOfficeTotals />);
    expect(screen.getByText(/2,434/)).toBeInTheDocument();
  });
});
