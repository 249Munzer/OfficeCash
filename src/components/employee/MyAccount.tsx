/**
 * حساب الموظف: تغيير الرمز السري، ولغة ومظهر واجهته، والتبديل والخروج.
 */
import React, { useState } from 'react';
import type { OfficeSettings } from '../../types';
import type { EmployeePrefs } from '../../lib/employeePrefs';
import { validationMessage, type makeT } from '../../lib/i18n';
import { validatePin } from '../../lib/validation';
import { useToast } from '../Toast';

export interface ChangePinResult {
  ok: boolean;
  error?: 'wrong-pin' | 'locked' | 'invalid-pin' | 'failed';
}

interface MyAccountProps {
  t: ReturnType<typeof makeT>;
  settings: OfficeSettings;
  /** المدير يعرض بوابة موظف: كلمة السر والتفضيلات تخص الموظف نفسه */
  isOwnSession: boolean;
  onChangePin: (currentPin: string, newPin: string) => Promise<ChangePinResult>;
  onUpdatePrefs: (prefs: EmployeePrefs) => void;
  onSwitchAccount: () => void;
  onLogout: () => void;
}

const cardCls = 'bg-white border border-slate-200 rounded-2xl p-4 sm:p-6';
const secondaryBtn =
  'px-4 py-2.5 rounded-xl text-sm font-bold border border-slate-300 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer';

export const MyAccount: React.FC<MyAccountProps> = ({
  t,
  settings,
  isOwnSession,
  onChangePin,
  onUpdatePrefs,
  onSwitchAccount,
  onLogout,
}) => {
  const { showSuccess } = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!current) return setError(t('pinCurrentRequired'));
    const result = validatePin(next);
    if (!result.isValid) return setError(validationMessage(result.code, t));
    if (next !== repeat) return setError(t('pinMismatch'));
    if (next === current) return setError(t('pinSame'));
    setSaving(true);
    try {
      const res = await onChangePin(current, next);
      if (!res.ok) {
        setError(
          t(
            res.error === 'wrong-pin'
              ? 'pinCurrentWrong'
              : res.error === 'locked'
              ? 'pinLocked'
              : res.error === 'invalid-pin'
              ? 'valErrWeakPin'
              : 'pinChangeFailed'
          )
        );
        return;
      }
      setCurrent('');
      setNext('');
      setRepeat('');
      showSuccess(t('pinChanged'));
    } finally {
      setSaving(false);
    }
  };

  const pinField = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <div>
      <label htmlFor={id} className="block text-sm font-bold text-slate-900 mb-1.5">{label}</label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        dir="ltr"
        autoComplete={autoComplete}
        maxLength={8}
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setError(null);
        }}
        className="w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
    </div>
  );

  function choice<K extends 'language' | 'theme'>(key: K, label: string, options: [NonNullable<EmployeePrefs[K]>, string][], value: string) {
    return (
      <div>
        <span id={`pref-${key}`} className="block text-sm font-bold text-slate-900 mb-1.5">{label}</span>
        <div role="group" aria-labelledby={`pref-${key}`} className="grid grid-cols-2 gap-2">
          {options.map(([v, text]) => (
            <button
              key={v}
              type="button"
              aria-pressed={value === v}
              onClick={() => onUpdatePrefs({ [key]: v })}
              className={`px-3 py-2.5 rounded-xl border text-sm font-bold cursor-pointer ${
                value === v ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {isOwnSession ? (
        <>
          <form onSubmit={submitPin} className={`${cardCls} space-y-4`}>
            <div>
              <h2 className="text-lg font-black text-slate-900">{t('changePinTitle')}</h2>
              <p className="text-xs text-slate-500 mt-1">{t('changePinHint')}</p>
            </div>
            {pinField('pin-current', t('pinCurrent'), current, setCurrent, 'current-password')}
            {pinField('pin-next', t('pinNew'), next, setNext, 'new-password')}
            {pinField('pin-repeat', t('pinRepeat'), repeat, setRepeat, 'new-password')}
            {error && <p role="alert" className="text-sm font-bold text-rose-600">{error}</p>}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-2.5 rounded-xl text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50"
            >
              {t('changePinBtn')}
            </button>
          </form>

          <section className={`${cardCls} space-y-4`}>
            <div>
              <h2 className="text-lg font-black text-slate-900">{t('myDisplayTitle')}</h2>
              <p className="text-xs text-slate-500 mt-1">{t('myDisplayHint')}</p>
            </div>
            {choice('language', t('switchLanguage'), [['ar', 'العربية'], ['en', 'English']], settings.language ?? 'ar')}
            {choice('theme', t('switchTheme'), [['light', t('lightMode')], ['dark', t('darkMode')]], settings.theme ?? 'light')}
          </section>
        </>
      ) : (
        <p className={`${cardCls} text-sm text-slate-600 lg:col-span-2`}>{t('accountAdminNote')}</p>
      )}

      <section className={`${cardCls} lg:col-span-2 flex flex-wrap gap-2`}>
        <button type="button" onClick={onSwitchAccount} className={secondaryBtn}>{t('switchAccount')}</button>
        <button type="button" onClick={onLogout} className={secondaryBtn}>{t('logout')}</button>
      </section>
    </div>
  );
};
