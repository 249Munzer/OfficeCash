import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { AuthModal } from './AuthModal';
import { ForgotPasswordModal } from './auth/ForgotPasswordModal';
import { ConfirmModal } from './ConfirmModal';
import { DangerZoneModal } from './DangerZoneModal';
import { FastEntryModal } from './FastEntryModal';
import { LegalModal } from './LegalModal';
import { ToastProvider } from './Toast';
import type { OfficeSettings } from '../types';

const settings: OfficeSettings = {
  officeName: 'مكتب', licenseNumber: '1', phone: '', address: '', currency: 'ر.ق',
  autoLockClosedDays: true, soundEffects: false, language: 'ar', theme: 'light', networkSyncCode: '',
};
const fn = vi.fn();

const modals: [string, (isOpen: boolean) => ReactElement][] = [
  ['ConfirmModal', (isOpen) => <ConfirmModal isOpen={isOpen} title="ع" message="ر" onConfirm={fn} onClose={fn} />],
  ['AuthModal', (isOpen) => (
    <AuthModal isOpen={isOpen} employees={[]} settings={settings} activeEmployee={null} onLoginAsEmployee={fn} onLoginAsAdmin={fn} onVerifyAnswers={fn} onResetPin={fn} onClose={fn} />
  )],
  ['ForgotPasswordModal', (isOpen) => (
    <ForgotPasswordModal isOpen={isOpen} settings={settings} language="ar" onClose={fn} onVerifyAnswers={fn} onResetPin={fn} />
  )],
  ['DangerZoneModal', (isOpen) => <DangerZoneModal isOpen={isOpen} mode="clear-data" officeName="مكتب" onClose={fn} onConfirm={fn} />],
  ['FastEntryModal', (isOpen) => (
    <FastEntryModal isOpen={isOpen} onClose={fn} employees={[]} services={[]} settings={settings} isTodayClosed={false} onAddEntry={fn} />
  )],
  ['LegalModal', (isOpen) => <LegalModal isOpen={isOpen} docType="terms" onClose={fn} />],
];

/**
 * الطبقة تغطي الشاشة وتمنع النقر، فلا تنتظر حركة خروج:
 * المتصفح يوقف الحركات والتطبيق مصغّر أو مغطى بنافذة أخرى.
 */
describe('a closed window leaves nothing over the screen', () => {
  it.each(modals)('%s', (_name, modal) => {
    const page = (isOpen: boolean) => <ToastProvider>{modal(isOpen)}</ToastProvider>;
    const { rerender } = render(page(true));
    expect(document.querySelector('.fixed.inset-0')).not.toBeNull();
    rerender(page(false));
    expect(document.querySelector('.fixed.inset-0')).toBeNull();
  });
});
