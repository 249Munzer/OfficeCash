/**
 * اختبارات الأمان في العملية الرئيسية: صلاحيات الموظف على مستوى الصف، وإخفاء رمز المزامنة.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const { initSchema } = require('../schema');
const { createSyncData, SYNC_CODE_MASK } = require('../sync-data');
const { assertEmployeeMayWrite, validateRow } = require('../permissions');
const T = require('../tables');

/** دوال الواجهة نفسها (src/lib/settlement.ts)، للتأكد أن العملية الرئيسية والواجهة على قاعدة واحدة */
const settlementLib = (() => {
  const out = require('esbuild').buildSync({
    entryPoints: [require('path').join(__dirname, '../../src/lib/settlement.ts')], bundle: true, format: 'cjs', platform: 'node', write: false,
  });
  const mod = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
})();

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
  assertEmployeeMayWrite(db, sessionA, 'financial_entries', entry(), new Date(2026, 11, 24, 12, 0));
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

// ===== سندات الموظف: كل صف مقبول يُحفظ فعلاً ثم تُعاد المحاولة، والحكم على مجموع المبالغ المخزّنة =====
const DAY = '2026-12-24';
const voucher = (i, over = {}) => settlement({ id: `v-${i}`, grossRevenue: 1000, amount: 250, ...over });
/** يوم إيراده 1000 (نسبته 25% = 250)، وسندات مخزّنة مسبقاً */
function dayWith({ gross = 1000, before = [], contract = {} } = {}) {
  const db = setup();
  T.upsertRows(db, 'employees', [{ id: 'emp-a', name: 'A', username: 'a', passwordPin: 'x', isActive: true, contract: { mode: 'percentage', commissionRate: 0.25, ...contract } }]);
  if (gross) T.upsertRows(db, 'financial_entries', [entry({ amount: gross })]);
  T.upsertRows(db, 'settlements', before);
  return db;
}
/**
 * كما يفعل main.js: الصلاحية ثم الحفظ. الرفض يجب أن يكون FORBIDDEN لا خطأ قاعدة بيانات.
 * السند الجديد يأخذ المعرّف الصحيح ليومه، حتى يكون سبب الرفض هو ما يختبره كل اختبار لا المعرّف.
 */
