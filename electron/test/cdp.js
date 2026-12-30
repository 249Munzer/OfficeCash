/** تشغيل التطبيق الحقيقي بمجلد بيانات معزول والتحكم بواجهته عبر Chrome DevTools Protocol */

const { spawn } = require('child_process');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..', '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** اتصال CDP بالواجهة أو بالعملية الرئيسية (--inspect) */
async function connect(port, match) {
  for (let i = 0; i < 80; i++) {
    try {
      const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(match);
      if (target) {
        const ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((r) => ws.once('open', r));
        let seq = 0;
        const pending = new Map();
        ws.on('message', (data) => {
          const msg = JSON.parse(data);
          pending.get(msg.id)?.(msg);
          pending.delete(msg.id);
        });
        const send = (method, params) => new Promise((r) => (pending.set(++seq, r), ws.send(JSON.stringify({ id: seq, method, params }))));
        const evaluate = async (expression) => {
          const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: true });
          if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
          return result.result.value;
        };
        return { send, evaluate, close: () => ws.close() };
      }
    } catch {}
    await wait(250);
  }
  throw new Error(`no CDP target on port ${port}`);
}

/** يشغّل المستودع نفسه على مجلد البيانات المعطى، ويعيد أدوات التعامل مع الشاشة كما يفعل المستخدم */
async function launch({ userData, port, tcpPort, udpPort }) {
  const env = { ...process.env, OFFICECASH_SYNC_TCP_PORT: String(tcpPort), OFFICECASH_SYNC_UDP_PORT: String(udpPort) };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_ENV;
  const app = spawn(require(path.join(ROOT, 'node_modules', 'electron')), [ROOT, `--user-data-dir=${userData}`, `--remote-debugging-port=${port}`], { env, stdio: 'ignore' });
  const exited = new Promise((r) => app.once('exit', r));
  const page = await connect(port, (t) => t.type === 'page' && /index\.html/.test(t.url));
  const until = async (expr, what, tries = 120) => {
    for (let i = 0; i < tries; i++) {
      if (await page.evaluate(expr).catch(() => false)) return;
      await wait(100);
    }
    throw new Error(`timeout: ${what}`);
  };
  await until('typeof window.electronAPI === "object" && document.readyState === "complete"', 'electronAPI');
  /** أمر مباشر من الواجهة: القيمة، أو نص الخطأ إن رُفض */
  const api = (call) => page.evaluate(`window.electronAPI.${call}`);
  const refusal = (call) => page.evaluate(`window.electronAPI.${call}.then(() => '', (e) => String(e.message))`);
  const click = async (text, scope = 'document') => {
    const find = `[...(${scope}).querySelectorAll('button')].find((b) => b.textContent.includes(${JSON.stringify(text)}))`;
    await until(`!!(${find})`, `button ${text}`);
    await page.evaluate(`(() => { const b = ${find}; b.focus(); b.click(); })()`);
  };
  const type = async (selector, value) => {
    const field = `document.querySelector(${JSON.stringify(selector)})`;
    await until(`!!${field}`, selector);
    await page.evaluate(`(() => { const f = ${field}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), 'value').set.call(f, ${JSON.stringify(value)}); f.dispatchEvent(new Event(f.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
  };
  const key = (name) => page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: '${name}', bubbles: true }))`);
  const close = async () => {
    page.close();
    app.kill();
    await exited;
    await wait(300);
  };
  return { page, until, api, refusal, click, type, key, close };
}

module.exports = { ROOT, connect, launch, wait };
