/** Phase 9 PR-B: コマの中に直接描く（手動モード。Issue #80 後続）。
 * A. 入口（コマ選択中だけ／形の編集中は出さない）
 * B. 開始（重ねキャンバスと帯が出る・紙面座標に正しく通る）
 * C. 確定で既存の image 層が1つ入る・undo は1段（M-18）・チップに出る
 * D. コマの poly で切られる（外は透明）＝別実装(Pillow)で確認
 * E. 書き出しに反映される
 * F. 表示変換（拡大・回転）でも座標がずれない
 * G. 旧データ互換（形式変更なし）・applySpec 往復・層の削除は既存経路
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/paint-inpanel.mjs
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

// コマの poly（ローカル座標）でインクを分類する別実装（Pillow）
const pillowInk = (file, poly) => {
  const out = execFileSync('python3', ['-c',
    'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGBA")\n' +
    'poly=json.loads(sys.argv[2]); px=im.load(); w,h=im.size\n' +
    'def inside(x,y):\n' +
    '  c=False; j=len(poly)-1\n' +
    '  for i in range(len(poly)):\n' +
    '    xi,yi=poly[i]; xj,yj=poly[j]\n' +
    '    if (yi>y)!=(yj>y) and x < (xj-xi)*(y-yi)/(yj-yi)+xi: c=not c\n' +
    '    j=i\n' +
    '  return c\n' +
    'ins=out=0; red=0\n' +
    'for y in range(h):\n' +
    '  for x in range(w):\n' +
    '    r,g,b,a=px[x,y]\n' +
    '    if a>0:\n' +
    '      if inside(x+0.5,y+0.5):\n' +
    '        ins+=1\n' +
    '        if r>200 and g<80 and b<80: red+=1\n' +
    '      else: out+=1\n' +
    'print(json.dumps({"w":w,"h":h,"in":ins,"out":out,"red":red}))', file, JSON.stringify(poly)], { encoding: 'utf8' });
  return JSON.parse(out);
};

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

  // 紙面座標の線を、重ねキャンバスに画面座標で流し込む（ptFromEvent が逆算する）
  const drawPageLine = (pagePts) => page.evaluate(async (pts) => {
    const c = document.getElementById('paint-panel-canvas');
    const scr = pts.map(([x, y]) => pageToScreen(x, y));
    const ev = (type, p) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
      clientX: p[0], clientY: p[1], pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    ev('pointerdown', scr[0]);
    for (let i = 1; i < scr.length; i++) ev('pointermove', scr[i]);
    ev('pointerup', scr[scr.length - 1]);
  }, pagePts);

  const layerPng = async (pi = 0) => page.evaluate((pi) => {
    const L = state.panels[pi].layers.filter(x => x.kind === 'image').pop();
    return L ? L.src : null;
  }, pi);

  console.log('--- A. 入口 ---');
  {
    await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); state.sel = null; syncInspector(); render(); });
    check(!(await page.evaluate(() => { const b = document.getElementById('btn-paint-in'); return !!b && b.getBoundingClientRect().height > 0; })),
      'コマ未選択では「コマの中に描く」は出ない（選択中の節ごと隠れる）');
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
    check(await page.evaluate(() => document.getElementById('btn-paint-in').getBoundingClientRect().height > 0),
      'コマ選択中は出る');
    const frame = await page.evaluate(() => { Studio.enterFrameEdit(0); const d = getComputedStyle(document.getElementById('pal-adjust')).display; Studio.confirmFrameEdit(true); return d; });
    check(frame === 'none', '形の編集中は調整パレットごと隠れる（描き込むも出ない）', String(frame));
  }

  console.log('--- B. 開始（重ねキャンバスと帯） ---');
  {
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
    await page.click('#btn-paint-in');
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => {
      const c = document.getElementById('paint-panel-canvas');
      const bar = document.getElementById('paint-inbar');
      const cr = c.getBoundingClientRect(), sr = document.getElementById('stage').getBoundingClientRect();
      return { on: PAINT_PANEL.on, body: document.body.classList.contains('paint-in'),
        overlay: getComputedStyle(c).display !== 'none', bar: getComputedStyle(bar).display !== 'none',
        aligned: Math.abs(cr.left - sr.left) < 2 && Math.abs(cr.top - sr.top) < 2 && Math.abs(cr.width - sr.width) < 2,
        iw: c.width, ih: c.height };
    });
    check(r.on && r.body && r.overlay && r.bar, '開始すると重ねキャンバスと帯が出る', JSON.stringify(r));
    check(r.aligned, '重ねキャンバスが紙面と重なる（同じ位置・大きさ）', JSON.stringify(r));
    check(r.iw === (await page.evaluate(() => PW())) && r.ih === (await page.evaluate(() => PH())),
      '重ねキャンバスは紙面と同じ解像度', JSON.stringify({ iw: r.iw, ih: r.ih }));
  }

  console.log('--- C. 確定で既存の image 層が1つ入る・undo 1段・チップ ---');
  {
    const r = await page.evaluate(async () => {
      const u0 = undoStack.length;
      const box = paintPanelBox();
      window.__box = box;
      // 紙面座標で、コマの外接矩形を横切る線（あとで poly の外が切られることを見る）
      const pts = []; for (let i = 0; i <= 8; i++) pts.push([box.x + box.w * i / 8, box.y + box.h * 0.5]);
      return { u0, pts };
    });
    await drawPageLine(r.pts);
    const mid = await page.evaluate(() => ({ ops: PAINT_PANEL.ops.length }));
    check(mid.ops === 1, 'ストロークが1つ入る', JSON.stringify(mid));
    await page.click('#paint-in-ok');
    await page.waitForFunction(() => state.panels[0].layers.some(L => L.kind === 'image'), null, { timeout: 10000 });
    const c = await page.evaluate(() => ({
      undo: undoStack.length, layers: state.panels[0].layers.map(L => L.kind),
      chips: document.querySelectorAll('#layer-chips .lchip').length,
      on: PAINT_PANEL.on, body: document.body.classList.contains('paint-in') }));
    check(c.layers.includes('image') && c.layers.filter(k => k === 'image').length === 1, 'コマに image 層が1つ入る', JSON.stringify(c.layers));
    check(c.undo === r.u0 + 1, 'undo は1段だけ増える（M-18）', JSON.stringify({ u0: r.u0, undo: c.undo }));
    check(!c.on && !c.body, '確定でモードが終わる');
    check(c.chips >= 1, 'レイヤーチップに現れる', String(c.chips));
  }

  console.log('--- D. コマの poly で切られる（別実装 Pillow） ---');
  {
    if (!havePillow) { console.log('・Pillow が無いので省略'); }
    else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pin-'));
      const file = path.join(dir, 'layer.png');
      const src = await layerPng();
      fs.writeFileSync(file, Buffer.from(src.split(',')[1], 'base64'));
      // ローカル poly（外接矩形の左上を原点にした座標）
      const poly = await page.evaluate(() => { const b = window.__box; return b.poly.map(pt => [pt[0] - b.x, pt[1] - b.y]); });
      const p = pillowInk(file, poly);
      check(p.in > 0, 'コマの内側にはインクがある', JSON.stringify(p));
      check(p.out === 0, 'コマの外側（poly の外）は透明（切られている）', JSON.stringify(p));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('--- E. 書き出しに反映される ---');
  {
    if (!havePillow) { console.log('・Pillow が無いので省略'); }
    else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pin-'));
      const file = path.join(dir, 'export.png');
      const d = await page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);
      fs.writeFileSync(file, Buffer.from(d.split(',')[1], 'base64'));
      const out = execFileSync('python3', ['-c',
        'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGB")\npx=im.load();w,h=im.size\n' +
        'red=sum(1 for y in range(0,h,3) for x in range(0,w,3) if px[x,y][0]>200 and px[x,y][1]<80 and px[x,y][2]<80)\n' +
        'print(json.dumps({"red":red}))', file], { encoding: 'utf8' });
      check(JSON.parse(out).red > 0, '書き出したPNGに描いた色が出る', out.trim());
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('--- F. 表示変換（拡大・回転）でも座標がずれない ---');
  {
    // undo で消してから、回転・拡大した状態で中央に点を打つ
    await page.evaluate(async () => { await KomaAPI.call('undo'); });
    await page.evaluate(() => { VIEW.zoom = 2; VIEW.rot = 90; VIEW.px = 30; VIEW.py = -20; fitStage(); });
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; syncInspector(); render(); });
    await page.click('#btn-paint-in');
    await page.waitForTimeout(120);
    const box = await page.evaluate(() => { const b = paintPanelBox(); window.__box = b; return b; });
    // コマの中心に短い線
    await drawPageLine([[box.x + box.w * 0.45, box.y + box.h * 0.5], [box.x + box.w * 0.55, box.y + box.h * 0.5]]);
    await page.click('#paint-in-ok');
    await page.waitForFunction(() => state.panels[0].layers.some(L => L.kind === 'image'), null, { timeout: 10000 });
    if (!havePillow) { console.log('・Pillow が無いので座標の一致は省略'); }
    else {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pin-'));
      const file = path.join(dir, 'rot.png');
      const src = await layerPng();
      fs.writeFileSync(file, Buffer.from(src.split(',')[1], 'base64'));
      const out = execFileSync('python3', ['-c',
        'import sys,json\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert("RGBA")\npx=im.load();w,h=im.size\n' +
        'xs=[];ys=[]\n' +
        'for y in range(h):\n' +
        '  for x in range(w):\n' +
        '    if px[x,y][3]>0: xs.append(x); ys.append(y)\n' +
        'print(json.dumps({"cx":(min(xs)+max(xs))/2 if xs else -1,"cy":(min(ys)+max(ys))/2 if ys else -1,"w":w,"h":h,"n":len(xs)}))', file], { encoding: 'utf8' });
      const p = JSON.parse(out);
      // 期待：インクの中心が外接矩形の中央付近（回転・拡大しても座標が通っている）
      check(p.n > 0 && Math.abs(p.cx - p.w / 2) < p.w * 0.12 && Math.abs(p.cy - p.h / 2) < p.h * 0.12,
        '回転90°・拡大2倍でも、描いた場所＝コマの中央に来る', out.trim());
      fs.rmSync(dir, { recursive: true, force: true });
    }
    await page.evaluate(() => { VIEW.zoom = 1; VIEW.rot = 0; VIEW.px = 0; VIEW.py = 0; fitStage(); });
  }

  console.log('--- G. 旧データ互換・applySpec 往復・層の削除 ---');
  {
    const r = await page.evaluate(async () => {
      // 形式は v4 のまま（新要素種なし）。保存→読み込みで層が残る
      const saved = (await KomaAPI.call('project', { action: 'save' })).data;
      const doc = JSON.parse(saved);
      const kinds = doc.pages[0].panels[0].layers.map(L => L.kind);
      await KomaAPI.call('project', { action: 'load', data: saved });
      const after = state.panels[0].layers.map(L => L.kind);
      // 仕様（spec）往復
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      const hasLayer = (spec.pages[0].panels[0].layers || []).some(L => L.kind === 'image');
      // 消すのは既存の層の削除経路
      const L = state.panels[0].layers.find(x => x.kind === 'image');
      const del = await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'delete', layerId: L.id });
      const left = state.panels[0].layers.filter(x => x.kind === 'image').length;
      return { v: doc.v, fmtV: WORK_FORMAT_VERSION, kinds, after, hasLayer, delOk: del.ok, left };
    });
    check(r.v === r.fmtV && r.kinds.includes('image') && r.after.includes('image'), '保存形式は今の版のまま（新要素種なし）・読み込みで層が残る', JSON.stringify(r.kinds));
    check(r.hasLayer, 'applySpec 用の仕様にも image 層として出る');
    check(r.delOk && r.left === 0, '消すのは既存の層の削除経路で消える', JSON.stringify({ del: r.delOk, left: r.left }));
  }

  console.log('--- スクリーンショット（コマ内手描き・昼夜） ---');
  {
    const EVID = process.env.KOMA_PAINT_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-paint');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    });
    await page.click('#btn-paint-in');
    await page.waitForTimeout(120);
    const box = await page.evaluate(() => paintPanelBox());
    const pts = []; for (let i = 0; i <= 12; i++) pts.push([box.x + box.w * (0.2 + 0.5 * i / 12), box.y + box.h * (0.35 + 0.25 * Math.sin(i))]);
    await drawPageLine(pts);
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(EVID, 'paint-inpanel-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(EVID, 'paint-inpanel-dark.png') });
    console.log('saved:', path.join(EVID, 'paint-inpanel-light.png'), path.join(EVID, 'paint-inpanel-dark.png'));
    await page.click('#paint-in-cancel');
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
