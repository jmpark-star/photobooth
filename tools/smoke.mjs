// 헤드리스 크롬으로 전체 흐름(시작→촬영→확인→QR)을 테스트 패턴 소스로 돌려보는 스모크 테스트
// 사용: (서버 실행 중) node tools/smoke.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const OUT = path.resolve('tools/shots');
mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'booth-smoke-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  `--window-size=${process.env.SIZE || '1600,1000'}`, '--autoplay-policy=no-user-gesture-required', 'about:blank',
]);

let ws;
let id = 0;
const pending = new Map();
const logs = [];
function send(method, params = {}) {
  const i = ++id;
  ws.send(JSON.stringify({ id: i, method, params }));
  return new Promise((res, rej) => pending.set(i, { res, rej }));
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('screenshot', name);
}
async function waitFor(expr, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await evaluate(expr)) return;
    await sleep(200);
  }
  throw new Error('timeout: ' + expr);
}

try {
  let list;
  for (let i = 0; i < 50; i++) {
    try {
      list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (list.find((t) => t.type === 'page')) break;
    } catch {}
    await sleep(200);
  }
  const page = list.find((t) => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(msg.params.type + ': ' + msg.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      logs.push('EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
    }
  };
  await send('Runtime.enable');
  await send('Page.enable');
  // Q 환경변수로 설정 바꾸기 (예: Q="countdown=3&clipSeconds=3")
  const q = process.env.Q || 'countdown=1&gap=0.3&clipSeconds=2';
  await send('Page.navigate', { url: `http://localhost:8080/?source=test&nofs&${q}` });
  await sleep(1500);
  await shot('1-home');

  await evaluate(`document.querySelector('.choice.${process.env.LAYOUT || 'portrait'}').click()`);
  await sleep(1700);
  await shot('2-shoot');

  await waitFor(`document.querySelector('#review').classList.contains('active')`, 30000);
  await sleep(1200);
  await shot('3-review');

  await evaluate(`document.querySelector('#btn-finish').click()`);
  await sleep(1500);
  await shot('4-process');
  await waitFor(`document.querySelector('#done').classList.contains('active')`, 60000);
  await sleep(800);
  await shot('5-done');
  console.log('share url:', await evaluate(`document.querySelector('#done-url').textContent`));
  console.log('local fallback:', await evaluate(`document.querySelector('#done-local').textContent`));

  await evaluate(`(()=>{const e=new PointerEvent('pointerdown');document.querySelector('#btn-home').click();})()`);
  await evaluate(`new Promise(r=>{const g=document.querySelector('#gear');g.dispatchEvent(new PointerEvent('pointerdown'));setTimeout(r,900)})`);
  await shot('6-settings');
} catch (e) {
  console.error('FAILED:', e.message);
  process.exitCode = 1;
} finally {
  console.log('--- browser console ---\n' + logs.join('\n'));
  ws?.close();
  chrome.kill();
}
