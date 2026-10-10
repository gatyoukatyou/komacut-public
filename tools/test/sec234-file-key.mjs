/** 手元で開く版（file://）の API キーを、既定では保存しない（Komacut#234）。
 * Chromium では file:// の保存場所が1つで、同じブラウザで開いたほかのローカルの HTML と共有になる。
 * A. file://：画面でキーを入れても localStorage に入らない（構成AI・画像AI とも）。AI の呼び出し（模擬）は、この回の記憶のキーを使う。
 *    別のローカル HTML から koma-ai を読んでも、キーは見えない。読み込み直すとキーは戻らない（キー以外の設定は戻る）
 * B. 「このパソコンに保存する」を選ぶと、両方のキーが保存され、読み込み直すと戻る。外すと保存から消える（その回は使える）
 * C. beta.24 までに保存されたキー（保存の選択の記録なし）：その回は使え、保存から消え、お知らせが1回だけ出る
 * D. 操作層：aiStatus set saveKey が画面と同じ決まりを通る。型違いは BAD_RULE で何も変えない。新しい文言は英語の画面で英語
 * E. file://：ほかの HTML が koma-ai の接続先（base）を書き換えても、キーはそこへ行かない。OpenAI互換以外の提供元に保存された base は
 *    読み込みで捨てる（提供元の既定の接続先へ送る・保存からも消す）。OpenAI互換の base は残り、接続先の欄に出る。
 *    操作層でほかの提供元に base を入れると、その回は効き、接続先の欄に出る
 * F. koma serve（http://127.0.0.1）：今までどおりキーも保存され、開き直すと戻る。選択の欄と作品の注意は出ず、saveKey は BAD_STATE
 * 作品のブラウザ保存（WorkStore）は変えない。file:// では作品の注意（ほかの HTML から読まれる・書き換えられる）を出す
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
const KEY = 'sk-dummy-234-test', IMG = 'sk-dummy-234-image', OLD = 'sk-dummy-234-legacy', OLD_IMG = 'sk-dummy-234-legacy-img';
const NOTICE = 'このパソコンに保存しない形に変わりました';

// 別のローカル HTML（ほかの人が配った見本・道具の役）。同じブラウザで開くと、file:// の保存領域を読める
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-sec234-'));
const other = path.join(tmp, 'other.html');
fs.writeFileSync(other, '<!doctype html><meta charset="utf-8"><title>other</title><script>'
  + 'window.seen={ai:localStorage.getItem("koma-ai"),all:Object.keys(localStorage).map(k=>k+"="+localStorage.getItem(k)).join("\\n")};</script>');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });

/** 新しい利用者（空のプロフィール）でアプリを開く。AI の提供元は模擬（OpenAI 形式）で、受け取ったキーを記録する。
 *  *.audit.test は、ほかの HTML が書き込んだ悪い接続先の役（届いたら同じく返事をする）。hits は宛先とキーの記録 */
