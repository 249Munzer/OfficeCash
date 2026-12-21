// @vitest-environment node
/**
 * انحدار: سجل حضور جديد لا يحمل clockOut (الدوام لم ينتهِ بعد).
 * في الإصدار السابق كان حفظه يفشل بصمت ("Missing named parameter clockOut")،
 * فيبقى في ذاكرة الواجهة فقط ويختفي عند أول إعادة تحميل، فيعود الموظف إلى "لم يبدأ الدوام".
 */
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { clockInFor, startBreak, endBreak, finishDay } from './attendance';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Database = require('better-sqlite3');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const T = require('../../electron/tables.js');

function freshDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE day_closings (id TEXT PRIMARY KEY, date TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE financial_entries (id TEXT PRIMARY KEY, date TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE expenses (id TEXT PRIMARY KEY, date TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE employees (id TEXT PRIMARY KEY, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE services (id TEXT PRIMARY KEY, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE settlements (id TEXT PRIMARY KEY, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE attendance (
      id TEXT PRIMARY KEY, employeeId TEXT NOT NULL, date TEXT NOT NULL, clockIn TEXT NOT NULL,
      breaks TEXT, status TEXT NOT NULL, clockOut TEXT, createdAt TEXT, updatedAt TEXT
    );
  `);
  T.ensureSyncSchema(db);
  return db;
}

describe('attendance persistence', () => {
  it('saves a fresh clock-in (no clockOut) and reads it back as working', () => {
    const db = freshDb();
    const rec = clockInFor('e1', '2026-12-21', '09:00:00');
    expect('clockOut' in rec).toBe(false);

    T.upsertRows(db, 'attendance', [rec]);

    const rows = T.listRows(db, 'attendance');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: rec.id, employeeId: 'e1', date: '2026-12-21', status: 'working', breaks: [] });
  });

  it('keeps the shift across break and finish updates', () => {
    const db = freshDb();
    let rec = clockInFor('e1', '2026-12-21', '09:00:00');
    T.upsertRows(db, 'attendance', [rec]);

    rec = startBreak(rec, '12:00:00');
    T.upsertRows(db, 'attendance', [rec]);
    expect(T.listRows(db, 'attendance')[0]).toMatchObject({ status: 'break' });

    rec = endBreak(rec, '12:30:00');
    T.upsertRows(db, 'attendance', [rec]);
    rec = finishDay(rec, '17:00:00');
    T.upsertRows(db, 'attendance', [rec]);

    const [saved] = T.listRows(db, 'attendance');
    expect(saved).toMatchObject({ status: 'done', clockOut: '17:00:00' });
    expect(saved.breaks).toEqual([{ start: '12:00:00', end: '12:30:00' }]);
  });

  it("one employee's open shift does not block saving another's", () => {
    const db = freshDb();
    T.upsertRows(db, 'attendance', [clockInFor('e1', '2026-12-21', '09:00:00')]);
    T.upsertRows(db, 'attendance', [clockInFor('e2', '2026-12-21', '09:05:00')]);
    expect(T.listRows(db, 'attendance').map((r: { employeeId: string }) => r.employeeId).sort()).toEqual(['e1', 'e2']);
  });
});
