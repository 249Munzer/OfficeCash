/**
 * تسجيل معاملة باسم الموظف: خدمة (اختيارية)، مبلغ، طريقة دفع، وبيان.
 */
import React, { useState } from 'react';
import type { OfficeSettings, PaymentMethod, Service } from '../../types';
import { validationMessage, type makeT } from '../../lib/i18n';
import { formatCurrency, getPaymentMethodLabel } from '../../lib/formatters';
import { FIELD_LIMITS, validateAmount } from '../../lib/validation';
import { AD_HOC_SERVICE_ID } from '../../lib/adHoc';
import { FieldCounter } from '../FieldCounter';
import { useToast } from '../Toast';

export interface EntryDraft {
  serviceId: string;
  serviceName: string;
  amount: number;
  paymentMethod: PaymentMethod;
  statement?: string;
}

interface EntryFormProps {
  t: ReturnType<typeof makeT>;
  services: Service[];
  settings: OfficeSettings;
  isTodayClosed: boolean;
  /** يعيد false إن مُنع التسجيل، فيبقى ما كتبه الموظف */
  onSubmit: (draft: EntryDraft) => boolean;
}

const labelCls = 'block text-sm font-bold text-slate-900 mb-1.5';
const inputCls =
  'w-full px-4 py-2.5 bg-white border border-slate-300 rounded-xl text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500';

export const EntryForm: React.FC<EntryFormProps> = ({ t, services, settings, isTodayClosed, onSubmit }) => {
  const lang = settings.language ?? 'ar';
  const { showError } = useToast();
  const [serviceId, setServiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [statement, setStatement] = useState('');

  const pickService = (srv: Service) => {
    // الضغط مرة ثانية يلغي الاختيار (تُسجَّل عندها معاملة مستحدثة)
    if (serviceId === srv.id) {
      setServiceId('');
      return;
    }
    setServiceId(srv.id);
    setAmount(srv.defaultPrice.toString());
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const result = validateAmount(amount);
    if (!result.isValid) {
      showError(validationMessage(result.code, t) || t('alertValidAmount'));
      return;
    }
    // الخدمة اختيارية كما في نافذة التسجيل السريع (F2)
    const srv = services.find((s) => s.id === serviceId);
    const saved = onSubmit({
      serviceId: srv ? srv.id : AD_HOC_SERVICE_ID,
      serviceName: srv ? srv.name : t('feUntitledService'),
      amount: parseFloat(amount),
      paymentMethod,
      statement: statement.trim() || undefined,
    });
    if (!saved) return;
    setServiceId('');
    setAmount('');
    setStatement('');
  };

  return (
    <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-6">
      <h2 className="text-lg font-black text-slate-900">{t('newEntryTitle')}</h2>

      <fieldset>
        <legend className={labelCls}>{t('chooseService')}</legend>
        <p className="text-xs text-slate-500">{services.length > 0 ? t('portalAdHocHint') : t('noServicesYet')}</p>
        {services.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2 max-h-56 overflow-y-auto p-0.5">
            {services.map((srv) => {
              const selected = serviceId === srv.id;
              return (
                <button
                  type="button"
                  key={srv.id}
                  aria-pressed={selected}
                  onClick={() => pickService(srv)}
                  className={`max-w-full px-3.5 py-2 rounded-xl border text-sm font-bold flex items-baseline gap-2 cursor-pointer ${
                    selected ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300 text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  <span className="truncate" title={srv.name}>{srv.name}</span>
                  <span className={`text-xs font-medium tabular-nums shrink-0 ${selected ? 'text-white' : 'text-slate-500'}`}>
                    {formatCurrency(srv.defaultPrice, settings.currency, lang)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </fieldset>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="portal-amount" className={labelCls}>{t('amountWithCurrency', { currency: settings.currency })}</label>
          <input
            id="portal-amount"
            type="number"
            step="any"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className={`${inputCls} text-xl font-black tabular-nums`}
          />
        </div>
        <div>
          <span id="portal-method" className={labelCls}>{t('paymentMethodColon')}</span>
          <div role="group" aria-labelledby="portal-method" className="grid grid-cols-3 gap-2">
            {(['cash', 'card', 'transfer'] as PaymentMethod[]).map((pm) => (
              <button
                type="button"
                key={pm}
                aria-pressed={paymentMethod === pm}
                onClick={() => setPaymentMethod(pm)}
                className={`min-h-12 px-1 rounded-xl border text-sm font-bold cursor-pointer ${
                  paymentMethod === pm ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {getPaymentMethodLabel(pm, lang)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div>
        <label htmlFor="portal-statement" className={labelCls}>{t('statementOptionalLabel')}</label>
        <input
          id="portal-statement"
          type="text"
          value={statement}
          maxLength={FIELD_LIMITS.statement}
          onChange={(e) => setStatement(e.target.value)}
          placeholder={t('portalStatementPlaceholder')}
          className={`${inputCls} text-sm`}
        />
        <FieldCounter value={statement} max={FIELD_LIMITS.statement} />
      </div>

      <button
        type="submit"
        disabled={isTodayClosed}
        className="w-full py-3 rounded-xl text-sm font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isTodayClosed ? t('todayClosed') : t('recordInMyName')}
      </button>
    </form>
  );
};
