import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsManager } from './SettingsManager';
import { OfficeRegistrationForm } from './auth/OfficeRegistrationForm';
import { ToastProvider } from './Toast/ToastProvider';
import { getTranslation, translations, type TranslationKey } from '../lib/i18n';
import { validatePhone } from '../lib/validation';
import type { OfficeSettings } from '../types';

const ar = translations.ar;
const base: OfficeSettings = {
  officeName: 'مكتب', licenseNumber: '1', phone: '', address: '', currency: 'ر.س',
  autoLockClosedDays: true, soundEffects: false, language: 'ar', theme: 'light',
};
const options = (select: HTMLElement) => Array.from((select as HTMLSelectElement).options).map((o) => o.value);

function openSettings(currency: string) {
  const onUpdateSettings = vi.fn();
  render(
    <ToastProvider>
      <SettingsManager settings={{ ...base, currency }} onUpdateSettings={onUpdateSettings} onLogout={vi.fn()} onClearData={vi.fn()} onDeleteOffice={vi.fn()} />
    </ToastProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: ar.editInfoBtn }));
  return { select: screen.getByLabelText(ar.currencyCodeLabel) as HTMLSelectElement, onUpdateSettings };
}

describe('office currency', () => {
  it('starts a new office in Qatari riyal and offers the three launch currencies', () => {
    const t = (key: TranslationKey, params?: Record<string, string | number>) => getTranslation('ar', key, params);
    render(<OfficeRegistrationForm onCreate={vi.fn()} t={t} />);
    const select = screen.getByLabelText(ar.regCurrencyLabel) as HTMLSelectElement;
    expect(select.tagName).toBe('SELECT');
    expect(select.value).toBe('ر.ق');
    expect(options(select)).toEqual(['ر.ق', 'ر.س', 'د.إ']);
    expect(select.options[0].textContent).toBe('الريال القطري (ر.ق)');
  });

  it.each(['QAR', 'SAR', 'د.ك', 'عملة حرة'])('keeps the saved currency %s through opening and saving settings', (saved) => {
    const { select, onUpdateSettings } = openSettings(saved);
    expect(select.value).toBe(saved);
    expect(options(select)).toEqual(['ر.ق', 'ر.س', 'د.إ', saved]);
    fireEvent.click(screen.getByRole('button', { name: ar.saveSettingsBtn }));
    expect(onUpdateSettings).toHaveBeenCalledTimes(1);
    expect(onUpdateSettings.mock.calls[0][0].currency).toBe(saved);
  });

  it('saves a currency chosen from the list and still offers the old one meanwhile', () => {
    const { select, onUpdateSettings } = openSettings('د.ك');
    fireEvent.change(select, { target: { value: 'د.إ' } });
    expect(options(select)).toContain('د.ك');
    fireEvent.click(screen.getByRole('button', { name: ar.saveSettingsBtn }));
    expect(onUpdateSettings.mock.calls[0][0].currency).toBe('د.إ');
  });
});

describe('Gulf phone numbers', () => {
  it.each([
    '33123456', '4412 3456', '9912-3456', '0501234567', '501234567',
    '+974 3312 3456', '00974 3312 3456', '+965 9912 3456', '+973 3912 3456', '+968 9212 3456',
    '+971 50 123 4567', '00966 50 123 4567', '021234567', '123456789012345',
  ])('accepts %s', (phone) => expect(validatePhone(phone).isValid).toBe(true));
  it.each(['1234567', '03312345', '+3312345', 'abc12345', '0097', '1234567890123456', '--', '+'])(
    'rejects %s', (phone) => expect(validatePhone(phone).code).toBe('phone'));
});
