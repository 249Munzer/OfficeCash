/**
 * اختبار شامل على التطبيق الحقيقي: يشغّل Electron بمجلد بيانات معزول، ويتصل بالواجهة عبر
 * Chrome DevTools Protocol، ثم يستدعي window.electronAPI (نفس ما تستدعيه الشاشات) ليختبر
 * IPC + الصلاحيات + SQLite + القفل + إخفاء رمز المزامنة من البداية للنهاية.
 *
 * التشغيل: node electron/test/e2e-ipc.js   (يتطلب `npm run build` أولاً)
 */

const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..', '..');
const ELECTRON = require(path.join(ROOT, 'node_modules', 'electron'));
const PORT = 9300 + Math.floor(Math.random() * 500);
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'officecash-e2e-'));

const results = [];
function record(id, name, pass, detail = '') {
  results.push({ id, name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' :: ' + detail : ''}`);
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    }).on('error', reject);
  });
}

async function connect() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (page) return new WebSocket(page.webSocketDebuggerUrl);
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('renderer page not found via CDP');
}

async function main() {
  const env = { ...process.env, OFFICECASH_SYNC_TCP_PORT: '48578', OFFICECASH_SYNC_UDP_PORT: '48577' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_ENV;
  const app = spawn(ELECTRON, [ROOT, `--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`], { env, stdio: 'ignore' });
  let ws;
  try {
    ws = await connect();
    await new Promise((r) => ws.once('open', r));
    let seq = 0;
    const pending = new Map();
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const cdp = (method, params) =>
      new Promise((resolve) => {
        const id = ++seq;
        pending.set(id, resolve);
        ws.send(JSON.stringify({ id, method, params }));
      });
    /** تنفيذ تعبير في الواجهة؛ يعيد {ok, value} أو {ok:false, error} */
    const call = async (expr) => {
      const r = await cdp('Runtime.evaluate', {
        expression: `(async () => { try { return { ok: true, value: await (${expr}) }; } catch (e) { return { ok: false, error: String(e && e.message || e) }; } })()`,
        awaitPromise: true,
        returnByValue: true,
      });
      return r.result && r.result.result ? r.result.result.value : { ok: false, error: JSON.stringify(r) };
    };
    for (let i = 0; i < 40; i++) {
      const ready = await call('typeof window.electronAPI');
      if (ready.ok && ready.value === 'object') break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const api = (s) => call(`window.electronAPI.${s}`);
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const entry = (over) => JSON.stringify({ id: `e2e-${Math.random().toString(36).slice(2)}`, date, time: '10:00', employeeId: 'emp-a', employeeName: 'A', serviceId: 'srv-1', serviceName: 'S', amount: 400, paymentMethod: 'cash', createdAt: new Date().toISOString(), ...over });

    // ===== إنشاء المكتب =====
    let r = await api('getSettings()');
    record('E2E-01', 'fresh install has no office', r.ok && !r.value.officeName);
    r = await api(`authCreateOffice(${JSON.stringify({ officeName: 'E2E Office', adminPasswordPin: '4826', networkSyncCode: 'P2P-E2EA-CODE', currency: 'SAR', theme: 'light', language: 'ar', autoLockClosedDays: true, securityQuestions: [] })})`);
    record('E2E-02', 'create office returns an admin session', r.ok && r.value.ok && r.value.session.role === 'admin', JSON.stringify(r).slice(0, 200));
    r = await api('getSettings()');
    record('E2E-03', 'admin sees the real sync code', r.ok && r.value.networkSyncCode === 'P2P-E2EA-CODE');
    r = await api(`authCreateOffice(${JSON.stringify({ officeName: 'Second', adminPasswordPin: '9137' })})`);
    record('E2E-04', 'admin re-creating office is allowed (wipes with backup)', r.ok && r.value.ok);
    r = await api(`authCreateOffice(${JSON.stringify({ officeName: 'E2E Office', adminPasswordPin: '4826', networkSyncCode: 'P2P-E2EA-CODE', autoLockClosedDays: true })})`);

    // ===== بيانات أساسية بصلاحية المدير =====
    r = await api(`upsertRecord('employees', ${JSON.stringify({ id: 'emp-a', name: 'A', username: 'aaa', passwordPin: '7391', isActive: true, contract: { mode: 'percentage', commissionRate: 0.25 } })})`);
    record('E2E-05', 'admin adds employee A', r.ok);
    await api(`upsertRecord('employees', ${JSON.stringify({ id: 'emp-b', name: 'B', username: 'bbb', passwordPin: '8152', isActive: true })})`);
    r = await api(`upsertRecord('services', ${JSON.stringify({ id: 'srv-1', name: 'S', category: 'c', defaultPrice: 100, isActive: true })})`);
    record('E2E-06', 'admin adds a service', r.ok);
    r = await api(`upsertRecord('entries', ${entry({ amount: -5 })})`);
    record('E2E-07', 'negative amount rejected by main process', !r.ok && /INVALID_ROW/.test(r.error), r.error);
    r = await api(`upsertRecord('entries', ${entry({ date: '2026/12/24' })})`);
    record('E2E-08', 'malformed date rejected by main process', !r.ok && /INVALID_ROW/.test(r.error), r.error);

    // ===== بلا جلسة =====
    await api('authLogout()');
    r = await api('getSettings()');
    record('E2E-09', 'logged-out renderer gets a masked sync code', r.ok && r.value.networkSyncCode === 'P2P-****-****', r.ok ? r.value.networkSyncCode : r.error);
    r = await api(`upsertRecord('entries', ${entry({})})`);
    record('E2E-10', 'write without session is forbidden', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    r = await api(`authCreateOffice(${JSON.stringify({ officeName: 'Takeover', adminPasswordPin: '5555' })})`);
    record('E2E-11', 'anonymous user cannot replace an existing office', r.ok && !r.value.ok && r.value.error === 'office-exists');

    // ===== جلسة موظف =====
    r = await api(`authLoginEmployee('emp-a', '0000')`);
    record('E2E-12', 'wrong employee PIN refused', r.ok && !r.value.ok);
    r = await api(`authLoginEmployee('emp-a', '7391')`);
    record('E2E-13', 'employee A logs in', r.ok && r.value.ok && r.value.session.employeeId === 'emp-a');
    r = await api(`upsertRecord('entries', ${entry({ id: 'own-1' })})`);
    record('E2E-14', 'employee adds own entry', r.ok, r.error);
    r = await api(`upsertRecord('entries', ${entry({ employeeId: 'emp-b', employeeName: 'B' })})`);
    record('E2E-15', 'employee cannot add an entry for another employee', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    const clock = new Date().toTimeString().slice(0, 8);
    const attRow = (over) => JSON.stringify({ id: 'att-e2e', employeeId: 'emp-a', date, clockIn: clock, breaks: [], status: 'working', createdAt: new Date().toISOString(), ...over });
    r = await api(`upsertRecord('attendance', ${attRow({ id: 'att-old', date: '2026-01-05', clockIn: '08:00:00', status: 'done', clockOut: '16:00:00' })})`);
    record('E2E-40', 'employee cannot add attendance for a past day', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    r = await api(`upsertRecord('attendance', ${attRow({})})`);
    record('E2E-41', 'employee clocks in now', r.ok, r.error);
    r = await api(`upsertRecord('attendance', ${attRow({ clockIn: '00:01:00' })})`);
    record('E2E-42', 'employee cannot change a recorded clock-in', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    r = await api(`upsertRecord('settlements', ${JSON.stringify({ id: 'set-x', employeeId: 'emp-a', employeeName: 'A', type: 'daily_commission', periodStart: date, periodEnd: date, grossRevenue: 400, amount: 100, commissionRate: 0.25, status: 'paid', voucherNo: 'v', createdAt: new Date().toISOString() })})`);
    record('E2E-16', 'employee cannot create a paid settlement', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    r = await api(`upsertRecord('settlements', ${JSON.stringify({ id: 'set-y', employeeId: 'emp-a', employeeName: 'A', type: 'daily_commission', periodStart: date, periodEnd: date, grossRevenue: 400, amount: 5000, commissionRate: 0.25, status: 'pending', voucherNo: 'v', createdAt: new Date().toISOString() })})`);
    record('E2E-17', 'employee cannot inflate a settlement amount', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    r = await api(`upsertRecord('settlements', ${JSON.stringify({ id: `set-emp-a-${date}`, employeeId: 'emp-a', employeeName: 'A', type: 'daily_commission', periodStart: date, periodEnd: date, grossRevenue: 400, amount: 100, commissionRate: 0.25, status: 'pending', voucherNo: 'v', createdAt: new Date().toISOString() })})`);
    record('E2E-18', 'employee creates own pending settlement within commission', r.ok, r.error);
    const stored = async () => JSON.stringify((await api('getSettlements()')).value.map((s) => [s.id, s.amount, s.grossRevenue]));
    const one = JSON.stringify([[`set-emp-a-${date}`, 100, 400]]);
    const again = (over) => JSON.stringify({ id: 'set-again', employeeId: 'emp-a', employeeName: 'A', type: 'daily_commission', periodStart: date, periodEnd: date, grossRevenue: 400, amount: 100, commissionRate: 0.25, status: 'pending', voucherNo: 'v2', createdAt: new Date().toISOString(), ...over });
    r = await api(`upsertRecord('settlements', ${again({ grossRevenue: '0x190' })})`);
    record('E2E-43', 'text revenue cannot settle the same day twice', !r.ok && /FORBIDDEN/.test(r.error) && (await stored()) === one, await stored());
    r = await api(`getSettlements().then((l) => window.electronAPI.upsertRecord('settlements', { ...l[0], amount: '9999abc' }))`);
    record('E2E-44', 'employee cannot change the amount of an existing settlement', !r.ok && /FORBIDDEN/.test(r.error) && (await stored()) === one, await stored());
    r = await api(`getSettlements().then((l) => window.electronAPI.upsertRecord('settlements', { ...l[0], status: 'confirmed', employeeConfirmedAt: new Date().toISOString() }))`);
    record('E2E-45', 'employee confirms receipt of the row as read', r.ok && (await stored()) === one, r.error);
    r = await api(`deleteRecord('entries', 'own-1')`);
    record('E2E-19', 'employee cannot delete records', !r.ok && /FORBIDDEN/.test(r.error));
    r = await api(`saveSettings({ officeName: 'Hacked', adminPasswordPin: '1', theme: 'dark' })`);
    const after = await api('getSettings()');
    record('E2E-20', 'employee settings save only changes display preferences', after.ok && after.value.officeName === 'E2E Office' && after.value.theme === 'dark');
    record('E2E-21', 'employee still sees masked sync code', after.ok && after.value.networkSyncCode === 'P2P-****-****');
    r = await api(`syncJoin('P2P-ZZZZ-ZZZZ')`);
    record('E2E-22', 'employee cannot join another office network', r.ok && r.value.join && r.value.join.error === 'forbidden');
    r = await api('importBackup({ settings: { officeName: "X" } })');
    record('E2E-23', 'employee cannot import a backup', !r.ok && /FORBIDDEN/.test(r.error));
    r = await api('resetToDemoData()');
    record('E2E-24', 'employee cannot wipe data', !r.ok && /FORBIDDEN/.test(r.error));

    // ===== الموظف يغيّر رمزه =====
    r = await api(`authChangeEmployeePin('0000', '6284')`);
    record('E2E-35', 'changing own PIN needs the current one', r.ok && !r.value.ok && r.value.error === 'wrong-pin', JSON.stringify(r));
    r = await api(`authChangeEmployeePin('7391', '1111')`);
    record('E2E-36', 'weak new PIN refused by main process', r.ok && r.value.error === 'invalid-pin', JSON.stringify(r));
    r = await api(`authChangeEmployeePin('7391', '6284')`);
    record('E2E-37', 'employee changes own PIN', r.ok && r.value.ok, JSON.stringify(r));
    await api('authLogout()');
    r = await api(`authChangeEmployeePin('6284', '7391')`);
    record('E2E-38', 'PIN change without a session is forbidden', !r.ok && /FORBIDDEN/.test(r.error), r.error);
    const oldPin = await api(`authLoginEmployee('emp-a', '7391')`);
    const newPin = await api(`authLoginEmployee('emp-a', '6284')`);
    const otherPin = await api(`authVerifyEmployeePin('emp-b', '8152')`);
    record('E2E-39', 'only the new PIN works, other employees unaffected', !oldPin.value.ok && newPin.value.ok && otherPin.value.ok);

    // ===== المدير: القفل، القناع، الحذف =====
    await api('authLogout()');
    r = await api(`authLoginAdmin('4826')`);
    record('E2E-25', 'admin logs in', r.ok && r.value.ok);
    r = await api(`saveSettings({ ...(await window.electronAPI.getSettings()), networkSyncCode: 'P2P-****-****', phone: '0500000000' })`);
    const s2 = await api('getSettings()');
    record('E2E-26', 'saving a masked sync code keeps the real code', s2.ok && s2.value.networkSyncCode === 'P2P-E2EA-CODE' && s2.value.phone === '0500000000');
    r = await api(`upsertRecord('dayClosings', ${JSON.stringify({ id: `close-${date}`, date, closingTimestamp: `${date}T20:00`, totalRevenue: 400 })})`);
    record('E2E-27', 'admin closes today', r.ok, r.error);
    r = await api(`upsertRecord('entries', ${entry({})})`);
    record('E2E-28', 'writing to a closed day is refused', !r.ok && /DAY_CLOSED/.test(r.error), r.error);
    r = await api(`upsertRecord('dayClosings', ${JSON.stringify({ id: 'close-dup', date, closingTimestamp: `${date}T21:00`, totalRevenue: 400 })})`);
    const closings = await api('getDayClosings()');
    record('E2E-29', 'one closing per date', closings.ok && closings.value.filter((c) => c.date === date).length === 1);
    const ents = await api('getEntries()');
    record('E2E-30', 'only valid, permitted entries persisted', ents.ok && ents.value.length === 1 && ents.value[0].id === 'own-1', ents.ok ? String(ents.value.length) : ents.error);

    // ===== حد المحاولات =====
    await api('authLogout()');
    let locked = 0;
    for (let i = 0; i < 6; i++) {
      r = await api(`authLoginAdmin('1111')`);
      if (r.ok && r.value.lockedMs > 0) locked = r.value.lockedMs;
    }
    record('E2E-31', 'admin PIN brute force is throttled', locked > 0, `lockedMs=${locked}`);
    r = await api(`authLoginAdmin('4826')`);
    record('E2E-32', 'correct PIN during lockout is still refused', r.ok && !r.value.ok);
  } catch (err) {
    record('E2E-XX', 'harness', false, String(err && err.stack));
  } finally {
    try {
      ws && ws.close();
    } catch {}
    app.kill();
    await new Promise((r) => setTimeout(r, 1500));
    const logFile = path.join(userData, 'logs', 'main.log');
    const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
    const errorsInLog = log.split('\n').filter((l) => /\[ERROR\]/.test(l));
    record('E2E-33', 'no unexpected errors in main.log', errorsInLog.length === 0, errorsInLog.slice(0, 3).join(' | '));
    const backups = fs.existsSync(path.join(userData, 'backups')) ? fs.readdirSync(path.join(userData, 'backups')) : [];
    record('E2E-34', 'destructive operations produced backups', backups.some((f) => f.includes('before-create-office')), backups.join(','));
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {}
    const failed = results.filter((x) => !x.pass).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main();
