/**
 * اختبار حمل المزامنة موزّعاً على عدة عمليات (تستخدم كل أنوية المعالج)، أقرب للواقع من load.js
 * الذي يشغّل كل الأجهزة على خيط واحد.
 *
 * التشغيل:
 *   ELECTRON_RUN_AS_NODE=1 electron electron/test/load-mp.js <N> [--workers=7] [--rows=500]
 *       [--offline=0] [--changes=20] [--no-digest] [--jitter=0]
 *   --offline=K   : كل جهاز يضيف K معاملة قبل الاتصال (عمل بلا شبكة يجب أن يصل للجميع)
 *   --no-digest   : المصافحة القديمة (لقطة كاملة لكل قرين) للمقارنة
 *   --jitter=MS   : تأخير عشوائي قبل كل اتصال صادر (التطبيق يستخدم 2000)
 *
 * كل جهاز = قاعدة SQLite + SyncEngine حقيقي + خادم WebSocket مشفّر على منفذه، والاتصال عبر loopback.
 * يطبع سطر JSON واحداً.
 */

const { fork } = require('child_process');
const os = require('os');
const crypto = require('crypto');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? parseInt(a.split('=')[1], 10) : def;
};

if (args.includes('--worker')) worker();
else coordinator().catch((err) => {
  console.log(JSON.stringify({ failed: String((err && err.stack) || err) }));
  process.exit(1);
});

// ==================== العامل: يستضيف مجموعة من الأجهزة ====================

function worker() {
  const H = require('./harness');
  const T = require('../tables');
  const devices = [];
  // quiet: إطارات تبادل البيانات فقط (بدون بصمات المراجعة الدورية المنفردة) لتحديد انتهاء كل مرحلة
  const counters = { frames: 0, bytes: 0, quiet: 0 };
  let errors = 0;
  let peerList = [];
  let relinkTimer = null;
  const watches = new Map(); // id -> done?

  function instrument(d) {
    const orig = d.engine.send.bind(d.engine);
    d.engine.send = (ws, msg) => {
      // رسائل فحص الاتصال (ping/pong كل 15 ثانية) لا تُحسب: تشوّه عدّ إطارات المزامنة
      if (!d.engine.key || ws.readyState !== 1 || msg.type === 'ping' || msg.type === 'pong') return orig(ws, msg);
      const wsSend = ws.send;
      const lone = msg.type === 'digest' && !msg.mutual;
      ws.send = (frame, ...rest) => {
        counters.frames++;
        if (!lone) counters.quiet++;
        counters.bytes += frame.length;
        return wsSend.call(ws, frame, ...rest);
      };
      try {
        return orig(ws, msg);
      } finally {
        ws.send = wsSend;
      }
    };
    const origErr = d.engine.reportError.bind(d.engine);
    d.engine.reportError = (code, err) => {
      errors++;
      return origErr(code, err);
    };
  }

  function relink() {
    for (const d of devices) {
      if (d.peerCount() >= peerList.length - 1) continue;
      for (const p of peerList) if (p.id > d.id) d.engine.connectToPeer('127.0.0.1', p.id, p.name, p.port);
    }
  }

  function hasRow(d, id) {
    return !!d.db.prepare('SELECT 1 FROM financial_entries WHERE id = ?').get(id);
  }

  function status() {
    const cpu = process.cpuUsage();
    return {
      cmd: 'status',
      peers: devices.map((d) => d.peerCount()),
      roots: devices.map((d) => crypto.createHash('sha1').update(JSON.stringify(d.syncData.digest.root())).digest('hex')),
      frames: counters.frames,
      quiet: counters.quiet,
      bytes: counters.bytes,
      errors,
      cpuSec: (cpu.user + cpu.system) / 1e6,
      rssMB: process.memoryUsage().rss / 1048576,
    };
  }

  // مراقبة وصول المعاملات المنتظرة لكل أجهزة هذا العامل
  setInterval(() => {
    for (const [id, done] of watches) {
      if (done) continue;
      if (devices.every((d) => hasRow(d, id))) {
        watches.set(id, true);
        process.send({ cmd: 'seen', id, t: Date.now() });
      }
    }
  }, 2).unref();

  process.on('message', async (m) => {
    switch (m.cmd) {
      case 'init': {
        for (let i = 0; i < m.count; i++) {
          const idx = m.start + i;
          const d = H.makeDevice(`dev${String(idx).padStart(4, '0')}`, {
            port: m.basePort + idx,
            digest: m.digest ? undefined : false,
            connectJitterMs: m.jitter,
          });
          d.engine.setCode('P2P-LOAD-TEST');
          d.syncData.mergeSnapshot(m.snapshot);
          for (let k = 0; k < m.offline; k++) d.add('financial_entries', H.entry({ employeeName: d.name, notes: 'offline' }));
          instrument(d);
          devices.push(d);
        }
        process.send({ cmd: 'ready', devices: devices.map((d) => ({ id: d.id, name: d.name, port: d.port })) });
        return;
      }
      case 'peers':
        peerList = m.list;
        relink();
        relinkTimer = setInterval(relink, 1000);
        return;
      case 'status':
        process.send(status());
        return;
      case 'reset-counters':
        counters.frames = 0;
        counters.bytes = 0;
        process.send({ cmd: 'ok' });
        return;
      case 'watch':
        watches.set(m.id, false);
        process.send({ cmd: 'ok' });
        return;
      case 'add': {
        const d = devices.find((x) => x.name === m.name);
        d.add('financial_entries', H.entry({ id: m.id, employeeName: d.name }));
        return;
      }
      case 'burst':
        for (const d of devices) d.add('financial_entries', H.entry({ employeeName: d.name, notes: 'burst' }));
        process.send({ cmd: 'ok' });
        return;
      case 'counts':
        process.send({ cmd: 'counts', counts: devices.map((d) => d.db.prepare('SELECT COUNT(*) c FROM financial_entries').get().c) });
        return;
      case 'drop': {
        const d = devices.find((x) => x.name === m.name);
        if (d) d.engine.closeAllPeers();
        process.send({ cmd: 'ok' });
        return;
      }
      case 'stop':
        if (relinkTimer) clearInterval(relinkTimer);
        await H.shutdown(devices);
        process.exit(0);
    }
  });
}