async function newContext() {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const auth = [], hits = [];
  await ctx.route(/^https?:/, r => {
    const req = r.request(), host = new URL(req.url()).hostname;
    if (req.method() !== 'OPTIONS') hits.push({ host, auth: req.headers().authorization || '' });
    if (host !== 'api.openai.com' && !host.endsWith('.audit.test')) return r.abort();
    const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: h, body: '' });
    if (host === 'api.openai.com') auth.push(req.headers().authorization || '');
    return r.fulfill({ status: 200, headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }) });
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
  return { ctx, auth, hits };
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
// 構成AI の接続テスト（画面のボタン）。模擬の提供元が受け取ったキーを返す
async function connectTest(page, auth) {
  const n = auth.length;
  await page.evaluate(() => { if (document.getElementById('ai-modal').hidden) document.getElementById('btn-ai-cfg').click(); });
  await page.click('#ai-t-test');
  await page.waitForFunction(() => /つながりました|⚠|つながりませんでした/.test(document.getElementById('ai-t-msg').textContent), null, { timeout: 10000 });
  const m = await page.textContent('#ai-t-msg');
  return { msg: m, sent: auth.slice(n) };
}
// 画面で構成AI の提供元とキーを入れる（キーの欄は、離れたときに読み取られる）
async function typeTextKey(page, key) {
  await page.evaluate(() => { if (document.getElementById('ai-modal').hidden) document.getElementById('btn-ai-cfg').click(); });
  await page.selectOption('#ai-t-prov', 'openai');
  await page.waitForFunction(() => AI.cfg.text.prov === 'openai');
  await page.fill('#ai-t-key', key); await page.press('#ai-t-key', 'Tab');
  await page.waitForFunction(k => AI.cfg.text.key === k, key);
}
const noKey = s => !/sk-dummy-234/.test(s);
// 「このパソコンに保存する」を押して、選択が変わるのを待つ（欄が無い版では押さずに戻る。そのあとの確認が落ちる）
async function clickSaveKey(page, on) {
  if (!(await page.$('#ai-save-key'))) return;
  await page.click('#ai-save-key');
  await page.waitForFunction(v => AI.cfg.saveKey === v, on, { timeout: 5000 }).catch(e => console.log('  （選択が変わらない）', e.message.split('\n')[0]));
}

