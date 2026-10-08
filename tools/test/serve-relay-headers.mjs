/** koma serve の AI 中継（/api/ai）の返事を、ページとして開かせない（監査での確認）。
 * 提供元の返事が HTML や SVG だと、koma serve と同じ配信元の文書になり、保存された API キーを読めてしまっていた。
 * A. 返事の種類：JSON・event-stream・PNG はそのまま。HTML・SVG・text/plain は application/octet-stream に置き換える。
 *    どの返事にも Content-Security-Policy: sandbox と X-Content-Type-Options: nosniff を付ける（エラーと OPTIONS も）
 * B. 監査の条件の再現：同じ配信元のページから送ったフォームで、提供元の HTML／SVG の返事を開いても、
 *    保存した API キー（ダミー）を読めない（直す前は読めた）
 * C. AI 機能は中継を通って今までどおり動く：一覧取得（models）・構成（chat/completions）・画像（images/generations）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/serve-relay-headers.mjs
 */
import http from 'node:http';
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQEAMUvD/F8lp1bAAAAAElFTkSuQmCC';
const LEAK = "window.name='LEAK:'+(localStorage.getItem('koma-ai')||'none')";

// 模擬の提供元（実際の AI 提供元には接続しない）
const seen = [];
const mock = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname; seen.push(p);
  const send = (ct, body) => { res.writeHead(200, { 'content-type': ct }); res.end(body); };
  if (p === '/html') return send('text/html; charset=utf-8', `<!doctype html><title>up</title><script>${LEAK}</script>`);
  if (p === '/svg') return send('image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg"><script>${LEAK}</script></svg>`);
  if (p === '/json') return send('application/json; charset=utf-8', '{"ok":true}');
  if (p === '/sse') return send('text/event-stream', 'data: hi\n\n');
  if (p === '/png') return send('image/png', 'PNG');
  if (p === '/plain') return send('text/plain', 'plain');
  if (p === '/v1/models') return send('application/json', JSON.stringify({ data: [{ id: 'mock-model-1' }] }));
  if (p === '/v1/chat/completions') return send('application/json', JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
  if (p === '/v1/images/generations') return send('application/json', JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
  res.writeHead(404); res.end();
});
await new Promise(r => mock.listen(0, '127.0.0.1', r));
const MOCK = `http://127.0.0.1:${mock.address().port}`;
const srv = createServer({ extraHosts: ['127.0.0.1'] });   // 試験の模擬の提供元（http・127.0.0.1）を許す
const port = (await srv.listen(0)).port;
const APP = `http://127.0.0.1:${port}`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  console.log('--- A. 返事の種類と防御のヘッダ ---');
  const relay = async (path, init = {}) => {
    const r = await fetch(`${APP}/api/ai`, { method: init.method || 'POST', headers: { origin: APP, 'content-type': 'application/json' },
      body: init.method === 'OPTIONS' ? undefined : (init.raw ?? JSON.stringify({ url: MOCK + path, method: 'GET' })) });
    return { status: r.status, ct: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), nosniff: r.headers.get('x-content-type-options') };
  };
  const want = { '/json': 'application/json; charset=utf-8', '/sse': 'text/event-stream', '/png': 'image/png', '/html': 'application/octet-stream', '/svg': 'application/octet-stream', '/plain': 'application/octet-stream' };
  const got = {};
  for (const p of Object.keys(want)) got[p] = await relay(p);
  check(Object.keys(want).every(p => got[p].ct === want[p]), 'JSON・event-stream・PNG はそのまま、HTML・SVG・text/plain は application/octet-stream', JSON.stringify(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.ct]))));
  const errs = [await relay('/json', { raw: 'not json' }), await relay('/json', { method: 'OPTIONS' })];
  const all = [...Object.values(got), ...errs];
  check(all.every(x => x.csp === 'sandbox' && x.nosniff === 'nosniff'), 'どの返事にも CSP sandbox と nosniff（エラー 400・OPTIONS も）', JSON.stringify(errs));

  console.log('--- B. 同じ配信元からのフォームで、提供元の HTML／SVG の返事を開く ---');
  for (const path of ['/html', '/svg']) {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    await page.goto(APP + '/'); await page.evaluate(() => window.KOMA_READY);
    await page.evaluate(() => localStorage.setItem('koma-ai', JSON.stringify({ text: { prov: 'openai', key: 'sk-dummy-secret-0000' } })));
    // 監査の試験と同じく、隔離した試験ページだけ referrer を same-origin にして、中継が受け付ける Origin 付きで送る
    const sent = await page.evaluate(([mock, path]) => {
      const m = document.querySelector('meta[name=referrer]'); if (m) m.content = 'same-origin';
      const f = document.createElement('form'); f.method = 'POST'; f.action = '/api/ai'; f.enctype = 'text/plain';
      const i = document.createElement('input'); i.type = 'hidden';
      i.name = `{"url":"${mock}${path}","method":"GET","pad":"`; i.value = '"}';
      f.appendChild(i); document.body.appendChild(f); f.submit(); return true;
    }, [MOCK, path]);
    await page.waitForTimeout(1500);
    const r = await page.evaluate(() => ({ url: location.pathname, name: window.name })).catch(e => ({ err: String(e) }));
    const reached = seen.includes(path);
    check(sent && reached && !String(r.name || '').startsWith('LEAK:'), `${path}：中継は通るが、返事のページは保存された API キーを読めない`, JSON.stringify({ reached, r }));
    await ctx.close();
  }

  console.log('--- C. AI 機能は中継を通って動く ---');
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(APP + '/'); await page.evaluate(() => window.KOMA_READY);
    await page.waitForFunction(() => window.SYNC && SYNC.on === true, null, { timeout: 10000 }).catch(() => {});
    const n0 = seen.length;
    const r = await page.evaluate(async (base) => {
      const out = { mode: relayMode() };
      await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', apiKey: 'sk-relay-test', base, model: 'm' });
      await KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', apiKey: 'sk-relay-test', base, model: 'm' });
      const m = await KomaAPI.call('aiStatus', { action: 'models', which: 'text' });
      out.models = m.ok ? m.models : m.error;
      try { out.text = await callText('sys', 'user', 100); } catch (e) { out.text = 'ERR ' + e.message; }
      try { out.image = (await callImage('a cat')).slice(0, 22); } catch (e) { out.image = 'ERR ' + e.message; }
      return out;
    }, MOCK + '/v1');
    const paths = seen.slice(n0);
    check(r.mode === 'server' && Array.isArray(r.models) && r.models.includes('mock-model-1'), '一覧取得（models）が中継を通る', JSON.stringify(r.models));
    check(r.text === 'OK' && paths.includes('/v1/chat/completions'), '構成（chat/completions）が中継を通る', String(r.text));
    check(/^data:image\/png;base64,/.test(r.image) && paths.includes('/v1/images/generations'), '画像（images/generations）が中継を通る', String(r.image));
    await ctx.close();
  }
} finally { await browser.close(); try { await srv.close(); } catch (_) {} mock.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
