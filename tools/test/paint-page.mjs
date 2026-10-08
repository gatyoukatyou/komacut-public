/** Phase 9 PR-C: 紙面への直接手描き（ページの層。Issue #80 後続）。
 * A. 入口（手動モードで出る／形の編集中は出ない／ページの層のパレット近くにも）
 * B. 開始（重ねキャンバスと帯・OKの文言）
 * C. 確定でページの層の画像要素が最前面に入る・undo 1段・パレットに出る
 * D. poly でクリップしない（コマの外＝余白にも描ける）＝別実装(Pillow)で確認
 * E. 順序は既存のページのレイヤー操作（moveElement）で変えられる（コマの下へも）
 * F. undo 1段・削除はページの層の要素の削除経路
 * G. 書き出しに反映・v4 保存/読み込み互換・旧データ（要素無し）読める
 * H. 固定フラグとは無関係
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/paint-page.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(300);

  const drawPageLine = (pts) => page.evaluate(async (pts) => {
    const c = document.getElementById('paint-panel-canvas');
    const scr = pts.map(([x, y]) => pageToScreen(x, y));
    const ev = (type, p) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      clientX: p[0], clientY: p[1], pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    ev('pointerdown', scr[0]);
    for (let i = 1; i < scr.length; i++) ev('pointermove', scr[i]);
    ev('pointerup', scr[scr.length - 1]);
  }, pts);
  const topPageLayerSrc = () => page.evaluate(() => { const L = pageLayers().filter(x => x.kind === 'image').pop(); return L ? L.src : null; });

  console.log('--- A. 入口 ---');
  {
    await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); state.sel = null; syncInspector(); render(); });
    check(await page.evaluate(() => document.getElementById('btn-paint-page').getBoundingClientRect().height > 0),
      '手動モードで「紙面に直接描く」が出る（コマ未選択でも）');
    const frame = await page.evaluate(() => { Studio.enterFrameEdit(0); const b = document.getElementById('btn-paint-page'); const d = getComputedStyle(b).display; Studio.confirmFrameEdit(true); return d; });
    check(frame === 'none', '形の編集中は出ない', String(frame));
    check(await page.evaluate(() => document.getElementById('pal-pagelayers').hidden), 'ページの層が無いうちはページの層パレットは隠れている');
  }

  console.log('--- B. 開始 ---');
  {
    await page.click('#btn-paint-page');
    await page.waitForTimeout(120);
    const r = await page.evaluate(() => {
      const c = document.getElementById('paint-panel-canvas'), bar = document.getElementById('paint-inbar');
      const cr = c.getBoundingClientRect(), sr = document.getElementById('stage').getBoundingClientRect();
      return { on: PAINT_PAGE.on, body: document.body.classList.contains('paint-page'),
        overlay: getComputedStyle(c).display !== 'none', bar: getComputedStyle(bar).display !== 'none',
        aligned: Math.abs(cr.left - sr.left) < 2 && Math.abs(cr.top - sr.top) < 2,
        ok: document.getElementById('paint-in-ok').textContent };
    });
    check(r.on && r.body && r.overlay && r.bar && r.aligned, '重ねキャンバスと帯が出て紙面に重なる', JSON.stringify(r));
    check(/紙面/.test(r.ok), '確定ボタンは「紙面に入れる」', r.ok);
  }

  console.log('--- C. 確定でページの層の画像要素が最前面に入る ---');
  {
    const r = await page.evaluate(() => ({ u0: undoStack.length, W: PW(), H: PH() }));
    // 余白（コマの外）を横切る線
    await drawPageLine([[8, 8], [r.W * 0.5, 12], [r.W - 8, 8]]);
    check((await page.evaluate(() => PAINT_PAGE.ops.length)) === 1, 'ストロークが1つ入る');
    await page.click('#paint-in-ok');
    await page.waitForFunction(() => pageLayers().length === 1, null, { timeout: 10000 });
    const c = await page.evaluate(() => ({
      undo: undoStack.length, pl: pageLayers().length,
      elems: P().elements.map(e => e.t + ':' + e.id),
      last: P().elements[P().elements.length - 1],
      pal: !document.getElementById('pal-pagelayers').hidden,
      rows: document.querySelectorAll('#page-layers-list > div').length,
      on: PAINT_PAGE.on, body: document.body.classList.contains('paint-page') }));
    check(c.pl === 1 && c.last && c.last.t === 'layer', 'ページの層の画像が1つ入る', JSON.stringify(c.elems));
    check(c.elems[c.elems.length - 1].startsWith('layer:'), '要素配列の最前面（末尾）に入る', JSON.stringify(c.last));
    check(c.undo === r.u0 + 1, 'undo は1段だけ増える（M-18）', JSON.stringify({ u0: r.u0, undo: c.undo }));
    check(!c.on && !c.body, '確定でモードが終わる');
    check(c.pal && c.rows >= 5, 'ページの層のパレットに出る', JSON.stringify({ pal: c.pal, rows: c.rows }));
    check(await page.evaluate(() => document.getElementById('btn-paint-page-pl').getBoundingClientRect().height > 0),
      'パレット近くの入口も出る');
  }

  console.log('--- D. poly でクリップしない（コマの外＝余白にも描ける） ---');
  {
    if (!havePillow) { console.log('・Pillow が無いので省略'); }
    else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pp-'));
      const file = path.join(dir, 'layer.png');
      fs.writeFileSync(file, Buffer.from((await topPageLayerSrc()).split(',')[1], 'base64'));
      const polys = await page.evaluate(() => state.panels.map(p => toPage(p.poly, p.bleed, pageBox())));
      const out = execFileSync('python3', ['-c',
        'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGBA")\n' +
        'polys=json.loads(sys.argv[2]); px=im.load(); w,h=im.size\n' +
        'def inside(x,y,poly):\n' +
        '  c=False; j=len(poly)-1\n' +
        '  for i in range(len(poly)):\n' +
        '    xi,yi=poly[i]; xj,yj=poly[j]\n' +
        '    if (yi>y)!=(yj>y) and x < (xj-xi)*(y-yi)/(yj-yi)+xi: c=not c\n' +
        '    j=i\n' +
        '  return c\n' +
        'anyin=0; outside=0\n' +
        'for y in range(h):\n' +
        '  for x in range(w):\n' +
        '    if px[x,y][3]>0:\n' +
        '      anyin+=1\n' +
        '      if not any(inside(x+0.5,y+0.5,p) for p in polys): outside+=1\n' +
        'print(json.dumps({"w":w,"h":h,"ink":anyin,"outside":outside}))', file, JSON.stringify(polys)], { encoding: 'utf8' });
      const p = JSON.parse(out);
      check(p.ink > 0 && p.outside > 0, 'コマの外（どの poly の外）にもインクがある＝クリップされない', out.trim());
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('--- E. 順序は既存のページのレイヤー操作で変えられる ---');
  {
    const r = await page.evaluate(async () => {
      const id = pageLayers()[0].id;
      const before = P().elements.map(e => e.t + ':' + e.id);
      // 最前面 → 最背面へ（コマの下へ隠せる）
      await KomaAPI.call('pages', { action: 'moveElement', elementId: id, dir: -1 });
      const after1 = P().elements.map(e => e.t + ':' + e.id);
      for (let i = 0; i < 5; i++) await KomaAPI.call('pages', { action: 'moveElement', elementId: id, dir: -1 });
      const afterAll = P().elements.map(e => e.t + ':' + e.id);
      return { id, before, after1, afterAll };
    });
    check(r.after1[r.after1.length - 1] !== 'layer:' + r.id, 'moveElement で順序が変わる（奥へ）', JSON.stringify(r.after1));
    check(r.afterAll[0] === 'layer:' + r.id, '最背面まで動かせる（コマの下へ隠せる）', JSON.stringify(r.afterAll));
    // 元に戻す
    await page.evaluate(async (id) => { for (let i = 0; i < 5; i++) await KomaAPI.call('pages', { action: 'moveElement', elementId: id, dir: 1 }); }, r.id);
  }

  console.log('--- F. undo 1段・削除 ---');
  {
    const r = await page.evaluate(async () => {
      const u0 = undoStack.length;
      // 削除はパレットの「削除」＝ページの層の要素の削除経路
      const row = [...document.querySelectorAll('#page-layers-list > div')].find(d => /ページの層/.test(d.textContent));
      const del = row && [...row.querySelectorAll('button')].find(b => b.textContent === '削除');
      if (!del) return { missing: true };
      del.click();
      await new Promise(r => setTimeout(r, 50));
      return { missing: false, pl: pageLayers().length, hasLayer: P().elements.some(e => e.t === 'layer'), undo: undoStack.length - u0 };
    });
    check(!r.missing && r.pl === 0 && !r.hasLayer, 'パレットの「削除」でページの層が消える（両方の配列から）', JSON.stringify(r));
    check(r.undo === 1, '削除も undo 1段', JSON.stringify(r));
    await page.evaluate(async () => { await KomaAPI.call('undo'); });
    check(await page.evaluate(() => pageLayers().length === 1), 'undo で戻る');
  }

  console.log('--- G. 書き出し反映・v4 互換・旧データ ---');
  {
    if (havePillow) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pp-'));
      const file = path.join(dir, 'export.png');
      const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
      fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
      const out = execFileSync('python3', ['-c',
        'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGB")\npx=im.load();w,h=im.size\n' +
        'red=sum(1 for y in range(0,h,3) for x in range(0,w,3) if px[x,y][0]>200 and px[x,y][1]<80 and px[x,y][2]<80)\n' +
        'print(json.dumps({"red":red}))', file], { encoding: 'utf8' });
      check(JSON.parse(out).red > 0, '書き出したPNGに紙面の描画が出る', out.trim());
      fs.rmSync(dir, { recursive: true, force: true });
    } else { console.log('・Pillow が無いので書き出しの画素確認は省略'); }
    const r = await page.evaluate(async () => {
      const saved = (await KomaAPI.call('project', { action: 'save' })).data;
      const doc = JSON.parse(saved);
      const kinds = (doc.pages[0].pageLayers || []).map(L => L.kind);
      const hasElem = (doc.pages[0].elements || []).some(e => e.t === 'layer');
      await KomaAPI.call('project', { action: 'load', data: saved });
      const after = pageLayers().length;
      // 旧データ（elements 無し）も読める
      const legacy = JSON.parse(saved); delete legacy.pages[0].elements;
      const loadLegacy = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(legacy) });
      const legacyPl = pageLayers().length;
      return { v: doc.v, fmtV: WORK_FORMAT_VERSION, kinds, hasElem, after, loadLegacyOk: loadLegacy.ok, legacyPl };
    });
    check(r.v === r.fmtV && r.kinds.includes('image') && r.hasElem, '今の版のままページの層として保存される', JSON.stringify({ v: r.v, kinds: r.kinds }));
    check(r.after === 1, '読み込みでページの層が残る', String(r.after));
    check(r.loadLegacyOk && r.legacyPl === 1, '旧データ（elements 無し）も読める（移行）', JSON.stringify(r));
  }

  console.log('--- H. 固定フラグとは無関係 ---');
  {
    const r = await page.evaluate(() => ({ locked: state.panels.every(p => p.lock !== false), pl: pageLayers().length }));
    check(r.locked && r.pl === 1, '全コマ固定（既定）でもページの層の描画は載っている', JSON.stringify(r));
  }

  console.log('--- スクリーンショット（紙面手描き・昼夜） ---');
  {
    const EVID = process.env.KOMA_PAINT_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-paint');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      state.pages.forEach(pg => { pg.pageLayers = []; pg.elements = undefined; });
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
    });
    await page.click('#btn-paint-page');
    await page.waitForTimeout(120);
    const W = await page.evaluate(() => PW()), H = await page.evaluate(() => PH());
    const pts = []; for (let i = 0; i <= 14; i++) pts.push([W * (0.05 + 0.9 * i / 14), H * (0.03 + 0.04 * Math.sin(i))]);
    await drawPageLine(pts);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(EVID, 'paint-page-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(EVID, 'paint-page-dark.png') });
    console.log('saved:', path.join(EVID, 'paint-page-light.png'), path.join(EVID, 'paint-page-dark.png'));
    await page.click('#paint-in-cancel');
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
