/**
 * اختبار حمل/إجهاد المزامنة: N جهاز في شبكة كاملة على هذا الحاسوب.
 * التشغيل: ELECTRON_RUN_AS_NODE=1 electron electron/test/load.js <N> [--legacy] [--rows=500] [--changes=20]
 *  --legacy : كل تغيير يُبث كلقطة كاملة (سلوك الإصدار 2.1.0 قبل التدقيق) للمقارنة.
 * يطبع سطر JSON واحداً بالنتائج.
 *
 * ملاحظة أمانة: كل "الأجهزة" تعمل في عملية واحدة على نواة معالج واحدة، لذا زمن الانتشار هنا
 * يشمل عمل كل الأجهزة متسلسلاً (أسوأ من الواقع حيث لكل جهاز معالجه). عدد الإطارات والبايتات دقيق.
 */

const H = require('./harness');
const T = require('../tables');

const args = process.argv.slice(2);
const N = parseInt(args[0] || '2', 10);
const legacy = args.includes('--legacy');
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? parseInt(a.split('=')[1], 10) : def;
};
const ROWS = opt('rows', 500);
const CHANGES = opt('changes', 20);

function instrument(devices) {
  const counters = { frames: 0, bytes: 0 };
  for (const d of devices) {
    const orig = d.engine.send.bind(d.engine);
    d.engine.send = (ws, msg) => {
      if (!d.engine.key || ws.readyState !== 1) return orig(ws, msg);
      const before = counters.bytes;
      const origWsSend = ws.send;
      ws.send = (frame, ...rest) => {
        counters.frames++;
        counters.bytes += frame.length;
        return origWsSend.call(ws, frame, ...rest);
      };
      try {
        return orig(ws, msg);
      } finally {
        ws.send = origWsSend;
        void before;
      }
    };
  }
  return counters;
}

function preload(devices) {
  const rows = [];
  for (let i = 0; i < ROWS; i++) rows.push(H.entry({ id: `base-${i}`, statement: 'تسجيل معاملة اعتيادية للاختبار', notes: 'ملاحظة' }));
  const snap = (() => {
    T.upsertRows(devices[0].db, 'financial_entries', rows, { enforceLock: false });
    return devices[0].syncData.takeSnapshot();
  })();
  for (const d of devices.slice(1)) d.syncData.mergeSnapshot(snap);
  return JSON.stringify(snap).length;
}

/** انتظار توقف الحركة (لا إطارات جديدة لمدة ثانية) حتى لا تتداخل نوافذ القياس. */
async function quiesce(counters) {
  let last = -1;
  while (counters.frames !== last) {
    last = counters.frames;
    await H.sleep(1000);
  }
}

function hasRow(d, id) {
  return !!d.db.prepare('SELECT 1 FROM financial_entries WHERE id = ?').get(id);
}

async function main() {
  const t0 = Date.now();
  const cpu0 = process.cpuUsage();
  const devices = await H.cluster(N, { connect: false });
  const snapshotBytes = preload(devices);
  const counters = instrument(devices);
  if (legacy) {
    for (const d of devices) {
      const orig = d.engine.broadcastLocalChange.bind(d.engine);
      d.engine.broadcastLocalChange = () => orig();
    }
  }
  let errors = 0;
  for (const d of devices) {
    const orig = d.engine.reportError.bind(d.engine);
    d.engine.reportError = (code, err) => {
      errors++;
      return orig(code, err);
    };
  }

  // 1) تكوين الشبكة (مصافحات + تبادل لقطات كاملة)
  const meshStart = Date.now();
  H.meshAll(devices);
  if (N > 1) await H.waitMesh(devices, 1800000);
  await quiesce(counters);
  const meshMs = Date.now() - meshStart;
  const meshFrames = counters.frames;
  const meshBytes = counters.bytes;

  // 2) تغييرات متتالية من أجهزة عشوائية: زمن وصول كل تغيير لكل الأجهزة
  counters.frames = 0;
  counters.bytes = 0;
  const latencies = [];
  for (let i = 0; i < CHANGES; i++) {
    const src = devices[i % N];
    const e = H.entry();
    const start = Date.now();
    src.add('financial_entries', e);
    await H.waitFor(() => devices.every((d) => hasRow(d, e.id)), { timeout: 600000, interval: 5, label: 'propagation' });
    latencies.push(Date.now() - start);
  }
  await quiesce(counters);
  const perChangeFrames = counters.frames / CHANGES;
  const perChangeBytes = counters.bytes / CHANGES;

  // 3) دفعة متزامنة: كل جهاز يضيف معاملة في نفس اللحظة
  const burstIds = [];
  const burstStart = Date.now();
  for (const d of devices) {
    const e = H.entry({ employeeName: d.name });
    burstIds.push(e.id);
    d.add('financial_entries', e);
  }
  await H.waitFor(() => devices.every((d) => burstIds.every((id) => hasRow(d, id))), { timeout: 600000, interval: 10, label: 'burst' });
  const burstMs = Date.now() - burstStart;

  // 4) سلامة البيانات: نفس العدد على كل جهاز، بلا تكرار ولا فقد
  const expected = ROWS + CHANGES + N;
  const counts = devices.map((d) => d.db.prepare('SELECT COUNT(*) c FROM financial_entries').get().c);
  const missing = counts.filter((c) => c < expected).length;
  const extra = counts.filter((c) => c > expected).length;

  // 5) إعادة اتصال جهاز واحد: كلفة التعافي
  counters.frames = 0;
  counters.bytes = 0;
  let reconnectMs = 0;
  if (N > 1) {
    const last = devices[N - 1];
    await H.disconnect(last, devices);
    const rs = Date.now();
    await H.waitMesh(devices, 600000);
    reconnectMs = Date.now() - rs;
    await quiesce(counters);
  }
  const reconnectFrames = counters.frames;
  const reconnectBytes = counters.bytes;

  const cpu = process.cpuUsage(cpu0);
  const mem = process.memoryUsage();
  const sorted = [...latencies].sort((a, b) => a - b);
  const result = {
    devices: N,
    mode: legacy ? 'legacy-full-snapshot' : 'delta',
    baseRows: ROWS,
    snapshotKB: Math.round(snapshotBytes / 1024),
    meshMs,
    meshFrames,
    meshMB: +(meshBytes / 1048576).toFixed(2),
    latencyMs: { avg: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length), p50: sorted[Math.floor(sorted.length / 2)], max: sorted[sorted.length - 1] },
    perChange: { frames: Math.round(perChangeFrames), KB: Math.round(perChangeBytes / 1024) },
    burstMs,
    integrity: { expected, missingDevices: missing, duplicateDevices: extra },
    reconnect: { ms: reconnectMs, frames: reconnectFrames, MB: +(reconnectBytes / 1048576).toFixed(2) },
    errors,
    cpuSec: +((cpu.user + cpu.system) / 1e6).toFixed(1),
    rssMB: Math.round(mem.rss / 1048576),
    heapMB: Math.round(mem.heapUsed / 1048576),
    totalSec: +((Date.now() - t0) / 1000).toFixed(1),
  };
  console.log(JSON.stringify(result));
  await H.shutdown(devices);
  process.exit(0);
}

main().catch((err) => {
  console.log(JSON.stringify({ devices: N, mode: legacy ? 'legacy-full-snapshot' : 'delta', failed: String(err && err.message) }));
  process.exit(1);
});
