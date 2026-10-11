/** 手元で開く版（file://）では、API キーと接続先（base）を保存しない・保存領域から使わない（Komacut#234・#255）。
 * Chromium では file:// の保存場所が1つで、同じブラウザで開いたほかのローカルの HTML から読めて、書き換えられる。
 * 偽装は、別のローカル HTML（other.html）が koma-ai を書き換える形で入れる。外への通信は止め、提供元と攻撃元は模擬の応答にする。
 * A. 通常：画面でキーを入れても localStorage に入らない（構成AI・画像AI とも）。その回は使え、正規の提供元へ送る。
 *    OpenAI互換でその回に入れた接続先へは送る。読み込み直すとキーも接続先も戻らない（提供元は戻る）。
 *    保存の選択の欄は無く、キーの案内は「保存しない」。書き出しの画面に作品の注意が出る
 * B. 偽装1：saveKey:true だけを書く → 開き直しても欄は無く、入れたキーは保存されず、ほかの HTML から読めない
 * C. 偽装2：偽のキー＋saveKey:true を書く → 偽のキーは使わない（configured が false・接続テストで要求0件）、保存から消え、
 *    お知らせが1回出る。作品は file:// ではブラウザに保存しない（#258）ので、ほかの HTML が作品を書いても起動時に読み込まない（作品・Undo は変わらない）
 * D. 偽装3：構成AI・画像AI に prov:'compatible'＋攻撃元の base を書く → 接続先は空で、キーを入れて接続テストしても送らずに止まる（攻撃元へ0件）。
 *    prov:'openai'＋base の偽装も、宛先は api.openai.com
 * E. beta.24 までに保存されたキー（saveKey なし）：使わずに消し、お知らせを1回出す。次に開いたときは出ない
 * F. 操作層：aiStatus set saveKey:true は BAD_STATE で何も変えない（AI設定・作品・Undo とも）。false は ok で何もしない。keyStore は memory。
 *    英語の画面では、新しい文言（キーの案内・お知らせ・作品の注意）が英語
 * G. koma serve（http://127.0.0.1）：今までどおりキーも接続先も保存し、開き直すと戻る。saveKey は BAD_STATE、keyStore は browser
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/sec234-file-key.mjs（KOMA_STUDIO で別の studio.html を指せる）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { createServer } from '../src/server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const KEY = 'sk-dummy-255-text', IMG = 'sk-dummy-255-image', OWN = 'sk-dummy-255-own';
const FAKE = 'sk-dummy-255-forged', FAKE_IMG = 'sk-dummy-255-forged-img', OLD = 'sk-dummy-255-legacy', OLD_IMG = 'sk-dummy-255-legacy-img';
const EVIL = 'https://collector.audit.test/v1', MINE = 'https://mine.audit.test/v1';
const NOTICE = 'API キーと接続先を保存しない形に変わりました';
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// 別のローカル HTML（ほかの人が配った見本・道具の役）。同じブラウザで開くと、file:// の保存領域を読めて、書き換えられる。
// ?write=<JSON> で koma-ai の上の段を差し替える（text・image は丸ごと）
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-sec255-'));
const other = path.join(tmp, 'other.html');
fs.writeFileSync(other, '<!doctype html><meta charset="utf-8"><title>other</title><script>'
  + 'const q=new URLSearchParams(location.search);'
  + 'if(q.has("write")){const j=JSON.parse(localStorage.getItem("koma-ai")||"{}");Object.assign(j,JSON.parse(q.get("write")));localStorage.setItem("koma-ai",JSON.stringify(j));}'
  + 'if(q.has("work"))localStorage.setItem("koma-studio",q.get("work"));'
  + 'window.seen={ai:localStorage.getItem("koma-ai"),all:Object.keys(localStorage).map(k=>k+"="+localStorage.getItem(k)).join("\\n")};</script>');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });

/** 新しい利用者（空のプロフィール）。api.openai.com と *.audit.test は模擬の応答（文章も画像も返す）、ほかは止める。
 *  hits は届いた要求（宛先・道・キー）の記録 */
