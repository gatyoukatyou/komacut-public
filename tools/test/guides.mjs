// #20 items 5+6: style-sample entry + empty-area add-panel reasons.
// File intake -> stock -> select -> undo; two-tier empty messages; JA/EN; narrow.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.env.KOMA_GUIDES_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-guides-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
// sample image for the file input (independent Pillow-made PNG)
const samplePng = path.join(out, 'sample-src.png');
execFileSync('python3', ['-c',
  `from PIL import Image
im = Image.new('RGBA', (48, 48), (10, 200, 90, 255))
im.save(${JSON.stringify(samplePng)})`]);
const badFile = path.join(out, 'not-image.txt');
fs.writeFileSync(badFile, 'hello');

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
  const page = await browser.newPage({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 } });
  const errors = [];
  collectPageErrors(page, errors);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);

  // ---- A. style-sample entry (AI-mode section, as before) ----
  await page.evaluate(async () => {
    // #158：画風はネーム列の上のたためる欄（#ai-style-fold）。ネーム列を開き、欄を開く
    await KomaAPI.call('project', { action: 'ui', names: true });
    document.getElementById('ai-style-fold').open = true;
  });
  const entry = await page.evaluate(() => {
    const b = document.getElementById('g-styleref-add');
    const r = b.getBoundingClientRect();
    return b.textContent + '|' + (r.width > 0 && r.height > 0);
  });
  check(entry.startsWith('見本の絵をストックへ入れる|true'), 'style entry button visible', entry);
  const limitHint = await page.evaluate(() => {
    // #158：画風はネーム列の上の欄（#ai-style-slot）へ移した
    const ps = [...document.querySelectorAll('#ai-style-slot .hint.keep')].map((p) => p.textContent);
    return ps.some((t) => t.includes('Google'));
  });
  check(limitHint, 'limit note at the top of the sample section');
  // invalid file: message, no work/undo change
  const bad0 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  await page.setInputFiles('#style-file-input', badFile);
  await page.waitForTimeout(500);
  const bad1 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length,
    msg: document.getElementById('g-styleref-msg').textContent,
    ref: state.styleRef }));
  check(/画像/.test(bad1.msg) && bad1.u === bad0.u && bad1.n === bad0.n && !bad1.ref,
    'invalid file rejected without changes', bad1.msg);
  // valid file: stock +1, styleRef set, select refreshed, one undo
  const g0 = await page.evaluate(() => ({ u: undoStack.length, n: state.assets.length }));
  await page.setInputFiles('#style-file-input', samplePng);
  await page.waitForFunction(() => state.assets.length > 0 && !!state.styleRef, null, { timeout: 15000 });
  const G = await page.evaluate(() => ({
    u: undoStack.length, n: state.assets.length, ref: state.styleRef,
    sel: document.getElementById('g-styleref').value,
    opt: [...document.getElementById('g-styleref').options].length,
    origin: (state.assets.find((a) => a.id === state.styleRef) || {}).origin,
    msg: document.getElementById('g-styleref-msg').textContent,
  }));
  check(G.n === g0.n + 1 && G.u === g0.u + 1, 'file intake adds one asset with one undo');
  check(!!G.ref && G.sel === G.ref && G.opt >= 2, 'select refreshed and someref selected', `sel=${G.sel} opts=${G.opt}`);
  check(G.origin === 'upload', 'intake asset origin is upload');
  check(/見本に選びました/.test(G.msg), 'success message', G.msg);
  // undo restores asset + styleRef together (single undo covers both)
  await page.evaluate(async () => { await KomaAPI.call('undo'); });
  const UR = await page.evaluate(() => ({ n: state.assets.length, ref: state.styleRef }));
  check(UR.n === g0.n && !UR.ref, 'undo restores asset and styleRef', JSON.stringify(UR));
  // select follows stock-tab additions too (renderStock hook)
  await page.evaluate(async () => {
    await KomaAPI.call('assets', { action: 'paint', requestId: 'gd-hook',
      image: { w: 16, h: 16 }, ops: [{ tool: 'pen', points: [[1, 1]], color: '#ff0000', widthPx: 3 }] });
  });
  const hookOpts = await page.evaluate(() => document.getElementById('g-styleref').options.length);
  check(hookOpts >= 2, 'options follow other-tab additions', `opts=${hookOpts}`);

  // ---- B. empty-area two-tier messages ----
  // core tiering directly (exact geometry), then the wired UI messages.
  // gutter 0 isolates the minArea tiers from edge expansion.
  const tier = await page.evaluate(() => {
    const R = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const pg = { W: 1080, H: 1920, margin: 40 };
    // 1% corner notch: a 2D blob the grid can trace (1-cell strips do not loop)
    const notch = [{ poly: R(0, 0, 0.9, 1), bleed: false }, { poly: R(0.9, 0, 0.1, 0.9), bleed: false }];
    const full = [{ poly: R(0, 0, 1, 1), bleed: false }];
    const base = { gutter: 0, gw: 64, gh: 64 };
    return {
      thinNormal: !!emptyRegionPolygon(notch, pg, { ...base, minArea: 0.02 }),
      thinLow: !!emptyRegionPolygon(notch, pg, { ...base, minArea: 0.005 }),
      fullNormal: !!emptyRegionPolygon(full, pg, { ...base, minArea: 0.02 }),
      fullLow: !!emptyRegionPolygon(full, pg, { ...base, minArea: 0.005 }),
    };
  });
  check(!tier.thinNormal && tier.thinLow, 'thin gap missed at 0.02, found at 0.005', JSON.stringify(tier));
  check(!tier.fullNormal && !tier.fullLow, 'full page found at neither threshold');
  const setPanels = (polys) => page.evaluate((ps) => {
    state.panels = ps.map((poly) => ({ id: 'p-test', poly, bleed: false, layers: [], prompt: '' }));
    updatePanelAddState();
  }, polys);
  const R = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const panelMsg = () => page.evaluate(() => ({
    disabled: document.getElementById('panel-add').disabled,
    msg: document.getElementById('panel-msg').textContent,
  }));
  await setPanels([R(0, 0, 1, 1)]);
  await page.waitForTimeout(500);
  const full = await panelMsg();
  check(full.disabled && /空きが見つかりません/.test(full.msg), 'full page: no-space reason', full.msg);
  // gutter 0 isolates the minArea tiers from edge expansion (real gutter would swallow thin gaps)
  await page.evaluate(async () => { await KomaAPI.call('setPage', { gutter: 0 }); });
  await setPanels([R(0, 0, 0.9, 1), R(0.9, 0, 0.1, 0.9)]);
  await page.waitForTimeout(500);
  const thin = await panelMsg();
  check(thin.disabled && /細すぎ/.test(thin.msg), 'thin gap: too-narrow reason', thin.msg);
  await page.evaluate(async () => { await KomaAPI.call('setPage', { gutter: 18 }); });
  await setPanels([R(0, 0, 0.5, 1)]);
  await page.waitForTimeout(500);
  const open = await panelMsg();
  check(!open.disabled && open.msg === '', 'open area: enabled, reason cleared', JSON.stringify(open));
  // success message kept
  await page.evaluate(() => document.getElementById('panel-add').click());
  await page.waitForFunction(() => /コマを足しました/.test(document.getElementById('panel-msg').textContent),
    null, { timeout: 15000 }).catch(() => {});
  const added = await page.evaluate(() => document.getElementById('panel-msg').textContent);
  check(/コマを足しました/.test(added), 'add success message kept', added);
  // panel-add exists on every shape (static entry, shape-independent)
  for (const shape of ['v', 'v45', 'sq', 'wide', 'blog']) {
    await page.evaluate(async (s) => { await KomaAPI.call('setPage', { shape: s }); });
    const has = await page.evaluate(() => !!document.getElementById('panel-add'));
    check(has, `${shape} has panel-add entry`);
  }
  await page.evaluate(() => {
    document.getElementById('g-styleref-add').scrollIntoView({ block: 'center' });
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'guides-wide.png') });
  console.log('PASS screenshot guides-wide', path.join(out, 'guides-wide.png'));

  // ---- C. EN + narrow ----
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const enLabels = await page.evaluate(() => ({
    entry: document.getElementById('g-styleref-add').textContent,
    // #158：画風はネーム列の上の欄（#ai-style-slot）へ移した
    top: [...document.querySelectorAll('#ai-style-slot .hint.keep')]
      .map((p) => p.textContent).find((t) => t.includes('Google') || t.includes('sample')),
  }));
  check(enLabels.entry === 'Add a sample image to stock', 'EN entry button', enLabels.entry);
  check(!!enLabels.top && /Google/.test(enLabels.top), 'EN limit note', (enLabels.top || '').slice(0, 60));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const narrow = await browser.newPage({ locale: 'ja-JP', viewport: { width: 360, height: 700 } });
  try {
    await narrow.route(/^https?:/, (r) => r.abort());
    await narrow.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
    await narrow.evaluate(() => window.KOMA_READY);
    await narrow.evaluate(async () => {
      await KomaAPI.call('project', { action: 'ui', names: true });
      document.getElementById('ai-style-fold').open = true;
    });
    // 狭幅でも、ネーム列と、その上の欄の画風の参照入口が出ていることを見る（#158）
    const nv = await narrow.evaluate(() => {
      const b = document.getElementById('g-styleref-add').getBoundingClientRect();
      const p = document.getElementById('ai-namelist').getBoundingClientRect();
      return b.width > 0 && p.width > 0;
    });
    check(nv, 'narrow shows the style entry and the namelist');
    await narrow.evaluate(() => {
      document.getElementById('g-styleref-add').scrollIntoView({ block: 'center' });
    });
    await narrow.waitForTimeout(300);
    await narrow.screenshot({ path: path.join(out, 'guides-narrow.png') });
    console.log('PASS screenshot guides-narrow', path.join(out, 'guides-narrow.png'));
  } finally { await narrow.close(); }

  check(errors.length === 0, 'no browser errors', errors.join('; '));
} finally {
  if (browser) await browser.close();
  if (!process.env.KOMA_GUIDES_TEST_OUT) fs.rmSync(out, { recursive: true, force: true });
}
console.log(`Guides: ${failures} failures`); process.exitCode = failures ? 1 : 0;
