import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ServicesManager } from './ServicesManager';
import { ToastProvider } from './Toast/ToastProvider';
import { ToastContainer } from './Toast/ToastContainer';
import { translations } from '../lib/i18n';
import type { FinancialEntry, OfficeSettings, Service } from '../types';

const ar = translations.ar;

const settings: OfficeSettings = {
  officeName: 'مكتب الأمل',
  licenseNumber: '12345678',
  phone: '0501234567',
  address: 'الرياض',
  currency: 'ر.س',
  autoLockClosedDays: true,
  soundEffects: true,
  language: 'ar',
  theme: 'light',
};

const service = (over: Partial<Service> = {}): Service => ({
  id: 's1',
  name: 'تجديد جواز',
  defaultPrice: 150,
  category: 'الجوازات',
  isActive: true,
  createdAt: '2026-12-21T10:00:00.000Z',
  ...over,
});

const entry = (id: string): FinancialEntry => ({
  id,
  date: '2026-12-21',
  time: '10:00:00',
  employeeId: 'e1',
  employeeName: 'سارة',
  serviceId: 's1',
  serviceName: 'تجديد جواز',
  amount: 150,
  paymentMethod: 'cash',
  createdAt: '2026-12-21T10:00:00.000Z',
});

function renderServices(services: Service[] = [], entries: FinancialEntry[] = []) {
  const onAddService = vi.fn();
  const onUpdateService = vi.fn();
  render(
    <ToastProvider>
      <ServicesManager
        services={services}
        entries={entries}
        settings={settings}
        onAddService={onAddService}
        onUpdateService={onUpdateService}
        onDeleteService={vi.fn()}
      />
      <ToastContainer />
    </ToastProvider>
  );
  return { onAddService, onUpdateService };
}

function openAddForm() {
  fireEvent.click(screen.getByText(ar.addServiceBtn));
  fireEvent.change(screen.getByPlaceholderText(ar.serviceNamePlaceholder), { target: { value: 'تجديد جواز' } });
  const form = screen.getByText(ar.saveServiceBtn).closest('form')!;
  fireEvent.change(within(form).getByRole('spinbutton'), { target: { value: '150' } });
  return form;
}

describe('ServicesManager', () => {
  it('does not save a service until a department is actually chosen', () => {
    const { onAddService } = renderServices();
    const form = openAddForm();

    // القائمة تبدأ بخيار "اختر القسم..." لا بأول قسم، فلا يُحفظ قسم فارغ ظناً أنه مختار
    const select = within(form).getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('');

    fireEvent.submit(form);
    expect(onAddService).not.toHaveBeenCalled();
    expect(screen.getByText(ar.serviceCategoryRequired)).toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'الجوازات' } });
    fireEvent.submit(form);
    expect(onAddService).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'تجديد جواز', defaultPrice: 150, category: 'الجوازات' })
    );
  });

  it('shows the usage count as a number, not a raw placeholder', () => {
    renderServices([service()], [entry('x1'), entry('x2')]);
    expect(screen.getByText('2 مرة')).toBeInTheDocument();
    expect(screen.queryByText(/\{count\}/)).toBeNull();
  });

  it('labels legacy services saved without a department', () => {
    renderServices([service({ category: '' })]);
    expect(screen.getByText(ar.serviceNoCategory)).toBeInTheDocument();
  });
});
