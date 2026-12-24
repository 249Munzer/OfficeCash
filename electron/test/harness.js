/**
 * بيئة اختبار المزامنة متعددة الأجهزة.
 * كل "جهاز" = قاعدة SQLite حقيقية في الذاكرة + SyncEngine حقيقي + خادم WebSocket مشفّر على منفذ خاص به.
 * الاكتشاف عبر UDP لا يُستخدم هنا (كل الأجهزة على نفس المضيف)؛ نربط الأقران مباشرة بنفس دالة connectToPeer.
 * يُشغَّل عبر Electron في وضع Node (ELECTRON_RUN_AS_NODE=1) لأن better-sqlite3 مبني على ABI الخاص بـ Electron.
 */

const Database = require('better-sqlite3');
const { initSchema } = require('../schema');
const { createSyncData, DEVICE_KEYS } = require('../sync-data');
const { createDataService } = require('../data-service');
const { SyncEngine } = require('../sync-engine');
const T = require('../tables');

const silent = { info() {}, warn() {}, error() {} };
let nextPort = 39000 + Math.floor(Math.random() * 2000);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor(cond, { timeout = 10000, interval = 20, label = 'condition' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await cond()) return Date.now() - start;
    await sleep(interval);
  }
  throw new Error(`timeout waiting for ${label} after ${timeout}ms`);
}

function makeDevice(name, opts = {}) {
  const db = new Database(':memory:');
  initSchema(db);
  if (opts.clockOffsetMs && T.setClockOffset) T.setClockOffset(db, opts.clockOffsetMs);
  const syncData = createSyncData(db);
  let engine = null;
  const stats = { notifications: 0 };
  const service = createDataService({ db, syncData, getEngine: () => engine });
  const port = opts.port || nextPort++;
  engine = new SyncEngine({
    db,
    takeSnapshot: syncData.takeSnapshot,
    mergeSnapshot: syncData.mergeSnapshot,
    mergeSnapshotWithDelta: syncData.mergeSnapshotWithDelta,
    adoptSnapshot: syncData.adoptSnapshot,
    notifyWindowsOfDataChange: () => {
      stats.notifications++;
    },
    logger: opts.logger || silent,
    tcpPort: port,
    hostName: name,
    joinTimeoutMs: opts.joinTimeoutMs,
    resolveCode: () => syncData.readSettings().networkSyncCode || '',
    // البصمات مفعّلة افتراضياً كما في التطبيق؛ digest:false يحاكي جهازاً قديماً (لقطة كاملة)
    digest: opts.digest === false ? null : syncData.digest,
    connectJitterMs: opts.connectJitterMs || 0,
    antiEntropyMs: opts.antiEntropyMs,
  });
  engine.startSyncServer();
  engine.startPingLoop();

  const dev = {
    name,
    db,
    port,
    engine,
    syncData,
    service,
    stats,
    get id() {
      return engine.getMachineId();
    },
    rows(table) {
      return T.listRows(db, table);
    },
    add(table, row) {
      return service.upsert(table, row);
    },
    remove(table, id) {
      return service.remove(table, [id]);
    },
    settings() {
      return syncData.readSettings();
    },
    /** بصمة قابلة للمقارنة لكل البيانات المتزامنة (بدون updatedAt لتجنّب فروق التمثيل) */
    fingerprint() {
      const out = {};
      for (const table of T.TABLE_NAMES) {
        out[table] = db
          .prepare(`SELECT * FROM ${table} ORDER BY id`)
          .all()
          .map((r) => JSON.stringify(r));
      }
      const s = syncData.readSettings();
      out.settings = JSON.stringify(Object.keys(s).filter((k) => !DEVICE_KEYS.includes(k)).sort().map((k) => [k, s[k]]));
      return JSON.stringify(out);
    },
    peerCount() {
      return engine.getConnectedWs().length;
    },
  };
  return dev;
}

/** ربط جهازين بنفس قاعدة المصافحة في المحرك (الأصغر معرّفاً يبادر). */
function link(a, b) {
  const [lo, hi] = a.id < b.id ? [a, b] : [b, a];
  lo.engine.connectToPeer('127.0.0.1', hi.id, hi.name, hi.port);
}

function meshAll(devices) {
  for (let i = 0; i < devices.length; i++) for (let j = i + 1; j < devices.length; j++) link(devices[i], devices[j]);
}

/** انتظار اكتمال الشبكة مع إعادة محاولة الربط دورياً (كما تفعل حلقة اكتشاف UDP كل 5 ثوانٍ في التطبيق). */
async function waitMesh(devices, timeout = 20000) {
  const n = devices.length;
  let last = 0;
  return waitFor(
    () => {
      if (Date.now() - last > 500) {
        meshAll(devices);
        last = Date.now();
      }
      return devices.every((d) => d.peerCount() === n - 1);
    },
    { timeout, label: `full mesh of ${n}` }
  );
}

/** فصل جهاز عن الجميع والانتظار حتى يلاحظ الطرفان الانقطاع فعلاً. */
async function disconnect(dev, devices) {
  dev.engine.closeAllPeers();
  await waitFor(
    () => dev.peerCount() === 0 && devices.every((d) => d === dev || !d.engine.syncPeers.has(dev.id)),
    { label: `disconnect of ${dev.name}` }
  );
}

async function waitConverged(devices, timeout = 20000) {
  return waitFor(
    () => {
      const f = devices[0].fingerprint();
      return devices.every((d) => d.fingerprint() === f);
    },
    { timeout, label: `convergence of ${devices.length} devices` }
  );
}

async function cluster(n, { code = 'P2P-TEST-CODE', connect = true, ...opts } = {}) {
  const devices = [];
  for (let i = 0; i < n; i++) devices.push(makeDevice(`dev${String(i).padStart(4, '0')}`, opts));
  for (const d of devices) d.engine.setCode(code);
  if (connect) {
    meshAll(devices);
    await waitMesh(devices);
  }
  return devices;
}

async function shutdown(devices) {
  await Promise.all(devices.map((d) => d.engine.stop()));
  for (const d of devices) d.db.close();
}

let seq = 0;
function entry(overrides = {}) {
  seq++;
  return {
    id: `ent-test-${process.pid}-${seq}-${Math.random().toString(36).slice(2, 8)}`,
    date: '2026-12-24',
    time: '10:00',
    employeeId: 'emp-1',
    employeeName: 'Ali',
    serviceId: 'srv-1',
    serviceName: 'Service',
    amount: 100,
    paymentMethod: 'cash',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

module.exports = { makeDevice, link, meshAll, waitMesh, disconnect, waitConverged, cluster, shutdown, waitFor, sleep, entry };
