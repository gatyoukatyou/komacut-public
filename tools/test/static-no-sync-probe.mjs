/** 配布サイト（komacut.ink/app/ など）で開いたときは、同期サーバーを探さない（/api/rev・/api/events を呼ばない）。
 * 同期サーバー（koma serve）は 127.0.0.1 で待ち、ほかの名前で来た接続は断るので、探すのは localhost・127.0.0.1・[::1] だけでよい。
 *  A. https の別の名前（配布サイト）：/api/ への通信0件・ページのエラー0件・AI 機能は隠れたまま・作業できる
 *  B. 127.0.0.1 の静的配信（koma serve ではない）：今までどおり /api/rev を1回だけ探し、無ければ何もしない
 * （koma serve での同期そのものは sync.mjs などが確かめる）
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/static-no-sync-probe.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const html = fs.readFileSync(STUDIO);

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

// 開いて、落ち着くまでの通信を記録する
async function openAt(ctx, href){
  const p = await ctx.newPage();
  const api = [], errs = [];
  p.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/')) api.push(r.url()); });
  collectPageErrors(p, errs);
  await p.goto(href);
  await p.evaluate(() => window.KOMA_READY);
  await p.waitForTimeout(800);   // 同期の開始（KOMA_READY のあと）を待つ
  return { p, api, errs };
}

const browser = await chromium.launch(process.env.KOMA_CHROMIUM ? { executablePath: process.env.KOMA_CHROMIUM } : {});
try {
  // ── A. 配布サイト（名前は例。外への通信はすべてここで止める）
  { const ctx = await browser.newContext();
    await ctx.route('**/*', r => {
      const u = new URL(r.request().url());
      if (u.hostname === 'komacut.example' && u.pathname === '/app/') return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      return r.fulfill({ status: 404, body: '' });
    });
    const { p, api, errs } = await openAt(ctx, 'https://komacut.example/app/');
    const st = await p.evaluate(async () => {
      const add = await KomaAPI.call('balloon', { action:'add', type:'bubble', text:'テスト' });
      return { sync: SYNC.on, relay: relayMode(), add: add.ok };
    });
    check(api.length === 0, 'A 配布サイトでは /api/ を1回も呼ばない', api.join(', '));
    check(st.sync === false && st.relay === 'none', 'A 同期はしない・AI の中継も無い（AI 機能は隠れる）', JSON.stringify(st));
    check(st.add && errs.length === 0, 'A ふつうに作業でき、ページのエラーも無い', JSON.stringify({ st, errs }));
    await ctx.close(); }

  // ── B. 127.0.0.1 の静的配信：今までどおり探す（無ければ何もしない）
  { const hits = [];
    const srv = await new Promise(r => { const s = http.createServer((req, res) => {
      if (req.url.startsWith('/api/')){ hits.push(req.url); res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type':'text/html; charset=utf-8' }); res.end(html);
    }); s.listen(0, '127.0.0.1', () => r(s)); });
    const ctx = await browser.newContext();
    const { p, errs } = await openAt(ctx, `http://127.0.0.1:${srv.address().port}/`);
    const st = await p.evaluate(() => ({ sync: SYNC.on }));
    check(hits.length === 1 && hits[0].startsWith('/api/rev') && st.sync === false, 'B 127.0.0.1 では今までどおり /api/rev を1回探し、無ければ同期しない', JSON.stringify({ hits, st }));
    check(errs.length === 0, 'B ページのエラーは無い', errs.join(';'));
    await ctx.close();
    srv.closeAllConnections?.(); await new Promise(r => srv.close(r)); }
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
