/**
 * スマートフォン縦積みレイアウト＋ソフトキーボード対応（#51 方式2 / PR-A）の回帰試験。
 *
 * 見るもの
 *   - 360px / 390px で横スクロールが無く、ヘッダー→紙面→インスペクタ→テンプレの順に縦積み
 *   - パレット常設（旧3タブ相当）・節の開閉がタップで辿れる
 *   - swap（左右入れ替え）は縦積みでは無効化され、紙面が先頭のまま
 *   - coarse（タッチ）と縦積みが両立する
 *   - 1100pxでは従来どおり3カラム（回帰）
 *   - ソフトキーボード（visualViewportの縮小）で入力欄が隠れない
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/mobile-layout.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const EVID = process.env.KOMA_MOBILE_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'touch');
fs.mkdirSync(EVID, { recursive: true });

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }
const pause = ms => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 360, height = 780, touch = false, fakeVV = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = [];
  collectPageErrors(page, errs);
  if (fakeVV) {
    await page.addInitScript(() => {
      const handlers = {};
      const vv = {
        height: window.innerHeight, width: window.innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1,
        addEventListener: (t, fn) => { (handlers[t] = handlers[t] || []).push(fn); },
        removeEventListener: () => {},
        dispatch: t => { (handlers[t] || []).forEach(f => f({})); },
      };
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
      window.__vv = vv;
    });
  }
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  // #194：幅 760px 以下の指の端末はスマホの画面になる。ここでは「PC の画面」（縦に積む組み方）を確かめる
  if (touch && width <= 760) await page.evaluate(() => KomaAPI.call('project', { action: 'ui', layout: 'pc' }));
  return { ctx, page, errs };
}
const tops = page => page.evaluate(() => {
  const t = s => Math.round(document.querySelector(s).getBoundingClientRect().top);
  return { header: t('header'), stage: t('.stagewrap'), right: t('#dock-right'), left: t('#dock-left') };
});

console.log('\n--- 1. 360px / 390px：縦積み・横スクロール0・紙面が先頭 ---');
for (const w of [360, 390]) {
  const { ctx, page, errs } = await open({ width: w });
  const r = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, iw: window.innerWidth,
    cols: getComputedStyle(document.querySelector('main')).gridTemplateColumns }));
  const t = await tops(page);
  check(r.sw <= r.iw && r.iw === w, `${w}px: 横スクロールが無い`, JSON.stringify(r));
  check(/^[0-9.]+px$/.test(r.cols), `${w}px: 1カラム（縦積み）`, r.cols);
  check(t.header < t.stage && t.stage < t.right && t.right < t.left,
        `${w}px: ヘッダー→紙面→インスペクタ→テンプレの順`, JSON.stringify(t));
  check(errs.length === 0, `${w}px: JS例外0`, errs.join(';'));
  await ctx.close();
}

console.log('\n--- 2. パレット常設・節の開閉がタップで辿れる（旧3タブ相当） ---');
{
  const { ctx, page, errs } = await open({ width: 360 });
  // Phase 3-B: #ins-tabs 廃止・パレット常設。タブ切替の代わりに openPalette() で可視化を確保し、可視性を確かめる。
  // #158 で「画風」「生成の順番」はネーム列の上の欄になった。ネーム列を開いて確かめる。
  const pals = await page.evaluate(async () => {
    const visOf = (id) => {
      const el = document.getElementById(id);
      if (!el) return { id, vis: false };
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { id, vis: r.height > 0 && r.width > 0 && cs.display !== 'none' };
    };
    const always = ['pal-layer', 'pal-adjust', 'pal-tone', 'pal-tool', 'pal-stock', 'pal-pageinfo', 'pal-koma'];
    always.forEach(id => { try { openPalette(id); } catch (_) {} });
    await new Promise(r => setTimeout(r, 30));
    const hand = always.map(visOf);
    // #158：ネーム列を開くと、ネーム列とその上の欄（テーマ・画風・まとめて生成）が縦積みで出る
    await KomaAPI.call('project', { action: 'ui', names: true });
    await new Promise(r => setTimeout(r, 30));
    const ai = ['ai-namelist', 'ai-theme-fold', 'ai-style-fold', 'ai-batch-fold'].map(visOf);
    await KomaAPI.call('project', { action: 'ui', names: false });
    return { hand, ai };
  });
  check(pals.hand.every(t => t.vis), 'パレットが常時表示される（手動・旧3タブ相当）', JSON.stringify(pals.hand));
  check(pals.ai.every(t => t.vis), 'ネーム列を開くと、ネーム列とその上の欄が狭い幅でも出る', JSON.stringify(pals.ai));
  const fold = await page.evaluate(async () => {
    const hs = [...document.querySelectorAll('#dock-left h3.sec, #dock-right h3.sec')];
    // 中身が開いている節を1つ選ぶ（既定で閉じている節もある）
    let h = hs.find(x => x.nextElementSibling && x.nextElementSibling.getBoundingClientRect().height > 0);
    if (!h) h = hs[0];
    const body = h.nextElementSibling;
    const before = body.getBoundingClientRect().height;
    h.click(); await new Promise(r => setTimeout(r, 30));
    const after = body.getBoundingClientRect().height;
    h.click(); await new Promise(r => setTimeout(r, 30));
    const back = body.getBoundingClientRect().height;
    return { name: h.textContent.trim(), before, after, back };
  });
  check(fold.before > 0 && fold.after === 0 && fold.back > 0, '節の開閉が動く', JSON.stringify(fold));
  const hb = await page.evaluate(() => {
    const ids = ['hd-save', 'hd-export', 'btn-undo', 'win-menu-btn'];
    return Object.fromEntries(ids.map(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return [id, r.width > 0 && r.height > 0 && r.top >= 0 && r.top < window.innerHeight];
    }));
  });
  check(Object.values(hb).every(Boolean), 'ヘッダーの主要ボタンが初期表示内にある', JSON.stringify(hb));
  check(errs.length === 0, 'パレット・節の操作でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 3. swap（左右入れ替え）は縦積みでは紙面が先頭のまま ---');
{
  const { ctx, page } = await open({ width: 360 });
  const r = await page.evaluate(async () => {
    document.getElementById('btn-swap').click();
    await new Promise(r => setTimeout(r, 30));
    const t = s => Math.round(document.querySelector(s).getBoundingClientRect().top);
    return { swap: document.querySelector('main').classList.contains('swap'),
             header: t('header'), stage: t('.stagewrap'), right: t('#dock-right'), left: t('#dock-left') };
  });
  check(r.swap && r.stage < r.right && r.right < r.left, 'swap時も紙面が先頭（無効化）', JSON.stringify(r));
  await ctx.close();
}

console.log('\n--- 4. coarse（タッチ）と縦積みの両立 ---');
{
  const { ctx, page, errs } = await open({ width: 360, touch: true });
  const r = await page.evaluate(() => ({
    coarse: window.matchMedia('(pointer:coarse)').matches,
    nbtn: getComputedStyle(document.querySelector('.numctl .nbtn')).minWidth,
    cols: getComputedStyle(document.querySelector('main')).gridTemplateColumns,
    handle: resizeHandleRadius()*VIEW.k }));
  check(r.coarse && r.nbtn === '32px' && /^[0-9.]+px$/.test(r.cols) && Math.abs(r.handle-22)<0.01,
        'coarseの拡大と縦積みが両立する', JSON.stringify(r));
  check(errs.length === 0, 'coarse文脈でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 5. 1100px は従来どおり3カラム（回帰） ---');
{
  const { ctx, page } = await open({ width: 1100, height: 900 });
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector('main')).gridTemplateColumns);
  const tracks = cols.split(' ');
  check(tracks.length === 3 && tracks[0] === tracks[2], '1100pxでは3カラムのまま（左右の列は同じ幅）', cols);
  await ctx.close();
}

console.log('\n--- 6. ソフトキーボード（visualViewport）で入力欄が隠れない ---');
{
  const { ctx, page, errs } = await open({ width: 360, fakeVV: true });
  const kb = await page.evaluate(async () => {
    window.__vv.height = window.innerHeight - 300;
    window.__vv.dispatch('resize');
    await new Promise(r => setTimeout(r, 30));
    return { inset: KB.inset,
             css: getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim(),
             open: document.body.classList.contains('kb-open'),
             mainPB: getComputedStyle(document.querySelector('main')).paddingBottom };
  });
  check(kb.inset === 300 && kb.css === '300px' && kb.open, 'キーボード分の余白が出る', JSON.stringify(kb));
  check(kb.mainPB === '300px', 'mainに下余白が確保される', kb.mainPB);

  const rev = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'ui', mode: 'ai' });   // AI設定の入力欄（常時表示）を使う
    await new Promise(r => setTimeout(r, 40));
    const inp = document.getElementById('ai-theme');
    inp.focus(); await new Promise(r => setTimeout(r, 150));
    const r = inp.getBoundingClientRect();
    return { visible: inp.offsetWidth > 0, top: Math.round(r.top), bottom: Math.round(r.bottom), limit: window.innerHeight - 300 };
  });
  check(rev.visible && rev.bottom <= rev.limit + 2 && rev.top >= 0,
        'フォーカスした入力欄がキーボードの上に来る', JSON.stringify(rev));

  const closed = await page.evaluate(async () => {
    window.__vv.height = window.innerHeight; window.__vv.dispatch('resize');
    await new Promise(r => setTimeout(r, 20));
    return { inset: KB.inset, open: document.body.classList.contains('kb-open') };
  });
  check(closed.inset === 0 && !closed.open, 'キーボードが閉じたら余白が戻る', JSON.stringify(closed));
  check(errs.length === 0, 'キーボード経路でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 7. モーダル（素材管理・手描き）はスマホ幅でも開ける ---');
{
  const { ctx, page, errs } = await open({ width: 360, touch: true });
  const r = await page.evaluate(async () => {
    // 素材管理ウィンドウ（position:fixed・幅を画面に合わせる）
    document.getElementById('stock-manage').click();
    await new Promise(r => setTimeout(r, 40));
    const sw = document.getElementById('stock-window');
    const swr = sw.getBoundingClientRect();
    const win = { hidden: sw.hidden, w: Math.round(swr.width), left: Math.round(swr.left), right: Math.round(swr.right) };
    document.getElementById('stockwin-close').click();
    // 手描きモーダル
    document.getElementById('paint-open').click();
    await new Promise(r => setTimeout(r, 60));
    const pm = document.getElementById('paint-modal');
    const paint = { hidden: pm.hidden, w: Math.round(pm.querySelector('.modalbox').getBoundingClientRect().width) };
    document.getElementById('paint-cancel').click();
    await new Promise(r => setTimeout(r, 30));
    return { win, paint, paintClosed: document.getElementById('paint-modal').hidden };
  });
  check(!r.win.hidden && r.win.w <= 360 && r.win.left >= 0 && r.win.right <= 361,
        '素材管理ウィンドウが画面幅に収まる', JSON.stringify(r.win));
  check(!r.paint.hidden && r.paint.w <= 360, '手描きモーダルが画面幅に収まる', JSON.stringify(r.paint));
  check(r.paintClosed, '手描きモーダルを閉じられる');
  check(errs.length === 0, 'モーダル操作でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 8. 証跡スクリーンショット ---');
{
  for (const w of [360, 390]) {
    const { ctx, page } = await open({ width: w, touch: true });
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; ['pal-layer', 'pal-adjust', 'pal-tone'].forEach(openPalette); syncInspector(); });
    await pause(200);
    const f = path.join(EVID, `mobile-${w}.png`);
    await page.screenshot({ path: f });
    console.log('PASS screenshot', f);
    await ctx.close();
  }
  const { ctx, page } = await open({ width: 360, touch: true, fakeVV: true });
  await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'ui', mode: 'ai' });
    window.__vv.height = window.innerHeight - 300; window.__vv.dispatch('resize');
    await new Promise(r => setTimeout(r, 30));
    document.getElementById('ai-theme').focus();
  });
  await pause(300);
  const f = path.join(EVID, 'mobile-360-keyboard.png');
  await page.screenshot({ path: f });
  console.log('PASS screenshot', f);
  await ctx.close();
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
