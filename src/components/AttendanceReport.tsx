/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/** تقرير الدوام: صف لكل موظف، ويُفتح على أيامه (الحضور والانصراف والاستراحات). */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { breakMinutes, formatWorkedDuration, isMissingClockOut, workedMinutes } from '../lib/attendance';
import type { AttendanceSummary } from '../lib/attendanceReport';
import { formatShortDate, formatTimeArabic } from '../lib/formatters';
import { makeT } from '../lib/i18n';

interface AttendanceReportProps {
  rows: AttendanceSummary[];
  today: string;
  now: Date;
  lang: 'ar' | 'en';
}

export const AttendanceReport: React.FC<AttendanceReportProps> = ({ rows, today, now, lang }) => {
  const t = makeT(lang);
  const [openId, setOpenId] = useState<string | null>(null);

  if (rows.every((r) => r.records.length === 0)) {
    return <p className="py-10 text-center text-sm text-slate-500">{t('attendanceEmpty')}</p>;
  }

  const cell = 'px-4 py-3 whitespace-nowrap tabular-nums';
  return (
    <div className="overflow-x-auto">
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
                    <td colSpan={6} className="bg-slate-50 px-4 sm:px-10 py-2">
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
                              <span className="font-bold text-slate-900 tabular-nums">
                                {missing ? '—' : formatWorkedDuration(workedMinutes(r, now), lang)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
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