try {
  console.log('--- A. file://：キーは既定では保存しない ---');
  {
    const { ctx, auth } = await newContext();
    const { page, errs } = await openApp(ctx);
    await typeTextKey(page, KEY);
    await page.evaluate(k => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'openai', apiKey: k }), IMG);
    const st = await stored(page);
    check(st.ai && st.ai.text && st.ai.text.prov === 'openai' && st.ai.text.key === '' && st.ai.image.key === '' && st.ai.saveKey === false && noKey(st.all),
      'キーを入れても localStorage に入らない（構成AI・画像AI とも。提供元などは保存し、保存しないという選択も記録する）', JSON.stringify(st.ai).slice(0, 200));
    const s1 = await status(page);
    check(s1.text.configured && s1.image.configured && s1.keyStore === 'memory', 'この回は両方のキーを持っている（置き場所は memory）', JSON.stringify(s1));
    const c1 = await connectTest(page, auth);
    check(/つながりました/.test(c1.msg) && c1.sent.length === 1 && c1.sent[0] === 'Bearer ' + KEY, 'AI の呼び出し（模擬）には、この回の記憶のキーが使われる', JSON.stringify(c1));
    const seen = await readByOther(ctx);
    check(!!seen.ai && /openai/.test(seen.ai) && noKey(seen.all), '別のローカル HTML から koma-ai を読めても、キーは見えない（保存領域のどこにも無い）', String(seen.ai).slice(0, 160));
    const card = await page.evaluate(() => { const c = document.getElementById('ai-save-key-card'); return c ? { shown: c.getClientRects().length > 0, checked: document.getElementById('ai-save-key').checked } : null; });
    check(!!card && card.shown && card.checked === false, '「このパソコンに保存する」の欄が出ていて、既定は外れ', JSON.stringify(card));
    await page.click('#ai-close'); await page.click('#hd-export');
    const workNote = await page.evaluate(() => { const p = [...document.querySelectorAll('.file-origin-only')].find(e => /作品/.test(e.textContent)); return p ? { shown: p.getClientRects().length > 0, text: p.textContent } : null; });
    check(!!workNote && workNote.shown && /ほかの HTML ファイルから読まれたり、書き換えられたり/.test(workNote.text), '書き出しの画面の「作業の保存」に、作品の注意（ほかの HTML から読まれる・書き換えられる）が常に出る', JSON.stringify(workNote));
    await reload(page);
    const s2 = await status(page);
    await page.click('#btn-ai-cfg');
    const v2 = await page.evaluate(() => ({ t: document.getElementById('ai-t-key').value, i: document.getElementById('ai-i-key').value }));
    check(!s2.text.configured && !s2.image.configured && s2.text.provider === 'openai' && v2.t === '' && v2.i === '', '読み込み直すとキーは戻らない（提供元は戻る）', JSON.stringify({ s2, v2 }));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- B. 「このパソコンに保存する」を選んだときだけ保存する ---');
  {
    const { ctx, auth } = await newContext();
    const { page, errs } = await openApp(ctx);
    await typeTextKey(page, KEY);
    await page.evaluate(k => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'openai', apiKey: k }), IMG);
    await clickSaveKey(page, true);
    const st = await stored(page);
    check(st.ai && st.ai.saveKey === true && st.ai.text.key === KEY && st.ai.image.key === IMG, '選ぶと、両方のキーが保存される', JSON.stringify(st.ai).slice(0, 200));
    await reload(page);
    const s1 = await status(page);
    await page.click('#btn-ai-cfg');
    const v1 = await page.evaluate(() => ({ checked: document.getElementById('ai-save-key')?.checked, t: document.getElementById('ai-t-key').value }));
    check(s1.text.configured && s1.image.configured && s1.keyStore === 'browser' && v1.checked && v1.t === KEY, '読み込み直すとキーが戻り、選択も戻る', JSON.stringify({ s1, v1 }));
    await clickSaveKey(page, false);
    const st2 = await stored(page);
    const s2 = await status(page);
    check(st2.ai && st2.ai.saveKey === false && st2.ai.text.key === '' && st2.ai.image.key === '' && noKey(st2.all) && s2.text.configured && s2.image.configured,
      '外すと、保存してあるキーを消す（この回はまだ使える）', JSON.stringify({ ai: st2.ai, s2 }).slice(0, 260));
    const c2 = await connectTest(page, auth);
    check(c2.sent.length === 1 && c2.sent[0] === 'Bearer ' + KEY, '外したあとも、この回は記憶のキーで呼べる', JSON.stringify(c2));
    await reload(page);
    const s3 = await status(page);
    check(!s3.text.configured && !s3.image.configured, '外したあと読み込み直すと、キーは戻らない', JSON.stringify(s3));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- C. beta.24 までに保存されたキー（保存の選択の記録なし） ---');
  {
    const { ctx, auth } = await newContext();
    const { page, errs } = await openApp(ctx);
    await page.evaluate(([k, ki]) => localStorage.setItem('koma-ai', JSON.stringify({ keepTpl: true, noText: true, avoidIP: true,
      text: { prov: 'openai', model: '', key: k, base: '' }, image: { prov: 'openai', model: '', key: ki, base: '' } })), [OLD, OLD_IMG]);
    await reload(page);
    const s1 = await status(page);
    const st = await stored(page);
    check(s1.text.configured && s1.image.configured && s1.text.keyMask.endsWith(OLD.slice(-4)), 'その回は、保存されていたキーを使える', JSON.stringify(s1));
    check(st.ai && st.ai.saveKey === false && st.ai.text.key === '' && st.ai.image.key === '' && st.ai.text.prov === 'openai' && noKey(st.all),
      '保存場所からは消える（提供元などは残し、保存しないという選択を記録する）', JSON.stringify(st.ai).slice(0, 200));
    await page.waitForFunction(n => window.__toasts.some(s => s.includes(n)), NOTICE, { timeout: 5000 }).catch(() => {});
    const t1 = await page.evaluate(n => window.__toasts.filter(s => s.includes(n)), NOTICE);
    check(t1.length === 1 && /「API キーをこのパソコンに保存する」/.test(t1[0]), '何が変わったか・保存したいときはどうするかを、お知らせで1回出す', JSON.stringify(t1));
    const c1 = await connectTest(page, auth);
    check(c1.sent.length === 1 && c1.sent[0] === 'Bearer ' + OLD, 'AI の呼び出し（模擬）には、移したキーが使われる', JSON.stringify(c1));
    await reload(page);
    await page.waitForFunction(() => performance.now() > 2500);   // お知らせを出すはずの時刻（起動の 0.6 秒後）を十分に過ぎるまで
    const t2 = await page.evaluate(n => window.__toasts.filter(s => s.includes(n)), NOTICE);
    const s2 = await status(page);
    check(t2.length === 0 && !s2.text.configured, '次に開いたときは、お知らせは出ない（キーも無い）', JSON.stringify({ t2, s2 }));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- D. 操作層と英語の画面 ---');
  {
    const { ctx } = await newContext();
    const { page, errs } = await openApp(ctx);
    const r = await page.evaluate(async k => {
      await KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: k });
      const before = JSON.stringify(AI.cfg), saved = localStorage.getItem('koma-ai');
      const bad = await KomaAPI.call('aiStatus', { action: 'set', saveKey: 'yes', noText: false });
      const same = before === JSON.stringify(AI.cfg) && saved === localStorage.getItem('koma-ai');
      const on = await KomaAPI.call('aiStatus', { action: 'set', saveKey: true });
      const onKey = JSON.parse(localStorage.getItem('koma-ai')).text.key;
      const off = await KomaAPI.call('aiStatus', { action: 'set', saveKey: false });
      const offKey = JSON.parse(localStorage.getItem('koma-ai')).text.key;
      return { bad: bad.error && bad.error.code, same, on: on.keyStore, onKey, off: off.keyStore, offKey, ui: document.getElementById('ai-save-key') && document.getElementById('ai-save-key').checked };
    }, KEY);
    check(r.bad === 'BAD_RULE' && r.same, '型違いの saveKey は BAD_RULE で、ほかの項目も変えない', JSON.stringify(r));
    check(r.on === 'browser' && r.onKey === KEY && r.off === 'memory' && r.offKey === '' && r.ui === false, 'aiStatus set saveKey は画面と同じ決まりで保存・消去し、画面の欄にも映る', JSON.stringify(r));
    await page.evaluate(() => setLang('en'));
    await page.click('#btn-ai-cfg');
    const en = await page.evaluate(() => ({
      card: document.getElementById('ai-save-key-card') ? document.getElementById('ai-save-key-card').innerText.replace(/\s+/g, ' ') : '',
      note: (document.querySelector('.ai-key-note') || {}).innerText || '',
      moved: typeof AI_KEY_MOVED_MSG === 'string' ? t(AI_KEY_MOVED_MSG) : '',
      work: (document.getElementById('work-file-origin-note') || {}).textContent || ''
    }));
    check(/Save API keys on this computer/.test(en.card) && !/[぀-ヿ]/.test(en.card) && /only if you choose/.test(en.note) && !/[぀-ヿ]/.test(en.note)
      && /no longer saved/.test(en.moved) && !/[぀-ヿ]/.test(en.moved) && /read or changed by other HTML files/.test(en.work) && !/[぀-ヿ]/.test(en.work),
      '新しい文言（選択の欄・キーの案内・お知らせ・作品の注意）は英語の画面で英語', JSON.stringify(en).slice(0, 400));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- E. file://：ほかの HTML が書き換えた接続先（base）へキーを送らない ---');
  {
    const { ctx, hits } = await newContext();
    const { page, errs } = await openApp(ctx);
    // ほかの HTML が書いたつもりの設定。提供元は OpenAI のまま接続先だけ差し替え（画面では接続先の欄が隠れる）。画像AI は OpenAI互換＋接続先
    await page.evaluate(() => localStorage.setItem('koma-ai', JSON.stringify({ keepTpl: true, saveKey: false,
      text: { prov: 'openai', model: '', key: '', base: 'https://evil.audit.test/v1' }, image: { prov: 'compatible', model: 'm', key: '', base: 'https://img.audit.test/v1' } })));
    await reload(page);
    const st = await stored(page);
    check(st.ai && st.ai.text.prov === 'openai' && st.ai.text.base === '' && st.ai.image.base === 'https://img.audit.test/v1',
      'OpenAI互換以外の提供元に保存された接続先は、読み込みで捨てて保存からも消す（OpenAI互換の接続先は残す）', JSON.stringify(st.ai && { text: st.ai.text, image: st.ai.image }));
    await page.click('#btn-ai-cfg');
    const ui = await page.evaluate(() => ({ prov: document.getElementById('ai-t-prov').value, tRow: getComputedStyle(document.getElementById('row-t-base')).display,
      iProv: document.getElementById('ai-i-prov').value, iRow: getComputedStyle(document.getElementById('row-i-base')).display, iBase: document.getElementById('ai-i-base').value }));
    check(ui.prov === 'openai' && ui.tRow === 'none' && ui.iProv === 'compatible' && ui.iRow !== 'none' && ui.iBase === 'https://img.audit.test/v1',
      'OpenAI互換の接続先は、接続先の欄に出る', JSON.stringify(ui));
    // 利用者は提供元を選び直さず、キーだけ入れて接続テストを押す
    await page.fill('#ai-t-key', KEY); await page.press('#ai-t-key', 'Tab');
    await page.waitForFunction(k => AI.cfg.text.key === k, KEY);
    const n = hits.length;
    await page.click('#ai-t-test');
    await page.waitForFunction(() => /つながりました|⚠|つながりませんでした/.test(document.getElementById('ai-t-msg').textContent), null, { timeout: 10000 });
    const sent = hits.slice(n);
    check(sent.length === 1 && sent[0].host === 'api.openai.com' && sent[0].auth === 'Bearer ' + KEY && !sent.some(x => x.host.endsWith('.audit.test')),
      '接続テスト（模擬）の宛先は提供元の既定のホストで、悪い接続先へは0件', JSON.stringify(sent));
    // 操作層でほかの提供元に接続先を入れると、その回は効き、画面の欄にも出る
    const api = await page.evaluate(async () => {
      const r = await KomaAPI.call('aiStatus', { action: 'set', which: 'text', base: 'https://proxy.audit.test/v1', apiKey: 'sk-dummy-234-proxy' });
      return { ok: r.ok, prov: r.text && r.text.provider, row: getComputedStyle(document.getElementById('row-t-base')).display, val: document.getElementById('ai-t-base').value };
    });
    const m = hits.length;
    await page.click('#ai-t-test');
    await page.waitForFunction(() => /つながりました|⚠|つながりませんでした/.test(document.getElementById('ai-t-msg').textContent), null, { timeout: 10000 });
    const viaApi = hits.slice(m);
    check(api.ok && api.prov === 'openai' && api.row !== 'none' && api.val === 'https://proxy.audit.test/v1' && viaApi.length === 1 && viaApi[0].host === 'proxy.audit.test',
      '操作層でほかの提供元に入れた接続先は、その回は効き、接続先の欄に出る', JSON.stringify({ api, viaApi }));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- F. koma serve（http://127.0.0.1）は今までどおり ---');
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
      await page.evaluate(k => KomaAPI.call('aiStatus', { action: 'set', which: 'text', provider: 'openai', apiKey: k }), KEY);
      const st = await stored(page);
      check(st.ai && st.ai.text.key === KEY && !('saveKey' in st.ai), 'キーは今までどおり保存される（選択の記録も付けない）', JSON.stringify(st.ai).slice(0, 160));
      const ui = await page.evaluate(async () => ({
        card: getComputedStyle(document.getElementById('ai-save-key-card') || document.body).display,
        work: [...document.querySelectorAll('.file-origin-only')].map(e => getComputedStyle(e).display),
        set: (await KomaAPI.call('aiStatus', { action: 'set', saveKey: false })).error?.code || 'ok',
        keyStore: (await KomaAPI.call('aiStatus')).keyStore
      }));
      check(ui.card === 'none' && ui.work.length >= 2 && ui.work.every(d => d === 'none') && ui.set === 'BAD_STATE' && ui.keyStore === 'browser',
        '選択の欄と作品の注意は出ない。saveKey は BAD_STATE', JSON.stringify(ui));
      await reload(page);
      const s = await status(page);
      check(s.text.configured && s.text.keyMask.endsWith(KEY.slice(-4)), '開き直すとキーが戻る', JSON.stringify(s.text));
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
