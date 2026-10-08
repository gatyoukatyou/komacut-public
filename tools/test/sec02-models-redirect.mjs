/** SEC-02（監査 PR #171）：モデル一覧の取得（core の listModels）は、鍵を持ったまま転送先へ付いていかない。
 *  A. 接続先が別の場所へ転送（302）しても、転送先へは1回も届かず、鍵も届かない。失敗は ok:false で返る
 *     （Anthropic の x-api-key・OpenAI 互換の authorization・Google の URL の key の3形式）
 *  B. 応答が返らない・本文が終わらない接続先は、決めた時間で打ち切って TIMEOUT を返す
 *  C. ふつうの接続先からは今までどおり一覧を取れる。差し替えた fetch（画面の aifetch など）にも転送拒否と時間の区切りを渡す
 *  D. 画面の aifetch は、中継（koma serve）を通すときも時間の区切り（signal）を渡す
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/sec02-models-redirect.mjs
 */
import http from 'node:http';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { listModels } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
const KEY = 'SEC02-DUMMY-NOT-A-REAL-KEY';
// 打ち切りが壊れると試験が止まったままになるので、全体にも上限を付ける
setTimeout(() => { console.log('FAIL 試験全体が60秒で終わらない（打ち切りが効いていない）'); process.exit(1); }, 60000).unref();
const listen = handler => new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r(s)); });
const close = s => new Promise(r => { s.closeAllConnections?.(); s.close(r); });
const LIST = { data:[{ id:'model-a' }, { id:'model-b' }], models:[{ name:'models/gem-a', supportedGenerationMethods:['generateContent'] }] };

// 転送先：届いたら数え、鍵が付いていたかを記録する
let hits = 0, gotKey = false;
const dest = await listen((req, res) => {
  hits++;
  if (req.headers['x-api-key'] === KEY || req.headers.authorization === 'Bearer ' + KEY || req.url.includes(KEY)) gotKey = true;
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(LIST));
});
// 転送元：どの道も別の場所（別のポート＝別 origin）へ 302 で送る
const src = await listen((req, res) => { res.writeHead(302, { location:`http://127.0.0.1:${dest.address().port}${req.url}` }); res.end(); });
// 同じ場所の中での転送も付いていかない
let sameHits = 0;
const same = await listen((req, res) => {
  if (req.url.startsWith('/moved')){ sameHits++; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(LIST)); return; }
  res.writeHead(307, { location:'/moved' + req.url }); res.end();
});
// 応答が返らない・本文が終わらない
const silent = await listen(() => { /* 何も返さない */ });
const stall = await listen((req, res) => { res.writeHead(200, { 'content-type':'application/json' }); res.write('{"data":['); /* 終えない */ });
// ふつうの接続先
const good = await listen((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(LIST)); });
const base = s => `http://127.0.0.1:${s.address().port}`;

try {
  // ── A. 転送に付いていかない
  for (const kind of ['anthropic', 'oai', 'google']){
    hits = 0; gotKey = false;
    const r = await listModels({ kind, base:base(src), key:KEY });
    check(r.ok === false && hits === 0 && !gotKey, `A ${kind}：別の場所への転送先に届かず、鍵も届かない`, JSON.stringify({ r, hits, gotKey }));
    check(r.error && typeof r.error.code === 'string' && !JSON.stringify(r).includes(KEY), `A ${kind}：失敗は機械可読で、鍵を含まない`, JSON.stringify(r));
  }
  { sameHits = 0; const r = await listModels({ kind:'oai', base:base(same), key:KEY });
    check(r.ok === false && sameHits === 0, 'A 同じ場所の中での転送にも付いていかない', JSON.stringify({ r, sameHits })); }

  // ── B. 時間を区切る
  { const t0 = Date.now(); const r = await listModels({ kind:'oai', base:base(silent), key:KEY }, undefined, { timeoutMs:300 });
    const ms = Date.now() - t0;
    check(r.ok === false && r.error.code === 'TIMEOUT' && ms < 3000, 'B 応答が返らなければ、決めた時間で TIMEOUT', JSON.stringify({ r, ms })); }
  { const t0 = Date.now(); const r = await listModels({ kind:'anthropic', base:base(stall), key:KEY }, undefined, { timeoutMs:300 });
    const ms = Date.now() - t0;
    check(r.ok === false && r.error.code === 'TIMEOUT' && ms < 3000, 'B 本文が終わらなくても、決めた時間で TIMEOUT', JSON.stringify({ r, ms })); }

  // ── C. ふつうの接続先・差し替えた fetch
  { const r = await listModels({ kind:'oai', base:base(good), key:KEY });
    check(r.ok === true && r.models.join(',') === 'model-a,model-b', 'C ふつうの接続先からは一覧を取れる', JSON.stringify(r)); }
  { const seen = [];
    const r = await listModels({ kind:'anthropic', base:base(good), key:KEY }, (u, init) => { seen.push(init); return fetch(u, init); });
    const i = seen[0] || {};
    check(r.ok === true && i.redirect === 'error' && i.signal instanceof AbortSignal && i.headers && i.headers['x-api-key'] === KEY,
      'C 差し替えた fetch にも、転送を断る指定と時間の区切りを渡す（見出しはそのまま）', JSON.stringify({ ok:r.ok, redirect:i.redirect, signal:!!i.signal })); }
} finally {
  for (const s of [dest, src, same, silent, stall, good]) await close(s);
}

// ── D. 画面の aifetch：中継を通すときも signal を渡す
{
  const browser = await chromium.launch(process.env.KOMA_CHROMIUM ? { executablePath: process.env.KOMA_CHROMIUM } : {});
  try {
    const p = await browser.newPage();
    await p.route(/^https?:/, r => r.abort());
    await p.goto('file://' + STUDIO);
    await p.evaluate(() => window.KOMA_READY);
    const r = await p.evaluate(async () => {
      const ac = new AbortController(), seen = [];
      const realFetch = window.fetch, realMode = window.relayMode;
      window.fetch = (u, init) => { seen.push({ u:String(u), init }); return Promise.resolve(new Response('{}', { status:200 })); };
      window.relayMode = () => 'relay';
      try { await aifetch('https://example.test/v1/models', { headers:{ a:'1' }, signal:ac.signal }); }
      finally { window.fetch = realFetch; window.relayMode = realMode; }
      const s = seen[0] || {};
      return { u:s.u, same:!!(s.init && s.init.signal === ac.signal), mode:realMode() };
    });
    check(r.u === '/api/ai' && r.same, 'D 中継を通すときも、呼ぶ側の時間の区切り（signal）を渡す', JSON.stringify(r));
  } finally { await browser.close(); }
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
