/**
 * المصافحة بالبصمات: عند الاتصال لا تُنقل إلا البيانات المختلفة فعلاً.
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

function devices(n, opts = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = typeof opts === 'function' ? opts(i) : opts;
    const d = H.makeDevice(`dg${i}`, o);
    d.engine.setCode('P2P-DGST-CODE');
    out.push(d);
  }
  open.push(...out);
  return out;
}

/** نفس البيانات الأساسية على كل الأجهزة قبل الاتصال (كأنها كانت متزامنة سابقاً). */
function preload(devs, rows) {
  const list = [];
  for (let i = 0; i < rows; i++) list.push(H.entry({ id: `base-${i}`, statement: 'معاملة أساسية', amount: 100 + i }));
  T.upsertRows(devs[0].db, 'financial_entries', list, { enforceLock: false });
  devs[0].syncData.writeSettings({ ...devs[0].settings(), officeName: 'Office', networkSyncCode: 'P2P-DGST-CODE' });
  const snap = devs[0].syncData.takeSnapshot();
  for (const d of devs.slice(1)) d.syncData.mergeSnapshot(snap);
  return JSON.stringify(snap).length;
}

/** تسجيل كل رسالة يرسلها الجهاز: النوع والحجم (نص الرسالة قبل التشفير). */
function spy(devs) {
  const log = [];
  for (const d of devs) {
    const orig = d.engine.send.bind(d.engine);
    d.engine.send = (ws, msg) => {
      log.push({ from: d.name, type: msg.partial ? (msg.handshake ? 'rows' : 'partial') : msg.type, bytes: JSON.stringify(msg).length });
      return orig(ws, msg);
    };
  }
  return {
    log,
    clear() {
      log.length = 0;
    },
    bytes() {
      return log.reduce((a, m) => a + m.bytes, 0);
    },
    count(type) {
      return log.filter((m) => m.type === type).length;
    },
  };
}

test('DIG-1: reconnecting two devices that are already in sync transfers only the digests', async () => {
  const devs = devices(2);
  const full = preload(devs, 2000);
  assert.deepEqual(devs[0].syncData.digest.root(), devs[1].syncData.digest.root());
  const s = spy(devs);
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.sleep(300);
  assert.equal(s.count('snapshot'), 0, 'no full snapshot');
  assert.equal(s.count('rows'), 0, 'no rows: nothing differs');
  assert.equal(s.count('digest'), 2);
  assert.ok(s.bytes() < 3000, `handshake bytes ${s.bytes()} vs full snapshot ${full}`);
  await H.shutdown(devs.splice(0));
});

test('DIG-2: offline adds, edits, deletes and a settings change on both sides converge, sending only the difference', async () => {
  const devs = devices(2);
  const [a, b] = devs;
  const full = preload(devs, 3000);
  // تغييرات أثناء الانفصال
  for (let i = 0; i < 3; i++) a.add('financial_entries', H.entry({ employeeName: 'A-offline' }));
  a.add('financial_entries', { ...T.listRows(a.db, 'financial_entries').find((r) => r.id === 'base-10'), amount: 999 });
  a.remove('financial_entries', 'base-20');
  for (let i = 0; i < 2; i++) b.add('financial_entries', H.entry({ employeeName: 'B-offline' }));
  b.service.saveSettings({ ...b.settings(), officeName: 'Renamed on B', networkSyncCode: 'P2P-DGST-CODE' });

  const s = spy(devs);
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  await H.sleep(200);

  for (const d of devs) {
    const rows = T.listRows(d.db, 'financial_entries');
    assert.equal(rows.length, 3000 + 3 + 2 - 1);
    assert.equal(rows.find((r) => r.id === 'base-10').amount, 999);
    assert.ok(!rows.find((r) => r.id === 'base-20'), 'deleted row stays deleted');
    assert.equal(d.settings().officeName, 'Renamed on B');
  }
  assert.equal(s.count('snapshot'), 0, 'no full snapshot between digest-capable devices');
  assert.ok(s.count('rows') >= 2, 'both sides sent their differing rows');
  assert.ok(s.bytes() < full * 0.2, `sent ${s.bytes()} bytes, full snapshot is ${full}`);
  assert.deepEqual(a.syncData.digest.root(), b.syncData.digest.root());
  await H.shutdown(devs.splice(0));
});

test('DIG-3: a device from the previous version (no digest) still syncs fully with new devices', async () => {
  const devs = devices(3, (i) => (i === 1 ? { digest: false } : {}));
  preload(devs, 200);
  devs[0].add('financial_entries', H.entry({ employeeName: 'new-0' }));
  devs[1].add('financial_entries', H.entry({ employeeName: 'old-1' }));
  devs[2].add('financial_entries', H.entry({ employeeName: 'new-2' }));
  const s = spy(devs);
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  for (const d of devs) assert.equal(d.rows('financial_entries').length, 203);
  // القديم يستلم ويرسل لقطات كاملة؛ الجديدان بينهما بصمات
  assert.ok(s.log.some((m) => m.from === 'dg1' && m.type === 'snapshot'));
  assert.ok(s.log.some((m) => m.from === 'dg0' && m.type === 'digest'));
  await H.shutdown(devs.splice(0));
});

test('DIG-4: five devices with different offline work connect at once (with connection jitter) and converge', async () => {
  const devs = devices(5, { connectJitterMs: 300 });
  preload(devs, 500);
  devs.forEach((d, i) => {
    for (let k = 0; k <= i; k++) d.add('financial_entries', H.entry({ employeeName: d.name }));
    if (i === 3) d.remove('financial_entries', 'base-7');
  });
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  for (const d of devs) assert.equal(d.rows('financial_entries').length, 500 + 15 - 1);
  await H.shutdown(devs.splice(0));
});