function submit(db, rows) {
  let accepted = 0;
  for (const sent of rows) {
    const stored = T.listRows(db, 'settlements');
    const row = stored.some((s) => s.id === sent.id) ? sent : { ...sent, id: settlementLib.nextDailySettlementId('emp-a', String(sent.periodEnd), stored) };
    try {
      assertEmployeeMayWrite(db, sessionA, 'settlements', row);
    } catch (e) {
      assert.equal(e.code, 'FORBIDDEN', e.stack);
      continue;
    }
    T.upsertRows(db, 'settlements', [row]);
    accepted += 1;
  }
  return accepted;
}
const due = (db) => Math.round(db.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM settlements').get().s * 100) / 100;
const repeat = (n, over) => Array.from({ length: n }, (_, i) => voucher(i, over));
const label = (v) => (typeof v === 'number' || v === undefined ? String(v) : JSON.stringify(v));

const NOT_NUMBERS = ['0x3E8', '0x190', '1e3', ' 400 ', '\u00a01000', '400', 'abc', '', [400], [1000], {}, true, false, NaN, Infinity, -Infinity, -1, 0, null, undefined];

test('a repeated full settlement is accepted once', () => {
  const db = dayWith();
  assert.equal(submit(db, repeat(5)), 1);
  assert.equal(due(db), 250);
});

for (const field of ['grossRevenue', 'amount', 'commissionRate']) {
  for (const value of NOT_NUMBERS) {
    test(`a new settlement with ${field} = ${label(value)} is refused every time`, () => {
      const db = dayWith();
      assert.equal(submit(db, repeat(3, { [field]: value })), 0);
      assert.equal(due(db), 0);
    });
  }
}

const REFUSED = [
  ['tiny revenue with no entries', { gross: 0 }, { grossRevenue: 1e-9, amount: 0.01 }],
  ['tiny revenue', {}, { grossRevenue: 1e-9, amount: 0.01 }],
  ['revenue with three decimals', {}, { grossRevenue: 0.015, amount: 0.01 }],
  ['one cent over the revenue', {}, { grossRevenue: 1000.01 }],
  ['one cent over the commission', {}, { amount: 250.01 }],
  ['a rate that is not the contract rate', {}, { commissionRate: 0.5 }],
  ['a day before the commission started', { contract: { commissionFrom: '2026-12-25' } }, {}],
  ['a date that is not in the calendar', {}, { periodStart: '2026-12-55', periodEnd: '2026-12-55' }],
  ['a date inside an array', {}, { periodStart: [DAY], periodEnd: [DAY] }],
  ['an already stamped payment', {}, { adminConfirmedAt: '' }],
  ['entries deleted after the settlement', { gross: 0, before: [voucher('old')] }, {}],
  ['entries lowered after the settlement', { gross: 400, before: [voucher('old')] }, { grossRevenue: 400, amount: 100 }],
  ['a stored settlement whose revenue is text', { before: [voucher('old', { grossRevenue: 'abc' })] }, {}],
  ['a stored settlement whose revenue is hex text', { before: [voucher('old', { grossRevenue: '0x3E8' })] }, {}],
  ['a stored settlement whose revenue is null', { before: [voucher('old', { grossRevenue: null })] }, {}],
  ['a stored settlement with an amount but zero revenue', { before: [voucher('old', { grossRevenue: 0 })] }, {}],
  ['a stored settlement whose revenue is negative', { before: [voucher('old', { grossRevenue: -500 })] }, {}],
];
for (const [name, day, over] of REFUSED) {
  test(`refused: ${name}`, () => {
    const db = dayWith(day);
    const before = due(db);
    const same = over.periodStart ? { periodEnd: over.periodStart } : {};
    assert.equal(submit(db, repeat(50, { ...over, ...same })), 0);
    assert.equal(due(db), before);
  });
}

test('the first day of the commission is allowed', () => {
  assert.equal(submit(dayWith({ contract: { commissionFrom: DAY } }), [voucher(0)]), 1);
});

test('slicing a day into small settlements never adds up to more than its commission', () => {
  for (const [grossRevenue, amount] of [[0.02, 0.01], [0.02, 0.02], [0.01, 0.01], [0.06, 0.02], [300, 75]]) {
    const db = dayWith({ gross: 1000 });
    submit(db, [...repeat(200, { grossRevenue, amount }), voucher('rest')]);
    assert.ok(due(db) <= 250, `${grossRevenue} -> ${due(db)}`);
  }
  const db = dayWith();
  assert.equal(submit(db, [voucher(1, { grossRevenue: 300, amount: 75 }), voucher(2, { grossRevenue: 700, amount: 175 }), voucher(3, { grossRevenue: 0.01, amount: 0.01 })]), 2);
  assert.equal(due(db), 250);
});

const FROZEN = ['employeeId', 'employeeName', 'type', 'periodStart', 'periodEnd', 'grossRevenue', 'amount', 'commissionRate', 'voucherNo', 'createdAt', 'createdBy', 'adminConfirmedAt'];
const TAMPERED = ['9999abc', 'abc', '0x3E8', '', [250], ['A'], {}, true, false, NaN, Infinity, 0, -1, null, undefined];
test('an existing settlement keeps every stored value, whatever type is sent', () => {
  for (const field of FROZEN) {
    for (const value of TAMPERED) {
      if (field === 'adminConfirmedAt' && (value === null || value === undefined)) continue; // نفس المخزَّن
      const db = dayWith({ before: [voucher('own')] });
      const stored = T.listRows(db, 'settlements');
      for (const confirm of [{}, { status: 'confirmed', employeeConfirmedAt: '2026-12-24T19:00:00.000Z' }]) {
        assert.equal(submit(db, [voucher('own', { ...confirm, [field]: value })]), 0, `${field} = ${label(value)}`);
      }
      assert.equal(submit(db, [voucher('next')]), 0);
      assert.deepEqual(T.listRows(db, 'settlements'), stored);
    }
  }
});

test('the receipt stamp must be a real time, and cannot be set without confirming', () => {
  for (const employeeConfirmedAt of ['', 'x', 0, 5, true, false, [], {}, null, undefined]) {
    const db = dayWith({ before: [voucher('own')] });
    assert.equal(submit(db, [voucher('own', { status: 'confirmed', employeeConfirmedAt })]), 0, label(employeeConfirmedAt));
    if (employeeConfirmedAt !== null && employeeConfirmedAt !== undefined) {
      assert.equal(submit(db, [voucher('own', { employeeConfirmedAt }), voucher('new', { employeeConfirmedAt })]), 0, label(employeeConfirmedAt));
    }
  }
});

test('confirming works on rows as the renderer read them, including old rows with empty fields', () => {
  const old = { grossRevenue: null, commissionRate: null, createdBy: null };
  for (const over of [{}, old, { grossRevenue: 33.33, amount: 8.33, commissionRate: 0.155 }]) {
    const db = dayWith({ before: [voucher('own', over)] });
    db.prepare("UPDATE settlements SET createdAt = CASE WHEN grossRevenue IS NULL THEN NULL ELSE createdAt END").run();
    const [read] = T.listRows(db, 'settlements');
    assert.equal(submit(db, [{ ...read, status: 'confirmed', employeeConfirmedAt: '2026-12-24T19:00:00.000Z' }]), 1);
    const [after] = T.listRows(db, 'settlements');
    assert.equal(after.status, 'confirmed');
    assert.equal(after.amount, read.amount);
    assert.equal(after.grossRevenue, read.grossRevenue);
  }
});

test('whatever the app builds for finish-day is accepted, exactly once', () => {
  const { buildRemainingDailySettlement } = settlementLib;

  let seed = 20261224;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  let built = 0;
  for (let round = 0; round < 400; round++) {
    const db = dayWith({ gross: 0 });
    const decimals = pick([0, 2, 2, 2, 3]);
    let entries = [];
    for (let step = 0; step < 4; step++) {
      const contract = { mode: 'percentage', commissionRate: pick([0.25, 0.1, 0.333, 0.155, 0.175, 1]) };
      T.upsertRows(db, 'employees', [{ id: 'emp-a', name: 'A', username: 'a', passwordPin: 'x', isActive: true, contract }]);
      const count = Math.floor(rnd() * pick([3, 60]));
      for (let i = 0; i < count; i++) entries.push(entry({ id: `e-${step}-${i}`, amount: Number((rnd() * pick([1, 100, 100000]) + 0.01).toFixed(decimals)) || 1 }));
      if (rnd() < 0.2 && entries.length) entries = entries.slice(1);
      T.replaceTable(db, 'financial_entries', entries);
      const args = { employee: { id: 'emp-a', name: 'A', contract }, entries: entries.slice().sort(() => rnd() - 0.5), date: DAY, createdAt: '2026-12-24T18:00:00.000Z' };
      const row = buildRemainingDailySettlement({ ...args, settlements: T.listRows(db, 'settlements'), voucherNo: `V${step}` });
      if (!row) continue;
      built += 1;
      assertEmployeeMayWrite(db, sessionA, 'settlements', row);
      assert.equal(submit(db, [row]), 1, JSON.stringify(row));
      const total = due(db);
      const cents = Array.from({ length: 20 }, (_, i) => ({ ...row, id: `cent-${step}-${i}`, grossRevenue: 0.01, amount: 0.01 }));
      submit(db, [{ ...row, id: 'again' }, ...cents]);
      // مبالغ بثلاث خانات: التدوير عند نصف الهللة يختلف بترتيب الجمع، فقد تبقى هللة واحدة في اليوم كله
      assert.ok(due(db) - total < (decimals === 3 ? 0.015 : 0.005), `${total} -> ${due(db)}`);
    }
  }
  assert.ok(built > 800, `built ${built}`);
});

// ===== معرّف السند الجديد وبياناته =====
const { nextDailySettlementId, buildRemainingDailySettlement, buildDayCloseSettlements, settledForDay } = settlementLib;
const EMP_A = { id: 'emp-a', name: 'A', contract: { mode: 'percentage', commissionRate: 0.25 } };
const BASE = `set-emp-a-${DAY}`;
/** سند إنهاء الدوام كما تبنيه الواجهة من البيانات الحالية */
const finishDay = (db, date = DAY) =>
  buildRemainingDailySettlement({
    employee: EMP_A, entries: T.listRows(db, 'financial_entries').filter((e) => e.employeeId === 'emp-a' && e.date === date),
    settlements: T.listRows(db, 'settlements'), date, voucherNo: 'V', createdAt: new Date().toISOString(),
  });
const closeDay = (db, date = DAY) =>
  buildDayCloseSettlements({ entries: T.listRows(db, 'financial_entries'), employees: [EMP_A], settlements: T.listRows(db, 'settlements'), date, now: new Date().toISOString() });
/** كتابة الموظف كما في requireWrite داخل main.js */
function write(db, table, row) {
  validateRow(table, row);
  // بيانات الاختبار ليوم ثابت: المعاملات تُحفظ ظهر ذلك اليوم
  assertEmployeeMayWrite(db, sessionA, table, row, table === 'financial_entries' ? new Date(2026, 11, 24, 12, 0) : new Date());
  T.upsertRows(db, table, [row]);
}

test('a new settlement must carry the expected id of its day', () => {
  const ids = [`${BASE}-1`, `${BASE}-2`, `${BASE}-0`, `${BASE} `, `set-emp-b-${DAY}`, 'set-emp-a-2026-12-25', `sal-emp-a-${DAY}`, 'x', ''];
  for (const id of ids) {
    const db = dayWith();
    forbidden(() => write(db, 'settlements', voucher(0, { id })));
  }
  const db = dayWith();
  write(db, 'settlements', voucher(0, { id: BASE }));
  T.upsertRows(db, 'financial_entries', [entry({ id: 'e2', amount: 4 })]);
  const second = { grossRevenue: 4, amount: 1 };
  forbidden(() => write(db, 'settlements', voucher(1, { ...second, id: `${BASE}-2` })));
  write(db, 'settlements', voucher(1, { ...second, id: `${BASE}-1` }));
});

test('a new settlement carries the real maker, name and time', () => {
  const later = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const bad = [
    ...['emp-b', 'admin', 'system', '', null, undefined].map((createdBy) => ({ createdBy })),
    ...['B', 'A ', '', null, undefined, ['A']].map((employeeName) => ({ employeeName })),
    ...['', 'x', '1', '2026-12-24', '2026-12-55T10:00:00.000Z', later, 5, null, undefined].map((createdAt) => ({ createdAt })),
  ];
  for (const over of bad) {
    const db = dayWith();
    assert.equal(submit(db, [voucher(0, over)]), 0, JSON.stringify(over));
  }
  assert.equal(submit(dayWith(), [voucher(0)]), 1);
});

test('the day close never replaces a settlement, whatever ids are stored', () => {
  const small = { grossRevenue: 100, amount: 25, status: 'paid' };
  const cases = {
    none: [],
    normal: [BASE],
    'saved ahead of its turn': [`${BASE}-1`],
    'one deleted': [BASE, `${BASE}-2`],
    'first ones deleted': [`${BASE}-2`],
    'old random ids': ['set-1766570000000-ab12cd', 'v-7'],
    'old and new': ['set-1766570000000-ab12cd', `${BASE}-1`],
    'odd suffixes': [`${BASE}-x`, `${BASE}-01`, `${BASE}-99999999999999999999999`, `${BASE}-999999`],
  };
  for (const [name, ids] of Object.entries(cases)) {
    const before = ids.map((id) => voucher(0, { ...small, id }));
    const db = dayWith({ before });
    for (let i = 0; i < 3; i++) {
      T.upsertRows(db, 'financial_entries', [entry({ id: `more-${i}`, amount: 4 })]);
      const stored = T.listRows(db, 'settlements');
      const [row, ...rest] = closeDay(db);
      assert.equal(rest.length, 0);
      assert.ok(!stored.some((s) => s.id === row.id), `${name}: ${row.id}`);
      // القاعدة نفسها في العملية الرئيسية: سند الموظف بهذا المعرّف مقبول
      assert.equal(finishDay(db).id, row.id);
      assertEmployeeMayWrite(db, sessionA, 'settlements', finishDay(db));
      T.upsertRows(db, 'settlements', [row]);
      const now = T.listRows(db, 'settlements');
      for (const s of stored) assert.deepEqual(now.find((n) => n.id === s.id), s, name);
      assert.equal(due(db), (1000 + 4 * (i + 1)) * 0.25, name);
    }
  }
});

test('an id taken by a colleague before the update does not block the employee', () => {
  const db = dayWith({ before: [voucher(0, { id: BASE, employeeId: 'emp-b', employeeName: 'B' })] });
  const row = finishDay(db);
  assert.equal(row.id, `${BASE}-1`);
  write(db, 'settlements', row);
  assert.equal(T.listRows(db, 'settlements').length, 2);
});

// ===== تعديل المعاملات =====
const entries = 'financial_entries';

test('moving one entry between days cannot settle it more than once', () => {
  const db = dayWith();
  write(db, 'settlements', finishDay(db));
  for (const date of ['2026-12-23', '2026-12-22']) {
    forbidden(() => write(db, entries, entry({ amount: 1000, date })));
    assert.equal(finishDay(db, date), null);
  }
  assert.equal(due(db), 250);
});

test('the date of a saved entry is fixed even before any settlement', () => {
  const db = dayWith();
  forbidden(() => write(db, entries, entry({ amount: 1000, date: '2026-12-23' })));
});

test('raise, settle, then lower again is refused', () => {
  const db = dayWith();
  write(db, entries, entry({ amount: 4000 }));
  write(db, 'settlements', finishDay(db));
  for (const status of ['pending', 'confirmed', 'paid']) {
    T.upsertRows(db, 'settlements', [{ ...T.listRows(db, 'settlements')[0], status }]);
    forbidden(() => write(db, entries, entry({ amount: 1000 })));
    forbidden(() => write(db, entries, entry({ amount: 5000 })));
  }
  assert.equal(due(db), db.prepare('SELECT SUM(amount) AS s FROM financial_entries').get().s * 0.25);
});

test('only a commission settlement of the same employee and day freezes the amount', () => {
  const others = [
    voucher(1, { employeeId: 'emp-b' }), voucher(2, { periodStart: '2026-12-23', periodEnd: '2026-12-23' }), voucher(3, { type: 'daily_salary' }),
  ];
  write(dayWith({ before: others }), entries, entry({ amount: 900 }));
  forbidden(() => write(dayWith({ before: [voucher(1, { grossRevenue: null })] }), entries, entry({ amount: 900 })));
});

test('details that do not change the commission stay editable after the settlement', () => {
  const db = dayWith({ before: [voucher(0, { id: BASE })] });
  const [saved] = T.listRows(db, entries);
  write(db, entries, { ...saved, statement: 'x', notes: 'client', paymentMethod: 'card', serviceId: 's2', serviceName: 'S2', time: '11:00' });
  const [after] = T.listRows(db, entries);
  assert.deepEqual([after.statement, after.notes, after.paymentMethod, after.amount, after.date], ['x', 'client', 'card', 1000, DAY]);
});

test('an entry the admin deleted cannot be brought back by the employee on another day', () => {
  const db = dayWith({ before: [voucher(0, { id: BASE })] });
  T.deleteRows(db, entries, ['e1']);
  for (const date of ['2026-12-23', DAY]) forbidden(() => write(db, entries, entry({ amount: 1000, date })));
  write(db, entries, entry({ id: 'fresh', amount: 10 }));
  T.upsertRows(db, entries, [entry({ amount: 1000 })]);
  assert.equal(T.listRows(db, entries).length, 2);
});

test('the amount must be a real number', () => {
  for (const table of [entries, 'expenses']) {
    for (const amount of ['0x190', '0b11', '1e3', '400', ' 400 ', true, [400], {}, null, undefined, NaN, Infinity]) {
      assert.throws(() => validateRow(table, entry({ amount })), (e) => e.code === 'INVALID_ROW', `${table} ${label(amount)}`);
    }
    for (const amount of [0.01, 400, 33.33, 1000000]) validateRow(table, entry({ amount }));
  }
});

test('restoring an old backup still reads amounts saved as text', () => {
  const db = setup();
  T.replaceTable(db, entries, [entry({ amount: '400' }), entry({ id: 'e2', amount: '33.5' })], { enforceLock: false });
  assert.deepEqual(T.listRows(db, entries).map((e) => e.amount).sort(), [33.5, 400]);
});

test('a normal working day: add, edit, finish, confirm, add, finish again, day close', () => {
  const db = setup();
  write(db, entries, entry({ amount: 900 }));
  write(db, entries, entry({ amount: 1000 }));
  const first = finishDay(db);
  assert.equal(first.id, BASE);
  write(db, 'settlements', first);
  write(db, 'settlements', { ...first, status: 'confirmed', employeeConfirmedAt: new Date().toISOString() });
  write(db, entries, entry({ id: 'e2', amount: 4 }));
  write(db, 'settlements', finishDay(db));
  assert.equal(finishDay(db), null);
  write(db, entries, entry({ id: 'e3', amount: 96 }));
  T.upsertRows(db, 'settlements', closeDay(db));
  assert.deepEqual(closeDay(db), []);
  const rows = T.listRows(db, 'settlements').sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rows.map((s) => [s.id, s.amount, s.status]), [[BASE, 250, 'confirmed'], [`${BASE}-1`, 1, 'pending'], [`${BASE}-2`, 24, 'pending']]);
  assert.equal(settledForDay(rows, 'emp-a', DAY).amount, 1100 * 0.25);
});

