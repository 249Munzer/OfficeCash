import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AttendanceReport } from './AttendanceReport';
import { ToastProvider } from './Toast/ToastProvider';
import { buildAttendanceReport } from '../lib/attendanceReport';
import { translations } from '../lib/i18n';
import type { AttendanceRecord, Employee } from '../types';

const ar = translations.ar;
const today = '2026-08-08';
const now = new Date(2026, 7, 8, 12, 0);
const employee: Employee = { id: 'e1', name: 'أحمد', username: 'ahmad1', passwordPin: 'x', color: '#000', isActive: true, createdAt: '2026-01-01' };
const rec = (over: Partial<AttendanceRecord>): AttendanceRecord => ({
  id: 'a1', employeeId: 'e1', date: '2026-08-06', clockIn: '08:00:00', breaks: [], status: 'working', createdAt: '2026-08-06T08:00:00.000Z', ...over,
});

function open(records: AttendanceRecord[]) {
  const onUpdate = vi.fn();
  const rows = buildAttendanceReport([employee], records, { start: '2026-08-01', end: today }, today, now);
  render(
    <ToastProvider>
      <AttendanceReport rows={rows} today={today} now={now} lang="ar" onUpdateAttendance={onUpdate} />
    </ToastProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'أحمد' }));
  return onUpdate;
}

describe('AttendanceReport: تصحيح الانصراف', () => {
  it('المدير يسجّل انصرافاً منسياً', () => {
    const onUpdate = open([rec({})]);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(ar.recordClockOut) }));
    fireEvent.change(screen.getByLabelText(new RegExp(ar.clockOutTime)), { target: { value: '16:30' } });
    fireEvent.click(screen.getByRole('button', { name: ar.saveClockOut }));
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1', status: 'done', clockOut: '16:30:00' }));
  });

  it('وقت قبل الحضور: رسالة خطأ ولا حفظ', () => {
    const onUpdate = open([rec({})]);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(ar.recordClockOut) }));
    fireEvent.change(screen.getByLabelText(new RegExp(ar.clockOutTime)), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: ar.saveClockOut }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('لا تصحيح ليوم اليوم', () => {
    open([rec({ date: today })]);
    expect(screen.queryByRole('button', { name: new RegExp(ar.recordClockOut) })).toBeNull();
  });
});
