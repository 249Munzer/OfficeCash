/**
 * سطر يوم العمل: حالة الدوام وساعاته، مع أزرار البدء والاستراحة والإنهاء.
 */
import React from 'react';
import type { AttendanceRecord } from '../../types';
import type { makeT } from '../../lib/i18n';
import { formatWorkedDuration, workedMinutes } from '../../lib/attendance';
import { formatTimeArabic } from '../../lib/formatters';

interface WorkdayStripProps {
  t: ReturnType<typeof makeT>;
  lang: 'ar' | 'en';
  record: AttendanceRecord | null;
  now: Date;
  onClockIn: () => void;
  onToggleBreak: () => void;
  onFinish: () => void;
}

const btn =
  'px-4 py-2 rounded-xl text-sm font-bold border border-slate-300 bg-white text-slate-900 hover:bg-slate-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

export const WorkdayStrip: React.FC<WorkdayStripProps> = ({
  t,
  lang,
  record,
  now,
  onClockIn,
  onToggleBreak,
  onFinish,
}) => {
  const state = !record
    ? t('statusNotStarted')
    : record.status === 'done'
    ? t('statusDayDone')
    : record.status === 'break'
    ? t('statusOnBreak')
    : t('statusWorking');

  return (
    <section aria-label={t('myWorkdayTitle')} className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-sm font-bold text-slate-900">{state}</span>
        {record && (
          <>
            <span className="text-sm text-slate-500">
              {t('clockedInAt')} {formatTimeArabic(record.clockIn, lang)}
              {record.clockOut ? ` – ${formatTimeArabic(record.clockOut, lang)}` : ''}
            </span>
            <span className="text-sm text-slate-500 tabular-nums">
              {t('workedHoursLabel')}: {formatWorkedDuration(workedMinutes(record, now), lang)}
            </span>
          </>
        )}
      </div>

      <div className="flex items-center gap-2">
        {!record && (
          <button type="button" onClick={onClockIn} className={btn}>
            {t('clockInBtn')}
          </button>
        )}
        {record && record.status !== 'done' && (
          <>
            <button type="button" onClick={onToggleBreak} className={btn}>
              {record.status === 'break' ? t('endBreakBtn') : t('startBreakBtn')}
            </button>
            <button type="button" onClick={onFinish} className={btn}>
              {t('finishDayBtn')}
            </button>
          </>
        )}
      </div>
    </section>
  );
};