test('two offline devices still build the same id', () => {
  const [a, b] = [dayWith(), dayWith()];
  assert.equal(finishDay(a).id, finishDay(b).id);
  for (const db of [a, b]) T.upsertRows(db, 'settlements', [voucher(0, { id: `${BASE}-4`, grossRevenue: 10, amount: 2.5 })]);
  assert.equal(finishDay(a).id, `${BASE}-5`);
  assert.equal(finishDay(b).id, `${BASE}-5`);
  assert.equal(nextDailySettlementId('emp-a', DAY, []), BASE);
});

test('the admin still saves old settlements as they are', () => {
  const db = dayWith({ before: [voucher('old', { grossRevenue: null, commissionRate: null })] });
  const [read] = T.listRows(db, 'settlements');
  T.upsertRows(db, 'settlements', [{ ...read, status: 'paid', adminConfirmedAt: '2026-12-25T08:00:00.000Z' }]);
  const [paid] = T.listRows(db, 'settlements');
  assert.equal(paid.status, 'paid');
  assert.equal(paid.grossRevenue, null);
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

// ===== قفل لوحة المدير: الانتقال إلى شاشة موظف =====
const { AuthGate, hashCredential } = require('../auth');

function setupGate(role, extra) {
  const db = setup();
  const syncData = createSyncData(db);
  syncData.writeSettings({ officeName: 'O', adminPasswordPin: hashCredential('4826'), networkSyncCode: 'P2P-REAL-CODE' });
  T.upsertRows(db, 'employees', [{ id: 'emp-off', name: 'Off', username: 'off', passwordPin: 'x', isActive: false }]);
  const gate = new AuthGate({ db, readSettings: syncData.readSettings });
  if (role) gate.startSession(role, extra);
  return { db, gate };
}

test('admin switches to an active employee without their PIN and loses admin rights', () => {
  const { gate } = setupGate('admin');
  const result = gate.switchToEmployee('emp-a');
  assert.equal(result.ok, true);
  const session = gate.current();
  assert.deepEqual([session.role, session.employeeId, session.employeeName, session.officeName], ['employee', 'emp-a', 'A', 'O']);
  forbidden(() => gate.requireAdmin('anything'));
});

test('switching to a missing or inactive employee keeps the admin session', () => {
  const { gate } = setupGate('admin');
  for (const id of ['emp-off', 'nobody', undefined, 5, { id: 'emp-a' }]) assert.equal(gate.switchToEmployee(id).ok, false);
  assert.equal(gate.isAdmin(), true);
});

test('only an admin session may use the PIN-free switch', () => {
  forbidden(() => setupGate(null).gate.switchToEmployee('emp-a'));
  const { gate } = setupGate('employee', { employeeId: 'emp-a', employeeName: 'A' });
  forbidden(() => gate.switchToEmployee('emp-b'));
  assert.equal(gate.current().employeeId, 'emp-a');
});

test('the sync state sent to the window hides the real code from everyone but the admin', () => {
  const { gate } = setupGate('employee', { employeeId: 'emp-a' });
  const state = { code: 'P2P-REAL-CODE', peers: [], peerCount: 0 };
  assert.equal(gate.maskSyncState(state).code, SYNC_CODE_MASK);
  assert.equal(gate.maskSyncState({ ...state, code: '' }).code, '');
  gate.startSession('admin');
  assert.equal(gate.maskSyncState(state).code, 'P2P-REAL-CODE');
});

// ===== قفل المحاولات الخاطئة يبقى بعد إعادة التشغيل =====
const { Throttle } = require('../auth');

const MIN = 60000;
/** ساعة الجهاز وساعة التشغيل منفصلتان، وكل boot تشغيل جديد على القاعدة نفسها */
function throttleClock(db) {
  const c = { wall: Date.parse('2026-12-29T10:00:00Z'), up: 5000 };
  c.pass = (ms) => ((c.wall += ms), (c.up += ms));
  c.boot = () => ((c.up = 0), new Throttle(db, { wallNow: () => c.wall, now: () => c.up }));
  return c;
}
const fail = (throttle, times, key = 'admin') => {
  let ms;
  for (let i = 0; i < times; i++) ms = throttle.failure(key);
  return ms;
};

test('wrong attempts and the lock survive a restart', () => {
  const c = throttleClock(setup());
  let throttle = c.boot();
  assert.equal(fail(throttle, 4), 0);
  throttle = c.boot();
  assert.equal(throttle.failure('admin'), 30000);
  c.pass(10000);
  throttle = c.boot();
  assert.equal(throttle.remaining('admin'), 20000);
  assert.equal(throttle.remaining('emp:emp-a'), 0);
  c.pass(20000);
  throttle = c.boot();
  assert.equal(throttle.remaining('admin'), 0);
  assert.equal(throttle.failure('admin'), 60000);
});

test('a correct PIN after a restart clears the saved counter', () => {
  const { db, gate } = setupGate();
  for (let i = 0; i < 4; i++) gate.attempt('admin', () => false);
  const reopened = () => new AuthGate({ db, readSettings: gate.readSettings });
  assert.equal(reopened().attempt('admin', () => true).ok, true);
  assert.equal(reopened().attempt('admin', () => false).lockedMs, 0);
});

test('setting the device clock back never locks longer than the longest lock', () => {
  const c = throttleClock(setup());
  let throttle = c.boot();
  assert.equal(fail(throttle, 30), 15 * MIN);
  c.wall -= 365 * 24 * 60 * MIN;
  c.pass(5 * MIN);
  assert.equal(throttle.remaining('admin'), 10 * MIN);
  throttle = c.boot();
  assert.equal(throttle.remaining('admin'), 15 * MIN);
  // إعادة التشغيل مرة ثانية لا تبدأ المدة من جديد
  c.pass(14 * MIN);
  throttle = c.boot();
  assert.equal(throttle.remaining('admin'), MIN);
  c.pass(MIN);
  assert.equal(throttle.remaining('admin'), 0);
});

test('damaged lock data never keeps anyone out', () => {
  const values = ['not json', 'null', '5', '"x"', '[]', '{"admin":null}', '{"admin":{"failures":"9","lockedUntil":1}}', '{"admin":{"failures":9}}', '{"admin":{"failures":-1,"lockedUntil":9e15}}'];
  for (const value of values) {
    const { db, gate } = setupGate();
    db.prepare("INSERT INTO settings (key, value) VALUES ('authThrottle', ?)").run(value);
    assert.deepEqual(gate.attempt('admin', () => true), { ok: true, lockedMs: 0 }, value);
  }
  const db = setup();
  db.prepare("INSERT INTO settings (key, value) VALUES ('authThrottle', ?)").run('{"admin":{"failures":1e300,"lockedUntil":9e15}}');
  assert.ok(new Throttle(db).remaining('admin') <= 15 * MIN);
});

test('the saved lock stays on this device: not in the window, the export, sync or a digest', () => {
  const { db, gate } = setupGate();
  const syncData = createSyncData(db);
  const digest = () => JSON.stringify(syncData.digest.root());
  const before = digest();
  for (let i = 0; i < 5; i++) gate.attempt('admin', () => false);
  assert.ok(db.prepare("SELECT value FROM settings WHERE key = 'authThrottle'").get());
  // التصدير يأخذ الإعدادات كما تصل الواجهة
  for (const out of [syncData.readSettingsForRenderer({ reveal: true }), syncData.takeSnapshot(), syncData.takeDelta({ rows: [], tombstones: [], settings: true })]) {
    assert.ok(!JSON.stringify(out).includes('authThrottle'));
  }
  assert.equal(digest(), before);

  // لا يُمحى ولا يُستبدل بإعدادات واردة أو مستوردة
  const incoming = { ...syncData.readSettings(), authThrottle: {} };
  const stamp = '2099-01-01T00:00:00.000Z';
  syncData.writeSettings(incoming);
  syncData.mergeSnapshot({ settings: incoming, settingsMeta: { authThrottle: stamp } });
  syncData.adoptSnapshot({ ...syncData.takeSnapshot(), settings: incoming });
  assert.ok(new Throttle(db).remaining('admin') > 0);
});

// ===== السند المصروف نهائي =====
const { assertSettlementWrite, assertSettlementsKept } = require('../permissions');

test('a paid settlement never goes back or changes, whoever asks', () => {
  const db = setup();
  T.upsertRows(db, 'settlements', [settlement({ status: 'paid', adminConfirmedAt: '2026-12-25T08:00:00.000Z' })]);
  const saved = T.listRows(db, 'settlements')[0];
  const refused = (over) => assert.throws(() => assertSettlementWrite(db, { ...saved, ...over }), (e) => e.code === 'SETTLEMENT_PAID', JSON.stringify(over));
  for (const over of [
    { status: 'pending', adminConfirmedAt: null }, { status: 'confirmed' }, { amount: 5 }, { amount: 1, grossRevenue: 4 }, { voucherNo: 'SF-20261224-009' },
    { employeeId: 'emp-b' }, { periodEnd: '2026-12-23' },
    // شاشة قديمة تصرفه مرة ثانية
    { adminConfirmedAt: '2026-12-26T08:00:00.000Z' },
  ]) refused(over);
  assertSettlementWrite(db, saved);
});

test('paying a pending or confirmed settlement still works', () => {
  const db = setup();
  for (const status of ['pending', 'confirmed']) {
    T.upsertRows(db, 'settlements', [settlement({ id: `set-${status}`, status, voucherNo: 'SF-20261224-001' })]);
    assertSettlementWrite(db, settlement({ id: `set-${status}`, status: 'paid', voucherNo: 'SF-20261224-001', adminConfirmedAt: '2026-12-25T08:00:00.000Z' }));
  }
});

test('deleting or replacing the list cannot drop a paid settlement', () => {
  const db = setup();
  T.upsertRows(db, 'settlements', [settlement({ id: 'p', status: 'paid' }), settlement({ id: 'q' })]);
  const paid = (fn) => assert.throws(fn, (e) => e.code === 'SETTLEMENT_PAID');
  paid(() => assertSettlementsKept(db, ['p']));
  assertSettlementsKept(db, ['q', 'missing']);
});

test('a settlement saved without a text id does not stop the next voucher', () => {
  const db = setup();
  T.upsertRows(db, 'financial_entries', [entry()]);
  // كما يصل من نسخة مستوردة: SQLite تقبل المفتاح الفارغ
  T.replaceTable(db, 'settlements', [settlement({ id: undefined, employeeId: 'emp-b' }), settlement({ id: null, employeeId: 'emp-b' })]);
  assert.equal(T.listRows(db, 'settlements').length, 2);
  assertEmployeeMayWrite(db, sessionA, 'settlements', settlement());
});

test('a new voucher number follows the office format; saved ones stay as they are', () => {
  const db = setup();
  const fresh = (voucherNo) => settlement({ id: 'set-new', voucherNo });
  for (const good of ['SF-20261224-001', 'SF-20261224-1000']) assertSettlementWrite(db, fresh(good));
  for (const bad of ['V', '', undefined, 5, '=HYPERLINK("x")', 'SF-20261224-1', 'SF-20261223-001', 'SF-20261224-001 ', 'x'.repeat(5000)]) {
    assert.throws(() => assertSettlementWrite(db, fresh(bad)), (e) => e.code === 'INVALID_ROW', String(bad));
  }
  T.upsertRows(db, 'settlements', [settlement({ voucherNo: 'قديم 7' })]);
  assertSettlementWrite(db, settlement({ voucherNo: 'قديم 7', status: 'paid' }));
  assert.throws(() => assertSettlementWrite(db, settlement({ voucherNo: 'جديد 7' })), (e) => e.code === 'INVALID_ROW');
});

test('the voucher numbers the app builds are accepted', () => {
  const db = setup();
  const [row] = settlementLib.buildDayCloseSettlements({ entries: [entry()], employees: [EMP_A], settlements: [], date: '2026-12-24', now: new Date().toISOString() });
  assertSettlementWrite(db, row);
});

test('employee adds entries for the current day only, with a margin around midnight', () => {
  const db = setup();
  const add = (date, now, over) => assertEmployeeMayWrite(db, sessionA, 'financial_entries', entry({ id: 'new', date, ...over }), now);
  const at = (d, h, m) => new Date(2026, 11, d, h, m);
  add('2026-12-24', at(24, 12, 0));
  add('2026-12-24', at(25, 0, 4));
  add('2026-12-25', at(24, 23, 57));
  for (const [date, now] of [['2026-12-23', at(24, 12, 0)], ['2026-12-25', at(24, 12, 0)], ['2026-12-24', at(25, 0, 6)], ['2020-01-01', at(24, 12, 0)]]) forbidden(() => add(date, now));
  // معاملة محفوظة من يوم سابق يبقى بيانها قابلاً للتصحيح
  T.upsertRows(db, 'financial_entries', [entry({ id: 'old' })]);
  add('2026-12-24', at(26, 12, 0), { id: 'old', statement: 'fixed' });
});

test('an older entry synced from another device is still accepted', () => {
  const db = setup();
  const other = setup();
  T.upsertRows(other, 'financial_entries', [entry({ id: 'late', date: '2026-11-01' })]);
  assert.ok(T.mergeTablesSnapshot(db, T.takeTablesSnapshot(other)) > 0);
  assert.equal(T.listRows(db, 'financial_entries')[0].id, 'late');
});
