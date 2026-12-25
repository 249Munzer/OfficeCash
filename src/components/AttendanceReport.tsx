/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** تقرير الدوام: صف لكل موظف، ويُفتح على أيامه (الحضور والانصراف والاستراحات). */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { breakMinutes, correctClockOut, earliestClockOut, formatWorkedDuration, isMissingClockOut, workedMinutes } from '../lib/attendance';
import type { AttendanceSummary } from '../lib/attendanceReport';
import { formatShortDate, formatTimeArabic } from '../lib/formatters';
import { useToast } from './Toast';
import { makeT } from '../lib/i18n';
import type { AttendanceRecord } from '../types';

interface AttendanceReportProps {
  rows: AttendanceSummary[];
  today: string;
  now: Date;
  lang: 'ar' | 'en';
  onUpdateAttendance: (record: AttendanceRecord) => void;
}

interface ClockOutFormProps {
  record: AttendanceRecord;
  today: string;
  lang: 'ar' | 'en';
  onSave: (record: AttendanceRecord) => void;
  onCancel: () => void;
}

/** تصحيح انصراف يوم سابق، مع عرض ساعات العمل الناتجة قبل الحفظ. */
const ClockOutForm: React.FC<ClockOutFormProps> = ({ record, today, lang, onSave, onCancel }) => {
  const t = makeT(lang);
  const [time, setTime] = useState(record.clockOut?.slice(0, 5) ?? '');
  const [failed, setFailed] = useState(false);
  const corrected = correctClockOut(record, time, today);
  const inputId = `clock-out-${record.id}`;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (corrected) onSave(corrected);
        else setFailed(true);
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      className="basis-full py-2 flex flex-wrap items-center gap-2"
    >
      <label htmlFor={inputId} className="font-bold text-slate-900">
        {t('clockOutTime')} <span className="sr-only">{formatShortDate(record.date, lang)}</span>
      </label>
      <input
        id={inputId}
        type="time"
        autoFocus
        value={time}
        aria-invalid={failed}
        aria-describedby={failed ? `${inputId}-error` : undefined}
        onChange={(e) => {
          setTime(e.target.value);
          setFailed(false);
        }}
        className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <button type="submit" className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-bold cursor-pointer">
        {t('saveClockOut')}
      </button>
      <button type="button" onClick={onCancel} className="px-4 py-2 border border-slate-300 bg-white hover:bg-slate-100 text-slate-900 rounded-xl text-sm font-bold cursor-pointer">
        {t('cancel')}
      </button>
      {corrected && (
        <span className="text-slate-600">
          {t('workedHoursLabel')}: <span className="font-bold text-slate-900 tabular-nums">{formatWorkedDuration(workedMinutes(corrected), lang)}</span>
        </span>
      )}
      {failed && (
        <p id={`${inputId}-error`} role="alert" className="basis-full text-rose-700">
          {t('clockOutTooEarly', { time: formatTimeArabic(earliestClockOut(record), lang) })}
        </p>
      )}
    </form>
  );
};

export const AttendanceReport: React.FC<AttendanceReportProps> = ({ rows, today, now, lang, onUpdateAttendance }) => {
  const t = makeT(lang);
  const { showSuccess } = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  if (rows.every((r) => r.records.length === 0)) {
    return <p className="py-10 text-center text-sm text-slate-500">{t('attendanceEmpty')}</p>;
  }

  const cell = 'px-4 py-3 whitespace-nowrap tabular-nums';
  return (
    <div className="@container overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
          <tr>
            {[t('employee'), t('thAttendanceDays'), t('workedHoursLabel'), t('thBreaks'), t('thAverageStart'), t('thMissingClockOut')].map((h) => (
              <th key={h} scope="col" className="px-4 py-3 whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((row) => {
            const open = openId === row.employeeId;
            return (
              <React.Fragment key={row.employeeId}>
                <tr>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={open}
                      disabled={row.records.length === 0}
                      onClick={() => setOpenId(open ? null : row.employeeId)}
                      className="flex items-center gap-2 font-bold text-slate-900 cursor-pointer disabled:cursor-default"
                    >
                      <ChevronDown className={`w-4 h-4 text-slate-500 ${open ? 'rotate-180' : ''} ${row.records.length === 0 ? 'invisible' : ''}`} />
                      {row.employeeName}
                    </button>
                  </td>
                  <td className={cell}>{row.days}</td>
                  <td className={`${cell} font-black text-slate-900`}>{formatWorkedDuration(row.workedMinutes, lang)}</td>
                  <td className={cell}>{formatWorkedDuration(row.breakMinutes, lang)}</td>
                  <td className={cell}>{row.averageClockIn ? formatTimeArabic(row.averageClockIn, lang) : '—'}</td>
                  <td className={`${cell} ${row.missingClockOuts > 0 ? 'font-bold text-amber-700' : ''}`}>{row.missingClockOuts}</td>
                </tr>
                {open && (
                  <tr>
                    <td colSpan={6} className="p-0">
                      {/* بعرض الجزء الظاهر: لا يُقص نموذج التصحيح حين يُمرَّر الجدول أفقياً */}
                      <div className="bg-slate-50 px-4 sm:px-10 py-2 sticky start-0 w-[100cqw]">
                      <ul className="divide-y divide-slate-200">
                        {row.records.map((r) => {
                          const missing = isMissingClockOut(r, today);
                          const pause = missing ? 0 : breakMinutes(r, now);
                          return (
                            <li key={r.id} className="py-2 flex flex-wrap items-baseline justify-between gap-x-4">
                              <span>
                                <span className="font-bold text-slate-900">{formatShortDate(r.date, lang)}</span>{' '}
                                <span className="text-slate-600">
                                  {formatTimeArabic(r.clockIn, lang)} –{' '}
                                  {r.clockOut ? formatTimeArabic(r.clockOut, lang) : missing ? t('clockOutMissing') : t('statusWorking')}
                                  {pause > 0 && ` · ${t('breakLabel')} ${formatWorkedDuration(pause, lang)}`}
                                </span>
                              </span>
                              <span className="flex items-baseline gap-3">
                                {r.date < today && editingId !== r.id && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(r.id)}
                                    className={`py-1 underline underline-offset-4 cursor-pointer hover:text-slate-900 ${missing ? 'font-bold text-amber-700' : 'text-slate-600'}`}
                                  >
                                    {missing ? t('recordClockOut') : t('editClockOut')}
                                    <span className="sr-only"> {formatShortDate(r.date, lang)}</span>
                                  </button>
                                )}
                                <span className="font-bold text-slate-900 tabular-nums">
                                  {missing ? '—' : formatWorkedDuration(workedMinutes(r, now), lang)}
                                </span>
                              </span>
                              {editingId === r.id && (
                                <ClockOutForm
                                  record={r}
                                  today={today}
                                  lang={lang}
                                  onCancel={() => setEditingId(null)}
                                  onSave={(next) => {
                                    onUpdateAttendance(next);
                                    setEditingId(null);
                                    showSuccess(t('clockOutSaved'));
                                  }}
                                />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
