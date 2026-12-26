/**
 * شاشة التقارير — ملخص مالي، أداء الموظفين، تحليل الخدمات،
 * وتقرير شهري مع تصفية بالمدى الزمني (اليوم/الأمس/الأسبوع/الشهر/مخصص) وطباعة.
 * @component
 * @param {Object} props
 * @param {FinancialEntry[]} props.entries - سجل المعاملات
 * @param {Expense[]} props.expenses - سجل المصروفات
 * @param {Employee[]} props.employees - قائمة الموظفين
 * @param {Service[]} props.services - قائمة الخدمات
 * @param {OfficeSettings} props.settings - اللغة والعملة
 * @param {Function} props.onPrintReport - طباعة تقرير
 */
import React, { useState } from 'react';
import {
  BarChart3,
  Printer,
  Users,
  Briefcase,
  Receipt,
  TrendingUp,
  Clock,
  FileSpreadsheet,
} from 'lucide-react';
import {
  AttendanceRecord,
  FinancialEntry,
  Settlement,
  Expense,
  Employee,
  Service,
  OfficeSettings,
} from '../types';
import {
  currencyDecimals,
  formatCurrency,
  getTodayDateString,
  getDateStringFrom,
  getPaymentMethodLabel,
  shortName,
  formatShortDate,
} from '../lib/formatters';
import { makeT, translations } from '../lib/i18n';
import { entryServiceName } from '../lib/adHoc';
import { COUNT_TOTAL, DATE, exportToExcel, MONEY, MONEY_TOTAL, PERCENT, TEXT, TIME } from '../lib/exportExcel';
import { commissionTotalForEntries, computeNetIncome, round2 } from '../lib/settlement';
import { breakMinutes, isMissingClockOut, workedMinutes } from '../lib/attendance';
import { buildAttendanceReport } from '../lib/attendanceReport';
import { isSalarySettlement } from '../lib/salary';
import { groupEntries, latestEntry, oldestFirst } from '../lib/reportGroups';
import { AttendanceReport } from './AttendanceReport';
import type { ReportPeriod } from './PrintableReport';

interface ReportsScreenProps {
  entries: FinancialEntry[];
  expenses: Expense[];
  employees: Employee[];
  services: Service[];
  attendance: AttendanceRecord[];
  settlements: Settlement[];
  settings: OfficeSettings;
  onUpdateAttendance: (record: AttendanceRecord) => void;
  onPrintReport: (reportType: string, filteredEntries: FinancialEntry[], filteredExpenses: Expense[], title: string, period: ReportPeriod) => void;
}