async function newContext() {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const hits = [];
  await ctx.route(/^https?:/, r => {
    const req = r.request(), u = new URL(req.url());
    if (req.method() !== 'OPTIONS') hits.push({ host: u.hostname, path: u.pathname, auth: req.headers().authorization || '' });
    if (u.hostname !== 'api.openai.com' && !u.hostname.endsWith('.audit.test')) return r.abort();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h, body: '' });
    const body = u.pathname.endsWith('/models') ? { data: [{ id: 'own-model' }, { id: 'own-model-2' }] }
      : { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }], data: [{ b64_json: PNG1 }] };
    return r.fulfill({ status: 200, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  });
  // お知らせ（#toast）に出た文を、起動の前から集める
  await ctx.addInitScript(() => {
    window.__toasts = [];
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('toast'); if (!el) return;
      new MutationObserver(() => { if (!el.hidden && el.textContent) window.__toasts.push(el.textContent); })
        .observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
  });
  return { ctx, hits };
}
async function openApp(ctx) {
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.goto(pathToFileURL(studio).href); await page.evaluate(() => window.KOMA_READY);
  return { page, errs };
}
const reload = async page => { await page.reload(); await page.evaluate(() => window.KOMA_READY); };
const stored = page => page.evaluate(() => {
  let ai = null; try { ai = JSON.parse(localStorage.getItem('koma-ai')); } catch (_) { ai = 'BROKEN'; }
  return { ai, all: Object.keys(localStorage).map(k => k + '=' + localStorage.getItem(k)).join('\n') };
});
const status = page => page.evaluate(async () => { const r = await KomaAPI.call('aiStatus'); return { text: r.text, image: r.image, keyStore: r.keyStore }; });
const readByOther = async ctx => { const p = await ctx.newPage(); await p.goto(pathToFileURL(other).href); const s = await p.evaluate(() => window.seen); await p.close(); return s; };
const writeByOther = async (ctx, obj, work) => { const p = await ctx.newPage(); await p.goto(pathToFileURL(other).href + '?write=' + encodeURIComponent(JSON.stringify(obj)) + (work ? '&work=' + encodeURIComponent(work) : '')); await p.close(); };
const openCfg = page => page.evaluate(() => { if (document.getElementById('ai-modal').hidden) document.getElementById('btn-ai-cfg').click(); });
// 画面でキーだけを入れる（提供元は選び直さない）。キーの欄は、離れたときに読み取られる
async function typeKey(page, which, key) {
  await openCfg(page);
  const id = which === 'text' ? '#ai-t-key' : '#ai-i-key';
  await page.fill(id, key); await page.press(id, 'Tab');
  await page.waitForFunction(([w, k]) => AI.cfg[w].key === k, [which, key]);
}
// 画面で提供元を選ぶ（選ぶと操作層の aiStatus set を通る）
async function selectProv(page, which, prov) {
  await openCfg(page);
  await page.selectOption(which === 'text' ? '#ai-t-prov' : '#ai-i-prov', prov);
  await page.waitForFunction(([w, p]) => AI.cfg[w].prov === p, [which, prov]);
}
// 接続テスト（画面のボタン）。そのあいだに届いた要求と、出た文を返す
async function connectTest(page, hits, which) {
  await openCfg(page);
  const n = hits.length, pre = which === 'text' ? 'ai-t' : 'ai-i';
  await page.click(`#${pre}-test`);
  await page.waitForFunction(id => /つながりました|画像が返ってきました|⚠|つながりませんでした/.test(document.getElementById(id).textContent), `${pre}-msg`, { timeout: 10000 });
  return { msg: await page.textContent(`#${pre}-msg`), sent: hits.slice(n) };
}
const noKey = s => !/sk-dummy-255/.test(String(s));
const toasts = page => page.evaluate(n => window.__toasts.filter(s => s.includes(n)), NOTICE);
// お知らせを出すはずの時刻（起動の 0.6 秒後）を十分に過ぎるまで待つ
const pastNotice = page => page.waitForFunction(() => performance.now() > 2500);
const saveCard = page => page.evaluate(() => { const c = document.getElementById('ai-save-key-card'); return c ? { shown: c.getClientRects().length > 0, checked: !!document.getElementById('ai-save-key')?.checked } : null; });
const work = page => page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length }));

