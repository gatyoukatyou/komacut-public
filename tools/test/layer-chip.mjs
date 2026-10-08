/** Phase 6（ui/manual-mode）手動モードの再構成。
 * A. §3-1 レイヤーチップの有無（選択なし／層なし／層あり）と寸法・位置
 * B. チップの操作が既存の操作層（setPanel layerAction:'update'/'move'）を通ること
 *    （GUIから呼ばれた verb/args を実測。undo は既存契約で戻る）
 * C. 右のレイヤーパレットと共存すること（§3-1「廃止しない」）
 * D. 形の編集中はチップを出さず、通常時の右パレットを隠して形の3パレットに入れ替える（§2-2）
 * E. pages {action:'moveElement'}：要素順が変わり、コマ内 z は不変（§3-3・M-18）
 * F. GUI の [奥へ][手前へ] / Ctrl+[ / Ctrl+] も同じ action を通る（AI-Native）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/layer-chip.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(400);

  const resetPage = (tpl = 'v4') => page.evaluate(async (tpl) => {
    state.pages.forEach(pg => { pg.pageLayers = []; pg.elements = undefined; pg.objects = []; pg.panels = []; });
    await KomaAPI.call('project', { action: 'clear' }).catch(() => {});
    await KomaAPI.call('applyTemplate', { templateId: tpl });
  }, tpl);
  // 画像2枚のコマを作り、選択する。チップが出る状態
  const twoLayerPanel = () => page.evaluate(async () => {
    const mk = (col) => { const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, 8, 8); return c.toDataURL('image/png'); };
    const st = await KomaAPI.call('state', { detail: true });
    const pid = st.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, imageDataUrl: mk('#ff0000') });
    await KomaAPI.call('setPanel', { panelId: pid, layerAction: 'add', layer: { kind: 'image', src: mk('#00ff00') } });
    state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render();
    return { pid, layers: state.panels[0].layers.map(L => L.id) };
  });
  const chipState = () => page.evaluate(() => {
    const box = document.getElementById('layer-chips');
    const sw = document.querySelector('.stagewrap').getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const first = box.querySelector('.lchip');
    return { hidden: box.hidden, n: box.querySelectorAll('.lchip').length,
      height: first ? getComputedStyle(first).height : null,
      within: br.left >= sw.left - 1 && br.right <= sw.right + 1 && br.top >= sw.top - 1 && br.bottom <= sw.bottom + 1,
      w: br.width, h: br.height };
  });

  console.log('--- A. チップの有無と寸法・位置 ---');
  {
    await resetPage('v4');
    await page.evaluate(() => { state.sel = null; syncInspector(); render(); });
    check((await chipState()).hidden, '選択が無ければチップは出ない');

    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
    check((await chipState()).hidden, '層が無いコマではチップは出ない');

    const { layers } = await twoLayerPanel();
    const s = await chipState();
    check(!s.hidden && s.n === layers.length, '層があるコマでは層の数だけチップが出る', JSON.stringify({ n: s.n, layers: layers.length }));
    check(s.height === '26px', 'チップの高さは26px（§3-1）', String(s.height));
    check(s.within && s.w > 0, 'チップは紙面の脇（ステージ内）に収まる', JSON.stringify({ within: s.within, w: s.w, h: s.h }));
  }

  console.log('--- B. チップの操作は既存の操作層（setPanel layerAction）を通る ---');
  {
    const r = await page.evaluate(async () => {
      const box = document.getElementById('layer-chips');
      const lid = state.panels[0].layers[0].id;
      const log = []; const orig = KomaAPI.call;
      KomaAPI.call = (v, a, o) => { log.push({ v, a }); return orig(v, a, o); };
      const chip = box.querySelector(`.lchip[data-layer="${lid}"]`);
      // 表示切替
      chip.querySelector('.lc-vis').click();
      await new Promise(r => setTimeout(r, 120));
      const visAfter = state.panels[0].layers.find(L => L.id === lid).visible;
      const undoLen = undoStack.length;
      await KomaAPI.call('undo');
      const visBack = state.panels[0].layers.find(L => L.id === lid).visible;
      // 並べ替え（下の層を手前へ）
      const before = state.panels[0].layers.map(L => L.id);
      box.querySelector(`.lchip[data-layer="${lid}"] .lc-up`).click();
      await new Promise(r => setTimeout(r, 120));
      const after = state.panels[0].layers.map(L => L.id);
      await KomaAPI.call('undo');
      const back = state.panels[0].layers.map(L => L.id);
      // 選択
      box.querySelector(`.lchip[data-layer="${lid}"] .lc-pick`).click();
      await new Promise(r => setTimeout(r, 60));
      const sel = state.selLayer;
      KomaAPI.call = orig;
      return { log, visAfter, visBack, undoLen, before, after, back, sel };
    });
    const setPanelCalls = r.log.filter(x => x.v === 'setPanel');
    check(setPanelCalls.some(x => x.a && x.a.layerAction === 'update' && x.a.layer && x.a.layer.visible === false),
      '表示切替は setPanel layerAction:"update" を通る', JSON.stringify(setPanelCalls.map(x => x.a && x.a.layerAction)));
    check(r.visAfter === false && r.visBack === true, '表示切替のあと undo で戻る（既存契約）', JSON.stringify({ visAfter: r.visAfter, visBack: r.visBack }));
    check(setPanelCalls.some(x => x.a && x.a.layerAction === 'move' && x.a.to === 1),
      '並べ替えは setPanel layerAction:"move" を通る', JSON.stringify(setPanelCalls.filter(x => x.a && x.a.layerAction === 'move').map(x => x.a)));
    check(r.after[0] === r.before[1] && r.after[1] === r.before[0], '手前へで層の順が入れ替わる', JSON.stringify({ b: r.before, a: r.after }));
    check(JSON.stringify(r.back) === JSON.stringify(r.before), '並べ替えのあと undo で戻る', JSON.stringify(r.back));
    check(r.sel === r.before[0], 'チップの押下でその層が選択される', String(r.sel));
  }

  console.log('--- C. 右のレイヤーパレットと共存する（§3-1「廃止しない」） ---');
  {
    await twoLayerPanel();
    const r = await page.evaluate(() => {
      const chips = !document.getElementById('layer-chips').hidden;
      const pal = document.getElementById('pal-layer');
      const palShown = getComputedStyle(pal).display !== 'none';
      const rows = document.querySelectorAll('#layers .lay').length;
      return { chips, palShown, rows };
    });
    check(r.chips && r.palShown && r.rows >= 2, 'チップと右のレイヤーパレットが同時に出る', JSON.stringify(r));
  }

  console.log('--- D. 形の編集中は入れ替わる（§2-2） ---');
  {
    const r = await page.evaluate(async () => {
      Studio.enterFrameEdit(0);
      const disp = id => getComputedStyle(document.getElementById(id)).display;
      const during = { chips: document.getElementById('layer-chips').hidden === false,
        layer: disp('pal-layer'), adjust: disp('pal-adjust'), tone: disp('pal-tone'),
        how: disp('pal-how'), shape: disp('pal-shape'), fix: disp('pal-fix'), hist: disp('pal-hist') };
      Studio.confirmFrameEdit(true);
      const after = { chips: document.getElementById('layer-chips').hidden === false, layer: disp('pal-layer') };
      return { during, after };
    });
    check(!r.during.chips, '形の編集中はチップを出さない', JSON.stringify(r.during));
    check(r.during.layer === 'none' && r.during.adjust === 'none' && r.during.tone === 'none',
      '形の編集中は通常時の右パレットを隠す', JSON.stringify(r.during));
    check(r.during.how !== 'none' && r.during.shape !== 'none' && r.during.fix !== 'none' && r.during.hist !== 'none',
      '形の編集中は このコマの動かし方／コマの形／固定／形の履歴 を出す', JSON.stringify(r.during));
    check(r.after.layer !== 'none', '確定すると通常時の右パレットへ戻る', String(r.after.layer));
  }

  console.log('--- E. pages moveElement：要素順が変わり、コマ内 z は不変 ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const ids = P().elements.map(e => e.id);
      const target = ids[ids.length - 1];            // 最前面
      const layersBefore = state.panels.map(p => (p.layers || []).map(L => L.id));
      const res = await KomaAPI.call('pages', { action: 'moveElement', elementId: target, dir: -1 });
      const after = P().elements.map(e => e.id);
      const layersAfter = state.panels.map(p => (p.layers || []).map(L => L.id));
      return { ids, target, res, after, layersBefore, layersAfter };
    });
    check(r.res.ok !== false, 'moveElement は成功する', JSON.stringify(r.res && r.res.error));
    check(r.after[r.after.length - 2] === r.target && r.after.length === r.ids.length,
      '奥へで1つ後ろへ動く', JSON.stringify({ b: r.ids, a: r.after }));
    check(JSON.stringify(r.layersBefore) === JSON.stringify(r.layersAfter),
      'moveElement でコマ内の層順は変わらない（§3-3）', JSON.stringify(r.layersBefore));

    const m = await page.evaluate(async () => {
      const els = P().elements.map(e => e.id);
      const front = els[els.length - 1], back = els[0];
      const undoLen = undoStack.length;
      const bad1 = await KomaAPI.call('pages', { action: 'moveElement', elementId: front, dir: 1 });   // 最前面を手前へ
      const bad2 = await KomaAPI.call('pages', { action: 'moveElement', elementId: back, dir: -1 });   // 最背面を奥へ
      const bad3 = await KomaAPI.call('pages', { action: 'moveElement', elementId: front, dir: 0 });   // 不正な dir
      const bad4 = await KomaAPI.call('pages', { action: 'moveElement', elementId: 'no-such-el', dir: 1 });
      const after = P().elements.map(e => e.id);
      return { codes: [bad1.error && bad1.error.code, bad2.error && bad2.error.code, bad3.error && bad3.error.code, bad4.error && bad4.error.code],
        same: JSON.stringify(after) === JSON.stringify(els), undoGrew: undoStack.length !== undoLen };
    });
    check(m.codes[0] === 'ELEMENT_AT_FRONT' && m.codes[1] === 'ELEMENT_AT_BACK' && m.codes[2] === 'BAD_DIR' && m.codes[3] === 'ELEMENT_NOT_FOUND',
      '範囲外・不正は機械可読なコードで断る', JSON.stringify(m.codes));
    check(m.same && !m.undoGrew, 'M-18：失敗時は作品も undo も変えない', JSON.stringify(m));
  }

  console.log('--- F. GUI の [奥へ][手前へ] と Ctrl+[ / Ctrl+] も同じ action を通る ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const log = []; const orig = KomaAPI.call;
      KomaAPI.call = (v, a, o) => { log.push({ v, a }); return orig(v, a, o); };
      state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
      const pid = state.panels[0].id;
      const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true }));
      key(']'); await new Promise(r => setTimeout(r, 80));
      key('['); await new Promise(r => setTimeout(r, 80));
      KomaAPI.call = orig;
      return { log, pid };
    });
    const mv = r.log.filter(x => x.v === 'pages' && x.a && x.a.action === 'moveElement');
    check(mv.length === 2, 'Ctrl+] / Ctrl+[ は pages moveElement を通る', JSON.stringify(mv.map(x => x.a.dir)));
    check(mv.length === 2 && mv.every(x => x.a.elementId === r.pid), '選択中の要素の id が渡る', JSON.stringify(mv.map(x => x.a.elementId)));
    check(mv.length === 2 && mv[0].a.dir === 1 && mv[1].a.dir === -1, '] は手前(+1)、[ は奥(-1)', JSON.stringify(mv.map(x => x.a.dir)));
  }

  console.log('--- スクリーンショット（手動モード・昼夜） ---');
  {
    const EVID = process.env.KOMA_MANUAL_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-manual-mode');
    fs.mkdirSync(EVID, { recursive: true });
    await twoLayerPanel();
    await page.evaluate(() => { if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'manual-mode-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVID, 'manual-mode-dark.png') });
    console.log('saved:', path.join(EVID, 'manual-mode-light.png'), path.join(EVID, 'manual-mode-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
