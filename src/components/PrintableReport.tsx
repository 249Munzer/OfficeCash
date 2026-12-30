/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * مكون معاينة تقرير قابل للطباعة — يعرض رأس المكتب، ملخص المبالغ (نقد/بطاقة/صافي)،
 * جدول تفصيلي للحركات (وقت، خدمة، بيان، مبلغ، طريقة دفع)،
 * جدول المصروفات، توقيع محاسب، اعتماد مدير.
 * في تطبيق سطح المكتب تعرض المعاينة ملف PDF الذي يولّده محرك الطباعة نفسه، فالصفحات الظاهرة
 * هي ما سيُطبع ويُحفظ. في المتصفح تظهر الورقة مباشرة. بيانات التقرير تُثبَّت عند فتحه.
 * @component
 * @param {Object} props
 * @param {OfficeSettings} props.settings - بيانات المكتب للعرض
 * @param {string} props.title - عنوان التقرير
 * @param {FinancialEntry[]} props.entries - الحركات
 * @param {Expense[]} [props.expenses] - المصروفات (اختياري)
 * @param {ReportPeriod} [props.period] - فترة التقرير (عند غيابها: من أول وآخر تاريخ في الصفوف)
 * @param {ReportFilter[]} [props.filters] - فلاتر جعلت الحركات جزءاً من الفترة، فلا يُحسب لها صافٍ
 * @param {DayClosing[]} [props.dayClosings] - الإقفالات، وتحدد الخط تحت الإجمالي
 * @param {string} [props.reportDate] - تاريخ التقرير (افتراضي: اليوم)
 * @param {Function} props.onClosePrint - إغلاق المعاينة
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, RotateCcw, X } from 'lucide-react';
import {
  DayClosing,
  FinancialEntry,
  Expense,
  Employee,
  Settlement,
  OfficeSettings,
} from '../types';
import {
  currencyDecimals,
  formatCurrency,
  formatDateArabic,
  formatPeriod,
  getTodayDateString,
  getPaymentMethodLabel,
} from '../lib/formatters';
import { commissionTotalForEntries, computeNetIncome } from '../lib/settlement';
import { closingState } from '../lib/cashDrawer';
import { makeT } from '../lib/i18n';
import { oldestFirst } from '../lib/reportGroups';
import { entryServiceName } from '../lib/adHoc';

export interface ReportPeriod {
  start: string;
  end: string;
}

export interface ReportFilter {
  label: string;
  value: string;
}

interface PrintableReportProps {
  settings: OfficeSettings;
  title: string;
  entries: FinancialEntry[];
  expenses?: Expense[];
  employees: Employee[];
  settlements: Settlement[];
  period?: ReportPeriod;
  filters?: ReportFilter[];
  dayClosings?: DayClosing[];
  reportDate?: string;
  onClosePrint: () => void;
}

