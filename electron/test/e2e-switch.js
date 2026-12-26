/**
 * قفل لوحة المدير على التطبيق الحقيقي: المدير يفتح شاشة موظف بالضغط كما يفعل المستخدم،
 * ثم نتأكد أن الشاشات والأوامر الإدارية أُقفلت، وأن الرجوع يحتاج رمز المدير، وأن القفل يبقى بعد إعادة التشغيل.
 *
 * التشغيل: node electron/test/e2e-switch.js   (يتطلب `npm run build` أولاً)
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { ROOT, launch, wait } = require('./cdp');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'officecash-switch-'));
const options = { userData: path.join(temp, 'data'), port: 9300 + Math.floor(Math.random() * 500), tcpPort: 48598, udpPort: 48597 };

const results = [];
function record(id, name, pass, detail = '') {
  results.push(pass);
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${name}${detail ? ' :: ' + detail : ''}`);
}

const { translations } = (() => {
  const out = require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/i18n.ts')], bundle: true, format: 'cjs', platform: 'node', write: false });
  const mod = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
})();
const t = translations.ar;
const now = new Date();
const today = now.toLocaleDateString('en-CA');
const entry = (id, employeeId, employeeName, amount) => ({ id, date: today, time: '10:00', employeeId, employeeName, serviceId: 's1', serviceName: 'تصوير', amount, paymentMethod: 'cash', statement: 'x', createdAt: now.toISOString() });
const employee = (id, name, passwordPin, isActive = true) => ({ id, name, username: id, passwordPin, isActive, color: '#a07840', createdAt: now.toISOString(), contract: { mode: 'percentage', commissionRate: 0.25 } });

async function main() {
  let app;
  try {
    app = await launch(options);
    const { api, until } = app;
    await api(`authCreateOffice(${JSON.stringify({ officeName: 'مكتب التبديل', adminPasswordPin: '4826', networkSyncCode: 'P2P-REAL-CODE', currency: 'ر.ق', theme: 'light', language: 'ar', autoLockClosedDays: false, securityQuestions: [] })})`);
    await api(`upsertRecord('services', ${JSON.stringify({ id: 's1', name: 'تصوير', category: 'c', defaultPrice: 10, isActive: true, createdAt: now.toISOString() })})`);
    await api(`upsertRecord('employees', ${JSON.stringify(employee('emp-off', 'سالم الموقوف', '7391', false))})`);
    const reload = async () => {
      await app.page.evaluate('window.__old = true; void location.reload()').catch(() => {});
      await app.until('!window.__old && !!document.querySelector("header")', 'reload');
    };
    const text = () => app.page.evaluate('document.body.innerText');
    const session = () => app.api('loadAuthSession()');
    const inDashboard = 'document.querySelector("aside") !== null';
    const dialog = 'document.querySelector("[role=dialog]")';
    const openChoice = async () => {
      await app.click(t.navEmployeePortal, 'document.querySelector("aside")');
      await app.until(`!!${dialog}`, 'employee choice');
    };

    await reload();
    await openChoice();
    record('SWT-01', 'without an active employee the admin sees why and stays', (await text()).includes(t.adminSwitchNoEmployees) && (await session()).role === 'admin');
    await app.click(t.cancel, dialog);

    for (const e of [employee('emp-a', 'أحمد', '7391'), employee('emp-b', 'سارة', '8152')]) await api(`upsertRecord('employees', ${JSON.stringify(e)})`);
    for (const e of [entry('a1', 'emp-a', 'أحمد', 111), entry('b1', 'emp-b', 'سارة', 98765)]) await api(`upsertRecord('entries', ${JSON.stringify(e)})`);
    await reload();
    await openChoice();
    await app.click(t.cancel, dialog);
    await until(`!${dialog}`, 'choice closed');
    record('SWT-02', 'cancelling keeps the admin in the dashboard', (await session()).role === 'admin' && (await app.page.evaluate(inDashboard)));

    await openChoice();
    await app.page.evaluate('window.__admin = true');
    await app.click('أحمد', dialog);
    await until('!window.__admin && !!document.querySelector("#portal-tab-today")', 'employee portal');
    const after = await session();
    record('SWT-03', 'the session belongs to the chosen employee, without their PIN', after.role === 'employee' && after.employeeId === 'emp-a', JSON.stringify(after));
    const shown = await text();
    record('SWT-04', 'menu, office totals and colleague amounts are gone', !(await app.page.evaluate(inDashboard)) && !shown.includes('98,765') && !shown.includes('98,876') && !shown.includes('P2P-REAL'));

    const adminOnly = {
      deleteEntry: `deleteRecord('entries', 'a1')`, addExpense: `upsertRecord('expenses', ${JSON.stringify({ id: 'x1', date: today, category: 'c', amount: 1 })})`,
      saveEmployee: `upsertRecord('employees', ${JSON.stringify(employee('emp-a', 'أحمد', '1'))})`, clearData: 'clearData()', deleteOffice: 'deleteOffice()',
      importBackup: 'importBackup({})', replaceEntries: 'replaceEntries([])', openBackupsFolder: 'openBackupsFolder()', switchAgain: `authSwitchToEmployee('emp-b')`,
      saveSession: `saveAuthSession({ role: 'admin' })`, colleagueEntry: `upsertRecord('entries', ${JSON.stringify(entry('b2', 'emp-b', 'سارة', 5))})`,
    };
    const accepted = [];
    for (const [name, call] of Object.entries(adminOnly)) if (!/FORBIDDEN/.test(await app.refusal(call))) accepted.push(name);
    record('SWT-05', 'admin commands are refused after the switch', accepted.length === 0, accepted.join());
    const settings = await api('getSettings()');
    const sync = await api('syncGetState()');
    record('SWT-06', 'the sync code is masked everywhere', settings.networkSyncCode === 'P2P-****-****' && sync.code === 'P2P-****-****', `${settings.networkSyncCode} ${sync.code}`);

    await app.key('F2');
    await app.until(`document.body.innerText.includes(${JSON.stringify(t.feTitle)})`, 'fast entry');
    const fastEntry = await text();
    await app.type('header input', 'سارة');
    await wait(400);
    record('SWT-07', 'F2 offers only the session employee, and search opens no admin screen', fastEntry.includes('أحمد') && !fastEntry.includes('سارة') && !(await app.page.evaluate(inDashboard)) && !(await text()).includes('98,765'));
    await app.page.evaluate('window.__old = true; void location.reload()');
    await app.until('!window.__old && !!document.querySelector("#portal-tab-today")', 'portal reload');

    await app.type('#portal-panel-today input[type=number]', '37');
    await app.page.evaluate('document.querySelector("#portal-panel-today form").requestSubmit()');
    await wait(600);
    const mine = (await api('getEntries()')).filter((e) => e.amount === 37);
    record('SWT-08', 'an entry after the switch is in the session owner name', mine.length === 1 && mine[0].employeeId === 'emp-a', JSON.stringify(mine));

    // ===== إعادة تشغيل التطبيق كله =====
    await app.close();
    app = await launch(options);
    await app.until('!!document.querySelector("#portal-tab-today")', 'portal after restart');
    record('SWT-09', 'restarting the app keeps the employee session', (await session()).employeeId === 'emp-a' && !(await app.page.evaluate(inDashboard)));

    // ===== التبديل لزميل ما زال برمزه =====
    await app.click(t.switchAccount);
    await app.click('سارة', dialog);
    await app.type(`${'[role=dialog]'} input[type=password]`, '1111');
    await app.click(t.switchEmpPinBtn, dialog);
    await wait(700);
    const stayed = await session();
    await app.type(`${'[role=dialog]'} input[type=password]`, '8152');
    await app.click(t.switchEmpPinBtn, dialog);
    await app.until(`!${dialog}`, 'colleague switched');
    record('SWT-10', 'switching to a colleague needs their PIN, and moves the session too', stayed.employeeId === 'emp-a' && (await session()).employeeId === 'emp-b');

    // ===== الرجوع للمدير =====
    const openPin = async () => {
      await app.click(t.switchAccount);
      await app.click(t.switchToAdmin, dialog);
      await app.until('document.querySelectorAll("input[type=password]").length > 0', 'admin PIN');
    };
    await openPin();
    const submitPin = async (pin) => {
      await app.type('input[type=password]', pin);
      await app.page.evaluate('document.querySelector("input[type=password]").closest("form").requestSubmit()');
      await wait(900);
    };
    await submitPin('1111');
    record('SWT-11', 'a wrong admin PIN keeps the employee session', (await session()).role === 'employee' && !(await app.page.evaluate(inDashboard)));
    await submitPin('4826');
    await app.until(inDashboard, 'dashboard');
    record('SWT-12', 'the right admin PIN returns to the dashboard with its data', (await session()).role === 'admin' && (await app.api('getEntries()')).length === 3);

    // ===== حد المحاولات =====
    await openChoice();
    await app.click('أحمد', dialog);
    await app.until('!!document.querySelector("#portal-tab-today")', 'employee portal');
    let locked = 0;
    for (let i = 0; i < 6; i++) locked = Math.max(locked, (await app.api(`authLoginAdmin('1111')`)).lockedMs);
    record('SWT-13', 'the existing attempt limit protects the way back', locked > 0 && !(await app.api(`authLoginAdmin('4826')`)).ok, `lockedMs=${locked}`);
  } catch (err) {
    record('SWT-XX', 'harness', false, String(err && err.stack));
  } finally {
    await app?.close().catch(() => {});
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {}
    const failed = results.filter((x) => !x).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
  }
}

main();
