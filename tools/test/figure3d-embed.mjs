/** 本番人形の埋め込みと、髪・関節の線の設定。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 400)}`); if (!ok) failures++; };
// Node（埋め込み前）は仮人形。読めない埋め込みは入れない
check(C.fig3dFigure('watari').body === 'watari', '埋め込み前は仮人形を使う');
const bad = C.fig3dAdoptModels({ watari:'not-base64' });
check(bad.failed.length === 1 && C.fig3dFigure('watari').body === 'watari', '読めない埋め込みは仮人形のまま');
const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
try {
  const page = await (await browser.newContext({ viewport:{ width:1440, height:960 }, locale:'ja-JP' })).newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.waitForFunction(() => window.KOMA_READY);
  const a = await page.evaluate(() => ({
    loaded:FIG3D_MODEL_ADOPT.loaded.slice().sort(), failed:FIG3D_MODEL_ADOPT.failed.length,
    watari:fig3dFigure('watari').body, doraHair:fig3dFigure('dora').hairs.length,
    fallback:fig3dMannequin('watari').parts.length, fallbackTris:fig3dMannequin('watari').tris,
  }));
  check(a.loaded.join() === 'dora,watari' && !a.failed, '起動時に本番の Watari・Dora を読む', JSON.stringify(a));
  check(a.watari === 'model' && a.doraHair === 1 && a.fallback === 17, '本番を使い、仮人形も残る', JSON.stringify(a));
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'v4ochi' });
    state.sel = { kind:'panel', i:3 }; syncInspector(); render();
    const add = await KomaAPI.call('figure', { action:'add', panelId:'p4', preset:'stand', model:'dora' });
    const find = () => state.panels[3].layers.find(x => x.id === add.layerId);
    const before = { hair:find().hair, jointLines:find().jointLines };
    await KomaAPI.call('figure', { action:'set', layerId:add.layerId, hair:false, jointLines:false });
    const off = { hair:find().hair, jointLines:find().jointLines };
    const undo = await KomaAPI.call('undo'); const back = { hair:find().hair, jointLines:find().jointLines };
    const redo = await KomaAPI.call('undo', { redo:true }); const again = { hair:find().hair, jointLines:find().jointLines };
    const fields = figureFields(find());
    const norm = normalizeFigure(fields);
    // Watari は髪の切替を出さない
    state.sel = { kind:'panel', i:3 }; state.selLayer = add.layerId; syncInspector(); syncFigurePalette();
    const doraHidden = document.getElementById('fig-hair').hidden;
    await KomaAPI.call('figure', { action:'set', layerId:add.layerId, model:'watari' });
    state.sel = { kind:'panel', i:3 }; state.selLayer = add.layerId; syncInspector(); syncFigurePalette();
    const watariHidden = document.getElementById('fig-hair').hidden;
    return { add, before, off, undo, back, redo, again, fields:{ hair:fields.hair, jointLines:fields.jointLines }, norm:{ ok:norm.ok, hair:norm.layer && norm.layer.hair, jointLines:norm.layer && norm.layer.jointLines }, doraHidden, watariHidden };
  });
  check(r.before.hair === true && r.before.jointLines === true && r.off.hair === false && r.off.jointLines === false, '新しい人形は髪・関節の線が既定 ON、set で OFF', JSON.stringify(r));
  check(r.undo.ok && r.back.hair === true && r.back.jointLines === true && r.redo.ok && r.again.hair === false && r.again.jointLines === false, 'undo/redo で設定が戻る', JSON.stringify(r));
  check(r.fields.hair === false && r.fields.jointLines === false && r.norm.ok && r.norm.hair === false && r.norm.jointLines === false, '保存の形（figureFields）と normalizeFigure が設定を保つ', JSON.stringify(r));
  check(r.doraHidden === false && r.watariHidden === true, '髪の切替は髪を持つ人形だけに出す', JSON.stringify(r));
  const clicks = await page.evaluate(async () => {
    const p = state.panels[3], L = p.layers.find(x => x.kind === 'figure'); L.model = 'dora';
    state.sel = { kind:'panel', i:3 }; state.selLayer = L.id; syncInspector(); syncFigurePalette();
    document.getElementById('fig-hair').click(); await new Promise(r => setTimeout(r, 60));
    const a = L.hair, hairHidden = document.getElementById('fig-hair').hidden;
    document.getElementById('fig-joint-lines').click(); await new Promise(r => setTimeout(r, 60));
    const b = L.jointLines;
    return { a, b, hairHidden };
  });
  check(clicks.a === true && clicks.b === true && clicks.hairHidden === false, '人形の設定の切替が層に効く', JSON.stringify(clicks));
  check(!errs.length, '画面の例外・アプリの警告0', errs.join(' | '));
} finally { await browser.close(); }
process.exitCode = failures ? 1 : 0;