export const PrintableReport: React.FC<PrintableReportProps> = ({ onClosePrint, ...report }) => {
  // مزامنة تصل أثناء المعاينة لا تجعل المطبوع مختلفاً عن المعروض
  const [{
    settings,
    title,
    entries: givenEntries,
    expenses: givenExpenses = [],
    employees = [],
    settlements,
    period: givenPeriod,
    filters = [],
    dayClosings = [],
    reportDate = getTodayDateString(),
  }] = useState(report);
  const entries = oldestFirst(givenEntries);
  // مصروفات المكتب كله لا تُطرح من جزء من المعاملات
  const isPartial = filters.length > 0;
  const expenses = isPartial ? [] : oldestFirst(givenExpenses);
  const dates = [...entries, ...expenses].map((row) => row.date).sort();
  const period = givenPeriod ?? (dates.length > 0 ? { start: dates[0], end: dates[dates.length - 1] } : null);
  // الفترة أكثر من يوم: يظهر تاريخ كل حركة
  const multiDay = !!period && period.start !== period.end;
  const closing = isPartial || multiDay ? undefined : dayClosings.find((c) => c.date === period?.start);
  const drawerState = closingState(closing, entries, expenses, currencyDecimals(settings.currency));
  const drawerDifference = closing?.cashDifference ?? 0;
  const totalRevenue = entries.reduce((sum, e) => sum + e.amount, 0);
  const totalCash = entries
    .filter((e) => e.paymentMethod === 'cash')
    .reduce((sum, e) => sum + e.amount, 0);
  const totalCard = entries
    .filter((e) => e.paymentMethod === 'card')
    .reduce((sum, e) => sum + e.amount, 0);
  const totalTransfer = entries
    .filter((e) => e.paymentMethod === 'transfer')
    .reduce((sum, e) => sum + e.amount, 0);

  const totalExpenseAmount = expenses.reduce((sum, ex) => sum + ex.amount, 0);
  const employeeCommission = commissionTotalForEntries(entries, employees, settlements);
  const netIncome = computeNetIncome(totalRevenue, totalExpenseAmount, employeeCommission, currencyDecimals(settings.currency));

  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  // المبلغ وعملته معزولان عن اتجاه الصفحة، ولا يفترقان على سطرين
  const money = (amount: number) => <bdi className="whitespace-nowrap">{formatCurrency(amount, settings.currency, lang)}</bdi>;
  const pageNumber = t('pageNumber').replace('{page}', '" counter(page) "').replace('{pages}', '" counter(pages) "');

  const desktop = window.electronAPI?.reportPdf ? window.electronAPI : null;
  const [pdfUrl, setPdfUrl] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const closeRef = useRef<HTMLButtonElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const isPreparing = !!desktop && !pdfUrl && !previewFailed;

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    let url = '';
    const prepare = async () => {
      try {
        // الورقة مخفية على الشاشة، فلا يحمّل المتصفح خطوطها من تلقاء نفسه قبل الطباعة
        await Promise.allSettled([...document.fonts].map((font) => font.load()));
        const bytes = await desktop.reportPdf();
        if (cancelled) return;
        url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        setPdfUrl(url);
      } catch {
        if (!cancelled) setPreviewFailed(true);
      }
    };
    void prepare();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [desktop, attempt]);

  // التركيز يبقى في المعاينة، ثم يعود إلى الزر الذي فتحها
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const appRoot = document.getElementById('root');
    appRoot?.setAttribute('inert', '');
    closeRef.current?.focus();
    return () => {
      appRoot?.removeAttribute('inert');
      opener?.focus();
    };
  }, []);

  // إغلاق المعاينة أثناء الحفظ يخفي نتيجته
  const isSaving = saveState === 'saving';
  useEffect(() => {
    const close = () => {
      if (!isSaving) onClosePrint();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    // حين يكون التركيز داخل عارض PDF لا تصل ضغطة المفتاح إلى هذه الصفحة
    const offPreviewEscape = desktop?.onReportEscape(close);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      offPreviewEscape?.();
    };
  }, [desktop, isSaving, onClosePrint]);

  // الزر المعطَّل أثناء الحفظ يفقد التركيز، فيعود إليه مع النتيجة
  useEffect(() => {
    if (!isSaving) return;
    return () => saveRef.current?.focus();
  }, [isSaving]);

  const handleRetry = () => {
    setPreviewFailed(false);
    setAttempt((n) => n + 1);
  };

  const handleSavePdf = async () => {
    setSaveState('saving');
    try {
      setSaveState((await desktop!.saveReportPdf()) ? 'saved' : 'idle');
    } catch {
      setSaveState('failed');
    }
  };

  const statusText = {
    idle: t(desktop ? 'printPreviewHint' : 'printPreviewHintBrowser'),
    saving: t('savePdfSaving'),
    saved: t('savePdfDone'),
    failed: t('savePdfFailed'),
  }[saveState];
  const secondaryButton =
    'h-11 px-3 sm:px-4 whitespace-nowrap rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
      className={`print-overlay fixed inset-0 z-50 flex flex-col ${desktop ? '' : 'overflow-y-auto'}`}
    >
      <div className="no-print sticky top-0 bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center gap-2">
        <p
          role="status"
          className={`basis-full sm:basis-0 sm:flex-1 text-sm font-medium ${saveState === 'failed' ? 'text-rose-700' : 'text-slate-700'}`}
        >
          {statusText}
        </p>
        <button
          onClick={() => window.print()}
          disabled={isPreparing || isSaving}
          className="flex-1 sm:flex-none h-11 px-3 sm:px-4 whitespace-nowrap rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Printer className="w-4 h-4" />
          <span>{t('print')}</span>
        </button>
        {desktop && (
          <button ref={saveRef} onClick={handleSavePdf} disabled={isPreparing || isSaving} className={`flex-1 sm:flex-none ${secondaryButton}`}>
            <Download className="w-4 h-4" />
            <span>{t('savePdfBtn')}</span>
          </button>
        )}
        <button ref={closeRef} onClick={onClosePrint} disabled={isSaving} className={`flex-1 sm:flex-none ${secondaryButton}`}>
          <X className="w-4 h-4" />
          <span>{t('close')}</span>
        </button>
      </div>

      {desktop && (
        <div className="no-print flex-1 min-h-0 flex">
          {isPreparing && (
            <div role="status" className="m-auto p-6 flex flex-col items-center gap-4 text-sm font-medium text-slate-700">
              <div className="oc-skeleton w-40 aspect-[210/297] rounded-xl"></div>
              <span>{t('previewPreparing')}</span>
            </div>
          )}
          {previewFailed && (
            <div role="alert" className="m-auto p-6 flex flex-col items-center gap-4 text-center text-sm font-medium text-slate-700">
              <span>{t('previewFailed')}</span>
              <button onClick={handleRetry} className={secondaryButton}>
                <RotateCcw className="w-4 h-4" />
                <span>{t('previewRetry')}</span>
              </button>
            </div>
          )}
          {pdfUrl && <iframe src={`${pdfUrl}#toolbar=0&navpanes=0&view=FitH`} title={title} className="w-full max-w-4xl mx-auto border-0" />}
        </div>
      )}

      {/* ترقيم الصفحات في هامش الورقة: يضعه محرك الطباعة، فهو نفسه في المعاينة وPDF والطابعة */}
      <style>{`@page { @bottom-center { content: "${pageNumber}"; } }`}</style>

      {/* Printable Sheet (Standard A4 dimensions) */}
      <div className={`print-paper bg-white text-slate-950 w-full max-w-4xl mx-auto p-8 rounded-xl border border-slate-200 ${desktop ? 'print-only' : 'shrink-0 my-4'}`}>
        {/* Official Letterhead Header */}
        <div className="border-b-2 border-slate-900 pb-4 mb-6 flex items-start justify-between">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              {settings.officeName}
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              {t('officeTagline')}
            </p>
            <div className="text-xs text-slate-500 mt-2 space-y-0.5">
              {settings.licenseNumber && <div>{t('licenseColon')} {settings.licenseNumber}</div>}
              {settings.taxNumber && <div>{t('taxColon')} {settings.taxNumber}</div>}
              {settings.phone && <div>{t('phoneColon')} <bdi dir="ltr">{settings.phone}</bdi></div>}
              {settings.address && <div>{t('addressColon')} {settings.address}</div>}
            </div>
          </div>

          <div className="rtl:text-left ltr:text-right dir-ltr">
            <div className="text-sm font-bold text-slate-800">OfficeCash Financial Report</div>
            <div className="text-xs text-slate-500 mt-1">{t('issueDateLabel')}</div>
            <div className="text-xs font-bold text-slate-900">{formatDateArabic(reportDate, lang)}</div>
          </div>
        </div>

        {/* Report Title */}
        <div className="bg-slate-100 p-3 rounded-lg text-center font-bold text-sm text-slate-900 mb-6 border">
          {title}
          <div className="mt-1 text-xs">
            {t('periodLabel')}: <bdi>{period ? formatPeriod(period.start, period.end, lang) : t('filterAllHistory')}</bdi>
          </div>
          {isPartial && (
            <div className="mt-1 text-xs wrap-anywhere">
              {filters.map(({ label, value }, i) => (
                <React.Fragment key={label}>
                  {i > 0 && ' · '}
                  {label}: <bdi>{value}</bdi>
                </React.Fragment>
              ))}
            </div>
          )}
        </div>

        {/* KPI Financial Totals: صف واحد من ثلاث بطاقات إلى خمس، والمبالغ على خط واحد ولو التف عنوان */}
        <div className="grid grid-flow-col auto-cols-fr gap-2 mb-6 text-xs text-center">
          <div className="flex flex-col justify-between px-1 py-3 bg-slate-50 border rounded-lg">
            <span className="block text-slate-500 font-bold mb-1">{t('totalRevenue')}</span>
            <strong className="text-sm dir-ltr">{money(totalRevenue)}</strong>
          </div>
          <div className="flex flex-col justify-between px-1 py-3 bg-slate-50 border rounded-lg">
            <span className="block text-slate-500 font-bold mb-1">{t('cashCollections')}</span>
            <strong className="text-sm dir-ltr">{money(totalCash)}</strong>
          </div>
          <div className="flex flex-col justify-between px-1 py-3 bg-slate-50 border rounded-lg">
            <span className="block text-slate-500 font-bold mb-1">{t('cardAndTransfer')}</span>
            <strong className="text-sm dir-ltr">{money(totalCard + totalTransfer)}</strong>
          </div>
          {!isPartial && employeeCommission > 0 && (
            <div className="flex flex-col justify-between px-1 py-3 bg-orange-50 border border-orange-200 rounded-lg">
              <span className="block text-orange-700 font-bold mb-1">{t('employeeCommission')}</span>
              <strong className="text-sm dir-ltr">{money(employeeCommission)}</strong>
            </div>
          )}
          {!isPartial && (
            <div className="flex flex-col justify-between px-1 py-3 bg-blue-50 border border-blue-200 rounded-lg">
              <span className="block text-blue-800 font-bold mb-1">{t('netPeriod')}</span>
              <strong className="text-sm dir-ltr">{money(netIncome)}</strong>
            </div>
          )}
        </div>

        {/* Entries Table: النص الطويل بلا مسافات يُكسر، وإلا دفع الأعمدة خارج الورقة */}
        <div className="mb-6">
          <h2 className="text-xs font-bold text-slate-800 mb-2 border-b pb-1">
            {t('entriesDetailsTitle', { count: String(entries.length) })}
          </h2>
          <table className="w-full text-start text-xs border border-slate-300 border-collapse">
            <thead className="bg-slate-200 text-slate-900 font-bold">
              <tr>
                <th className="p-2 border border-slate-300">#</th>
                {multiDay && <th className="p-2 border border-slate-300">{t('date')}</th>}
                <th className="p-2 border border-slate-300">{t('thTime')}</th>
                <th className="p-2 border border-slate-300">{t('employee')}</th>
                <th className="p-2 border border-slate-300">{t('prThService')}</th>
                <th className="p-2 border border-slate-300">{t('statement')}</th>
                <th className="p-2 border border-slate-300">{t('amount')}</th>
                <th className="p-2 border border-slate-300">{t('paymentMethod')}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e, index) => (
                <tr key={e.id} className="border-b border-slate-200">
                  <td className="p-2 border border-slate-300 text-slate-500">{index + 1}</td>
                  {multiDay && <td className="p-2 border border-slate-300 whitespace-nowrap">{e.date}</td>}
                  <td className="p-2 border border-slate-300">{e.time}</td>
                  <td className="p-2 border border-slate-300 font-bold wrap-anywhere min-w-20">{e.employeeName}</td>
                  <td className="p-2 border border-slate-300 wrap-anywhere min-w-24">{entryServiceName(e, lang)}</td>
                  <td className="p-2 border border-slate-300 text-slate-600 wrap-anywhere min-w-24">{e.statement || '—'}</td>
                  <td className="p-2 border border-slate-300 font-bold dir-ltr">{money(e.amount)}</td>
                  <td className="p-2 border border-slate-300">{getPaymentMethodLabel(e.paymentMethod, lang)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-900">
              <tr className="align-baseline">
                <td colSpan={multiDay ? 6 : 5} className="p-2 border border-slate-300 text-end">{t('totalLabel')}</td>
                <td className="p-2 border border-slate-300 dir-ltr font-black">
                  {money(totalRevenue)}
                  <div className="oc-total-rule" data-rule={drawerState}></div>
                </td>
                <td className={`p-2 border border-slate-300 ${drawerState === 'matched' ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {drawerState === 'matched' && t('drawerMatched')}
                  {drawerState === 'difference' && (
                    <>
                      {t(drawerDifference > 0 ? 'drawerSurplus' : 'drawerDeficit')} {money(Math.abs(drawerDifference))}
                    </>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Expenses Section if any */}
        {expenses.length > 0 && (
          <div className="mb-6">
            <h2 className="text-xs font-bold text-slate-800 mb-2 border-b pb-1">
              {t('expensesDetailsTitle', { count: String(expenses.length) })}
            </h2>
            <table className="w-full text-start text-xs border border-slate-300 border-collapse">
              <thead className="bg-slate-200 text-slate-900 font-bold">
                <tr>
                  {multiDay && <th className="p-2 border border-slate-300">{t('date')}</th>}
                  <th className="p-2 border border-slate-300">{t('categoryLabel')}</th>
                  <th className="p-2 border border-slate-300">{t('statement')}</th>
                  <th className="p-2 border border-slate-300">{t('amount')}</th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((ex) => (
                  <tr key={ex.id}>
                    {multiDay && <td className="p-2 border border-slate-300 whitespace-nowrap">{ex.date}</td>}
                    <td className="p-2 border border-slate-300 font-bold wrap-anywhere min-w-24">{ex.category}</td>
                    <td className="p-2 border border-slate-300 wrap-anywhere min-w-24">{ex.statement}</td>
                    <td className="p-2 border border-slate-300 font-bold dir-ltr">{money(ex.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer & Signature Block */}
        <div className="print-break-inside-avoid mt-12 pt-6 border-t border-slate-300 grid grid-cols-2 gap-8 text-xs font-bold text-slate-800 text-center">
          <div>
            <p className="mb-8">{t('accountantSign')}</p>
            <p className="text-slate-400">{t('signatureLabel')}</p>
          </div>

          <div>
            <p className="mb-8">{t('managerApproval')}</p>
            <p className="text-slate-400">{t('signatureStampLabel')}</p>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
