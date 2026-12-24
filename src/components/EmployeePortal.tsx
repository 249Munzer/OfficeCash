/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * بوابة الموظف السريعة — واجهة مبسطة لتسجيل المعاملات باسم الموظف الحالي فقط.
 * اختيار خدمة، مبلغ (تلقائي من الخدمة)، طريقة دفع، بيان اختياري، حفظ بـ Enter.
 * يعرض سجل معاملات الموظف اليوم، إجماليات نقد/شبكة، بحث، وتبديل حساب (مدير حر/موظف PIN).
 * @component
 * @param {Object} props
 * @param {Employee|null} props.activeEmployee - الموظف المسجل دخوله
 * @param {Employee[]} props.employees - للتبديل (مدير)
 * @param {Service[]} props.services - قائمة الخدمات
 * @param {FinancialEntry[]} props.entries - سجل المعاملات (مفلتر بالموظف)
 * @param {OfficeSettings} props.settings - لغة/عملة/قفل
 * @param {Function} props.onAddEntry - إضافة معاملة
 * @param {Function} props.onSwitchEmployee - تبديل موظف (مع PIN)
 * @param {Function} props.onLoginAsAdmin - دخول وضع مدير
 * @param {Function} props.onLogout - خروج للصفحة الرئيسية
 * @param {Object} props.syncStatus - حالة المزامنة للعرض
 */
import React, { useState, useEffect } from 'react';
import {
  UserCheck,
  PlusCircle,
  Receipt,
  Clock,
  Banknote,
  CreditCard,
  LogIn,
  Coffee,
  CalendarCheck2,
  PiggyBank,
  CheckCircle2,
  X,
} from 'lucide-react';
import { Employee, Service, FinancialEntry, PaymentMethod, OfficeSettings, AttendanceRecord, Settlement } from '../types';
import {
  formatCurrency,
  formatTimeArabic,
  getPaymentMethodLabel,
  getTodayDateString,
  shortName,
} from '../lib/formatters';
import {
  attendanceForDay,
  clockInFor,
  startBreak,
  endBreak,
  finishDay,
  workedMinutes,
  formatWorkedDuration,
} from '../lib/attendance';
import {
  computeCommission,
  commissionRateForEmployee,
  isEligibleForDailyCommission,
  buildRemainingDailySettlement,
  nextVoucherNo,
  employeeWallet,
} from '../lib/settlement';
import { makeT, validationMessage } from '../lib/i18n';
import { validateAmount, FIELD_LIMITS } from '../lib/validation';
import { useToast } from './Toast';
import { ConfirmModal } from './ConfirmModal';
import { EmployeeSwitcherModal } from './employee/EmployeeSwitcherModal';
import { MyEntriesLog } from './employee/MyEntriesLog';

import { FieldCounter } from './FieldCounter';
interface EmployeePortalProps {
  activeEmployee: Employee | null;
  employees: Employee[];
  services: Service[];
  entries: FinancialEntry[];
  settings: OfficeSettings;
  attendance: AttendanceRecord[];
  settlements: Settlement[];
  isTodayClosed: boolean;
  currentRole: 'admin' | 'employee' | null;
  onSelectEmployee: (empId: string) => void;
  onVerifyEmployeePin: (employeeId: string, pin: string) => Promise<boolean>;
  onAddEntry: (data: {
    employeeId: string;
    employeeName: string;
    serviceId: string;
    serviceName: string;
    amount: number;
    paymentMethod: PaymentMethod;
    statement?: string;
    notes?: string;
  }) => void;
  onAddAttendance: (record: AttendanceRecord) => void;
  onUpdateAttendance: (record: AttendanceRecord) => void;
  onAddSettlement: (settlement: Settlement) => void;
  onUpdateSettlement: (settlement: Settlement) => void;
  onSwitchToAdmin: () => void;
  onLogout?: () => void;
}

