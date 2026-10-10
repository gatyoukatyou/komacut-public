/** koma serve の画面を、ほかのサイトの iframe に埋め込ませない（#236・監査）。
 * 埋め込めると、透明に重ねた画面の AI のボタンを、別のボタンだと思わせて押させられる（AI の利用料が発生しうる）。
 * A. 画面の返事（/ と /studio.html）に Content-Security-Policy: frame-ancestors 'none' と X-Frame-Options: DENY が付く
 * B. 別の配信元（127.0.0.1 の別のポート）のページが iframe で埋め込んでも、画面は読み込まれない（直す前は読み込まれた）
 * C. 普通に開く使い方は今までどおり：画面が起動し、同期（/api/doc）と AI 中継の防御（CSP sandbox）も変わらない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/sec236-frame-deny.mjs
 *        （KOMA_SERVER で別の server.mjs を指せる。直す前の版では A・B が落ちる）
 */
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { createServer } = await import(pathToFileURL(process.env.KOMA_SERVER || path.join(HERE, '../src/server.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const srv = createServer();
const port = (await srv.listen(0)).port;
const APP = `http://127.0.0.1:${port}`;
// 埋め込もうとするページ（別のポート＝別の配信元）
const evil = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>evil</title><iframe id="f" src="${APP}/" style="opacity:0;width:800px;height:600px" onload="window.loaded=true"></iframe>`);
});
await new Promise(r => evil.listen(0, '127.0.0.1', r));
const EVIL = `http://127.0.0.1:${evil.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  console.log('--- A. 画面の返事のヘッダ ---');
  for (const p of ['/', '/studio.html']) {
    const r = await fetch(APP + p);
    const csp = r.headers.get('content-security-policy'), xfo = r.headers.get('x-frame-options');
    check(r.status === 200 && csp === "frame-ancestors 'none'" && xfo === 'DENY', `${p}：frame-ancestors 'none' と X-Frame-Options: DENY`, JSON.stringify({ status: r.status, csp, xfo }));
  }

  console.log('--- B. 別の配信元のページが埋め込む ---');
  {
    const page = await browser.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());   // 外への通信は止める
    await page.goto(EVIL + '/');
    await page.waitForFunction(() => window.loaded === true, null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const child = page.frames().find(f => f !== page.mainFrame());
    const inFrame = child ? await child.evaluate(() => ({ api: typeof window.KomaAPI, title: document.title })).catch(e => ({ err: String(e).slice(0, 80) })) : null;
    check(!!child && inFrame && inFrame.api === 'undefined', '埋め込まれた枠の中で、画面（KomaAPI）が動いていない', JSON.stringify(inFrame));
    await page.close();
  }

  console.log('--- C. 普通に開く使い方は変わらない ---');
  {
    const page = await browser.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, r => r.abort());
    await page.goto(`${APP}/?token=${srv.token}`);
    const ready = await page.evaluate(async () => { await window.KOMA_READY; return typeof window.KomaAPI; });
    check(ready === 'object', '開いた画面が起動する（KomaAPI がある）', ready);
    const d = await page.evaluate(async () => { const r = await KomaAPI.call('describe'); return !!(r && r.ok); });
    check(d, '操作層が答える（describe）');
    const doc = await fetch(APP + '/api/doc');
    check(doc.status === 200 && (await doc.json()).ok === true, '同期の読み取り（/api/doc）は今までどおり', String(doc.status));
    const opt = await fetch(APP + '/api/ai', { method: 'OPTIONS', headers: { origin: APP } });
    check(opt.headers.get('content-security-policy') === 'sandbox', 'AI 中継の返事は今までどおり CSP sandbox', opt.headers.get('content-security-policy'));
    await page.close();
  }
} finally {
  await browser.close();
  await srv.close();
  await new Promise(r => evil.close(r));
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
