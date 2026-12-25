/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * واجهة الموظف: ثلاثة أقسام.
 * - اليوم: الدوام، تسجيل معاملة، ويومية اليوم.
 * - سجلاتي: المعاملات والمستحقات والدوام السابقة.
 * - حسابي: الرمز السري، اللغة والمظهر، التبديل والخروج.
 */
import React, { useEffect, useRef, useState } from 'react';
import { AttendanceRecord, Employee, FinancialEntry, OfficeSettings, PaymentMethod, Service, Settlement } from '../types';
import { attendanceForDay, clockInFor, endBreak, finishDay, startBreak } from '../lib/attendance';
import type { EmployeePrefs } from '../lib/employeePrefs';
import { formatCurrency, getTodayDateString, shortName } from '../lib/formatters';
import { makeT } from '../lib/i18n';
import {
  buildRemainingDailySettlement,
  commissionRateForEmployee,
  computeCommission,
  isEligibleForDailyCommission,
  nextVoucherNo,
  round2,
} from '../lib/settlement';
import { ConfirmModal } from './ConfirmModal';
import { useToast } from './Toast';
import { DayLedger } from './employee/DayLedger';
import { EmployeeSwitcherModal } from './employee/EmployeeSwitcherModal';
import { EntryDraft, EntryForm } from './employee/EntryForm';
import { ChangePinResult, MyAccount } from './employee/MyAccount';
import { MyEntriesLog } from './employee/MyEntriesLog';
import { MyRecords, RecordsSection } from './employee/MyRecords';
import { ReceiptModal } from './employee/ReceiptModal';
import { WorkdayStrip } from './employee/WorkdayStrip';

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
  onAddEntry: (entry: {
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
  onChangePin: (currentPin: string, newPin: string) => Promise<ChangePinResult>;
  onUpdatePrefs: (prefs: EmployeePrefs) => void;
  onSwitchToAdmin: () => void;
  onLogout: () => void;
}

type PortalTab = 'today' | 'records' | 'account';
const TABS: PortalTab[] = ['today', 'records', 'account'];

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
  onChangePin,
  onUpdatePrefs,
  onSwitchToAdmin,
  onLogout,
}) => {
  const today = getTodayDateString();
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';
  const { showSuccess, showError } = useToast();

  const [tab, setTab] = useState<PortalTab>('today');
  const [recordsSection, setRecordsSection] = useState<RecordsSection>('entries');
  const [showEmployeeSwitcherModal, setShowEmployeeSwitcherModal] = useState<boolean>(!activeEmployee);
  const [confirmFinishDay, setConfirmFinishDay] = useState<boolean>(false);
  const [pendingSettlement, setPendingSettlement] = useState<Settlement | null>(null);
  const [nowTick, setNowTick] = useState<number>(Date.now());
  const tabRefs = useRef<Partial<Record<PortalTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const now = new Date(nowTick);
  const myAttendanceToday = activeEmployee ? attendanceForDay(attendance, activeEmployee.id, today) : null;
  const rate = activeEmployee ? commissionRateForEmployee(activeEmployee) : 0;
  const eligibleForCommission = !!activeEmployee && isEligibleForDailyCommission(activeEmployee);

  const myTodayEntries = entries.filter((e) => e.date === today && e.employeeId === activeEmployee?.id);
  const myTodayRevenue = myTodayEntries.reduce((sum, e) => sum + e.amount, 0);
  const myPendingDues = settlements.filter((s) => s.employeeId === activeEmployee?.id && s.status === 'pending');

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

  const handleSubmitEntry = (draft: EntryDraft): boolean => {
    if (!activeEmployee) {
      showError(t('alertSelectEmployee'));
      setShowEmployeeSwitcherModal(true);
      return false;
    }
    if (isTodayClosed && settings.autoLockClosedDays !== false) {
      showError(t('alertDayClosed'));
      return false;
    }
    onAddEntry({ employeeId: activeEmployee.id, employeeName: activeEmployee.name, ...draft });
    showSuccess(
      t('entrySavedToast', { name: draft.serviceName, amount: formatCurrency(draft.amount, settings.currency, lang) })
    );
    return true;
  };

  const tabLabel: Record<PortalTab, string> = {
    today: t('tabToday'),
    records: t('tabRecords'),
    account: t('tabAccount'),
  };

  // السهم المتجه مع اتجاه القراءة ينتقل للتبويب التالي
  const handleTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.key === (lang === 'ar' ? 'ArrowLeft' : 'ArrowRight') ? 1 : -1;
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-slate-200">
        <div role="tablist" aria-label={t('tabsLabel')} onKeyDown={handleTabKey} className="flex gap-6">
          {TABS.map((value) => (
            <button
              key={value}
              ref={(el) => {
                tabRefs.current[value] = el;
              }}
              type="button"
              role="tab"
              id={`portal-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={`portal-panel-${value}`}
              tabIndex={tab === value ? 0 : -1}
              onClick={() => setTab(value)}
              className={`oc-tab -mb-px pb-3 text-lg font-black cursor-pointer ${tab === value ? 'is-active text-slate-900' : 'text-slate-500'}`}
            >
              {tabLabel[value]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 pb-3 min-w-0 text-sm">
          <span className="font-bold text-slate-900 truncate" title={activeEmployee?.name}>
            {activeEmployee ? shortName(activeEmployee.name) : t('pleaseSelectEmployee')}
          </span>
          <button
            type="button"
            onClick={() => setShowEmployeeSwitcherModal(true)}
            className="shrink-0 text-slate-600 underline underline-offset-4 hover:text-slate-900 cursor-pointer"
          >
            {t('switchAccount')}
          </button>
        </div>
      </div>

      {/* يبقى مركّباً عند التنقل حتى لا تضيع معاملة لم تُحفظ */}
      <div role="tabpanel" id="portal-panel-today" aria-labelledby="portal-tab-today" hidden={tab !== 'today'} className="space-y-6">
        {activeEmployee && (
          <WorkdayStrip
            t={t}
            lang={lang}
            record={myAttendanceToday}
            now={now}
            onClockIn={handleClockIn}
            onToggleBreak={handleToggleBreak}
            onFinish={() => setConfirmFinishDay(true)}
          />
        )}

        {myPendingDues.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-sm text-amber-700">
            <span>
              {t('duesWaitingNotice', {
                count: myPendingDues.length,
                total: formatCurrency(round2(myPendingDues.reduce((sum, s) => sum + s.amount, 0)), settings.currency, lang),
              })}
            </span>
            <button
              type="button"
              onClick={() => {
                setRecordsSection('dues');
                setTab('records');
              }}
              className="font-bold underline underline-offset-4 cursor-pointer"
            >
              {t('duesReview')}
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7">
            <EntryForm
              t={t}
              services={services.filter((s) => s.isActive)}
              settings={settings}
              isTodayClosed={isTodayClosed}
              onSubmit={handleSubmitEntry}
            />
          </div>
          <div className="lg:col-span-5 space-y-6">
            <DayLedger
              t={t}
              entries={myTodayEntries}
              settings={settings}
              commission={eligibleForCommission ? { rate, amount: computeCommission(myTodayEntries, rate) } : null}
            />
            <MyEntriesLog t={t} entries={myTodayEntries} settings={settings} />
          </div>
        </div>
      </div>

      <div role="tabpanel" id="portal-panel-records" aria-labelledby="portal-tab-records" hidden={tab !== 'records'}>
        {tab === 'records' && activeEmployee && (
          <MyRecords
            key={activeEmployee.id}
            t={t}
            employee={activeEmployee}
            entries={entries}
            settlements={settlements}
            attendance={attendance}
            settings={settings}
            today={today}
            now={now}
            section={recordsSection}
            onSection={setRecordsSection}
            onConfirmReceipt={setPendingSettlement}
          />
        )}
      </div>

      <div role="tabpanel" id="portal-panel-account" aria-labelledby="portal-tab-account" hidden={tab !== 'account'}>
        {tab === 'account' && (
          <MyAccount
            key={activeEmployee?.id}
            t={t}
            settings={settings}
            isOwnSession={currentRole === 'employee' && !!activeEmployee}
            onChangePin={onChangePin}
            onUpdatePrefs={onUpdatePrefs}
            onSwitchAccount={() => setShowEmployeeSwitcherModal(true)}
            onLogout={onLogout}
          />
        )}
      </div>

      {showEmployeeSwitcherModal && (
        <EmployeeSwitcherModal
          t={t}
          employees={employees.filter((e) => e.isActive)}
          activeEmployee={activeEmployee}
          currentRole={currentRole}
          onSelectEmployee={onSelectEmployee}
          onVerifyEmployeePin={onVerifyEmployeePin}
          onSwitchToAdmin={onSwitchToAdmin}
          onLogout={onLogout}
          onClose={() => setShowEmployeeSwitcherModal(false)}
        />
      )}

      <ConfirmModal
        isOpen={confirmFinishDay}
        title={t('confirmFinishDayTitle')}
        message={t('confirmFinishDayMessage')}
        confirmText={t('finishDayBtn')}
        language={lang}
        onConfirm={handleConfirmFinishDay}
        onClose={() => setConfirmFinishDay(false)}
        isDanger={false}
      />

      {pendingSettlement && (
        <ReceiptModal
          t={t}
          settlement={pendingSettlement}
          settings={settings}
          onConfirm={handleConfirmReceipt}
          onClose={() => setPendingSettlement(null)}
        />
      )}
    </div>
  );
};
