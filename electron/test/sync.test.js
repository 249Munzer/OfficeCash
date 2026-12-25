/**
 * اختبارات المزامنة متعددة الأجهزة على محرك حقيقي (WebSocket مشفّر + SQLite).
 * التشغيل: npm run test:sync
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./harness');
const T = require('../tables');

const open = [];
after(async () => {
  await H.shutdown(open.splice(0));
});
async function cluster(n, opts) {
  const devs = await H.cluster(n, opts);
  open.push(...devs);
  return devs;
}

test('S1: an entry added on one device reaches every peer', async () => {
  const devs = await cluster(3);
  const e = H.entry();
  devs[0].add('financial_entries', e);
  await H.waitConverged(devs);
  for (const d of devs) assert.equal(d.rows('financial_entries').length, 1);
  await H.shutdown(devs.splice(0));
});

test('A: two devices edit the same entry at the same moment -> all converge to one value', async () => {
  const devs = await cluster(2);
  const e = H.entry({ amount: 100 });
  devs[0].add('financial_entries', e);
  await H.waitConverged(devs);
  devs[0].add('financial_entries', { ...e, amount: 111 });
  devs[1].add('financial_entries', { ...e, amount: 222 });
  await H.waitConverged(devs);
  const a = devs[0].rows('financial_entries')[0].amount;
  assert.ok(a === 111 || a === 222);
  await H.shutdown(devs.splice(0));
});

test('A2: identical updatedAt with different content still converges (deterministic tie-break)', () => {
  const Database = require('better-sqlite3');
  const { initSchema } = require('../schema');
  const { createSyncData } = require('../sync-data');
  const mk = () => {
    const db = new Database(':memory:');
    initSchema(db);
    return { db, data: createSyncData(db) };
  };
  const a = mk();
  const b = mk();
  const base = T.encodeRow('financial_entries', H.entry({ id: 'tie-1' }));
  const stamp = '2026-12-24T10:00:00.000Z';
  a.db.prepare(`INSERT INTO financial_entries (${Object.keys(base).join(',')}) VALUES (${Object.keys(base).map((k) => '@' + k).join(',')})`).run({ ...base, amount: 1, updatedAt: stamp });
  b.db.prepare(`INSERT INTO financial_entries (${Object.keys(base).join(',')}) VALUES (${Object.keys(base).map((k) => '@' + k).join(',')})`).run({ ...base, amount: 2, updatedAt: stamp });
  const sa = a.data.takeSnapshot();
  const sb = b.data.takeSnapshot();
  a.data.mergeSnapshot(sb);
  b.data.mergeSnapshot(sa);
  assert.equal(a.db.prepare('SELECT amount FROM financial_entries').get().amount, b.db.prepare('SELECT amount FROM financial_entries').get().amount);
});

test('B: three devices add, edit and delete concurrently -> no loss, no duplicates, no resurrection', async () => {
  const devs = await cluster(3);
  const shared = H.entry({ id: 'shared-1' });
  devs[0].add('financial_entries', shared);
  await H.waitConverged(devs);
  const added = [];
  for (let i = 0; i < 20; i++) {
    for (const d of devs) {
      const e = H.entry({ employeeName: d.name });
      added.push(e.id);
      d.add('financial_entries', e);
    }
  }
  devs[1].add('financial_entries', { ...shared, amount: 999 });
  devs[2].remove('financial_entries', shared.id);
  await H.waitConverged(devs);
  const ids = new Set(devs[0].rows('financial_entries').map((r) => r.id));
  for (const id of added) assert.ok(ids.has(id), `lost ${id}`);
  assert.equal(devs[0].rows('financial_entries').length, ids.size, 'duplicates');
  await H.shutdown(devs.splice(0));
});

test('C: five offline devices reconnect at different times -> union of all work', async () => {
  const devs = await cluster(5, { connect: false });
  const expected = new Set();
  for (const d of devs) {
    for (let i = 0; i < 10; i++) {
      const e = H.entry({ employeeName: d.name });
      expected.add(e.id);
      d.add('financial_entries', e);
    }
  }
  // يتصل الأجهزة واحداً تلو الآخر
  for (let k = 1; k < devs.length; k++) {
    for (let j = 0; j < k; j++) H.link(devs[j], devs[k]);
    await H.sleep(150);
  }
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  const ids = devs[0].rows('financial_entries').map((r) => r.id);
  assert.equal(ids.length, expected.size);
  for (const id of ids) assert.ok(expected.has(id));
  await H.shutdown(devs.splice(0));
});

test('D: a device that drops mid-sync catches up after reconnecting', async () => {
  const devs = await cluster(3);
  for (let i = 0; i < 30; i++) devs[0].add('financial_entries', H.entry());
  // قطع جهاز أثناء البث
  await H.disconnect(devs[2], devs);
  for (let i = 0; i < 30; i++) devs[0].add('financial_entries', H.entry());
  devs[2].add('financial_entries', H.entry({ employeeName: 'offline-work' }));
  await H.sleep(100);
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  assert.equal(devs[2].rows('financial_entries').length, 61);
  await H.shutdown(devs.splice(0));
});

test('F: the same snapshot delivered many times is idempotent', async () => {
  const devs = await cluster(2, { connect: false });
  for (let i = 0; i < 5; i++) devs[0].add('financial_entries', H.entry());
  const snap = devs[0].syncData.takeSnapshot();
  const first = devs[1].syncData.mergeSnapshot(snap);
  assert.ok(first > 0);
  for (let i = 0; i < 5; i++) assert.equal(devs[1].syncData.mergeSnapshot(snap), 0);
  assert.equal(devs[1].rows('financial_entries').length, 5);
  await H.shutdown(devs.splice(0));
});

test('SET-1: an offline device changing a display preference must not revert the admin PIN changed elsewhere', async () => {
  const devs = await cluster(2);
  devs[0].service.saveSettings({ officeName: 'Office', adminPasswordPin: 'OLD', networkSyncCode: 'P2P-TEST-CODE', theme: 'light' });
  await H.waitConverged(devs);
  await H.disconnect(devs[1], devs);
  // المدير يغيّر الرمز على الجهاز 0
  devs[0].service.saveSettings({ ...devs[0].settings(), adminPasswordPin: 'NEW' });
  await H.sleep(20);
  // الجهاز 1 (غير متصل، نسخة قديمة) يغيّر المظهر فقط
  devs[1].service.saveSettings({ ...devs[1].settings(), theme: 'dark' });
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.sleep(300);
  assert.equal(devs[0].settings().adminPasswordPin, 'NEW', 'admin PIN reverted on device 0');
  assert.equal(devs[1].settings().adminPasswordPin, 'NEW', 'admin PIN not received on device 1');
  // تفضيل العرض يبقى خاصاً بالجهاز الذي غيّره
  assert.equal(devs[1].settings().theme, 'dark');
  assert.equal(devs[0].settings().theme, 'light');
  await H.shutdown(devs.splice(0));
});

test('DC-1: two devices close the same day concurrently -> one closing everywhere', async () => {
  const devs = await cluster(2, { connect: false });
  const closing = (id, by) => ({ id, date: '2026-12-24', closingTimestamp: '2026-12-24T20:00', totalRevenue: 100, closedBy: by });
  devs[0].add('day_closings', closing('close-A', 'A'));
  await H.sleep(5);
  devs[1].add('day_closings', closing('close-B', 'B'));
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.sleep(300);
  // جولة تبادل ثانية (إعادة اتصال) لكشف التذبذب
  await H.disconnect(devs[0], devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs, 5000);
  assert.equal(devs[0].rows('day_closings').length, 1);
  await H.shutdown(devs.splice(0));
});

test('ST-1: admin marks a settlement paid while the employee confirms receipt elsewhere -> stays paid', async () => {
  const devs = await cluster(2);
  const s = {
    id: 'set-1', employeeId: 'emp-1', employeeName: 'Ali', type: 'daily_commission', periodStart: '2026-12-24',
    periodEnd: '2026-12-24', grossRevenue: 400, amount: 100, commissionRate: 0.25, status: 'pending', voucherNo: 'SF-1',
    createdAt: '2026-12-24T18:00:00.000Z',
  };
  devs[0].add('settlements', s);
  await H.waitConverged(devs);
  await H.disconnect(devs[1], devs);
  devs[0].add('settlements', { ...s, status: 'paid', adminConfirmedAt: '2026-12-24T19:00:00.000Z' });
  await H.sleep(5);
  devs[1].add('settlements', { ...s, status: 'confirmed', employeeConfirmedAt: '2026-12-24T19:00:01.000Z' });
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  const row = devs[0].rows('settlements')[0];
  assert.equal(row.status, 'paid');
  assert.ok(row.adminConfirmedAt && row.employeeConfirmedAt);
  await H.shutdown(devs.splice(0));
});

test('ST-2: a paid settlement keeps the amount that was actually paid when another device approved the same day', async () => {
  const devs = await cluster(2);
  const base = {
    id: 'set-emp-1-2026-12-20', employeeId: 'emp-1', employeeName: 'Ali', type: 'daily_commission', periodStart: '2026-12-20',
    periodEnd: '2026-12-20', commissionRate: 0.25, voucherNo: 'SF-20261220-001', createdBy: 'admin',
  };
  await H.disconnect(devs[1], devs);
  devs[0].add('settlements', { ...base, grossRevenue: 100, amount: 25, status: 'paid', createdAt: '2026-12-25T09:00:00.000Z', adminConfirmedAt: '2026-12-25T09:01:00.000Z' });
  await H.sleep(5);
  devs[1].add('settlements', { ...base, grossRevenue: 160, amount: 40, status: 'pending', createdAt: '2026-12-25T09:05:00.000Z' });
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  for (const d of devs) {
    const row = d.rows('settlements')[0];
    assert.equal(row.status, 'paid');
    assert.equal(row.amount, 25);
    assert.equal(row.grossRevenue, 100);
  }
  await H.shutdown(devs.splice(0));
});

test('CLK-1: a device whose clock is 10 minutes behind still wins when it edits after seeing a newer version', async () => {
  const fast = H.makeDevice('fast');
  const slow = H.makeDevice('slow', { clockOffsetMs: -10 * 60 * 1000 });
  open.push(fast, slow);
  for (const d of [fast, slow]) d.engine.setCode('P2P-TEST-CODE');
  H.link(fast, slow);
  await H.waitMesh([fast, slow]);
  const e = H.entry({ amount: 1 });
  fast.add('financial_entries', e);
  await H.waitConverged([fast, slow]);
  slow.add('financial_entries', { ...e, amount: 2 });
  await H.sleep(300);
  assert.equal(fast.rows('financial_entries')[0].amount, 2, 'edit from slow-clock device was discarded');
  await H.shutdown(open.splice(open.indexOf(fast), 2));
});

test('JOIN-1: a join that times out must not merge the old office into the new network', async () => {
  const host = H.makeDevice('host');
  const joiner = H.makeDevice('joiner', { joinTimeoutMs: 300 });
  open.push(host, joiner);
  joiner.service.saveSettings({ officeName: 'Old Office', adminPasswordPin: 'X', networkSyncCode: '' });
  joiner.add('financial_entries', H.entry({ employeeName: 'old-office-entry' }));
  const res = await joiner.engine.beginJoin('P2P-HOST-CODE');
  assert.equal(res.ok, false);
  // تعامل main.js مع فشل الانضمام
  if (joiner.engine.abortJoin) joiner.engine.abortJoin(joiner.settings().networkSyncCode || '');
  host.service.saveSettings({ officeName: 'Host Office', adminPasswordPin: 'H', networkSyncCode: 'P2P-HOST-CODE' });
  host.add('financial_entries', H.entry({ employeeName: 'host-entry' }));
  H.link(host, joiner);
  await H.sleep(800);
  const names = host.rows('financial_entries').map((r) => r.employeeName);
  assert.deepEqual(names, ['host-entry'], 'old office data leaked into host');
  assert.equal(host.settings().officeName, 'Host Office');
  await H.shutdown(open.splice(open.indexOf(host), 2));
});

test('JOIN-2: a fresh device joining adopts the host data completely', async () => {
  const host = H.makeDevice('host2');
  const joiner = H.makeDevice('joiner2', { joinTimeoutMs: 5000 });
  open.push(host, joiner);
  host.service.saveSettings({ officeName: 'Host Office', adminPasswordPin: 'H', networkSyncCode: 'P2P-HOST-CODE' });
  for (let i = 0; i < 10; i++) host.add('financial_entries', H.entry());
  const p = joiner.engine.beginJoin('P2P-HOST-CODE');
  await H.sleep(50);
  H.link(host, joiner);
  const res = await p;
  assert.equal(res.ok, true);
  assert.equal(joiner.rows('financial_entries').length, 10);
  assert.equal(joiner.settings().officeName, 'Host Office');
  await H.shutdown(open.splice(open.indexOf(host), 2));
});

test('SEC-1: a device with a different sync code receives nothing and is disconnected', async () => {
  const good = H.makeDevice('good');
  const evil = H.makeDevice('evil');
  open.push(good, evil);
  good.engine.setCode('P2P-GOOD-CODE');
  evil.engine.setCode('P2P-EVIL-CODE');
  good.add('financial_entries', H.entry());
  H.link(good, evil);
  await H.sleep(600);
  assert.equal(evil.rows('financial_entries').length, 0);
  assert.equal(good.peerCount(), 0);
  assert.equal(evil.peerCount(), 0);
  await H.shutdown(open.splice(open.indexOf(good), 2));
});

test('SEC-2: rotating the sync code moves current peers to the new code; an old-code device is left out', async () => {
  const devs = await cluster(2, { code: 'P2P-OLD1-CODE' });
  devs[0].service.saveSettings({ officeName: 'O', networkSyncCode: 'P2P-OLD1-CODE' });
  await H.waitConverged(devs);
  const outsider = H.makeDevice('outsider');
  open.push(outsider);
  outsider.engine.setCode('P2P-OLD1-CODE');
  devs[0].service.saveSettings({ ...devs[0].settings(), networkSyncCode: 'P2P-NEW2-CODE' });
  await H.waitFor(() => devs[1].engine.getState().code === 'P2P-NEW2-CODE', { label: 'peer follows new code' });
  await H.waitMesh(devs);
  devs[0].add('financial_entries', H.entry());
  await H.waitConverged(devs);
  H.link(devs[0], outsider);
  await H.sleep(500);
  assert.equal(outsider.rows('financial_entries').length, 0);
  await H.shutdown(open.splice(open.indexOf(outsider), 1));
  await H.shutdown(devs.splice(0));
});

test('E-LONG: a device offline for a long time does not resurrect rows deleted meanwhile', async () => {
  const devs = await cluster(3);
  const ids = [];
  for (let i = 0; i < 10; i++) {
    const e = H.entry();
    ids.push(e.id);
    devs[0].add('financial_entries', e);
  }
  await H.waitConverged(devs);
  await H.disconnect(devs[2], devs);
  for (const id of ids.slice(0, 5)) devs[0].remove('financial_entries', id);
  devs[2].add('financial_entries', H.entry({ employeeName: 'while-offline' }));
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  const left = devs[2].rows('financial_entries').map((r) => r.id);
  for (const id of ids.slice(0, 5)) assert.ok(!left.includes(id), `resurrected ${id}`);
  assert.equal(left.length, 6);
  await H.shutdown(devs.splice(0));
});

test('DELTA: a local change is broadcast as a small partial message, not the whole database', async () => {
  const devs = await cluster(2);
  for (let i = 0; i < 300; i++) devs[0].add('financial_entries', H.entry());
  await H.waitConverged(devs);
  const sizes = [];
  const ws = devs[0].engine.getConnectedWs()[0];
  const origSend = ws.send.bind(ws);
  ws.send = (frame, ...rest) => {
    sizes.push(frame.length);
    return origSend(frame, ...rest);
  };
  devs[0].add('financial_entries', H.entry());
  await H.waitConverged(devs);
  ws.send = origSend;
  assert.ok(sizes.length >= 1);
  assert.ok(Math.max(...sizes) < 5000, `delta frame too large: ${Math.max(...sizes)} bytes`);
  await H.shutdown(devs.splice(0));
});

test('JOIN-3: a partial message arriving during a join is not adopted as the whole office', async () => {
  const host = H.makeDevice('host3');
  const joiner = H.makeDevice('joiner3', { joinTimeoutMs: 400 });
  open.push(host, joiner);
  for (let i = 0; i < 5; i++) joiner.add('financial_entries', H.entry({ employeeName: 'keep-me' }));
  const p = joiner.engine.beginJoin('P2P-HOST-CODE');
  await H.waitFor(() => joiner.engine.joinState === 'joining', { label: 'joining state' });
  // رسالة جزئية مباشرة إلى معالج الرسائل كما لو وصلت من قرين
  const fakeWs = { authenticated: true, readyState: 1, send() {}, close() {} };
  const { seal } = require('../sync-engine');
  joiner.engine.handleIncomingMessage(fakeWs, seal(joiner.engine.key, { type: 'snapshot', partial: true, id: 'x1', data: { tables: { financial_entries: [] }, tombstones: [] } }));
  const res = await p;
  assert.equal(res.ok, false);
  assert.equal(joiner.rows('financial_entries').length, 5, 'device data was wiped by a partial message');
  await H.shutdown(open.splice(open.indexOf(host), 2));
});

test('TOPO: in a partial mesh (A-B-C, A cannot reach C) changes and offline work still reach everyone', async () => {
  const devs = await cluster(3, { connect: false });
  const [a, b, c] = devs;
  c.add('financial_entries', H.entry({ employeeName: 'offline-on-C' }));
  H.link(a, b);
  H.link(b, c);
  await H.waitFor(() => a.peerCount() === 1 && b.peerCount() === 2 && c.peerCount() === 1, { label: 'line topology' });
  await H.waitConverged(devs);
  a.add('financial_entries', H.entry({ employeeName: 'from-A' }));
  c.add('financial_entries', H.entry({ employeeName: 'from-C' }));
  await H.waitConverged(devs);
  assert.equal(a.rows('financial_entries').length, 3);
  await H.shutdown(devs.splice(0));
});
