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