export const EmployeePortal: React.FC<EmployeePortalProps> = ({
  activeEmployee,
  employees,
  services,
  entries,
  settings,
  attendance,
  settlements,
  isTodayClosed,
  currentRole,
  onSelectEmployee,
  onVerifyEmployeePin,
  onAddEntry,
  onAddAttendance,
  onUpdateAttendance,
  onAddSettlement,
  onUpdateSettlement,
  onSwitchToAdmin,
  onLogout,
}) => {
  const today = getTodayDateString();
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';

  // Selected Service & Form state
  const [selectedServiceId, setSelectedServiceId] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [statement, setStatement] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  const [showEmployeeSwitcherModal, setShowEmployeeSwitcherModal] = useState<boolean>(!activeEmployee);
  const { showSuccess, showError } = useToast();

  // اليوم الموثّق: تسجيل دخول، استراحة، إنهاء الدوام، وتأكيد استلام المستحقات
  const [confirmFinishDay, setConfirmFinishDay] = useState<boolean>(false);
  const [pendingSettlement, setPendingSettlement] = useState<Settlement | null>(null);
  const [nowTick, setNowTick] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const myAttendanceToday = activeEmployee
    ? attendanceForDay(attendance, activeEmployee.id, today)
    : null;
  const showWorkdayBar =
    !!activeEmployee &&
    (!!activeEmployee.contract?.requiresAttendance || isEligibleForDailyCommission(activeEmployee));
  const rate = activeEmployee ? commissionRateForEmployee(activeEmployee) : 0;
  const eligibleForCommission = !!activeEmployee && isEligibleForDailyCommission(activeEmployee);

  // Active services
  const activeServices = services.filter((s) => s.isActive);
  const activeEmployeesList = employees.filter((e) => e.isActive);

  // Filter entries to ONLY THIS EMPLOYEE for TODAY
  const myTodayEntries = entries.filter(
    (e) => e.date === today && activeEmployee && e.employeeId === activeEmployee.id
  );

  // Employee stats for today
  const myTodayRevenue = myTodayEntries.reduce((sum, e) => sum + e.amount, 0);
  const todayEarned = eligibleForCommission ? computeCommission(myTodayEntries, rate) : 0;
  const wallet = activeEmployee
    ? employeeWallet(settlements, activeEmployee.id)
    : { earnedTotal: 0, pendingTotal: 0, confirmedTotal: 0, paidTotal: 0, pendingCount: 0 };
  const myTodayCash = myTodayEntries
    .filter((e) => e.paymentMethod === 'cash')
    .reduce((sum, e) => sum + e.amount, 0);
  const myTodayCard = myTodayEntries
    .filter((e) => e.paymentMethod === 'card')
    .reduce((sum, e) => sum + e.amount, 0);

  // Handle selecting a service card
  const handleSelectService = (srv: Service) => {
    // الضغط مرة ثانية على الخدمة المختارة يلغي الاختيار (تُسجَّل عندها معاملة مستحدثة)
    if (selectedServiceId === srv.id) {
      setSelectedServiceId('');
      return;
    }
    setSelectedServiceId(srv.id);
    setAmount(srv.defaultPrice.toString());
  };

  // ===== اليوم الموثّق: تسجيل دخول / استراحة / إنهاء الدوام =====
  const handleClockIn = () => {
    if (!activeEmployee) {
      showError(t('alertSelectEmployee'));
      setShowEmployeeSwitcherModal(true);
      return;
    }
    if (myAttendanceToday) {
      showError(t('alreadySettledToday'));
      return;
    }
    const rec = clockInFor(activeEmployee.id, today);
    onAddAttendance(rec);
    showSuccess(t('clockInDoneToast'));
  };

  const handleToggleBreak = () => {
    if (!activeEmployee || !myAttendanceToday) {
      showError(t('needClockInFirst'));
      return;
    }
    if (myAttendanceToday.status === 'break') {
      onUpdateAttendance(endBreak(myAttendanceToday));
    } else if (myAttendanceToday.status === 'working') {
      onUpdateAttendance(startBreak(myAttendanceToday));
    }
  };

  const handleConfirmFinishDay = () => {
    if (!activeEmployee || !myAttendanceToday) {
      showError(t('needClockInFirst'));
      return;
    }
    setConfirmFinishDay(false);
    const finished = finishDay(myAttendanceToday);
    const exists = attendance.some((r) => r.id === myAttendanceToday.id);
    if (exists) {
      onUpdateAttendance(finished);
    } else {
      onAddAttendance(finished);
    }
    showSuccess(t('dayFinishedToast'));

    if (eligibleForCommission && myTodayRevenue > 0) {
      const newSettlement = buildRemainingDailySettlement({
        employee: activeEmployee,
        entries: myTodayEntries,
        settlements,
        date: today,
        voucherNo: nextVoucherNo(today, settlements),
        createdAt: new Date().toISOString(),
      });
      if (newSettlement) {
        onAddSettlement(newSettlement);
        showSuccess(t('settlementCreatedToast', { name: activeEmployee.name }));
        setPendingSettlement(newSettlement);
      }
    } else if (eligibleForCommission && myTodayRevenue === 0) {
      showError(t('noEntriesTodayCannotSettle'));
    }
  };

  const handleConfirmReceipt = () => {
    if (!pendingSettlement) return;
    onUpdateSettlement({
      ...pendingSettlement,
      status: 'confirmed',
      employeeConfirmedAt: new Date().toISOString(),
    });
    setPendingSettlement(null);
    showSuccess(t('receiptConfirmedToast'));
  };

  const handleSubmitEntry = (e: React.FormEvent) => {
    e.preventDefault();

    if (!activeEmployee) {
      showError(t('alertSelectEmployee'));
      setShowEmployeeSwitcherModal(true);
      return;
    }

    if (isTodayClosed && settings.autoLockClosedDays !== false) {
      showError(t('alertDayClosed'));
      return;
    }

    // الخدمة اختيارية كما في نافذة التسجيل السريع (F2): بدونها تُسجَّل «معاملة مستحدثة»
    const srv = services.find((s) => s.id === selectedServiceId);
    const serviceName = srv ? srv.name : t('feUntitledService');

    const amountResult = validateAmount(amount);
    if (!amountResult.isValid) {
      showError(validationMessage(amountResult.code, t) || t('alertValidAmount'));
      return;
    }
    const numAmount = parseFloat(amount);

    onAddEntry({
      employeeId: activeEmployee.id,
      employeeName: activeEmployee.name,
      serviceId: srv ? srv.id : 'ad-hoc',
      serviceName,
      amount: numAmount,
      paymentMethod,
      statement: statement.trim() || undefined,
      notes: notes.trim() || undefined,
    });

    // Reset Form
    setSelectedServiceId('');
    setAmount('');
    setStatement('');
    setNotes('');

    showSuccess(
      t('entrySavedToast', {
        name: serviceName,
        amount: formatCurrency(numAmount, settings.currency, lang),
      })
    );
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Top Banner & Employee Switcher Bar */}
      <div className="bg-blue-800 rounded-xl p-6 text-white relative overflow-hidden">

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="w-14 h-14 rounded-xl flex items-center justify-center font-extrabold text-xl border-2 border-white/20 text-white shrink-0"
              style={{ backgroundColor: activeEmployee?.color || 'var(--oc-blue-600)' }}
            >
              {activeEmployee ? activeEmployee.name.charAt(0) : '?'}
            </div>
            <div className="min-w-0">
              <h1 className="text-xl md:text-2xl font-black truncate" title={activeEmployee?.name}>
                {activeEmployee ? shortName(activeEmployee.name) : t('pleaseSelectEmployee')}
              </h1>
              <p className="text-xs text-blue-100/80 mt-1">
                {t('portalSubtitle')}
              </p>
            </div>
          </div>

          {/* Single Icon/Button for Switching Accounts & Administration */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setShowEmployeeSwitcherModal(true)}
              className="bg-white/15 hover:bg-white/25 text-white border border-white/20 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer backdrop-blur-xs"
              title={t('switchAccount')}
            >
              <UserCheck className="w-4.5 h-4.5 text-blue-200" />
              <span>{t('switchAccount')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Workday Bar: attendance + live wallet */}
      {showWorkdayBar && activeEmployee && (
        <div className="bg-white rounded-xl border border-slate-100 p-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h2 className="text-base font-black text-slate-900">{t('myWorkdayTitle')}</h2>
                {myAttendanceToday ? (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      myAttendanceToday.status === 'done'
                        ? 'bg-slate-100 text-slate-500'
                        : myAttendanceToday.status === 'break'
                          ? 'bg-amber-50 text-amber-600'
                          : 'bg-emerald-50 text-emerald-600'
                    }`}
                  >
                    {myAttendanceToday.status === 'done'
                      ? t('statusDayDone')
                      : myAttendanceToday.status === 'break'
                        ? t('statusOnBreak')
                        : t('statusWorking')}
                  </span>
                ) : (
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-50 text-slate-400">
                    {t('statusNotStarted')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  {myAttendanceToday ? (
                    <>
                      {t('clockedInAt')} {formatTimeArabic(myAttendanceToday.clockIn)}
                    </>
                  ) : (
                    t('notClockedInYet')
                  )}
                </span>
                {myAttendanceToday && (
                  <span className="flex items-center gap-1.5 font-bold text-slate-700">
                    <CalendarCheck2 className="w-3.5 h-3.5 text-blue-500" />
                    {t('workedHoursLabel')}: {formatWorkedDuration(workedMinutes(myAttendanceToday, new Date(nowTick)))}
                  </span>
                )}
                {eligibleForCommission && (
                  <>
                    <span className="flex items-center gap-1.5">
                      <PiggyBank className="w-3.5 h-3.5 text-blue-500" />
                      {t('myCommissionRate')}: <b className="text-blue-700">{(rate * 100).toFixed(0)}%</b>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Banknote className="w-3.5 h-3.5 text-emerald-500" />
                      {t('myTodayEarned')}:
                      <b className="text-emerald-600 dir-ltr">{formatCurrency(todayEarned, settings.currency, lang)}</b>
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!myAttendanceToday && (
                <button
                  onClick={handleClockIn}
                  className="px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 transition-all flex items-center gap-2 cursor-pointer shadow-xs"
                >
                  <LogIn className="w-4 h-4" />
                  {t('clockInBtn')}
                </button>
              )}
              {myAttendanceToday && myAttendanceToday.status !== 'done' && (
                <>
                  <button
                    onClick={handleToggleBreak}
                    className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shadow-xs ${
                      myAttendanceToday.status === 'break'
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100'
                    }`}
                  >
                    <Coffee className="w-4 h-4" />
                    {myAttendanceToday.status === 'break' ? t('endBreakBtn') : t('startBreakBtn')}
                  </button>
                  <button
                    onClick={() => setConfirmFinishDay(true)}
                    disabled={isTodayClosed}
                    className="px-4 py-2.5 bg-blue-700 text-white rounded-xl text-xs font-bold hover:bg-blue-800 transition-all flex items-center gap-2 cursor-pointer shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <CalendarCheck2 className="w-4 h-4" />
                    {t('finishDayBtn')}
                  </button>
                </>
              )}
              {myAttendanceToday && myAttendanceToday.status === 'done' && (
                <span className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-50 text-slate-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  {t('dayFinishedBadge')}
                </span>
              )}
            </div>
          </div>

          {/* Live Wallet Summary */}
          {eligibleForCommission && (
            <div className="mt-4 pt-4 border-t border-dashed border-slate-200">
              <div className="bg-slate-50 rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-white border border-slate-100 rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-[11px] text-slate-400 font-medium block">{t('myTodayEarned')}</span>
                    <div className="text-lg font-extrabold text-blue-700 dir-ltr">{formatCurrency(todayEarned, settings.currency, lang)}</div>
                  </div>
                  <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                    <PiggyBank className="w-4.5 h-4.5" />
                  </div>
                </div>
                <div className="bg-white border border-slate-100 rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-[11px] text-slate-400 font-medium block">{t('walletPending')}</span>
                    <div className="text-lg font-extrabold text-amber-600 dir-ltr">{formatCurrency(wallet.pendingTotal, settings.currency, lang)}</div>
                    {wallet.pendingCount > 0 && (
                      <span className="text-[11px] text-amber-500 font-bold">{t('waitingConfirmationBadge', { count: wallet.pendingCount })}</span>
                    )}
                  </div>
                  <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <Clock className="w-4.5 h-4.5" />
                  </div>
                </div>
                <div className="bg-white border border-slate-100 rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="space-y-0.5 min-w-0">
                    <span className="text-[11px] text-slate-400 font-medium block">{t('walletConfirmedPaid')}</span>
                    <div className="text-lg font-extrabold text-emerald-600 dir-ltr">{formatCurrency(wallet.confirmedTotal + wallet.paidTotal, settings.currency, lang)}</div>
                    <span className="text-[11px] text-slate-400 font-medium">{t('totalEarnedEver', { total: formatCurrency(wallet.earnedTotal, settings.currency, lang) })}</span>
                  </div>
                  <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4.5 h-4.5" />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Employee Personal Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-100 flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-xs text-slate-400 font-medium">{t('mySalesToday')}</span>
            <div className="text-xl font-extrabold text-slate-900 dir-ltr text-right">
              {formatCurrency(myTodayRevenue, settings.currency, lang)}
            </div>
            <span className="text-xs text-emerald-600 font-bold block">
              {t('totalEntriesToday', { count: myTodayEntries.length })}
            </span>
          </div>
          <div className="w-12 h-12 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <Receipt className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-100 flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-xs text-slate-400 font-medium">{t('cashWithMe')}</span>
            <div className="text-xl font-extrabold text-slate-900 dir-ltr text-right">
              {formatCurrency(myTodayCash, settings.currency, lang)}
            </div>
            <span className="text-xs text-slate-400 font-medium block">{t('cashHandover')}</span>
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Banknote className="w-6 h-6" />
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-100 flex items-center justify-between">
          <div className="space-y-1">
            <span className="text-xs text-slate-400 font-medium">{t('cardTransfersCollected')}</span>
            <div className="text-xl font-extrabold text-slate-900 dir-ltr text-right">
              {formatCurrency(myTodayCard, settings.currency, lang)}
            </div>
            <span className="text-xs text-slate-400 font-medium block">{t('transfersCardHint')}</span>
          </div>
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <CreditCard className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Main Grid: Form for Entry + My Personal Entries Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left/Main Column: Entry Form */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <PlusCircle className="w-5 h-5 text-blue-600" />
              <h2 className="text-base font-bold text-slate-900">{t('newEntryTitle')}</h2>
            </div>
            <span className="text-xs text-slate-400 font-medium">
              {t('responsibleEmployee', { name: activeEmployee?.name || t('notSelected') })}
            </span>
          </div>

          <form onSubmit={handleSubmitEntry} className="space-y-5">
            {/* Quick Service Selector Grid */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">{t('chooseService')}</label>
              {activeServices.length > 0 && (
                <p className="text-xs text-slate-500">{t('portalAdHocHint')}</p>
              )}
              {activeServices.length === 0 && (
                <p className="text-xs font-medium text-slate-700 bg-slate-50 border border-dashed border-slate-300 rounded-xl px-4 py-3">
                  {t('noServicesYet')}
                </p>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto p-1">
                {activeServices.map((srv) => {
                  const isSelected = selectedServiceId === srv.id;
                  return (
                    <button
                      type="button"
                      key={srv.id}
                      onClick={() => handleSelectService(srv)}
                      className={`p-3 rounded-2xl text-right border transition-all cursor-pointer flex flex-col justify-between h-20 ${
                        isSelected
                          ? 'bg-blue-600 border-blue-400 ring-2 ring-blue-500/40 text-white'
                          : 'bg-white border-slate-100 hover:bg-slate-50 text-slate-900'
                      }`}
                    >
                      <span className={`text-sm font-bold line-clamp-1 ${isSelected ? 'text-white' : 'text-slate-900'}`}>{srv.name}</span>
                      <span className={`text-xs font-extrabold dir-ltr text-right ${isSelected ? 'text-amber-300' : 'text-slate-600'}`}>
                        {formatCurrency(srv.defaultPrice, settings.currency, lang)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Price & Payment Method */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">{t('amountWithCurrency', { currency: settings.currency })}</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-4 py-2.5 bg-slate-100 dark:bg-blue-950/80 border border-slate-200 dark:border-blue-900 rounded-xl text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">{t('paymentMethodColon')}</label>
                <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-blue-950/90 border border-transparent dark:border-blue-900 p-1 rounded-xl">
                  {(['cash', 'card', 'transfer'] as PaymentMethod[]).map((pm) => (
                    <button
                      type="button"
                      key={pm}
                      onClick={() => setPaymentMethod(pm)}
                      className={`py-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                        paymentMethod === pm
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-blue-200 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <span>{getPaymentMethodLabel(pm, lang)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Statement / Customer Note */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-200 block">{t('statementOptionalLabel')}</label>
              <input
                type="text"
                value={statement}
                maxLength={FIELD_LIMITS.statement}
                onChange={(e) => setStatement(e.target.value)}
                placeholder={t('portalStatementPlaceholder')}
                className="w-full px-4 py-2.5 bg-slate-100 dark:bg-blue-950/80 border border-slate-200 dark:border-blue-900 rounded-xl text-xs text-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <FieldCounter value={statement} max={FIELD_LIMITS.statement} />
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isTodayClosed}
              className={`w-full py-3.5 rounded-xl text-xs font-extrabold text-white transition-all flex items-center justify-center gap-2 cursor-pointer ${
                isTodayClosed
                  ? 'bg-slate-400 dark:bg-slate-700 shadow-none cursor-not-allowed'
                  : 'bg-blue-600 hover:bg-blue-500 shadow-blue-500/20 active:scale-98'
              }`}
            >
              <PlusCircle className="w-4 h-4" />
              <span>{t('recordInMyName')}</span>
            </button>
          </form>
        </div>

        {/* Right Column: Personal Entries Log (Only Active Employee Records) */}
        <MyEntriesLog t={t} entries={myTodayEntries} settings={settings} />
      </div>

      {/* Employee Switcher Modal */}
      {showEmployeeSwitcherModal && (
        <EmployeeSwitcherModal
          t={t}
          employees={activeEmployeesList}
          activeEmployee={activeEmployee}
          currentRole={currentRole}
          onSelectEmployee={onSelectEmployee}
          onVerifyEmployeePin={onVerifyEmployeePin}
          onSwitchToAdmin={onSwitchToAdmin}
          onLogout={onLogout}
          onClose={() => setShowEmployeeSwitcherModal(false)}
        />
      )}
      {/* Finish Day Confirmation */}
      {confirmFinishDay && (
        <ConfirmModal
          isOpen={confirmFinishDay}
          title={t('confirmFinishDayTitle')}
          message={t('confirmFinishDayMessage')}
          confirmText={t('finishDayBtn')}
          onConfirm={handleConfirmFinishDay}
          onClose={() => setConfirmFinishDay(false)}
          isDanger={false}
        />
      )}

      {/* Receipt Confirmation Modal: المستحقات قيد الانتظار حتى يؤكد الموظف الاستلام */}
      {pendingSettlement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl border border-slate-100 p-6 space-y-5">
            <div className="text-center space-y-1">
              <div className="w-14 h-14 mx-auto bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center">
                <PiggyBank className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-bold text-slate-900">{t('confirmReceiptTitle')}</h3>
              <p className="text-xs text-slate-500">{t('confirmReceiptSubtitle')}</p>
            </div>

            <div className="bg-blue-800 rounded-xl p-5 text-white text-center relative overflow-hidden">
              <span className="text-xs text-blue-100/80 font-medium block">{t('receiptVoucher')}</span>
              <span className="text-lg font-black block mt-0.5 dir-ltr">{pendingSettlement.voucherNo}</span>
              <div className="mt-3 text-3xl font-black dir-ltr">{formatCurrency(pendingSettlement.amount, settings.currency, lang)}</div>
              <span className="text-[11px] text-blue-100/80 mt-1 block">
                {t('commissionFor', { name: activeEmployee?.name || '' })} — {(rate * 100).toFixed(0)}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleConfirmReceipt}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-sm font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-xs"
              >
                <CheckCircle2 className="w-5 h-5" />
                {t('confirmReceiptBtn')}
              </button>
              <button
                onClick={() => setPendingSettlement(null)}
                className="px-4 py-3 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-sm font-bold transition-all flex items-center gap-2 cursor-pointer"
              >
                <X className="w-4 h-4" />
                {t('confirmLaterBtn')}
              </button>
            </div>
            <p className="text-[11px] text-slate-400 text-center leading-relaxed">{t('receiptConfirmNote')}</p>
          </div>
        </div>
      )}
    </div>
  );
};
