/**
 * نافذة اختيار الموظف.
 * من بوابة الموظف: التبديل لزميل يحتاج رمزه السري.
 * من لوحة المدير (onAdminSwitch): بلا رمز الموظف، لكن لوحة المدير تُقفل بعدها.
 * حالة التحقق من الرمز داخلية وتُصفَّر تلقائياً عند إغلاق النافذة (إلغاء تركيبها).
 */
import React, { useEffect, useState } from 'react';
import { Users, ShieldCheck, LogOut } from 'lucide-react';
import type { Employee } from '../../types';
import type { makeT } from '../../lib/i18n';
import { shortName } from '../../lib/formatters';

interface EmployeeSwitcherModalProps {
  t: ReturnType<typeof makeT>;
  employees: Employee[];
  activeEmployee: Employee | null;
  onVerifyEmployeePin: (employeeId: string, pin: string) => Promise<boolean>;
  /** يعيد false إن تعذّر الانتقال؛ عند النجاح تُعاد الواجهة من البداية بجلسة الموظف */
  onAdminSwitch?: (employeeId: string) => Promise<boolean>;
  onSwitchToAdmin: () => void;
  onLogout?: () => void;
  onClose: () => void;
}

export const EmployeeSwitcherModal: React.FC<EmployeeSwitcherModalProps> = ({
  t,
  employees,
  activeEmployee,
  onVerifyEmployeePin,
  onAdminSwitch,
  onSwitchToAdmin,
  onLogout,
  onClose,
}) => {
  const [pendingSwitchEmp, setPendingSwitchEmp] = useState<Employee | null>(null);
  const [switchPin, setSwitchPin] = useState<string>('');
  const [switchPinError, setSwitchPinError] = useState<string | null>(null);
  const [switchSubmitting, setSwitchSubmitting] = useState<boolean>(false);

  const [adminSwitchFailed, setAdminSwitchFailed] = useState<boolean>(false);

  useEffect(() => {
    if (!onAdminSwitch) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !switchSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onAdminSwitch, onClose, switchSubmitting]);

  const handleEmployeeCardClick = async (emp: Employee) => {
    setSwitchPinError(null);
    setSwitchPin('');
    if (activeEmployee?.id === emp.id) {
      onClose();
      return;
    }
    if (onAdminSwitch) {
      setAdminSwitchFailed(false);
      setSwitchSubmitting(true);
      const ok = await onAdminSwitch(emp.id).catch(() => false);
      // عند النجاح تبقى الأزرار معطّلة حتى تُعاد الواجهة
      if (!ok) {
        setAdminSwitchFailed(true);
        setSwitchSubmitting(false);
      }
      return;
    }
    setPendingSwitchEmp(emp);
  };

  const handleConfirmSwitch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSwitchEmp) return;
    setSwitchPinError(null);
    if (!switchPin.trim()) {
      setSwitchPinError(t('switchEmpPinError'));
      return;
    }
    setSwitchSubmitting(true);
    try {
      const ok = await onVerifyEmployeePin(pendingSwitchEmp.id, switchPin);
      if (ok) {
        onClose();
      } else {
        setSwitchPinError(t('switchEmpPinError'));
      }
    } finally {
      setSwitchSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="switch-emp-title" className="bg-white w-full max-w-lg rounded-2xl shadow-2xl border border-slate-100 p-6 space-y-5">
        <div className="text-center space-y-1">
          <div className="w-12 h-12 mx-auto bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <h3 id="switch-emp-title" className="text-lg font-bold text-slate-900">{t(onAdminSwitch ? 'adminSwitchTitle' : 'switchEmpTitle')}</h3>
          <p className="text-sm text-slate-500">
            {t(onAdminSwitch ? 'adminSwitchSubtitle' : 'switchEmpSubtitle')}
          </p>
        </div>

        {onAdminSwitch && employees.length === 0 && (
          <p className="text-sm text-center text-slate-600 bg-slate-50 border border-slate-200 rounded-2xl p-4">{t('adminSwitchNoEmployees')}</p>
        )}
        {adminSwitchFailed && (
          <p role="alert" className="text-sm font-bold text-rose-600 text-center">{t('adminSwitchFailed')}</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-64 overflow-y-auto p-1">
          {employees.map((emp) => {
            const isCurrent = activeEmployee?.id === emp.id;
            const isPending = pendingSwitchEmp?.id === emp.id;
            return (
              <button
                key={emp.id}
                type="button"
                disabled={!!onAdminSwitch && switchSubmitting}
                onClick={() => void handleEmployeeCardClick(emp)}
                className={`p-4 rounded-2xl border text-start transition-all flex items-center gap-3 cursor-pointer ${
                  isCurrent
                    ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-500/20'
                    : isPending
                    ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/20'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200'
                }`}
              >
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-extrabold text-sm shadow-xs"
                  style={{ backgroundColor: emp.color || 'var(--oc-blue-600)' }}
                >
                  {emp.name.charAt(0)}
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-900 truncate" title={emp.name}>{shortName(emp.name)}</h4>
                  <span className="text-xs text-slate-400 block">
                    {isCurrent
                      ? t('registeredEmployee')
                      : onAdminSwitch
                      ? t('adminSwitchOpen')
                      : t('switchEmpNeedsPin')}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* PIN Verification Gate: يظهر فقط عند محاولة موظف تبديل حساب آخر */}
        {pendingSwitchEmp && (
          <form onSubmit={handleConfirmSwitch} className="bg-amber-50 border border-amber-200 dark:bg-amber-950/40 dark:border-amber-800/60 rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />
              <span className="text-xs font-bold text-amber-800 dark:text-amber-200">
                {t('switchEmpPinTitle', { name: pendingSwitchEmp.name })}
              </span>
            </div>
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {t('switchEmpPinSubtitle')}
            </p>
            <input
              type="password"
              dir="ltr"
              inputMode="numeric"
              autoFocus
              value={switchPin}
              onChange={(e) => {
                setSwitchPin(e.target.value);
                setSwitchPinError(null);
              }}
              placeholder={t('empPinPlaceholder')}
              className="w-full px-4 py-2.5 bg-white border border-amber-300 dark:bg-slate-950 dark:border-amber-800 rounded-xl text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
            {switchPinError && (
              <span className="text-xs text-rose-600 dark:text-rose-400 block font-bold">{switchPinError}</span>
            )}
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={switchSubmitting}
                className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-xs font-extrabold transition-all cursor-pointer disabled:opacity-60"
              >
                {t('switchEmpPinBtn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingSwitchEmp(null);
                  setSwitchPin('');
                  setSwitchPinError(null);
                }}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                {t('cancel')}
              </button>
            </div>
          </form>
        )}

        {onAdminSwitch ? (
          <button
            type="button"
            autoFocus
            disabled={switchSubmitting}
            onClick={onClose}
            className="w-full min-h-11 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold transition-colors cursor-pointer disabled:opacity-60"
          >
            {t('cancel')}
          </button>
        ) : (
        <div className="pt-3 flex items-center justify-between border-t border-slate-100 gap-2">
          <button
            onClick={() => {
              onClose();
              onSwitchToAdmin();
            }}
            className="text-xs font-bold text-blue-600 hover:text-blue-700 py-2 px-3 rounded-xl hover:bg-blue-50 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            <span>{t('switchToAdmin')}</span>
          </button>
          <div className="flex items-center gap-2">
            {onLogout && (
              <button
                onClick={onLogout}
                className="bg-slate-100 hover:bg-rose-50 hover:text-rose-600 text-slate-600 border border-slate-200 px-3 py-2 rounded-full text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
                title={t('logoutTooltip')}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('logout')}</span>
              </button>
            )}
            {activeEmployee && (
              <button
                onClick={onClose}
                className="bg-slate-100 hover:bg-slate-200 text-slate-700 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                {t('close')}
              </button>
            )}
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