test('DIG-5: same id and same updatedAt but different content is detected and resolved the same way everywhere', async () => {
  const devs = devices(2);
  preload(devs, 100);
  // تباعد بنفس الطابع (حالة نادرة: تعديلان متزامنان تماماً لم يُتبادلا)
  devs[1].db.prepare("UPDATE financial_entries SET amount = 7777 WHERE id = 'base-5'").run();
  assert.notDeepEqual(devs[0].syncData.digest.root(), devs[1].syncData.digest.root());
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  assert.deepEqual(devs[0].syncData.digest.root(), devs[1].syncData.digest.root());
  await H.shutdown(devs.splice(0));
});

test('DIG-6: the digest follows every local write (cache invalidation) and ignores device-only preferences', () => {
  const [d] = devices(1);
  const r0 = JSON.stringify(d.syncData.digest.root());
  assert.equal(JSON.stringify(d.syncData.digest.root()), r0, 'stable when nothing changed');
  d.add('financial_entries', H.entry());
  const r1 = JSON.stringify(d.syncData.digest.root());
  assert.notEqual(r1, r0);
  d.syncData.writeSettings({ ...d.settings(), theme: 'dark' });
  assert.equal(JSON.stringify(d.syncData.digest.root()), r1, 'theme is per device, not compared');
  d.syncData.writeSettings({ ...d.settings(), officeName: 'X' });
  assert.notEqual(JSON.stringify(d.syncData.digest.root()), r1);
});

test('DIG-7: malformed digest messages from a peer are ignored safely', async () => {
  const devs = devices(2);
  preload(devs, 50);
  H.meshAll(devs);
  await H.waitMesh(devs);
  const ws = devs[0].engine.getConnectedWs()[0];
  const { seal } = require('../sync-engine');
  const inject = (msg) => devs[0].engine.handleIncomingMessage(ws, seal(devs[0].engine.key, msg));
  inject({ type: 'digest', root: 'nope' });
  inject({ type: 'digest', root: { financial_entries: 'x', '__proto__': [1, 2] } });
  inject({ type: 'digest-buckets', colls: { financial_entries: { B: 99999, h: 'zz' } } });
  inject({ type: 'digest-buckets', colls: { financial_entries: { B: 16, h: 'short' } } });
  inject({ type: 'digest-buckets', colls: { no_such_table: { B: 16, h: '0'.repeat(16 * 10) } } });
  inject({ type: 'digest-keys', keys: 'x' });
  inject({ type: 'digest-keys', keys: { financial_entries: { B: 16, idx: [0, 99, -1, 'a'], k: 'abc' } } });
  inject({ type: 'digest-keys', keys: { financial_entries: { B: 1e9, idx: [0], k: '' } } });
  inject({ type: 'digest-keys', keys: { '__proto__': { B: 16, idx: [0], k: '' } } });
  const e = H.entry();
  devs[1].add('financial_entries', e);
  await H.waitConverged(devs);
  assert.equal(devs[0].rows('financial_entries').length, 51);
  await H.shutdown(devs.splice(0));
});

test('DIG-8: a change message lost in transit is repaired by the periodic digest check', async () => {
  const devs = devices(2, { antiEntropyMs: 400 });
  preload(devs, 50);
  H.meshAll(devs);
  await H.waitMesh(devs);
  await H.waitConverged(devs);
  // B يُسقط أول رسالة تغيير تصله (كأنها ضاعت في الشبكة)
  const b = devs[1].engine;
  const orig = b.handleIncomingMessage.bind(b);
  const e = H.entry({ employeeName: 'lost-then-found' });
  let dropped = false;
  let repairedByDigest = false;
  const carries = (m) => m && m.data && m.data.tables && (m.data.tables.financial_entries || []).some((r) => r.id === e.id);
  b.handleIncomingMessage = (ws, raw) => {
    const { open: openFrame } = require('../sync-engine');
    const m = openFrame(b.key, Buffer.isBuffer(raw) ? raw.toString() : raw);
    if (!dropped && m && m.type === 'snapshot' && m.partial && !m.handshake) {
      dropped = true;
      return;
    }
    if (dropped && m && m.handshake && carries(m)) repairedByDigest = true;
    return orig(ws, raw);
  };
  devs[0].add('financial_entries', e);
  await H.waitConverged(devs, 10000);
  assert.ok(dropped, 'the change message was dropped');
  assert.ok(repairedByDigest, 'the row reached B through the digest exchange');
  assert.equal(devs[1].rows('financial_entries').length, 51);
  await H.shutdown(devs.splice(0));
});

test('DIG-9: with 30 peers a single change frame stays small (short via tags, not full device ids)', async () => {
  const devs = devices(30);
  preload(devs, 20);
  H.meshAll(devs);
  await H.waitMesh(devs, 60000);
  const s = spy(devs);
  devs[0].add('financial_entries', H.entry());
  await H.waitConverged(devs);
  const partials = s.log.filter((m) => m.type === 'partial');
  assert.equal(partials.length, 29, 'one direct frame per peer, no relays in a full mesh');
  assert.ok(Math.max(...partials.map((m) => m.bytes)) < 1500, `frame ${Math.max(...partials.map((m) => m.bytes))} bytes`);
  await H.shutdown(devs.splice(0));
});
