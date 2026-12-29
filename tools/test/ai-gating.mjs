/** Issue #71: 配布形態別のAI機能ゲーティング。
 * A. 配布サイト版（静的ホスト。studio.html だけを http 配信）:
 *    AI の各経路が NO_RELAY で断られ、キーがどこにも送られない（要求監視）
 * B. ローカル版（koma serve）: /api/ai 中継が通り、AI機能は従来どおり動く
 * C. 単一ファイル版（file://）: 直接呼ぶ（今までどおり）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ai-gating.mjs
 *         KOMA_STUDIO=<別の studio.html> で修正前の実測にも使える
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const KEY = 'sk-gating-test-DO-NOT-LEAK';
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }

const listen = (srv) => new Promise(res => srv.listen(0, '127.0.0.1', () => res(srv.address().port)));

// 静的ホスト相当: studio.html だけを配信する（/api/* は無い）
function staticHost(){
  return http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/' || u.pathname === '/studio.html'){
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(STUDIO));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found');
    }
  });
}
// 偽のAI提供元（中継・直接呼びの両方で使う）
function mockUpstream(){
  const hits = [];
  const srv = http.createServer((req, res) => {
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,x-api-key,content-type,anthropic-version',
                'access-control-allow-methods': 'GET,POST,OPTIONS' };
    if (req.method === 'OPTIONS'){ res.writeHead(204, h); return res.end(); }
    hits.push({ url: req.url, auth: req.headers.authorization || '', xkey: req.headers['x-api-key'] || '' });
    res.writeHead(200, { ...h, 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'mock-model-1' }, { id: 'mock-model-2' }] }));
  });
  return { srv, hits };
}

// 1コマ目に吹き出しを足して選び、ネームの列を開いて、そのカードの部品が見えているかを返す
async function nameCard(page){
  return page.evaluate(async () => {
    await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'お母さん' });
    state.sel = { kind: 'panel', i: 0 };
    if (!document.body.classList.contains('names-open')) document.getElementById('btn-names').click();
    syncInspector(); render();
    await new Promise(r => setTimeout(r, 300));
    const c = document.querySelector('#ai-cards .aicard.on'), seen = q => { const e = c && c.querySelector(q); return !!e && e.getClientRects().length > 0; };
    const spk = c.querySelector('.ai-spk'), line = c.querySelector('.ai-line'), bg = e => getComputedStyle(e).backgroundColor;
    return { gen: seen('[data-act="gen"]'), stock: seen('[data-act="stock"]'), pick: seen('[data-act="pick"]'),
      spkBg: bg(spk), lineBg: bg(line), spkW: Math.round(spk.offsetWidth), lineW: Math.round(line.offsetWidth) };
  });
}

const browser = await chromium.launch({ executablePath: CHROME });
let staticSrv = null, relaySrv = null, mock = null;
try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  // 外部要求（fonts以外）とキーの流出を監視する
  const leaks = [], external = [];
  let apiAiHits = 0;
  page.on('request', r => {
    const u = r.url();
    const hdr = r.headers();
    const body = (() => { try { return r.postData() || ''; } catch (_) { return ''; } })();
    const auth = hdr['authorization'] || hdr['x-api-key'] || '';
    if (u.includes('/api/ai')) apiAiHits++;
    if (auth.includes(KEY) || u.includes(KEY) || body.includes(KEY)) leaks.push({ url: u, auth: auth.slice(0, 30), inBody: body.includes(KEY) });
    if (!/^file:|127\.0\.0\.1|localhost/.test(u) && !/fonts\.(googleapis|gstatic)\.com/.test(u)) external.push(u);
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());   // 外部は遮断（キー監視のため）

  console.log('--- A. 配布サイト版（静的ホスト）---');
  {
    staticSrv = staticHost();
    const port = await listen(staticSrv);
    await page.goto(`http://127.0.0.1:${port}/studio.html`);
    await page.evaluate(() => window.KOMA_READY);
    await page.waitForTimeout(500);
    // キーを設定しておく（設定済みでもキーを送らないことを見る）
    const set = await page.evaluate(async (key) => {
      const r1 = await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', apiKey: key, base: 'https://api.example.com/v1', model: 'm' });
      const r2 = await KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', apiKey: key, base: 'https://api.example.com/v1', model: 'm' });
      return { t: r1.ok, i: r2.ok, key: AI.cfg.text.key === key && AI.cfg.image.key === key };
    }, KEY);
    check(set.t && set.i && set.key, '前提：AIキーが設定されている（設定済みでも送らないことを見る）', JSON.stringify(set));
    const env = await page.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay'),
      // AI の道具はすべて data-ai-only（ネーム列の上の欄・画像パレットの AI の欄・AI設定など。#158 で画面は1つになった）
      aiOnly: [...document.querySelectorAll('[data-ai-only]')].filter(e => getComputedStyle(e).display !== 'none').map(e => e.id || e.tagName),
      aiOnlyCount: document.querySelectorAll('[data-ai-only]').length }));
    check(env.noRelay && env.aiOnlyCount > 0 && env.aiOnly.length === 0, '配布サイト版はAIのUIと入口を出さない', JSON.stringify(env));

    // スマホのメニューの案内は、公開サイト版でもそのまま出る。「PC の画面なら AI の生成を使える」と読める文にしない
    const phoneNote = await page.evaluate(() => { const e = [...document.querySelectorAll('#phone-menu .hint')], o = ['ja', 'en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt'].map(l => { setLang(l); return e.map(x => x.textContent).join(' '); }); setLang('ja'); return o; });
    check(new Set(phoneNote).size === 8 && phoneNote.every(x => x.trim() && !/AI|IA(?![a-z])/.test(x)), 'スマホの案内に、公開サイト版で使えない AI の生成を書かない（8言語）', JSON.stringify(phoneNote.map(x => x.slice(0, 40))));

    // ネームのカードは選んだコマごとに作り直す部品なので、選んだ状態で見る
    const card = await nameCard(page);
    check(card.gen === false && card.stock && card.pick, 'ネームのカードにも「AIで生成」を出さない（素材・画像のボタンは出す）', JSON.stringify(card));
    check(card.spkBg === card.lineBg && card.spkW < card.lineW, '話し手の欄は台詞の欄と同じ地の色で、台詞の欄より狭い', JSON.stringify(card));

    const r = await page.evaluate(async () => {
      const a = await KomaAPI.call('aiStatus', { action: 'models' });
      const b = await KomaAPI.call('assets', { action: 'generate', prompt: 'a cat' });
      const c = await KomaAPI.call('assets', { action: 'batchStart' });
      const d = await KomaAPI.call('applyPlan', { action: 'plan', theme: 'テスト' });
      return { codes: [a.error && a.error.code, b.error && b.error.code, c.error && c.error.code, d.error && d.error.code],
               hints: [a.error && a.error.hint, d.error && d.error.hint] };
    });
    check(r.codes.every(c => c === 'NO_RELAY'), 'aiStatus models / assets generate / batchStart / applyPlan(plan) は NO_RELAY で断る', JSON.stringify(r.codes));
    check(r.hints.every(h => h && /配布サイト版/.test(h)), 'hint に配布形態の説明がある', JSON.stringify(r.hints[0]));
    check(leaks.length === 0, 'キーがどこにも送られていない（Authorization/x-api-key/URL/本文）', JSON.stringify(leaks.slice(0, 3)));
    check(apiAiHits === 0, '/api/ai への要求も出ていない（中継が無いので踏まない）', String(apiAiHits));

    // 証跡：配布サイト版（静的ホスト）での実機確認を残す（決定的なテキスト。ポート・時刻は書かない）
    // 既定は一時フォルダ。追跡している docs/evidence/relays/ を作り直すときだけ、KOMA_RELAY_EVIDENCE でそこを渡す
    try{
      const EVID = process.env.KOMA_RELAY_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'relays');
      fs.mkdirSync(EVID, { recursive: true });
      fs.writeFileSync(path.join(EVID, 'static-host.txt'), [
        '# 配布サイト版（静的ホスト）でのAIゲーティング実機確認（Chromium / Issue #71・#88 B-2）',
        '',
        '静的ホスト相当: http で studio.html だけを配信（/api/ai は無い）',
        'AIキーを設定済みの状態で、AIの各経路を呼んだ結果：',
        '',
        `aiStatus {action:models}    -> ${r.codes[0]}`,
        `assets {action:generate}    -> ${r.codes[1]}`,
        `assets {action:batchStart}  -> ${r.codes[2]}`,
        `applyPlan {action:plan}     -> ${r.codes[3]}`,
        '',
        `hint（配布形態の説明）: ${r.hints[0]}`,
        `外部へ送られたAPIキー: ${leaks.length}件（Authorization / x-api-key / URL / 本文のいずれも）`,
        `/api/ai への要求: ${apiAiHits}件（中継が無いので踏まない）`,
        `AIの道具（data-ai-only の部品 ${env.aiOnlyCount}件）: 非表示（no-relay=${env.noRelay}）`,
        ''
      ].join('\n'));
    }catch(_){}
  }

  console.log('--- B. ローカル版（koma serve）: 中継が通る ---');
  {
    mock = mockUpstream();
    const mport = await listen(mock.srv);
    relaySrv = createServer({ extraHosts: ['127.0.0.1'] });
    const port = (await relaySrv.listen(0)).port;   // createServer の listen は Promise を返す
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.evaluate(() => window.KOMA_READY);
    await page.waitForFunction(() => window.SYNC && SYNC.on === true, null, { timeout: 10000 }).catch(() => {});
    const env = await page.evaluate(() => ({ on: SYNC.on, noRelay: document.body.classList.contains('no-relay') }));
    check(env.on && !env.noRelay, 'koma serve では中継ありと判定される', JSON.stringify(env));
    const r = await page.evaluate(async (base) => {
      await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', apiKey: 'sk-relay-test', base, model: 'm' });
      const a = await KomaAPI.call('aiStatus', { action: 'models' });
      return { ok: a.ok, code: a.error && a.error.code, models: a.models || [] };
    }, `http://127.0.0.1:${mport}`);
    check(r.ok === true && r.models.includes('mock-model-1'), 'koma serve 経由でAI中継が通る（既存動作を壊さない）', JSON.stringify(r));
    check(mock.hits.some(h => h.auth.includes('sk-relay-test')), '中継はキーを提供元へ届ける（サーバー経由）', JSON.stringify(mock.hits.slice(0, 2)));
  }

  console.log('--- C. 単一ファイル版（file://）: 直接呼ぶ ---');
  {
    mock = mockUpstream();
    const mport = await listen(mock.srv);
    await page.goto(pathToFileURL(STUDIO).href);
    await page.evaluate(() => window.KOMA_READY);
    await page.waitForTimeout(300);
    const env = await page.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay') }));
    check(!env.noRelay, 'file:// は配布サイト版ではない（AI UIを出す）', JSON.stringify(env));
    const card = await nameCard(page);
    check(card.gen === true, 'file:// ではネームのカードに「AIで生成」を出す', JSON.stringify(card));
    const r = await page.evaluate(async (base) => {
      await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'compatible', apiKey: 'sk-file-test', base, model: 'm' });
      const a = await KomaAPI.call('aiStatus', { action: 'models' });
      return { ok: a.ok, models: a.models || [], code: a.error && a.error.code };
    }, `http://127.0.0.1:${mport}`);
    check(r.ok === true && r.models.includes('mock-model-2'), 'file:// は提供元を直接呼ぶ（今までどおり）', JSON.stringify(r));
    check(mock.hits.some(h => h.auth.includes('sk-file-test')), '直接呼びではキーが提供元へ届く', JSON.stringify(mock.hits.slice(0, 2)));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally {
  await browser.close();
  for (const s of [staticSrv, relaySrv, mock && mock.srv]) { try { await s.close(); } catch (_) {} }
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
