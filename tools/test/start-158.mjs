/** 入口の統合の3本目（#158）：新しい作品のときだけ、紙面の上に3つの始め方（素材で作る／ネームから考える／AIに任せる）を出す。
 * A. 空の作品で開くと出る。紙面には重ねない（帯の下から紙面が始まる）
 * B. 押すと必要なものを開くだけ：素材で作る＝素材ストック、ネームから考える＝ネーム列と最初のカード、AIに任せる＝ネーム列とテーマの欄。作品と undo は変わらない
 * C. 作品に何か入ると消え、空に戻ると（元に戻す・全消去）また出る。× で閉じたら、何か入るまで出さない
 * D. 配布サイト版（AI なし）では「AIに任せる」を出さない。英語の画面では英語
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/start-158.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  const fresh = async () => { await page.goto('file://' + studio); await page.evaluate(() => window.KOMA_READY); await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY); };
  await fresh();
  const guide = () => page.evaluate(() => {
    const g = document.getElementById('start-guide'), r = g.getBoundingClientRect(), c = document.getElementById('stage').getBoundingClientRect();
    return { shown: !g.hidden && r.height > 0, below: c.top >= r.bottom - 0.5,
      opts: [...g.querySelectorAll('.sg-opt')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.dataset.start) };
  });
  const snap = () => page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length }));

  console.log('--- A. 空の作品で開くと出る ---');
  let g = await guide();
  check(g.shown && JSON.stringify(g.opts) === JSON.stringify(['stock', 'names', 'ai']), '空の作品では3つの始め方が出る', JSON.stringify(g));
  check(g.below, '紙面には重ねない（紙面は帯の下から始まる）', JSON.stringify(g));

  console.log('--- B. 押すと必要なものを開くだけ ---');
  const s0 = await snap();
  await page.evaluate(() => { UIPREF.pal = { 'pal-stock': { fold: true } }; applyPalPrefs(); });
  await page.click('#start-guide [data-start="stock"]');
  const b1 = await page.evaluate(() => ({ stockOpen: !document.getElementById('pal-stock').classList.contains('folded'), guide: !document.getElementById('start-guide').hidden }));
  check(b1.stockOpen && !b1.guide, '「素材で作る」→ 素材ストックが開き、帯は閉じる', JSON.stringify(b1));
  await fresh();
  await page.click('#start-guide [data-start="names"]');
  await page.waitForFunction(() => document.body.classList.contains('names-open'));
  const b2 = await page.evaluate(() => ({ names: document.body.classList.contains('names-open'), focus: !!document.activeElement?.closest('.aicard') && document.activeElement.classList.contains('ai-towrite') }));
  check(b2.names && b2.focus, '「ネームから考える」→ ネーム列が開き、最初のカードのト書きに入力が移る', JSON.stringify(b2));
  await page.evaluate(() => KomaAPI.call('project', { action: 'ui', names: false }));
  await fresh();
  await page.click('#start-guide [data-start="ai"]');
  await page.waitForFunction(() => document.body.classList.contains('names-open'));
  const b3 = await page.evaluate(() => ({ names: document.body.classList.contains('names-open'), fold: document.getElementById('ai-theme-fold').open, focus: document.activeElement?.id }));
  check(b3.names && b3.fold && b3.focus === 'ai-theme', '「AIに任せる」→ ネーム列とテーマの欄が開き、テーマに入力が移る', JSON.stringify(b3));
  const s1 = await snap();
  check(s1.doc === s0.doc && s1.undo === s0.undo, '始め方を選んでも、作品と undo は変わらない');
  await page.evaluate(() => KomaAPI.call('project', { action: 'ui', names: false }));

  console.log('--- C. 出る・消えるの条件 ---');
  await fresh();
  const c1 = await page.evaluate(async () => { await KomaAPI.call('setPanel', { panelId: state.panels[0].id, prompt: '屋上' }); return !document.getElementById('start-guide').hidden; });
  check(!c1, 'ト書きが入ったら消える');
  const c2 = await page.evaluate(async () => { await doUndo(); return !document.getElementById('start-guide').hidden; });
  check(c2, '元に戻して空になると、また出る');
  await page.click('#sg-close');
  const c3 = await page.evaluate(async () => { const a = !document.getElementById('start-guide').hidden; render(); return { a, b: !document.getElementById('start-guide').hidden }; });
  check(!c3.a && !c3.b, '× で閉じたら、描き直しても出ない', JSON.stringify(c3));
  const c4 = await page.evaluate(async () => {
    await KomaAPI.call('balloon', { action: 'add', type: 'bubble', text: 'やあ', panelId: state.panels[0].id });
    const withText = !document.getElementById('start-guide').hidden;
    await KomaAPI.call('project', { action: 'clear' });
    return { withText, afterClear: !document.getElementById('start-guide').hidden };
  });
  check(!c4.withText && c4.afterClear, '吹き出しが入れば消え、全消去で空に戻るとまた出る（× の覚えは何か入った時点で消える）', JSON.stringify(c4));
  const c5 = await page.evaluate(async () => { enterFrameEdit(0); render(); const inFrame = !document.getElementById('start-guide').hidden; confirmFrameEdit(true); render(); return { inFrame, after: !document.getElementById('start-guide').hidden }; });
  check(!c5.inFrame && c5.after, '枠の形を直している間は出さない', JSON.stringify(c5));

  console.log('--- D. 英語・配布サイト版 ---');
  await page.evaluate(() => setLang('en'));
  const d1 = await page.evaluate(() => ({ q: document.querySelector('#start-guide .sg-q').textContent, opts: [...document.querySelectorAll('#start-guide .sg-opt')].map(b => [b.textContent.trim(), b.title]) }));
  check(d1.q === 'Where would you like to start?' && d1.opts.every(([t, ti]) => !/[぀-ヿ]/.test(t + ti)), '英語の画面では、問いもボタンも説明も英語', JSON.stringify(d1));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();

  const web = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 900 } });
  const wp = await web.newPage();
  const werr = []; collectPageErrors(wp, werr);
  const html = fs.readFileSync(studio, 'utf8');
  await wp.route('https://komacut.test/**', r => r.request().url().includes('/app/') ? r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }) : r.fulfill({ status: 404, body: '' }));
  await wp.goto('https://komacut.test/app/'); await wp.evaluate(() => window.KOMA_READY);
  const w = await wp.evaluate(() => ({ noRelay: document.body.classList.contains('no-relay'), shown: !document.getElementById('start-guide').hidden,
    opts: [...document.querySelectorAll('#start-guide .sg-opt')].filter(b => getComputedStyle(b).display !== 'none').map(b => b.dataset.start) }));
  check(w.noRelay && w.shown && JSON.stringify(w.opts) === JSON.stringify(['stock', 'names']), '配布サイト版では「AIに任せる」を出さない（2つ）', JSON.stringify(w));
  check(werr.length === 0, '配布サイト版：ページの例外・警告なし', werr.join(' / ').slice(0, 300));
  await web.close();
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
