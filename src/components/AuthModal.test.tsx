import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { AuthModal } from './AuthModal';
import type { OfficeSettings } from '../types';

const settings: OfficeSettings = {
  officeName: 'مكتب الأمل',
  licenseNumber: '1',
  phone: '0501234567',
  address: 'الرياض',
  currency: 'ر.س',
  autoLockClosedDays: true,
  soundEffects: true,
  language: 'ar',
  theme: 'light',
  networkSyncCode: 'P2P-ABCD-EFGH',
};

describe('AuthModal (نافذة الدخول قبل المصادقة)', () => {
  it('لا تعرض رمز مزامنة المكتب لأي شخص أمام الجهاز', () => {
    const { container } = render(
      <AuthModal
        isOpen
        employees={[]}
        settings={settings}
        activeEmployee={null}
        onLoginAsEmployee={vi.fn()}
        onLoginAsAdmin={vi.fn()}
        onVerifyAnswers={vi.fn()}
        onResetPin={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(container.textContent).not.toContain('P2P-ABCD-EFGH');
  });
});