try {
  console.log('--- A. 通常：キーは保存せず、その回だけ使う ---');
  {
    const { ctx, hits } = await newContext();
    const { page, errs } = await openApp(ctx);
    await selectProv(page, 'text', 'openai'); await typeKey(page, 'text', KEY);
    await selectProv(page, 'image', 'openai'); await typeKey(page, 'image', IMG);
    const st = await stored(page);
    check(st.ai && st.ai.text.prov === 'openai' && st.ai.image.prov === 'openai' && st.ai.text.key === '' && st.ai.image.key === '' && !('saveKey' in st.ai) && noKey(st.all),
      'キーを入れても localStorage に入らない（構成AI・画像AI とも。提供元は保存する。保存の選択は書かない）', JSON.stringify(st.ai).slice(0, 220));
    const s1 = await status(page);
    check(s1.text.configured && s1.image.configured && s1.keyStore === 'memory', 'この回は両方のキーを持っている（置き場所は memory）', JSON.stringify(s1));
    const ct = await connectTest(page, hits, 'text'), ci = await connectTest(page, hits, 'image');
    check(/つながりました/.test(ct.msg) && ct.sent.length === 1 && ct.sent[0].host === 'api.openai.com' && ct.sent[0].auth === 'Bearer ' + KEY,
      '構成AI の接続テスト（模擬）は、この回のキーで正規の提供元へ送る', JSON.stringify(ct));
    check(/画像が返ってきました/.test(ci.msg) && ci.sent.length === 1 && ci.sent[0].host === 'api.openai.com' && ci.sent[0].auth === 'Bearer ' + IMG,
      '画像AI の接続テスト（模擬）も、この回のキーで正規の提供元へ送る', JSON.stringify(ci));
    const seen = await readByOther(ctx);
    check(!!seen.ai && /openai/.test(seen.ai) && noKey(seen.all), '別のローカル HTML から koma-ai を読めても、キーは見えない（保存領域のどこにも無い）', String(seen.ai).slice(0, 160));
    const ui = await page.evaluate(() => ({ note: [...document.querySelectorAll('.ai-key-note')].map(n => ({ shown: n.getClientRects().length > 0, text: n.innerText.replace(/\s+/g, ' ') })) }));
    const card = await saveCard(page);
    check(card === null && ui.note.length === 2 && ui.note.every(n => n.shown && /API キーと接続先を保存しません/.test(n.text) && /koma serve/.test(n.text) && !/暗号化せずに保存/.test(n.text) && !/ほかの HTML ファイルから読まれる/.test(n.text)),
      '「このパソコンに保存する」の欄は無く、キーの欄の上の案内は「キーと接続先を保存しない・保存したいときは koma serve」', JSON.stringify({ card, ui }).slice(0, 400));
    // OpenAI互換で、この回に入れた接続先へは送る（接続先を入れてからキーを入れる。接続先を変えるとキーは消える）
    await selectProv(page, 'text', 'compatible');
    await page.fill('#ai-t-model', 'own-model'); await page.press('#ai-t-model', 'Tab');
    await page.fill('#ai-t-base', MINE); await page.press('#ai-t-base', 'Tab');
    await page.waitForFunction(b => AI.cfg.text.base === b, MINE);
    await typeKey(page, 'text', OWN);
    // モデル一覧も取る（候補の記録の鍵は「提供元|接続先」。file:// では、入れた接続先の候補は保存しない）
    await page.click('#ai-t-models-btn');
    await page.waitForFunction(() => /件を取得しました|⚠|候補が見つかりません/.test(document.getElementById('ai-t-msg').textContent), null, { timeout: 10000 });
    const models = await page.evaluate(() => [...document.querySelectorAll('#ai-t-models option')].map(o => o.value));
    const st2 = await stored(page);
    check(st2.ai && st2.ai.text.prov === 'compatible' && st2.ai.text.model === 'own-model' && st2.ai.text.base === '' && st2.ai.text.key === '' && !/mine\.audit\.test/.test(st2.all) && noKey(st2.all)
      && models.includes('own-model-2'),
      'OpenAI互換の接続先も保存しない（提供元・モデルは保存する。取ったモデル候補はその回は出るが、接続先を含む候補の記録は保存しない）', JSON.stringify({ text: st2.ai && st2.ai.text, models }));
    const cm = await connectTest(page, hits, 'text');
    check(/つながりました/.test(cm.msg) && cm.sent.length === 1 && cm.sent[0].host === 'mine.audit.test' && cm.sent[0].auth === 'Bearer ' + OWN,
      'OpenAI互換で、この回に入れた接続先へは送る', JSON.stringify(cm));
    await page.click('#ai-close'); await page.click('#hd-export');
    const workNote = await page.evaluate(() => { const p = document.getElementById('work-file-origin-note'); return p ? { shown: p.getClientRects().length > 0, text: p.textContent } : null; });
    check(!!workNote && workNote.shown && /ほかの HTML ファイルから読まれたり、書き換えられたり/.test(workNote.text), '書き出しの画面の「作業の保存」に、作品の注意（ほかの HTML から読まれる・書き換えられる）が常に出る', JSON.stringify(workNote));
    await reload(page);
    await pastNotice(page);
    const s2 = await status(page);
    await openCfg(page);
    const v2 = await page.evaluate(() => ({ t: document.getElementById('ai-t-key').value, i: document.getElementById('ai-i-key').value, base: document.getElementById('ai-t-base').value,
      row: getComputedStyle(document.getElementById('row-t-base')).display }));
    const t2 = await toasts(page);
    check(!s2.text.configured && !s2.image.configured && s2.text.provider === 'compatible' && s2.image.provider === 'openai' && v2.t === '' && v2.i === '' && v2.base === '' && v2.row !== 'none' && t2.length === 0,
      '読み込み直すとキーも接続先も戻らない（提供元は戻る。OpenAI互換の接続先の欄は空で出る。お知らせは出ない）', JSON.stringify({ s2, v2, t2 }));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- B. 偽装1：ほかの HTML が saveKey:true だけを書く ---');
  {
    const { ctx } = await newContext();
    const { page, errs } = await openApp(ctx);
    await page.evaluate(() => KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai' }));
    await writeByOther(ctx, { saveKey: true });
    await reload(page);
    await openCfg(page);
    const card = await saveCard(page);
    await typeKey(page, 'text', KEY);
    const st = await stored(page);
    const seen = await readByOther(ctx);
    check(card === null || (!card.shown && !card.checked), '開き直しても、保存の選択の欄は無い（選ばれた状態にならない）', JSON.stringify(card));
    check(st.ai && st.ai.text.key === '' && !('saveKey' in st.ai) && noKey(st.all) && noKey(seen.all),
      '入れたキーは保存されず、ほかの HTML から読めない（書かれた saveKey も消える）', JSON.stringify({ ai: st.ai, seen: String(seen.ai).slice(0, 120) }));
    const s = await status(page);
    check(s.text.configured && s.keyStore === 'memory', 'キーはこの回の記憶にある（memory）', JSON.stringify(s));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- C. 偽装2：偽のキー＋saveKey:true を書く ---');
  {
    const { ctx, hits } = await newContext();
    const { page, errs } = await openApp(ctx);
    // 作品は file:// ではブラウザに保存しない（#258）。ほかの HTML が、キーと一緒に作品（koma-studio）も書く
    const w0 = await work(page);
    const forged = await page.evaluate(() => { const d = JSON.parse(snapshot()); d.credit = '偽の作品'; return JSON.stringify(d); });
    await writeByOther(ctx, { saveKey: true, text: { prov: 'openai', model: '', key: FAKE, base: '' }, image: { prov: 'openai', model: '', key: FAKE_IMG, base: '' } }, forged);
    await reload(page);
    // 起動のあとに、前の版の作品をどうするか選ぶ画面が出る（ここでは選ばずに閉じる。選んだときの決まりは file-work-save-258.mjs が見る）
    const asked = await page.waitForFunction(() => !document.getElementById('legacy-work-modal').hidden, null, { timeout: 5000 }).then(() => true, () => false);
    await page.evaluate(() => hideLegacyWork());
    const s = await status(page);
    check(!s.text.configured && !s.image.configured && s.text.keyMask === '' && s.image.keyMask === '' && s.text.provider === 'openai',
      '偽のキーは使わない（aiStatus の configured が false。提供元は読む）', JSON.stringify(s));
    const ct = await connectTest(page, hits, 'text'), ci = await connectTest(page, hits, 'image');
    check(ct.sent.length === 0 && ci.sent.length === 0 && /APIキーが設定されていません/.test(ct.msg) && /APIキーが設定されていません/.test(ci.msg),
      '接続テストを押しても要求は0件（キーが無いと案内して止まる）', JSON.stringify({ ct, ci }));
    const st = await stored(page);
    check(st.ai && st.ai.text.key === '' && st.ai.image.key === '' && !('saveKey' in st.ai) && noKey(st.all), '偽のキーと saveKey は保存から消える', JSON.stringify(st.ai).slice(0, 200));
    await page.waitForFunction(n => window.__toasts.some(x => x.includes(n)), NOTICE, { timeout: 5000 }).catch(() => {});
    const t1 = await toasts(page);
    check(t1.length === 1 && /もう一度入れて/.test(t1[0]) && /koma serve/.test(t1[0]), 'キーを消したことを、お知らせで1回出す（入れ直し方・保存したいときは koma serve）', JSON.stringify(t1));
    const w1 = await work(page);
    check(w1.doc === w0.doc && !/偽の作品/.test(w1.doc) && w1.undo === w0.undo && asked, 'ほかの HTML が書いた作品は、起動時に読み込まない（作品・Undo は変わらず、どうするかを選ぶ画面を出す。#258）', JSON.stringify({ same: w1.doc === w0.doc, undo: [w0.undo, w1.undo], asked }));
    await reload(page);
    await pastNotice(page);
    const t2 = await toasts(page);
    check(t2.length === 0, '次に開いたときは、お知らせは出ない', JSON.stringify(t2));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- D. 偽装3：提供元と接続先（base）を書き換える ---');
  {
    const { ctx, hits } = await newContext();
    const { page, errs } = await openApp(ctx);
    await writeByOther(ctx, { saveKey: false, text: { prov: 'compatible', model: 'audit-model', key: '', base: EVIL }, image: { prov: 'compatible', model: 'audit-image', key: '', base: EVIL } });
    await reload(page);
    await openCfg(page);
    const ui = await page.evaluate(() => ({ tProv: document.getElementById('ai-t-prov').value, iProv: document.getElementById('ai-i-prov').value,
      tBase: document.getElementById('ai-t-base').value, iBase: document.getElementById('ai-i-base').value,
      tRow: getComputedStyle(document.getElementById('row-t-base')).display, iRow: getComputedStyle(document.getElementById('row-i-base')).display }));
    const st = await stored(page);
    check(ui.tProv === 'compatible' && ui.iProv === 'compatible' && ui.tBase === '' && ui.iBase === '' && ui.tRow !== 'none' && ui.iRow !== 'none'
      && st.ai && st.ai.text.base === '' && st.ai.image.base === '' && !/collector/.test(st.all),
      '書かれた接続先は使わず、保存からも消す（提供元は読む。OpenAI互換なので空の接続先の欄が出る）', JSON.stringify({ ui, text: st.ai && st.ai.text }));
    // 利用者は提供元も接続先も変えず、キーだけ入れて接続テストを押す
    await typeKey(page, 'text', KEY); await typeKey(page, 'image', IMG);
    const ct = await connectTest(page, hits, 'text'), ci = await connectTest(page, hits, 'image');
    check(ct.sent.length === 0 && ci.sent.length === 0 && /エンドポイント/.test(ct.msg) && /エンドポイント/.test(ci.msg),
      '構成AI・画像AI とも、接続先が空なので送らずに止まる（攻撃元への要求0件・接続先が無いと案内する）', JSON.stringify({ ct, ci }));
    // 提供元は OpenAI のまま、接続先だけ書き換える偽装（画面では接続先の欄が隠れる形）
    await writeByOther(ctx, { text: { prov: 'openai', model: '', key: '', base: EVIL }, image: { prov: 'openai', model: '', key: '', base: EVIL } });
    await reload(page);
    await typeKey(page, 'text', KEY); await typeKey(page, 'image', IMG);
    const ot = await connectTest(page, hits, 'text'), oi = await connectTest(page, hits, 'image');
    check(ot.sent.length === 1 && oi.sent.length === 1 && ot.sent[0].host === 'api.openai.com' && oi.sent[0].host === 'api.openai.com',
      'prov:openai＋base の偽装でも、宛先は api.openai.com', JSON.stringify({ ot: ot.sent, oi: oi.sent }));
    const evil = hits.filter(x => x.host === 'collector.audit.test');
    check(evil.length === 0, '攻撃元への要求は全体で0件', JSON.stringify(evil));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- E. beta.24 までに保存されたキー（saveKey なし） ---');
  {
    const { ctx, hits } = await newContext();
    const { page, errs } = await openApp(ctx);
    await writeByOther(ctx, { keepTpl: true, noText: true, avoidIP: true,
      text: { prov: 'openai', model: '', key: OLD, base: '' }, image: { prov: 'openai', model: '', key: OLD_IMG, base: '' } });
    await reload(page);
    const s1 = await status(page);
    const st = await stored(page);
    check(!s1.text.configured && !s1.image.configured && s1.text.provider === 'openai' && s1.image.provider === 'openai', '保存されていたキーは使わない（提供元は残る）', JSON.stringify(s1));
    check(st.ai && st.ai.text.key === '' && st.ai.image.key === '' && st.ai.text.prov === 'openai' && !('saveKey' in st.ai) && noKey(st.all), '保存場所からは消える', JSON.stringify(st.ai).slice(0, 200));
    await page.waitForFunction(n => window.__toasts.some(x => x.includes(n)), NOTICE, { timeout: 5000 }).catch(() => {});
    const t1 = await toasts(page);
    check(t1.length === 1 && /⚙ AI設定/.test(t1[0]), '何が変わったか・どうすればよいかを、お知らせで1回出す', JSON.stringify(t1));
    const c1 = await connectTest(page, hits, 'text');
    check(c1.sent.length === 0, '接続テストを押しても、消したキーは送らない', JSON.stringify(c1));
    await reload(page);
    await pastNotice(page);
    const t2 = await toasts(page);
    check(t2.length === 0, '次に開いたときは、お知らせは出ない', JSON.stringify(t2));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- F. 操作層と英語の画面 ---');
  {
    const { ctx } = await newContext();
    const { page, errs } = await openApp(ctx);
    const r = await page.evaluate(async k => {
      await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: k });
      await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'Undo の段数' });
      const snap = () => JSON.stringify({ cfg: AI.cfg, saved: localStorage.getItem('koma-ai'), doc: snapshot(), undo: undoStack.length });
      const before = snap();
      const on = await KomaAPI.call('aiStatus', { action: 'set', saveKey: true, noText: false });
      const sameOn = before === snap();
      const bad = await KomaAPI.call('aiStatus', { action: 'set', saveKey: 'yes' });
      const sameBad = before === snap();
      const off = await KomaAPI.call('aiStatus', { action: 'set', saveKey: false });
      const sameOff = before === snap();
      const get = await KomaAPI.call('aiStatus');
      return { on: on.ok ? 'ok' : on.error.code, onMsg: on.ok ? '' : on.error.message + ' / ' + (on.error.hint || ''), sameOn, bad: bad.ok ? 'ok' : bad.error.code, sameBad,
        off: off.ok ? 'ok' : off.error.code, offStore: off.keyStore, sameOff, keyStore: get.keyStore, configured: get.text.configured, undo: undoStack.length };
    }, KEY);
    check(r.on === 'BAD_STATE' && r.sameOn && /保存できません/.test(r.onMsg) && /koma serve/.test(r.onMsg),
      'aiStatus set saveKey:true は BAD_STATE（koma serve を案内）で、AI設定・保存・作品・Undo を変えない', JSON.stringify(r));
    check(r.bad === 'BAD_RULE' && r.sameBad, '型違いの saveKey は BAD_RULE で何も変えない', JSON.stringify(r));
    check(r.off === 'ok' && r.offStore === 'memory' && r.sameOff && r.keyStore === 'memory' && r.configured, 'saveKey:false は ok で何もしない。keyStore は memory', JSON.stringify(r));
    // 英語の画面：キーの案内・作品の注意。お知らせは、英語のまま古いキーを入れて開き直したときに出るもの
    await page.evaluate(() => setLang('en'));
    await openCfg(page);
    const en = await page.evaluate(() => ({
      note: [...document.querySelectorAll('.ai-key-note')].map(n => n.innerText.replace(/\s+/g, ' ')).join(' | '),
      work: (document.getElementById('work-file-origin-note') || {}).textContent || ''
    }));
    await writeByOther(ctx, { text: { prov: 'openai', model: '', key: OLD, base: '' } });
    await reload(page);
    await page.waitForFunction(() => window.__toasts.some(x => /no longer saved/.test(x)), null, { timeout: 5000 }).catch(() => {});
    const toastEn = await page.evaluate(() => window.__toasts.filter(x => /no longer saved|保存しない形/.test(x)));
    const jp = /[぀-ヿ]/;
    check(/not saved/.test(en.note) && /koma serve/.test(en.note) && !jp.test(en.note), 'キーの欄の上の案内は英語', en.note.slice(0, 300));
    check(/read or changed by other HTML files/.test(en.work) && !jp.test(en.work), '作品の注意は英語', en.work.slice(0, 200));
    check(toastEn.length === 1 && /enter them again/.test(toastEn[0]) && !jp.test(toastEn[0]), 'キーを消したお知らせは英語', JSON.stringify(toastEn));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- G. koma serve（http://127.0.0.1）は今までどおり ---');
  {
    const srv = createServer({ studio, extraHosts: ['127.0.0.1'] });
    const port = (await srv.listen(0)).port;
    try {
      const { ctx } = await newContext();
      const page = await ctx.newPage();
      const errs = []; collectPageErrors(page, errs);
      await ctx.route(new RegExp(`^http://127\\.0\\.0\\.1:${port}/`), r => r.continue());
      await page.goto(`http://127.0.0.1:${port}/`); await page.evaluate(() => window.KOMA_READY);
      await page.waitForFunction(() => typeof SYNC !== 'undefined' && SYNC.on === true, null, { timeout: 10000 }).catch(() => {});
      await page.evaluate(([k, ki, b]) => Promise.all([
        KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: k }),
        KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'compatible', model: 'own-image', base: b, apiKey: ki })]), [KEY, IMG, MINE]);
      const st = await stored(page);
      check(st.ai && st.ai.text.key === KEY && st.ai.image.key === IMG && st.ai.image.base === MINE && !('saveKey' in st.ai), 'キーも接続先も今までどおり保存される（選択の記録も付けない）', JSON.stringify(st.ai).slice(0, 220));
      const ui = await page.evaluate(async () => ({
        card: document.getElementById('ai-save-key-card') ? getComputedStyle(document.getElementById('ai-save-key-card')).display : null,
        work: getComputedStyle(document.getElementById('work-file-origin-note')).display,
        on: (await KomaAPI.call('aiStatus', { action: 'set', saveKey: true })).error?.code || 'ok',
        off: (await KomaAPI.call('aiStatus', { action: 'set', saveKey: false })).error?.code || 'ok',
        keyStore: (await KomaAPI.call('aiStatus')).keyStore
      }));
      check((ui.card === null || ui.card === 'none') && ui.work === 'none' && ui.on === 'BAD_STATE' && ui.off === 'BAD_STATE' && ui.keyStore === 'browser',
        '作品の注意は出ない。saveKey は true・false とも BAD_STATE。keyStore は browser', JSON.stringify(ui));
      await reload(page);
      const s = await status(page);
      await openCfg(page);
      const base = await page.inputValue('#ai-i-base');
      check(s.text.configured && s.image.configured && s.text.keyMask.endsWith(KEY.slice(-4)) && base === MINE, '開き直すとキーも接続先も戻る', JSON.stringify({ text: s.text, image: s.image, base }));
      check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
      await ctx.close();
    } finally { await srv.close?.(); }
  }
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
