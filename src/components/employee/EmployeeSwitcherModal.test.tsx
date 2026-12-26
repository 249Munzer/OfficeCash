import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { EmployeeSwitcherModal } from './EmployeeSwitcherModal';
import { getTranslation, translations, type TFunc } from '../../lib/i18n';
import type { Employee } from '../../types';

const ar = translations.ar;
const t: TFunc = (key, vars) => getTranslation('ar', key, vars);
const emp = (id: string, name: string): Employee => ({ id, name, username: id, passwordPin: 'x', color: '#000', isActive: true, createdAt: 'x' });

const setup = (over: Partial<React.ComponentProps<typeof EmployeeSwitcherModal>> = {}) => {
  const props = {
    t, employees: [emp('e1', 'أحمد'), emp('e2', 'سارة')], activeEmployee: null,
    onVerifyEmployeePin: vi.fn(), onSwitchToAdmin: vi.fn(), onClose: vi.fn(), ...over,
  };
  render(<EmployeeSwitcherModal {...props} />);
  return props;
};

describe('EmployeeSwitcherModal opened by the admin', () => {
  it('switches without a PIN and warns that returning needs the admin PIN', async () => {
    const onAdminSwitch = vi.fn().mockResolvedValue(true);
    setup({ onAdminSwitch });
    expect(screen.getByText(ar.adminSwitchSubtitle)).toBeInTheDocument();
    expect(screen.queryByText(ar.switchToAdmin)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /سارة/ }));
    await waitFor(() => expect(onAdminSwitch).toHaveBeenCalledWith('e2'));
    expect(screen.queryByPlaceholderText(ar.empPinPlaceholder)).not.toBeInTheDocument();
  });

  it('cancels with the button and with Escape, without switching', () => {
    const onAdminSwitch = vi.fn();
    const { onClose } = setup({ onAdminSwitch });
    fireEvent.click(screen.getByRole('button', { name: ar.cancel }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onAdminSwitch).not.toHaveBeenCalled();
  });

  it('says so when there is no active employee', () => {
    setup({ employees: [], onAdminSwitch: vi.fn() });
    expect(screen.getByText(ar.adminSwitchNoEmployees)).toBeInTheDocument();
  });

  it('shows an error and stays open when the switch fails', async () => {
    const { onClose } = setup({ onAdminSwitch: vi.fn().mockResolvedValue(false) });
    fireEvent.click(screen.getByRole('button', { name: /أحمد/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(ar.adminSwitchFailed);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('EmployeeSwitcherModal inside an employee session', () => {
  it('still needs the colleague PIN', async () => {
    const onVerifyEmployeePin = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { onClose } = setup({ activeEmployee: emp('e1', 'أحمد'), onVerifyEmployeePin });
    fireEvent.click(screen.getByRole('button', { name: /سارة/ }));
    const pin = screen.getByPlaceholderText(ar.empPinPlaceholder);
    fireEvent.change(pin, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: ar.switchEmpPinBtn }));
    expect(await screen.findByText(ar.switchEmpPinError)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: ar.switchEmpPinBtn }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