export const ReportsScreen: React.FC<ReportsScreenProps> = ({
  entries,
  expenses,
  employees,
  services,
  attendance,
  settlements,
  settings,
  onUpdateAttendance,
  onPrintReport,
}) => {
  const today = getTodayDateString();
  const t = makeT(settings.language);
  const lang = settings.language ?? 'ar';

  const [dateFilter, setDateFilter] = useState<'today' | 'yesterday' | 'week' | 'month' | 'custom'>('today');
  const [customStart, setCustomStart] = useState<string>(today);
  const [customEnd, setCustomEnd] = useState<string>(today);
  const [activeTab, setActiveTab] = useState<'summary' | 'employees' | 'services' | 'attendance' | 'monthly'>('summary');

  // Compute start & end dates based on filter
  const getFilterRange = () => {
    const now = new Date();
    if (dateFilter === 'today') {
      return { start: today, end: today, label: t('rangeToday') };
    }
    if (dateFilter === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const y = getDateStringFrom(d);
      return { start: y, end: y, label: t('rangeYesterday') };
    }
    if (dateFilter === 'week') {
      const d = new Date();
      d.setDate(d.getDate() - 6);
      const w = getDateStringFrom(d);
      return { start: w, end: today, label: t('rangeWeek') };
    }
    if (dateFilter === 'month') {
      const startOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      return { start: startOfMonth, end: today, label: t('rangeMonth') };
    }
    return { start: customStart, end: customEnd, label: t('rangeCustom', { start: customStart, end: customEnd }) };
  };

  const range = getFilterRange();

  // Filter entries and expenses for selected date range
  const filteredEntries = entries.filter(
    (e) => e.date >= range.start && e.date <= range.end
  );
  const filteredExpenses = expenses.filter(
    (ex) => ex.date >= range.start && ex.date <= range.end
  );

  // The monthly/settlement tab ALWAYS uses the current calendar month,
  // independent of the selected dateFilter (per completion plan P1.4)
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const monthEntries = entries.filter((e) => e.date >= monthStart && e.date <= today);
  const monthExpenses = expenses.filter((ex) => ex.date >= monthStart && ex.date <= today);
  const monthlyRevenue = monthEntries.reduce((sum, e) => sum + e.amount, 0);
  const monthlyCash = monthEntries
    .filter((e) => e.paymentMethod === 'cash')
    .reduce((sum, e) => sum + e.amount, 0);
  const monthlyCard = monthEntries
    .filter((e) => e.paymentMethod === 'card')
    .reduce((sum, e) => sum + e.amount, 0);
  const monthlyTransfer = monthEntries
    .filter((e) => e.paymentMethod === 'transfer')
    .reduce((sum, e) => sum + e.amount, 0);
  const monthlyTotalExpenses = monthExpenses.reduce((sum, ex) => sum + ex.amount, 0);
  const monthlyCommission = commissionTotalForEntries(monthEntries, employees, settlements);
  const monthlyNetIncome = monthlyRevenue - monthlyTotalExpenses - monthlyCommission;

  // بتاريخ الاعتماد: راتب الشهر المنتهي يُعتمد في الشهر التالي
  const monthlySalaries = round2(
    settlements
      .filter((s) => {
        if (!isSalarySettlement(s) || !s.createdAt) return false;
        const approvedOn = getDateStringFrom(new Date(s.createdAt));
        return approvedOn >= monthStart && approvedOn <= today;
      })
      .reduce((sum, s) => sum + s.amount, 0)
  );
  const attendanceRows = buildAttendanceReport(employees, attendance, range, today, now);

  // Financial totals
  const totalRevenue = filteredEntries.reduce((sum, e) => sum + e.amount, 0);
  const totalCash = filteredEntries
    .filter((e) => e.paymentMethod === 'cash')
    .reduce((sum, e) => sum + e.amount, 0);

  const totalExpenses = filteredExpenses.reduce((sum, ex) => sum + ex.amount, 0);
  const employeeCommission = commissionTotalForEntries(filteredEntries, employees, settlements);
  const netIncome = computeNetIncome(totalRevenue, totalExpenses, employeeCommission, currencyDecimals(settings.currency));

  // Employee breakdown
  const employeeReport = groupEntries(filteredEntries, employees, 'employeeId').map(({ id, record, entries: empEntries }) => {
    const revenue = empEntries.reduce((sum, e) => sum + e.amount, 0);
    const cash = empEntries
      .filter((e) => e.paymentMethod === 'cash')
      .reduce((sum, e) => sum + e.amount, 0);
    const card = empEntries
      .filter((e) => e.paymentMethod === 'card')
      .reduce((sum, e) => sum + e.amount, 0);
    const transfer = empEntries
      .filter((e) => e.paymentMethod === 'transfer')
      .reduce((sum, e) => sum + e.amount, 0);

    return {
      id,
      name: record ? record.name : latestEntry(empEntries).employeeName,
      color: record?.color ?? 'var(--color-slate-400)',
      entriesCount: empEntries.length,
      revenue,
      cash,
      card,
      transfer,
      sharePercentage: totalRevenue > 0 ? Math.round((revenue / totalRevenue) * 100) : 0,
    };
  }).sort((a, b) => b.revenue - a.revenue);

  // Service breakdown
  const serviceReport = groupEntries(filteredEntries, services, 'serviceId').map(({ id, record, entries: srvEntries }) => ({
    id,
    name: record ? record.name : entryServiceName(latestEntry(srvEntries), lang),
    // معاملة بلا خدمة أو خدمة محذوفة: لا قسم لها ولا سعر
    category: record ? record.category : null,
    defaultPrice: record ? record.defaultPrice : null,
    count: srvEntries.length,
    revenue: srvEntries.reduce((sum, e) => sum + e.amount, 0),
  })).sort((a, b) => b.count - a.count);

  const handleExportExcel = () => {
    const texts = translations[lang];
    if (activeTab === 'summary' || activeTab === 'monthly') {
      const monthly = activeTab === 'monthly';
      exportToExcel(settings, {
        name: t(monthly ? 'exportMonthlyName' : 'exportSummaryName'),
        period: monthly ? { start: monthStart, end: today } : range,
        headers: texts.exportSummaryHeaders,
        columns: [DATE, TIME, TEXT, TEXT, TEXT, MONEY_TOTAL, TEXT],
        rows: oldestFirst(monthly ? monthEntries : filteredEntries).map((e) => [
          e.date,
          e.time,
          e.employeeName,
          entryServiceName(e, lang),
          e.statement,
          e.amount,
          getPaymentMethodLabel(e.paymentMethod, lang),
        ]),
      });
    } else if (activeTab === 'employees') {
      exportToExcel(settings, {
        name: t('exportEmployeesName'),
        period: range,
        headers: texts.exportEmployeesHeaders,
        columns: [TEXT, COUNT_TOTAL, MONEY_TOTAL, MONEY_TOTAL, MONEY_TOTAL, MONEY_TOTAL, PERCENT],
        rows: employeeReport.map((emp) => [
          emp.name,
          emp.entriesCount,
          emp.revenue,
          emp.cash,
          emp.card,
          emp.transfer,
          emp.sharePercentage / 100,
        ]),
      });
    } else if (activeTab === 'services') {
      exportToExcel(settings, {
        name: t('exportServicesName'),
        period: range,
        headers: texts.exportServicesHeaders,
        columns: [TEXT, TEXT, COUNT_TOTAL, MONEY, MONEY_TOTAL],
        rows: serviceReport.map((srv) => [srv.name, srv.category, srv.count, srv.defaultPrice, srv.revenue]),
      });
    } else if (activeTab === 'attendance') {
      exportToExcel(settings, {
        name: t('exportAttendanceName'),
        period: range,
        headers: texts.exportAttendanceHeaders,
        columns: [TEXT, DATE, TIME, TIME, COUNT_TOTAL, COUNT_TOTAL],
        rows: attendanceRows.flatMap((row) =>
          [...row.records].sort((a, b) => `${a.date} ${a.clockIn}`.localeCompare(`${b.date} ${b.clockIn}`)).map((r) => {
            const missing = isMissingClockOut(r, today);
            return [row.employeeName, r.date, r.clockIn, r.clockOut, missing ? null : breakMinutes(r, now), missing ? null : workedMinutes(r, now)];
          })
        ),
      });
    }
  };

  const handlePrint = () => {
    if (activeTab === 'monthly') {
      onPrintReport(activeTab, monthEntries, monthExpenses, t('rangeMonth'), { start: monthStart, end: today });
    } else {
      onPrintReport(activeTab, filteredEntries, filteredExpenses, range.label, range);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Date Range Selection Bar */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-blue-600" />
              <span>{t('reportsPageTitle')}</span>
            </h2>
            <p className="text-xs text-slate-500">
              {t('reportsPageSubtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportExcel}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 px-3.5 py-2 rounded-xl text-xs font-bold border border-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>{t('exportExcel')}</span>
            </button>

            <button
              onClick={handlePrint}
              className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>{t('printReport')}</span>
            </button>
          </div>
        </div>

        {/* Date Filter Buttons Row */}
        <div className="flex items-center flex-wrap gap-2 pt-3 border-t border-slate-100">
          <button
            onClick={() => setDateFilter('today')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
              dateFilter === 'today'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('reportToday')}
          </button>

          <button
            onClick={() => setDateFilter('yesterday')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
              dateFilter === 'yesterday'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('reportYesterday')}
          </button>

          <button
            onClick={() => setDateFilter('week')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
              dateFilter === 'week'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('last7Days')}
          </button>

          <button
            onClick={() => setDateFilter('month')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
              dateFilter === 'month'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('monthlySettlementBtn')}
          </button>

          <button
            onClick={() => setDateFilter('custom')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all ${
              dateFilter === 'custom'
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            {t('customPeriod')}
          </button>

          {dateFilter === 'custom' && (
            <div className="flex items-center gap-2 ms-auto bg-slate-50 p-1 rounded-xl border">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="text-xs p-1 rounded"
              />
              <span className="text-xs text-slate-400">{t('toWord')}</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="text-xs p-1 rounded"
              />
            </div>
          )}
        </div>
      </div>

      {/* Primary KPI Summary Cards for Selected Filter Range */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80">
          <span className="text-xs font-bold text-slate-500 block mb-1">{t('totalRevenue')}</span>
          <span className="text-xl font-black text-slate-900 dir-ltr block">
            {formatCurrency(totalRevenue, settings.currency, lang)}
          </span>
          <span className="text-xs text-slate-400">{t('entriesCountLabel', { count: filteredEntries.length })}</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-emerald-200">
          <span className="text-xs font-bold text-emerald-800 block mb-1">{t('totalCashCollections')}</span>
          <span className="text-xl font-black text-emerald-900 dir-ltr block">
            {formatCurrency(totalCash, settings.currency, lang)}
          </span>
          <span className="text-xs text-emerald-700">
            {t('percentageOfPeriod', { pct: totalRevenue > 0 ? Math.round((totalCash / totalRevenue) * 100) : 0 })}
          </span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-rose-200">
          <span className="text-xs font-bold text-rose-600 block mb-1">{t('totalExpenses')}</span>
          <span className="text-xl font-black text-rose-500 dir-ltr block">
            {formatCurrency(totalExpenses, settings.currency, lang)}
          </span>
          <span className="text-xs text-rose-500">{t('expensesCountLabel', { count: filteredExpenses.length })}</span>
        </div>

        <div className="bg-blue-50 rounded-2xl p-4 border border-blue-200">
          <span className="text-xs font-bold text-blue-800 block mb-1">{t('netIncomeCard')}</span>
          <span className="text-xl font-black text-blue-700 dir-ltr block">
            {formatCurrency(netIncome, settings.currency, lang)}
          </span>
          {employeeCommission > 0 && (
            <span className="text-xs text-rose-600 font-bold block mt-1">
              {t('commissionDeductedLabel')} {formatCurrency(employeeCommission, settings.currency, lang)}
            </span>
          )}
          <span className="text-xs text-blue-700 font-medium">{t('netIncomeHint')}</span>
        </div>
      </div>

      {/* Tabs Switcher */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        <div className="flex border-b border-slate-200 bg-slate-50 overflow-x-auto">
          <button
            onClick={() => setActiveTab('summary')}
            className={`px-5 py-3 text-xs font-bold flex items-center gap-2 border-b-2 whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'summary'
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Receipt className="w-4 h-4" />
            <span>{t('tabSummary')}</span>
          </button>

          <button
            onClick={() => setActiveTab('employees')}
            className={`px-5 py-3 text-xs font-bold flex items-center gap-2 border-b-2 whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'employees'
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>{t('tabEmployees')}</span>
          </button>

          <button
            onClick={() => setActiveTab('services')}
            className={`px-5 py-3 text-xs font-bold flex items-center gap-2 border-b-2 whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'services'
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>{t('tabServices')}</span>
          </button>

          <button
            onClick={() => setActiveTab('attendance')}
            className={`px-5 py-3 text-xs font-bold flex items-center gap-2 border-b-2 whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'attendance'
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>{t('tabAttendance')}</span>
          </button>

          <button
            onClick={() => setActiveTab('monthly')}
            className={`px-5 py-3 text-xs font-bold flex items-center gap-2 border-b-2 whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'monthly'
                ? 'border-blue-600 text-blue-700 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>{t('tabSettlement')}</span>
          </button>
        </div>

        <div className="p-6">
          {/* TAB 1: Financial Summary */}
          {activeTab === 'summary' && (
            <div className="space-y-6">
              <h3 className="text-sm font-bold text-slate-900">
                {t('entriesTableForRange', { label: range.label })}
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-start text-xs">
                  <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3">{t('date')}</th>
                      <th className="px-4 py-3">{t('employee')}</th>
                      <th className="px-4 py-3">{t('service')}</th>
                      <th className="px-4 py-3">{t('statement')}</th>
                      <th className="px-4 py-3">{t('amount')}</th>
                      <th className="px-4 py-3">{t('paymentMethod')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredEntries.map((e) => (
                      <tr key={e.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-medium whitespace-nowrap">{formatShortDate(e.date, lang)}</td>
                        <td className="px-4 py-2.5 font-bold max-w-[11rem]">
                          <span className="block truncate" title={e.employeeName}>{shortName(e.employeeName)}</span>
                        </td>
                        <td className="px-4 py-2.5 max-w-[14rem]">
                          <span className="block truncate" title={entryServiceName(e, lang)}>{entryServiceName(e, lang)}</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-500 max-w-[12rem] truncate" title={e.statement || undefined}>{e.statement || '—'}</td>
                        <td className="px-4 py-2.5 font-black dir-ltr rtl:text-right whitespace-nowrap">
                          {formatCurrency(e.amount, settings.currency, lang)}
                        </td>
                        <td className="px-4 py-2.5 font-bold">{getPaymentMethodLabel(e.paymentMethod, lang)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: Employee Breakdown */}
          {activeTab === 'employees' && (
            <div className="space-y-6">
              <h3 className="text-sm font-bold text-slate-900">
                {t('employeeBreakdownTitle')}
              </h3>
              {employeeReport.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">{t('reportEmployeesEmpty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3">{t('thEmployeeName')}</th>
                        <th className="px-4 py-3">{t('thEntriesCount')}</th>
                        <th className="px-4 py-3">{t('thTotalRevenue')}</th>
                        <th className="px-4 py-3">{t('cash')}</th>
                        <th className="px-4 py-3">{t('card')}</th>
                        <th className="px-4 py-3">{t('transfer')}</th>
                        <th className="px-4 py-3">{t('thContribution')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {employeeReport.map((emp) => (
                        <tr key={emp.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-bold flex items-center gap-2">
                            <span
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: emp.color }}
                            ></span>
                            <span className="truncate" title={emp.name}>{shortName(emp.name)}</span>
                          </td>
                          <td className="px-4 py-3 font-semibold">{t('entriesCountUnit', { count: emp.entriesCount })}</td>
                          <td className="px-4 py-3 font-black text-slate-900 dir-ltr rtl:text-right">
                            {formatCurrency(emp.revenue, settings.currency, lang)}
                          </td>
                          <td className="px-4 py-3 text-emerald-700 font-bold dir-ltr rtl:text-right">
                            {formatCurrency(emp.cash, settings.currency, lang)}
                          </td>
                          <td className="px-4 py-3 text-blue-700 font-bold dir-ltr rtl:text-right">
                            {formatCurrency(emp.card, settings.currency, lang)}
                          </td>
                          <td className="px-4 py-3 text-slate-700 font-bold dir-ltr rtl:text-right">
                            {formatCurrency(emp.transfer, settings.currency, lang)}
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-700">
                            {emp.sharePercentage}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Services Breakdown */}
          {activeTab === 'services' && (
            <div className="space-y-6">
              <h3 className="text-sm font-bold text-slate-900">
                {t('servicesBreakdownTitle')}
              </h3>
              {serviceReport.length === 0 ? (
                <p className="py-10 text-center text-sm text-slate-500">{t('reportServicesEmpty')}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-start text-xs">
                    <thead className="bg-slate-50 text-slate-500 font-bold border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3">{t('thServiceName')}</th>
                        <th className="px-4 py-3">{t('thDepartment')}</th>
                        <th className="px-4 py-3">{t('thDefaultPrice')}</th>
                        <th className="px-4 py-3">{t('thUsageCount')}</th>
                        <th className="px-4 py-3">{t('thServiceIncome')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {serviceReport.map((srv) => (
                        <tr key={srv.id} className="hover:bg-slate-50">
                          <td className="px-4 py-3 font-bold max-w-[16rem]">
                            <span className="block truncate" title={srv.name}>{srv.name}</span>
                          </td>
                          <td className="px-4 py-3 text-slate-500">{srv.category === null ? '—' : srv.category || t('serviceNoCategory')}</td>
                          <td className="px-4 py-3 dir-ltr rtl:text-right">
                            {srv.defaultPrice === null ? '—' : formatCurrency(srv.defaultPrice, settings.currency, lang)}
                          </td>
                          <td className="px-4 py-3 font-bold text-slate-800">{t('timesUnit', { count: srv.count })}</td>
                          <td className="px-4 py-3 font-black text-emerald-800 dir-ltr rtl:text-right">
                            {formatCurrency(srv.revenue, settings.currency, lang)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'attendance' && (
            <div className="space-y-6">
              <h3 className="text-sm font-bold text-slate-900">
                {t('attendanceReportTitle')} — {range.label}
              </h3>
              <AttendanceReport rows={attendanceRows} today={today} now={now} lang={lang} onUpdateAttendance={onUpdateAttendance} />
            </div>
          )}

          {/* TAB 4: Settlement Table */}
          {activeTab === 'monthly' && (
            <div className="space-y-6">
              <div className="p-4 bg-slate-900 text-white rounded-xl space-y-2">
                <h4 className="font-bold text-sm text-emerald-400">{t('settlementTableTitle')}</h4>
                <p className="text-xs text-slate-300">
                  {t('settlementSubtitle')}
                </p>
                <p className="text-xs text-emerald-300 font-bold dir-ltr">{monthStart} → {today}</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-slate-50 p-4 rounded-xl border space-y-3 text-xs">
                  <h5 className="font-bold text-slate-800 border-b pb-2">{t('collectionsByMethod')}</h5>
                  <div className="flex justify-between py-1 border-b">
                    <span>{t('totalCashLabel')}</span>
                    <strong className="text-emerald-700 dir-ltr">{formatCurrency(monthlyCash, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span>{t('totalCardMadaLabel')}</span>
                    <strong className="text-blue-700 dir-ltr">{formatCurrency(monthlyCard, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b">
                    <span>{t('totalBankTransferLabel')}</span>
                    <strong className="text-slate-700 dir-ltr">{formatCurrency(monthlyTransfer, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-2 font-black text-sm text-slate-900">
                    <span>{t('totalPeriodIncome')}</span>
                    <strong className="dir-ltr">{formatCurrency(monthlyRevenue, settings.currency, lang)}</strong>
                  </div>
                </div>

                <div className="bg-slate-50 p-4 rounded-xl border space-y-3 text-xs">
                  <h5 className="font-bold text-slate-800 border-b pb-2">{t('finalSettlementTitle')}</h5>
                  <div className="flex justify-between py-1 border-b">
                    <span>{t('totalRevenueColon')}</span>
                    <strong className="text-slate-800 dir-ltr">{formatCurrency(monthlyRevenue, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b text-rose-800">
                    <span>{t('deductExpenses')}</span>
                    <strong className="dir-ltr">- {formatCurrency(monthlyTotalExpenses, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-1 border-b text-rose-800">
                    <span>{t('commissionDeducted')}</span>
                    <strong className="dir-ltr">- {formatCurrency(monthlyCommission, settings.currency, lang)}</strong>
                  </div>
                  <div className="flex justify-between py-2 font-black text-sm text-emerald-800 bg-emerald-100 p-2 rounded-lg">
                    <span>{t('netProfitSettlement')}</span>
                    <strong className="dir-ltr">{formatCurrency(monthlyNetIncome, settings.currency, lang)}</strong>
                  </div>
                  {monthlySalaries > 0 && (
                    <>
                      <div className="flex justify-between py-1 border-b text-rose-800">
                        <span>{t('salariesApprovedMonth')}</span>
                        <strong className="dir-ltr">- {formatCurrency(monthlySalaries, settings.currency, lang)}</strong>
                      </div>
                      <div className="flex justify-between py-2 font-black text-sm text-slate-900">
                        <span>{t('netAfterSalaries')}</span>
                        <strong className="dir-ltr">{formatCurrency(round2(monthlyNetIncome - monthlySalaries), settings.currency, lang)}</strong>
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