// ==================== المنسّق ====================

async function coordinator() {
  const H = require('./harness');
  const T = require('../tables');
  const N = parseInt(args[0] || '10', 10);
  const W = Math.min(N, opt('workers', Math.max(1, os.cpus().length - 1)));
  const ROWS = opt('rows', 500);
  const OFFLINE = opt('offline', 0);
  const CHANGES = opt('changes', 20);
  const JITTER = opt('jitter', 0);
  const DIGEST = !args.includes('--no-digest');
  const basePort = 41000 + Math.floor(Math.random() * 5000);
  const t0 = Date.now();

  // لقطة أساسية واحدة يتبنّاها كل جهاز (كأن المكتب كان متزامناً قبل إعادة التشغيل)
  const seed = H.makeDevice('seed');
  const rows = [];
  for (let i = 0; i < ROWS; i++) rows.push(H.entry({ id: `base-${i}`, statement: 'تسجيل معاملة اعتيادية للاختبار', notes: 'ملاحظة' }));
  T.upsertRows(seed.db, 'financial_entries', rows, { enforceLock: false });
  seed.syncData.writeSettings({ officeName: 'Load Office', networkSyncCode: 'P2P-LOAD-TEST' });
  const snapshot = seed.syncData.takeSnapshot();
  const snapshotKB = Math.round(JSON.stringify(snapshot).length / 1024);
  await H.shutdown([seed]);

  const workers = [];
  const waiters = [];
  function onMessage(w, m) {
    const i = waiters.findIndex((x) => x.w === w && x.cmd === m.cmd);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(m);
    else if (m.cmd === 'seen' && seenHandler) seenHandler(m);
  }
  let seenHandler = null;
  function request(w, msg, reply) {
    return new Promise((resolve) => {
      waiters.push({ w, cmd: reply, resolve });
      w.send(msg);
    });
  }
  const all = (msg, reply) => Promise.all(workers.map((w) => request(w, msg, reply)));

  let start = 0;
  for (let i = 0; i < W; i++) {
    const count = Math.floor(N / W) + (i < N % W ? 1 : 0);
    const w = fork(__filename, ['--worker'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, execArgv: ['--max-old-space-size=4096'] });
    w.on('message', (m) => onMessage(w, m));
    w.on('exit', (code) => {
      if (code) console.error(`worker ${i} exited with ${code}`);
    });
    workers.push(w);
    w._init = { cmd: 'init', start, count, basePort, snapshot, offline: OFFLINE, digest: DIGEST, jitter: JITTER };
    start += count;
  }
  const ready = await Promise.all(workers.map((w) => request(w, w._init, 'ready')));
  const list = ready.flatMap((r) => r.devices);

  async function snapshotStatus() {
    const s = await all({ cmd: 'status' }, 'status');
    return {
      peers: s.flatMap((x) => x.peers),
      roots: s.flatMap((x) => x.roots),
      frames: s.reduce((a, x) => a + x.frames, 0),
      quiet: s.reduce((a, x) => a + x.quiet, 0),
      bytes: s.reduce((a, x) => a + x.bytes, 0),
      errors: s.reduce((a, x) => a + x.errors, 0),
      cpuSec: s.reduce((a, x) => a + x.cpuSec, 0),
      rssMB: s.reduce((a, x) => a + x.rssMB, 0),
    };
  }
  const DEBUG = !!process.env.LOADMP_DEBUG;
  let lastLog = 0;
  async function waitUntil(pred, timeoutMs, label) {
    const s0 = Date.now();
    for (;;) {
      const st = await snapshotStatus();
      if (DEBUG && Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        const full = st.peers.filter((p) => p === N - 1).length;
        const distinct = new Set(st.roots).size;
        console.error(`[${label}] t=${((Date.now() - s0) / 1000).toFixed(0)}s meshed=${full}/${N} minPeers=${Math.min(...st.peers)} distinctRoots=${distinct} MB=${(st.bytes / 1048576).toFixed(1)} errors=${st.errors}`);
      }
      if (pred(st)) return { ms: Date.now() - s0, st };
      if (Date.now() - s0 > timeoutMs) throw new Error(`timeout: ${label}`);
      await H.sleep(100);
    }
  }
  const meshed = (st) => st.peers.every((p) => p === N - 1);
  const converged = (st) => st.roots.every((r) => r === st.roots[0]);
  // هدوء = لا إطارات جديدة لمدة 5 ثوانٍ (أطول من مهلة مراجعة البصمات) حتى لا تتداخل نوافذ القياس
  let quiesceTimeouts = 0;
  async function quiesce() {
    let last = -1;
    let quietSince = Date.now();
    const q0 = Date.now();
    for (;;) {
      if (Date.now() - q0 > 120000) {
        quiesceTimeouts++;
        return snapshotStatus();
      }
      const st = await snapshotStatus();
      if (st.quiet !== last) {
        last = st.quiet;
        quietSince = Date.now();
      } else if (Date.now() - quietSince >= 5000) return st;
      await H.sleep(500);
    }
  }

  // 1) تكوين الشبكة: كل الأجهزة "تُشغَّل" معاً وتتصل ببعضها وتتزامن
  const meshStart = Date.now();
  workers.forEach((w) => w.send({ cmd: 'peers', list }));
  const mesh = N > 1 ? await waitUntil(meshed, 1800000, 'mesh') : { ms: 0 };
  const conv = await waitUntil(converged, 1800000, 'convergence');
  const meshSyncedMs = Date.now() - meshStart;
  const afterMesh = await quiesce();

  // 2) زمن وصول تغيير واحد لكل الأجهزة
  await all({ cmd: 'reset-counters' }, 'ok');
  const latencies = [];
  for (let i = 0; i < CHANGES; i++) {
    const id = `chg-${i}-${crypto.randomBytes(4).toString('hex')}`;
    await all({ cmd: 'watch', id }, 'ok');
    const seen = new Set();
    const done = new Promise((resolve) => {
      let last = 0;
      seenHandler = (m) => {
        if (m.id !== id) return;
        seen.add(m);
        last = Math.max(last, m.t);
        if (seen.size === workers.length) resolve(last);
      };
    });
    const src = list[i % N];
    const owner = workers[ready.findIndex((r) => r.devices.some((d) => d.name === src.name))];
    const tAdd = Date.now();
    owner.send({ cmd: 'add', name: src.name, id });
    const tSeen = await done;
    latencies.push(tSeen - tAdd);
  }
  seenHandler = null;
  const afterChanges = await quiesce();

  // 3) دفعة: كل الأجهزة تضيف معاملة في نفس اللحظة
  const burstStart = Date.now();
  await all({ cmd: 'burst' }, 'ok');
  await waitUntil(converged, 1800000, 'burst');
  const burstMs = Date.now() - burstStart;

  // 4) سلامة البيانات
  const expected = ROWS + N * OFFLINE + CHANGES + N;
  const counts = (await all({ cmd: 'counts' }, 'counts')).flatMap((x) => x.counts);
  const integrity = {
    expected,
    missingDevices: counts.filter((c) => c < expected).length,
    duplicateDevices: counts.filter((c) => c > expected).length,
  };

  // 5) انقطاع جهاز وعودته
  await quiesce();
  await all({ cmd: 'reset-counters' }, 'ok');
  let reconnect = { ms: 0, frames: 0, MB: 0 };
  if (N > 1) {
    const victim = list[N - 1];
    const owner = workers[ready.findIndex((r) => r.devices.some((d) => d.name === victim.name))];
    await request(owner, { cmd: 'drop', name: victim.name }, 'ok');
    const rs = Date.now();
    await H.sleep(50);
    const r = await waitUntil(meshed, 600000, 'reconnect');
    const st = await quiesce();
    reconnect = { ms: Date.now() - rs > 0 ? r.ms + 50 : 0, frames: st.frames, MB: +(st.bytes / 1048576).toFixed(2) };
  }

  const final = await snapshotStatus();
  const sorted = [...latencies].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  const result = {
    devices: N,
    workers: W,
    handshake: DIGEST ? 'digest' : 'full-snapshot',
    jitterMs: JITTER,
    baseRows: ROWS,
    offlinePerDevice: OFFLINE,
    snapshotKB,
    mesh: { connectMs: mesh.ms, syncedMs: meshSyncedMs, frames: afterMesh.frames, MB: +(afterMesh.bytes / 1048576).toFixed(2) },
    latencyMs: { avg: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length), p50: pct(0.5), p95: pct(0.95), max: sorted[sorted.length - 1] },
    perChange: { frames: Math.round(afterChanges.frames / CHANGES), KB: Math.round(afterChanges.bytes / CHANGES / 1024) },
    burstMs,
    integrity,
    reconnect,
    errors: final.errors,
    quiesceTimeouts,
    cpuSecTotal: +final.cpuSec.toFixed(1),
    cpuSecPerDevice: +(final.cpuSec / N).toFixed(2),
    rssMBTotal: Math.round(final.rssMB),
    rssMBPerDevice: +(final.rssMB / N).toFixed(1),
    totalSec: +((Date.now() - t0) / 1000).toFixed(1),
  };
  void conv;
  console.log(JSON.stringify(result));
  workers.forEach((w) => w.send({ cmd: 'stop' }));
  await H.sleep(1500);
  process.exit(0);
}
