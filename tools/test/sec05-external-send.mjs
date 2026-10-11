/** 外部への送信（セキュリティ監査 SEC-05）。
 * A. core：AI が URL で返した画像を取りに行ってよい宛先（https だけ・手元や内部のアドレスは断る・利用者名入りは断る）
 * B. 画面：断る宛先には通信を出さない。転送（リダイレクト）は追わない。ふつうの https の画像は取れ、キーも Cookie も付けない
 * C. AI設定に「何を、どこへ送るか」を書いてある（英語でも）
 * D. 鍵を設定してあっても、作品を開く・前の版がブラウザに残した作品を開くだけでは、外へ何も送らない
 *    （HTML を直接開いた版は、起動時に作品を自動では戻さない。前の版が残した作品は、起動のあとに「開いて続ける」で開く。#258）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/sec05-external-send.mjs
 */
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const ok = ['https://cdn.example.com/a.png', 'https://8.8.8.8/x.png', 'https://172.32.0.1/a', 'https://[2001:db8::1]/a'];
  const ng = ['http://cdn.example.com/a.png', 'https://localhost/a', 'https://LOCALHOST./a', 'https://127.0.0.1/a', 'https://10.1.2.3/a', 'https://172.16.0.1/', 'https://172.31.255.255/',
    'https://192.168.1.1/', 'https://169.254.169.254/latest/meta-data', 'https://100.64.0.1/', 'https://0.0.0.0/', 'https://[::1]/', 'https://[fd00::1]/', 'https://[fe80::1]/',
    'https://[::ffff:127.0.0.1]/', 'https://user:pw@cdn.example.com/', 'https://printer.local/', 'https://nas.lan/', 'https://router.home.arpa/', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'not a url'];
  const badOk = ok.filter(u => C.aiImageUrlProblem(u) !== null), badNg = ng.filter(u => C.aiImageUrlProblem(u) === null);
  check(badOk.length === 0, '公開の https の宛先は通す', badOk.join(' '));
  check(badNg.length === 0, 'http・手元・内部のアドレス（IPv4/IPv6・写し）・利用者名入り・別の種類の URL は断る', badNg.join(' '));
}

// 手元の http のサーバー（http は断るので、ここへは1件も届かないはず）
const local = [];
const srv = http.createServer((q, r) => { local.push(q.url); r.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'image/png' }); r.end(); });
await new Promise(res => srv.listen(0, '127.0.0.1', res));
const localUrl = `http://127.0.0.1:${srv.address().port}/ok.png`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQEAMUvD/F8lp1bAAAAAElFTkSuQmCC', 'base64');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  const sent = [];   // 外（http/https）へ出た要求
  await page.route(/^https?:/, async r => {
    const u = r.request().url(); sent.push({ url: u, h: r.request().headers() });
    if (u.startsWith('http://127.0.0.1')) return r.continue();
    if (u === 'https://cdn.test/ok.png') return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' }, body: PNG });
    if (u === 'https://cdn.test/redir.png') return r.fulfill({ status: 302, headers: { 'access-control-allow-origin': '*', location: 'https://cdn.test/ok.png' }, body: '' });
    return r.abort();
  });
  await page.goto('file://' + studio); await page.evaluate(() => window.KOMA_READY);
  const take = url => page.evaluate(async url => { try { const s = await imageUrlToDataUrl(url); return { ok: true, len: s.length }; } catch (e) { return { ok: false, msg: String(e.message || e) }; } }, url);

  console.log('--- B. 画像の URL を取りに行く ---');
  const b1 = await take(localUrl);
  check(!b1.ok && /https 以外/.test(b1.msg) && local.length === 0, 'http の宛先は、通信を出さずに断る', JSON.stringify({ b1, local }));
  const n0 = sent.length;
  for (const u of ['https://127.0.0.1/a.png', 'https://localhost/a.png', 'https://169.254.169.254/latest', 'https://[::1]/a.png', 'https://192.168.0.10/cam.jpg']) {
    const r = await take(u);
    check(!r.ok && /取りに行きませんでした/.test(r.msg), `${u} は断る`, r.msg);
  }
  check(sent.length === n0, '断った宛先には、要求を1件も出さない', JSON.stringify(sent.slice(n0).map(s => s.url)));
  const b2 = await take('https://cdn.test/ok.png');
  const okReq = sent.find(s => s.url === 'https://cdn.test/ok.png');
  check(b2.ok && okReq && !okReq.h.authorization && !okReq.h.cookie && !okReq.h['x-api-key'], 'ふつうの https の画像は取れ、キーも Cookie も付けない', JSON.stringify({ b2, h: okReq && okReq.h }).slice(0, 200));
  const before = sent.filter(s => s.url === 'https://cdn.test/ok.png').length;
  const b3 = await take('https://cdn.test/redir.png');
  const after = sent.filter(s => s.url === 'https://cdn.test/ok.png').length;
  check(!b3.ok && after === before, '転送（リダイレクト）は追わない（転送先に要求を出さない）', JSON.stringify({ b3, before, after }));

  console.log('--- C. AI に送るものの案内 ---');
  await page.click('#btn-ai-cfg');
  const note = await page.evaluate(() => { const n = document.getElementById('ai-send-note'); return n && n.getBoundingClientRect().height > 0 ? n.textContent : ''; });
  check(/押した操作に必要なものだけ/.test(note) && /作品を開いただけでは、AI には何も送りません/.test(note) && /提供元/.test(note), 'AI設定に、何をどこへ送るかを書いてある', note.slice(0, 80));
  await page.evaluate(() => setLang('en'));
  const noteEn = await page.evaluate(() => document.getElementById('ai-send-note').textContent);
  check(/Opening a work sends nothing to AI/.test(noteEn) && !/[぀-ヿ]/.test(noteEn), '英語の画面では英語', noteEn.slice(0, 80));
  await page.evaluate(() => { setLang('ja'); document.getElementById('ai-close').click(); });

  console.log('--- D. 開いただけでは何も送らない ---');
  const setKeys = () => page.evaluate(async () => {
    await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', apiKey: 'sk-test-0000', base: 'https://api.example.com/v1', model: 'm' });
    await KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', apiKey: 'sk-test-0000', base: 'https://api.example.com/v1', model: 'm' });
  });
  await setKeys();
  const work = await page.evaluate(async () => {
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, prompt: '屋上で空を見上げる' });
    await KomaAPI.call('balloon', { action: 'add', type: 'bubble', text: 'いい天気', panelId: state.panels[0].id });
    return snapshot();
  });
  const n1 = sent.length;
  await page.evaluate(async w => { await KomaAPI.call('project', { action: 'load', data: w }); }, work);
  // 前の版がブラウザに残した作品（同じ file:// の保存場所）。起動のあとに「開いて続ける」で開く。鍵はこの回の記憶だけなので入れ直す
  await page.evaluate(w => localStorage.setItem('koma-studio', w), work);
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.waitForFunction(() => !document.getElementById('legacy-work-modal').hidden);
  await setKeys();
  await page.click('#lw-open');
  await page.waitForFunction(() => state.panels[0].prompt === '屋上で空を見上げる');
  await page.waitForTimeout(800);
  const restored = await page.evaluate(() => state.panels[0].prompt);
  const out = sent.slice(n1).map(s => s.url);
  check(restored === '屋上で空を見上げる' && out.length === 0, '鍵があっても、作品を開く・前の版が残した作品を開くだけでは外へ何も送らない', JSON.stringify({ restored, out }));

  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally { await browser.close(); srv.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
