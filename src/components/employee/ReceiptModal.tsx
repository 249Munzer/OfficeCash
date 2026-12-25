/**
 * تأكيد استلام مستحق معلّق: المبلغ ورقم السند قبل التأكيد.
 */
import React, { useEffect } from 'react';
import type { OfficeSettings, Settlement } from '../../types';
import type { makeT } from '../../lib/i18n';
import { formatCurrency, formatPeriod } from '../../lib/formatters';
import { isSalarySettlement } from '../../lib/salary';

interface ReceiptModalProps {
  t: ReturnType<typeof makeT>;
  settlement: Settlement;
  settings: OfficeSettings;
  onConfirm: () => void;
  onClose: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ t, settlement, settings, onConfirm, onClose }) => {
  const lang = settings.language ?? 'ar';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="receipt-title" className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-6 space-y-5">
        <div>
          <h3 id="receipt-title" className="text-lg font-black text-slate-900">{t('confirmReceiptTitle')}</h3>
          <p className="text-sm text-slate-500 mt-1">{t('confirmReceiptSubtitle')}</p>
        </div>
        <div className="border-b border-slate-300 pb-3">
          <span className="block text-4xl font-black text-slate-900 tabular-nums">
            {formatCurrency(settlement.amount, settings.currency, lang)}
          </span>
          <span className="block text-xs text-slate-500 mt-1">
            {formatPeriod(settlement.periodStart, settlement.periodEnd, lang)} ·{' '}
            {isSalarySettlement(settlement) ? t('salaryLabel') : `${Math.round(settlement.commissionRate * 10000) / 100}%`} ·{' '}
            <span className="font-mono" dir="ltr">{settlement.voucherNo}</span>
          </span>
        </div>
        <p className="text-xs text-slate-500">{t('receiptConfirmNote')}</p>
        <div className="flex gap-2">
          <button autoFocus onClick={onConfirm} className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold cursor-pointer">
            {t('confirmReceiptBtn')}
          </button>
          <button onClick={onClose} className="px-4 py-2.5 border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 rounded-xl text-sm font-bold cursor-pointer">
            {t('confirmLaterBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};
