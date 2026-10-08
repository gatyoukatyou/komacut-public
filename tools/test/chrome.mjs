/** Phase 3-A 共通部品（メニューバー・ページ帯・状態バー）の構造試験。
 * A. 高さ 30/28/112px（既定）・全幅・ヘッダー26px
 * B. ページ帯の位置切替は body の flex order だけ（DOM構造は不変）。UIPREF に保存
 * C. サムネイルの大きさスライダー（UIPREF 保存）
 * D. 並べ替えは操作層 pages move を通り、undo で戻る
 * E. 既存試験に pagestrip / pagebar の参照が無いこと（旧構造の取り残し検出）
 * F. 状態バーの内容（選択・読む向き・判型・ページ位置・倍率）
 * G. 既存の節・ヘッダーの操作が生きていること
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/chrome.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const EVID = process.env.KOMA_CHROME_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-chrome');
fs.mkdirSync(EVID, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + path.join(root, 'studio.html'));
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(600);

  const rect = (sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; }, sel);
  const structure = () => page.evaluate(() => {
    const seq = n => [...n.querySelectorAll('*')].map(e => e.tagName).join(',');
    return { body: seq(document.body).length,
             header: seq(document.querySelector('header')),
             strip: seq(document.getElementById('pagestrip-wrap')),
             main: seq(document.querySelector('main')),
             order: [...document.body.children].filter(e => getComputedStyle(e).position !== 'fixed').map(e => e.id || e.tagName) };
  });

  console.log('--- A. 寸法（既定） ---');
  const h = await rect('header'), st = await rect('#statusbar'), sw = await rect('#pagestrip-wrap'), sh = await rect('#pagestrip-head');
  const headerFits = await page.evaluate(() => {
    const header = document.querySelector('header').getBoundingClientRect();
    return [...document.querySelectorAll('header img, header button, header select')]
      .filter(e => e.getClientRects().length && getComputedStyle(e).display !== 'none')
      .every(e => { const r = e.getBoundingClientRect(); return r.top >= header.top && r.bottom <= header.bottom && r.left >= header.left && r.right <= header.right; });
  });
  check(h.h >= 42 && h.h < 76 && headerFits, '縮小したロゴと操作がヘッダー内に収まる', `h=${h.h}`);
  check(st.h === 28, '状態バーは28px', `h=${st.h}`);
  check(sw.h === 118, 'ページ帯は118px（既定）', `h=${sw.h}`);
  check(sh.h === 32, 'ページ帯ヘッダーは32px', `h=${sh.h}`);
  check(sw.w === 1440, 'ページ帯は全幅', `w=${sw.w}`);
  const pg = await rect('#pagestrip .pg');
  check(pg && pg.w === 68 && pg.h === 86, 'サムネは56×74＋枠（68×86）', JSON.stringify(pg));

  console.log('--- B. 位置切替（DOM不変・flex order のみ） ---');
  const s0 = await structure();
  await page.click('#pagestrip-pos');
  await page.waitForTimeout(200);
  const s1 = await structure();
  check(s0.strip === s1.strip && s0.header === s1.header && s0.main === s1.main,
    'DOM構造は不変（タグ列が同一）', `${s0.strip.length}/${s1.strip.length}`);
  const above = await page.evaluate(() => Math.round(document.getElementById('pagestrip-wrap').getBoundingClientRect().top) <
    Math.round(document.querySelector('main').getBoundingClientRect().top));
  check(above, '上へ切り替えると main より上に来る');
  check(await page.evaluate(() => document.body.classList.contains('pages-top')), 'body に pages-top が付く');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui') || '{}').pagesPos) === 'top', 'UIPREF に保存');
  await page.reload(); await page.evaluate(() => window.KOMA_READY); await page.waitForTimeout(400);
  check(await page.evaluate(() => document.body.classList.contains('pages-top')), '再読込でも位置を維持');
  await page.click('#pagestrip-pos'); await page.waitForTimeout(200);
  check(!(await page.evaluate(() => document.body.classList.contains('pages-top'))), '下へ戻せる');

  console.log('--- C. サムネイルの大きさ ---');
  await page.evaluate(() => { const s = document.getElementById('pagestrip-size'); s.value = '96'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300);
  const big = await rect('#pagestrip .pg'), bigStrip = await rect('#pagestrip-wrap');
  check(big.h === 108 && bigStrip.h > 112, '96px でサムネと帯が大きくなる', `pg=${big.h} strip=${bigStrip.h}`);
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui') || '{}').pagesSize) === 96, 'UIPREF に保存');
  await page.reload(); await page.evaluate(() => window.KOMA_READY); await page.waitForTimeout(400);
  check((await rect('#pagestrip .pg')).h === 108, '再読込でも大きさを維持');
  await page.evaluate(() => { const s = document.getElementById('pagestrip-size'); s.value = '74'; s.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(300);
  check((await rect('#pagestrip-wrap')).h === 118, '既定(74)に戻すと118px');

  console.log('--- D. 並べ替え（操作層 pages move・undo 可） ---');
  await page.evaluate(async () => { await KomaAPI.call('pages', { action: 'add' }); await KomaAPI.call('pages', { action: 'add' }); });
  await page.waitForTimeout(300);
  const ids0 = await page.evaluate(() => state.pages.map(p => p.id));
  check(ids0.length === 3, '3ページ用意', JSON.stringify(ids0));
  await page.evaluate(() => {
    const tiles = [...document.querySelectorAll('#pagestrip .pg')];
    const from = tiles[0], to = tiles[2];
    const dt = new DataTransfer();
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  });
  await page.waitForTimeout(500);
  const ids1 = await page.evaluate(() => state.pages.map(p => p.id));
  check(ids1.join(',') !== ids0.join(',') && ids1[2] === ids0[0], 'ドラッグで並べ替わる', JSON.stringify(ids1));
  await page.evaluate(async () => { await KomaAPI.call('undo'); });
  await page.waitForTimeout(400);
  const ids2 = await page.evaluate(() => state.pages.map(p => p.id));
  check(ids2.join(',') === ids0.join(','), 'undo 1回で元の並びに戻る', JSON.stringify(ids2));

  console.log('--- E. 旧構造の参照が試験に残っていない ---');
  {
    const files = fs.readdirSync(path.join(root, 'tools/test')).filter(f => f.endsWith('.mjs') && f !== 'chrome.mjs');
    const bad = [];
    for (const f of files) {
      const t = fs.readFileSync(path.join(root, 'tools/test', f), 'utf8');
      if (/\bpagebar\b/.test(t)) bad.push(f);
    }
    check(bad.length === 0, '廃止した pagebar を参照する試験は無い', bad.join(','));
  }

  console.log('--- F. 状態バー ---');
  await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false }); });
  await page.waitForTimeout(300);
  const sb0 = await page.evaluate(() => document.getElementById('sb-left').textContent);
  check(/未選択/.test(sb0) && /右→左/.test(sb0) && /9:16/.test(sb0), '未選択・読む向き・判型が出る', sb0);
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
  await page.waitForTimeout(200);
  const sb1 = await page.evaluate(() => document.getElementById('sb-left').textContent);
  check(/コマ1/.test(sb1) && /px/.test(sb1), '選択コマと寸法が出る', sb1);
  await page.evaluate(() => setZoom(1.25));
  await page.waitForTimeout(200);
  check(await page.evaluate(() => document.getElementById('sb-zoom').textContent) === '125%', '倍率が出る');
  check(/\d+ \/ 3 ページ/.test(await page.evaluate(() => document.getElementById('sb-page').textContent)), 'ページ位置が出る');
  // 以前の「作品・選択・素材は両モード共通です」は、制作モードをなくした（#158）ので出さない
  check(await page.evaluate(() => !document.querySelector('#statusbar .sb-common') && !/両モード/.test(document.getElementById('statusbar').textContent)), 'モードの注記は出さない（画面は1つ）');

  console.log('--- G. 既存の操作が生きている ---');
  for (const id of ['hd-export', 'btn-undo', 'btn-icons', 'btn-swap', 'theme-switch']) {
    const ok = await page.evaluate(i => { const e = document.getElementById(i); if (!e) return false;
      const b = e.getBoundingClientRect();
      const t = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return !!t && (t.id === i || !!t.closest('#' + i)); }, id);
    check(ok, `#${id} が押せる`, '');
  }
  await page.evaluate(() => showTab('page'));
  await page.waitForTimeout(150);
  check(await page.evaluate(() => { const e = document.getElementById('g-title'); return !!e && e.offsetParent !== null; }), 'ページタブの節が表示される');

  console.log('--- スクリーンショット（昼夜） ---');
  await page.evaluate(() => { state.sel = null; if (typeof syncInspector === 'function') syncInspector(); });
  await page.evaluate(() => { if (document.body.dataset.theme !== 'dark') document.getElementById('theme-switch').click(); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVID, 'chrome-dark.png') });
  await page.evaluate(() => { if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click(); });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVID, 'chrome-light.png') });
  console.log('saved:', path.join(EVID, 'chrome-dark.png'), path.join(EVID, 'chrome-light.png'));

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
