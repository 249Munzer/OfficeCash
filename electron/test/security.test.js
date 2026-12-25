/**
 * اختبارات الأمان في العملية الرئيسية: صلاحيات الموظف على مستوى الصف، وإخفاء رمز المزامنة.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { initSchema } = require('../schema');
const { createSyncData, SYNC_CODE_MASK } = require('../sync-data');
const { assertEmployeeMayWrite } = require('../permissions');
const T = require('../tables');

function setup() {
  const db = new Database(':memory:');
  initSchema(db);
  T.upsertRows(db, 'employees', [
    { id: 'emp-a', name: 'A', username: 'a', passwordPin: 'x', isActive: true, contract: { mode: 'percentage', commissionRate: 0.25 } },
    { id: 'emp-b', name: 'B', username: 'b', passwordPin: 'x', isActive: true },
  ]);
  return db;
}

const sessionA = { role: 'employee', employeeId: 'emp-a' };
const entry = (over = {}) => ({
  id: 'e1', date: '2026-12-24', time: '10:00', employeeId: 'emp-a', employeeName: 'A', serviceId: 's', serviceName: 'S',
  amount: 400, paymentMethod: 'cash', ...over,
});
const settlement = (over = {}) => ({
  id: 'set-emp-a-2026-12-24', employeeId: 'emp-a', employeeName: 'A', type: 'daily_commission', periodStart: '2026-12-24',
  periodEnd: '2026-12-24', grossRevenue: 400, amount: 100, commissionRate: 0.25, status: 'pending', voucherNo: 'SF-1',
  createdAt: '2026-12-24T18:00:00.000Z', createdBy: 'emp-a', ...over,
});
const forbidden = (fn) => assert.throws(fn, (e) => e.code === 'FORBIDDEN');

test('employee may add an entry for themselves', () => {
  const db = setup();
  assertEmployeeMayWrite(db, sessionA, 'financial_entries', entry());
});

test('employee may not add or edit another employee entry', () => {
  const db = setup();
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'financial_entries', entry({ employeeId: 'emp-b' })));
  T.upsertRows(db, 'financial_entries', [entry({ id: 'e-b', employeeId: 'emp-b' })]);
  // محاولة الاستيلاء على معاملة موظف آخر بتغيير employeeId
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'financial_entries', entry({ id: 'e-b' })));
});

test('employee may not write attendance for someone else', () => {
  const db = setup();
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'attendance', { id: 'att', employeeId: 'emp-b', date: '2026-12-24', clockIn: 'x', status: 'working' }));
});

test('employee may create a pending settlement within their commission only', () => {
  const db = setup();
  T.upsertRows(db, 'financial_entries', [entry()]);
  assertEmployeeMayWrite(db, sessionA, 'settlements', settlement());
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ amount: 1000 })));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ status: 'paid' })));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ employeeId: 'emp-b' })));
});

test('a second settlement of the day is limited by the revenue not settled yet', () => {
  const db = setup();
  const second = (over) => settlement({ id: 'set-emp-a-2026-12-24-1', ...over });
  T.upsertRows(db, 'financial_entries', [entry(), entry({ id: 'e2', amount: 100 })]);
  T.upsertRows(db, 'settlements', [settlement()]);
  assertEmployeeMayWrite(db, sessionA, 'settlements', second({ grossRevenue: 100, amount: 25 }));
  // إيراد مُصرَّح به أقل من الحقيقي يترك الباقي يُصفّى مرة ثانية
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', second({ grossRevenue: 0, amount: 25 })));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', second({ grossRevenue: 500, amount: 25 })));

  // خُفضت النسبة بعد السند الأول: الباقي بالنسبة الجديدة
  T.upsertRows(db, 'employees', [{ id: 'emp-a', name: 'A', username: 'a', passwordPin: 'x', isActive: true, contract: { mode: 'percentage', commissionRate: 0.1 } }]);
  assertEmployeeMayWrite(db, sessionA, 'settlements', second({ grossRevenue: 100, amount: 10, commissionRate: 0.1 }));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', second({ grossRevenue: 100, amount: 25 })));
});

test('employee may only confirm receipt of an existing settlement, nothing else', () => {
  const db = setup();
  T.upsertRows(db, 'financial_entries', [entry()]);
  T.upsertRows(db, 'settlements', [settlement()]);
  assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ status: 'confirmed', employeeConfirmedAt: '2026-12-24T19:00:00.000Z' }));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ status: 'paid', adminConfirmedAt: 'x' })));
  forbidden(() => assertEmployeeMayWrite(db, sessionA, 'settlements', settlement({ amount: 500, status: 'confirmed', employeeConfirmedAt: 'x' })));
});

test('settings sent to a non-admin renderer hide the sync code', () => {
  const db = setup();
  const data = createSyncData(db);
  data.writeSettings({ officeName: 'O', networkSyncCode: 'P2P-REAL-CODE', adminPasswordPin: 'h' });
  assert.equal(data.readSettingsForRenderer({ reveal: false }).networkSyncCode, SYNC_CODE_MASK);
  assert.equal(data.readSettingsForRenderer({ reveal: true }).networkSyncCode, 'P2P-REAL-CODE');
});

test('HLC: local stamps are strictly increasing even if the wall clock goes backwards', () => {
  const db = setup();
  const a = T.stampFor(db);
  T.setClockOffset(db, -60 * 60 * 1000);
  const b = T.stampFor(db);
  assert.ok(b > a);
});

test('HLC: a peer clock far in the future does not drag local stamps by more than a day', () => {
  const db = setup();
  T.observeStamp(db, '2099-01-01T00:00:00.000Z');
  const s = Date.parse(T.stampFor(db));
  assert.ok(s - Date.now() <= 24 * 60 * 60 * 1000 + 1000);
});

test('main-process row validation rejects corrupt entries and expenses', () => {
  const { validateRow } = require('../permissions');
  const bad = (row) => assert.throws(() => validateRow('financial_entries', row), (e) => e.code === 'INVALID_ROW');
  validateRow('financial_entries', entry());
  bad(entry({ amount: -5 }));
  bad(entry({ amount: 0 }));
  bad(entry({ amount: 5000001 }));
  bad(entry({ amount: 'abc' }));
  bad(entry({ date: '24/12/2026' }));
  bad(entry({ paymentMethod: 'bitcoin' }));
  bad(entry({ employeeId: '' }));
  validateRow('employees', { anything: true });
});

// ===== الحضور يدخل في حساب الأجر اليومي: لا يكتب الموظف إلا "الآن" =====
const NOW = new Date(2026, 11, 24, 12, 0, 0);
const att = (over = {}) => ({
  id: 'att-1', employeeId: 'emp-a', date: '2026-12-24', clockIn: '12:00:00', breaks: [], status: 'working',
  createdAt: '2026-12-24T09:00:00.000Z', ...over,
});
const mayWriteAtt = (db, row, now = NOW) => assertEmployeeMayWrite(db, sessionA, 'attendance', row, now);

test('employee clocks in now, takes a break and clocks out', () => {
  const db = setup();
  const step = (row, now) => {
    mayWriteAtt(db, row, now);
    T.upsertRows(db, 'attendance', [row]);
  };
  step(att(), NOW);
  step(att({ status: 'break', breaks: [{ start: '13:00:00' }] }), new Date(2026, 11, 24, 13, 0, 1));
  step(att({ breaks: [{ start: '13:00:00', end: '13:30:00' }] }), new Date(2026, 11, 24, 13, 30, 1));
  step(att({ breaks: [{ start: '13:00:00', end: '13:30:00' }], status: 'done', clockOut: '17:00:00' }), new Date(2026, 11, 24, 17, 0, 1));
});

test('employee may finish the day during a break', () => {
  const db = setup();
  T.upsertRows(db, 'attendance', [att({ clockIn: '08:00:00', status: 'break', breaks: [{ start: '11:00:00' }] })]);
  mayWriteAtt(db, att({ clockIn: '08:00:00', status: 'done', clockOut: '12:00:00', breaks: [{ start: '11:00:00', end: '12:00:00' }] }));
});

test('a click just before midnight is still accepted just after it', () => {
  const db = setup();
  mayWriteAtt(db, att({ clockIn: '23:59:59' }), new Date(2026, 11, 25, 0, 0, 2));
});

test('employee may not create past, future, backdated or already finished attendance', () => {
  const db = setup();
  forbidden(() => mayWriteAtt(db, att({ date: '2026-12-20' })));
  forbidden(() => mayWriteAtt(db, att({ date: '2026-12-25' })));
  forbidden(() => mayWriteAtt(db, att({ clockIn: '07:00:00' })));
  forbidden(() => mayWriteAtt(db, att({ status: 'done', clockOut: '12:00:00' })));
  forbidden(() => mayWriteAtt(db, att({ status: 'done' })));
});

test('employee gets one attendance record per day', () => {
  const db = setup();
  T.upsertRows(db, 'attendance', [att({ clockIn: '08:00:00', status: 'done', clockOut: '09:00:00' })]);
  forbidden(() => mayWriteAtt(db, att({ id: 'att-2' })));
});

test('employee may not rewrite recorded attendance', () => {
  const db = setup();
  const open = att({ clockIn: '08:00:00', breaks: [{ start: '09:00:00', end: '10:00:00' }] });
  T.upsertRows(db, 'attendance', [open]);
  forbidden(() => mayWriteAtt(db, { ...open, clockIn: '06:00:00' }));
  forbidden(() => mayWriteAtt(db, { ...open, date: '2026-12-23' }));
  forbidden(() => mayWriteAtt(db, { ...open, breaks: [] }));
  forbidden(() => mayWriteAtt(db, { ...open, breaks: [{ start: '09:00:00', end: '09:01:00' }] }));
  forbidden(() => mayWriteAtt(db, { ...open, status: 'done', clockOut: '18:00:00' }));
  forbidden(() => mayWriteAtt(db, { ...open, status: 'working', clockOut: '12:00:00' }));
  T.upsertRows(db, 'attendance', [{ ...open, status: 'done', clockOut: '11:00:00' }]);
  forbidden(() => mayWriteAtt(db, { ...open, status: 'done', clockOut: '12:00:00' }));
  forbidden(() => mayWriteAtt(db, open));
});

test('employee may not close a forgotten day later', () => {
  const db = setup();
  const old = att({ date: '2026-12-22', clockIn: '08:00:00' });
  T.upsertRows(db, 'attendance', [old]);
  forbidden(() => mayWriteAtt(db, { ...old, status: 'done', clockOut: '12:00:00' }));
});

test('employee may not touch a day the admin has corrected', () => {
  const db = setup();
  T.upsertRows(db, 'attendance', [att({ date: '2026-12-22', clockIn: '08:00:00', status: 'done', clockOut: '16:00:00' })]);
  forbidden(() => mayWriteAtt(db, att({ date: '2026-12-22', clockIn: '08:00:00', status: 'done', clockOut: '18:00:00' })));
});

test('main-process row validation rejects malformed attendance', () => {
  const { validateRow } = require('../permissions');
  const bad = (over) => assert.throws(() => validateRow('attendance', att(over)), (e) => e.code === 'INVALID_ROW');
  validateRow('attendance', att());
  validateRow('attendance', att({ clockIn: '08:00', clockOut: null, breaks: undefined }));
  validateRow('attendance', att({ breaks: [{ start: '12:00', end: '12:30' }], status: 'done', clockOut: '16:00:00' }));
  bad({ date: 'today' });
  // تواريخ غير موجودة يحوّلها JavaScript إلى يوم آخر فتتجاوز "حضور واحد في اليوم"
  bad({ date: '2026-11-55' });
  bad({ date: '2026-10-86' });
  bad({ date: '2026-02-29' });
  bad({ date: '2026-13-01' });
  validateRow('attendance', att({ date: '2028-02-29' }));
  bad({ clockIn: 'x' });
  bad({ clockIn: '25:00' });
  bad({ clockOut: 5 });
  bad({ status: 'paid' });
  bad({ breaks: { start: '12:00' } });
  bad({ breaks: '[]' });
  bad({ breaks: [null] });
  bad({ breaks: [{ start: 1 }] });
  bad({ employeeId: '' });
});

test('stored attendance with malformed breaks reads safely and is left as it is', () => {
  const db = setup();
  const cases = { a: '{"start":"12:00"}', b: '"text"', c: 'null', d: 'not json', e: '[null,5,{"start":3},{"start":"12:00","end":7},{"start":"13:00","end":"13:30"}]' };
  for (const [id, breaks] of Object.entries(cases)) T.upsertRows(db, 'attendance', [att({ id, breaks })]);
  const read = Object.fromEntries(T.listRows(db, 'attendance').map((r) => [r.id, r.breaks]));
  for (const id of ['a', 'b', 'c', 'd']) assert.deepEqual(read[id], []);
  assert.deepEqual(read.e, [{ start: '12:00' }, { start: '13:00', end: '13:30' }]);
  assert.equal(db.prepare("SELECT breaks FROM attendance WHERE id = 'e'").get().breaks, cases.e);
});
