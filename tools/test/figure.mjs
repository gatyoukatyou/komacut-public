/**
 * 人形（#76）の受け入れ試験。KomaAPI の figure 命令・保存・仕様の往復・書き出し・MCP・画面の操作。
 *
 *   1. describe：figure があり、delete だけ破壊的。ポーズの一覧が引数説明に出る
 *   2. add：x・y を省くと足元をコマの下端へ。不正な値は断り、作品と Undo を変えない
 *   3. set：棚のポーズ・大きさ・向きを変えても足元が動かない。同じ値なら何もしない（Undo も積まない）。関節を渡すと custom
 *   4. delete・Undo：各操作が Undo 1段で戻る
 *   5. 往復：state detail・仕様（state format:spec → applySpec）・保存と読み込みで値が変わらない。壊れた保存データは読まない
 *   6. setPanel：layers の置き換えと layerAction（add/update）でも人形を扱える（人形の範囲で検査する）
 *   7. 書き出し：人形は描かれる。非表示なら描かれない。選択中の印は写らない。clip:false はコマの外にも描く
 *   8. MCP：実際のサーバーで figure を呼べる。仕様の往復で関節の角度が消えない（z.object が落とさない）
 *   9. 画面：置く・棚・関節のドラッグ・体ごとの移動・スライダーが、それぞれ Undo 1段。右クリックのメニュー
 *  10. 文言：人形のパレットの文言とポーズ名が8言語の辞書にそろっている
 *
 * 使い方: node tools/test/figure.mjs（要 Chromium）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StudioDriver } from '../src/driver.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const figs = st => st.panels.flatMap(p => (p.layers || []).filter(L => L.kind === 'figure').map(L => ({ ...L, panelId:p.id })));

delete process.env.KOMA_SERVER;
let d = null, browser = null;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-figure-'));
try {
  d = await new StudioDriver({ session:false, actor:'test:figure' }).open();
  const page = d.page;
  const undoN = () => page.evaluate(() => undoStack.length);
  const spec = () => d.call('state', { format:'spec' });
  const bottom = (lid) => page.evaluate(id => {
    for (let i = 0; i < state.panels.length; i++){ const L = state.panels[i].layers.find(x => x.id === id);
      if (L){ const b = figureBounds(L, bbox(panelShape(i))); return { y:+(b.y + b.h).toFixed(2), cx:+(b.x + b.w / 2).toFixed(2) }; } }
    return null; }, lid);

  console.log('\n--- 1. describe ---');
  const desc = (await d.call('describe', {})).commands.find(c => c.name === 'figure');
  check(!!desc && desc.destructive === true && same(desc.destructiveIf, [{ action:['delete'] }]), 'figure があり、delete だけ破壊的', JSON.stringify(desc && desc.destructiveIf));
  check(desc && /'walk'/.test(desc.args.pose) && /'slash'/.test(desc.args.pose), '引数説明に棚のポーズが出る', desc && desc.args.pose);

  console.log('\n--- 2. add ---');
  await d.call('applyTemplate', { templateId:'v4ochi' });
  const u0 = await undoN(), s0 = await spec();
  for (const [args, code] of [[{ action:'add', panelId:'nope' }, 'PANEL_NOT_FOUND'], [{ action:'add', panelId:'p4', pose:'fly' }, 'BAD_FIGURE'],
                              [{ action:'add', panelId:'p4', joints:{ tail:[0, 0] } }, 'BAD_FIGURE'], [{ action:'grow', panelId:'p4' }, 'BAD_ACTION'],
                              [{ panelId:'p4' }, 'BAD_ACTION'], [{ action:'set', layerId:'nope' }, 'LAYER_NOT_FOUND'], [{ action:'set' }, 'MISSING_ARG']]){
    const r = await d.call('figure', args);
    check(r.ok === false && r.error.code === code, `${JSON.stringify(args)} は ${code}`, JSON.stringify(r));
  }
  check(same(await spec(), s0) && await undoN() === u0, '断ったとき作品も Undo も変わらない');
  const a1 = await d.call('figure', { action:'add', panelId:'p4', pose:'walk' });
  check(a1.ok && typeof a1.layerId === 'string' && await undoN() === u0 + 1, 'add は Undo 1段', JSON.stringify(a1));
  const bx = await page.evaluate(() => { const b = bbox(panelShape(3)); return { y:b.y + b.h * .96, cx:b.x + b.w / 2 }; });
  const b1 = await bottom(a1.layerId);
  check(Math.abs(b1.y - bx.y) < 1 && Math.abs(b1.cx - bx.cx) < 1, 'x・y を省くと足元をコマの下端（4%上）・左右の中央に置く', JSON.stringify({ b1, bx }));

  console.log('\n--- 3. set ---');
  for (const change of [{ pose:'run' }, { scale:150 }, { facing:'left' }, { body:'female' }]){
    const before = await bottom(a1.layerId), u = await undoN();
    const r = await d.call('figure', { action:'set', layerId:a1.layerId, ...change });
    const after = await bottom(a1.layerId);
    check(r.ok && Math.abs(before.y - after.y) < 1.5 && Math.abs(before.cx - after.cx) < 1.5 && await undoN() === u + 1,
          `${Object.keys(change)[0]} を変えても足元が動かず、Undo 1段`, JSON.stringify({ r, before, after }));
  }
  { const u = await undoN(), r = await d.call('figure', { action:'set', layerId:a1.layerId, scale:150 });
    check(r.ok && r.unchanged === true && await undoN() === u, '同じ値の set は unchanged で、Undo を積まない', JSON.stringify(r)); }
  { const r = await d.call('figure', { action:'set', layerId:a1.layerId, joints:{ armNear:[95, 5] } });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.pose === 'custom' && same(L.joints.armNear, [95, 5]), '関節を渡すと、その関節だけ変わり custom になる', JSON.stringify(L && L.joints)); }
  { const r = await d.call('figure', { action:'set', layerId:a1.layerId, x:12, y:34, scale:80 });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.x === 12 && L.y === 34, 'x・y を渡したら足元の保持より優先する', JSON.stringify(L)); }

  console.log('\n--- 4. delete・Undo ---');
  const a2 = await d.call('figure', { action:'add', panelId:'p1', pose:'slash', facing:'left', props:['sword', 'bag'], marks:['anger'] });
  const withTwo = await spec(), u4 = await undoN();
  const del = await d.call('figure', { action:'delete', layerId:a2.layerId });
  check(del.ok && figs(await d.call('state', { detail:true })).length === 1 && await undoN() === u4 + 1, 'delete は Undo 1段で消える', JSON.stringify(del));
  await d.call('undo', {});
  check(same(await spec(), withTwo), 'Undo で消す前にそっくり戻る');

  console.log('\n--- 5. 往復 ---');
  const st1 = figs(await d.call('state', { detail:true }));
  { const sp = await spec(); const r = await d.call('applySpec', sp.spec || sp);
    check(r.ok && same(figs(await d.call('state', { detail:true })), st1), '仕様（state format:spec → applySpec）で人形の値が変わらない', JSON.stringify(r)); }
  { const saved = (await d.call('project', { action:'save' })).data;
    await d.call('applyTemplate', { templateId:'v4' });
    const r = await d.call('project', { action:'load', data:saved });
    check(r.ok && same(figs(await d.call('state', { detail:true })), st1), '保存→読み込みで人形の値が変わらない', JSON.stringify(r));
    const broken = JSON.parse(saved);
    const bl = (broken.pages ? broken.pages[0].panels : broken.panels).flatMap(p => p.layers || []).find(L => L.kind === 'figure');
    bl.joints = { armFar:'up' };
    const before = await spec();
    const r2 = await d.call('project', { action:'load', data:JSON.stringify(broken) });
    check(r2.ok === false && same(await spec(), before), '人形の値が壊れた保存データは読まず、作品は変わらない', JSON.stringify(r2)); }

  console.log('\n--- 6. setPanel ---');
  { const detail = await d.call('state', { detail:true }), p4 = detail.panels.find(p => p.id === 'p4');
    const layers = p4.layers.map(L => L.kind === 'figure' ? { ...L, joints:{ ...L.joints, torso:15 } } : L);
    const r = await d.call('setPanel', { panelId:'p4', layers });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L && L.joints.torso === 15, 'layers の置き換えで人形を扱える（関節が保たれる）', JSON.stringify(r)); }
  { const r = await d.call('setPanel', { panelId:'p4', layerAction:'update', layerId:a1.layerId, layer:{ scale:5000 } });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.scale === 400, 'layerAction update は人形の範囲で丸める（画像の範囲ではない）', JSON.stringify(L && L.scale)); }
  { const before = await spec(), u = await undoN();
    const r = await d.call('setPanel', { panelId:'p4', layerAction:'update', layerId:a1.layerId, layer:{ rot:10 } });
    check(r.ok === false && r.error.code === 'BAD_FIGURE' && same(await spec(), before) && await undoN() === u, '人形に画像の項目（rot）を渡すと断る', JSON.stringify(r)); }
  { const r = await d.call('setPanel', { panelId:'p2', layerAction:'add', layer:{ kind:'figure', pose:'sit', body:'female' } });
    check(r.ok && figs(await d.call('state', { detail:true })).some(L => L.panelId === 'p2' && L.pose === 'sit'), 'layerAction add で人形を足せる', JSON.stringify(r)); }
  { const sp = await spec(), bad = structuredClone(sp.spec || sp);
    bad.pages[0].panels[3].layers.find(L => L.kind === 'figure').marks = ['star'];
    const before = await spec(), r = await d.call('applySpec', bad);
    check(r.ok === false && r.error.code === 'BAD_FIGURE' && same(await spec(), before), '仕様の人形が不正なら applySpec 全体を断る', JSON.stringify(r)); }

  console.log('\n--- 7. 書き出し ---');
  const png = async () => {
    const r = await d.call('export', { what:'png', inline:true });
    if (!r.ok || typeof r.dataUrl !== 'string' || !r.dataUrl.startsWith('data:image/png')) throw new Error('書き出しに失敗: ' + JSON.stringify(r).slice(0, 200));
    return r.dataUrl;
  };
  { await d.call('applyTemplate', { templateId:'v4ochi' });
    const empty = await png();
    const f = await d.call('figure', { action:'add', panelId:'p4', pose:'stand' });
    const shown = await png();
    check(shown !== empty, '人形は書き出しに描かれる');
    await page.evaluate(id => { state.sel = { kind:'panel', i:3 }; state.selLayer = id; render(); }, f.layerId);
    check(await png() === shown, '選択中の印（関節の点・外接矩形）は書き出しに写らない');
    await d.call('figure', { action:'set', layerId:f.layerId, visible:false });
    check(await png() === empty, '非表示の人形は描かれない（何も置かないのと同じ）');
    await d.call('figure', { action:'set', layerId:f.layerId, visible:true, x:700, scale:180 });   // コマの右外へはみ出す
    const clipped = await png();
    await d.call('figure', { action:'set', layerId:f.layerId, clip:false });
    check(await png() !== clipped, 'clip:false はコマの外にも描く'); }

  console.log('\n--- 8. MCP ---');
  { const env = { ...process.env, KOMA_SESSION:path.join(TMP, 'mcp.json') };
    for (const k of Object.keys(env)) if (k.startsWith('KOMA_') && !['KOMA_SESSION', 'KOMA_CHROMIUM'].includes(k)) delete env[k];
    const client = new Client({ name:'koma-figure', version:'1.0' });
    await client.connect(new StdioClientTransport({ command:process.execPath, args:[path.join(ROOT, 'tools/src/mcp.mjs')], env }));
    const call = async (name, args = {}) => JSON.parse((await client.callTool({ name, arguments:args })).content.find(x => x.type === 'text').text);
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'figure');
      check(tool && tool.inputSchema.properties.pose.enum.includes('walk') && tool.inputSchema.properties.joints, 'MCP に figure が登録され、ポーズの一覧と関節がある');
      await call('applyTemplate', { templateId:'v4' });
      const r = await call('figure', { action:'add', panelId:'p2', pose:'aim', joints:{ neck:12 } });
      check(r.ok === true, 'MCP で figure add を呼べる', JSON.stringify(r));
      const before = figs(await call('state', { detail:true }));
      const sp = await call('state', { format:'spec' });
      const r2 = await call('applySpec', sp.spec || sp);
      check(r2.ok === true && same(figs(await call('state', { detail:true })), before) && before[0].joints.neck === 12,
            'MCP の仕様の往復で関節の角度が消えない', JSON.stringify({ r2, before:before[0] && before[0].joints }));
    } finally { await client.close(); } }

  console.log('\n--- 9. 画面の操作 ---');
  browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
  const gp = await browser.newPage({ viewport:{ width:1440, height:960 }, locale:'ja-JP' });
  const errs = []; collectPageErrors(gp, errs);
  await gp.goto(url.pathToFileURL(STUDIO).href);
  await gp.waitForFunction(() => window.KOMA_READY);
  await gp.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId:'v4ochi' }); state.sel = null; syncInspector(); render(); openPalette('pal-figure'); });
  const shown = id => gp.evaluate(id => { const e = document.getElementById(id); return !!e && !e.hidden && e.getClientRects().length > 0; }, id);
  check(await shown('fig-none') && !(await shown('fig-add-box')), 'コマを選ぶ前は「コマを選ぶと…」だけ出る');
  await gp.evaluate(() => { state.sel = { kind:'panel', i:3 }; syncInspector(); render(); openPalette('pal-figure'); });
  const gu = () => gp.evaluate(() => undoStack.length);
  const sel = () => gp.evaluate(() => { const f = selectedFigure(); return f ? structuredClone(f.L) : null; });
  let u = await gu();
  await gp.click('#fig-add');
  check((await sel())?.kind === 'figure' && await gu() === u + 1 && await shown('fig-edit'), '「人形を置く」で置いて選び、Undo 1段。編集欄が出る');
  await gp.click('[data-fig-group="fight"]');   // 「殴る」は戦うの棚
  u = await gu(); await gp.click('#fig-shelf [data-pose="punch"]');
  check((await sel()).pose === 'punch' && await gu() === u + 1, '棚でポーズが変わり、Undo 1段');
  const scr = key => gp.evaluate(k => { const f = selectedFigure(), H = figureHandles(f.L, figureBoxOf(f.pi)); return pageToScreen(H[k][0], H[k][1]); }, key);
  const dragBy = async (from, dx, dy) => { await gp.mouse.move(from[0], from[1]); await gp.mouse.down(); await gp.mouse.move(from[0] + dx, from[1] + dy, { steps:6 }); await gp.mouse.up(); };
  u = await gu(); const j0 = (await sel()).joints;
  await dragBy(await scr('handNear'), 30, -40);
  const L1 = await sel();
  check(L1.pose === 'custom' && !same(L1.joints.armNear, j0.armNear) && same(L1.joints.legFar, j0.legFar) && await gu() === u + 1, '関節の点のドラッグで、その関節だけ曲がり Undo 1段', JSON.stringify(L1.joints));
  u = await gu(); const x0 = L1.x;
  await dragBy(await scr('chest'), 0, 0);   // 動かさなければ Undo を積まない
  check(await gu() === u, '点を押して離しただけでは Undo を積まない');
  const hipS = await scr('hip');
  await dragBy([hipS[0] + 0, hipS[1] + 0], -60, 0);
  check((await sel()).x < x0 && await gu() === u + 1, '紫の四角で体ごと動き、Undo 1段');
  u = await gu();
  await gp.locator('#fig-roll').scrollIntoViewIfNeeded();   // パレットの中で画面の外にあることがある
  const rollBox = await gp.locator('#fig-roll').boundingBox();
  await gp.mouse.move(rollBox.x + rollBox.width / 2, rollBox.y + rollBox.height / 2); await gp.mouse.down();
  await gp.mouse.move(rollBox.x + rollBox.width * .7, rollBox.y + rollBox.height / 2, { steps:8 }); await gp.mouse.up();
  check((await sel()).roll !== 0 && await gu() === u + 1, 'スライダーの1回のドラッグは Undo 1段', JSON.stringify({ roll:(await sel()).roll, u, now:await gu() }));
  const chest = await scr('chest');
  await gp.mouse.click(chest[0], chest[1], { button:'right' });
  const menu = await gp.evaluate(() => [...document.querySelectorAll('#ctx-menu button')].map(b => b.dataset.act));
  check(['delete', 'front', 'back', 'vis'].every(a => menu.includes(a)), '人形の上の右クリックで人形のメニューが出る', menu.join(','));
  await gp.keyboard.press('Escape'); await gp.evaluate(() => closeCtxMenu());
  check(!errs.length, '画面で例外が出ない', errs.join(' | '));

  console.log('\n--- 10. 文言 ---');
  const missing = await gp.evaluate(() => {
    const jaTexts = new Set();
    // data-i18n-built の要素は、JS が数などを入れて組み立てる文言（見出しは下で元の文言を足す）
    const walk = n => { if (n.nodeType === 3){ const t = n.textContent.trim(); if (/[぀-ヿ一-鿿]/.test(t)) jaTexts.add(t); } else if (!(n.nodeType === 1 && n.hasAttribute('data-i18n-built'))) n.childNodes.forEach(walk); };
    I18N.lang === 'ja' && walk(document.getElementById('pal-figure'));
    FIG_POSES.forEach(p => jaTexts.add(p.name)); ['人形', '自由なポーズ', '🧍 人形を置く', '＋ もう1体置く'].forEach(k => jaTexts.add(k));
    // コマ撮り（#76 第3段階）の組み立てる文言
    ['記録 {n}枚', '（あと1枚で動きます）', '■ 止める', '▶ 動かしてみる', '記録は{n}枚までです'].forEach(k => jaTexts.add(k));
    const out = [];
    for (const lang of ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt']) for (const k of jaTexts) if (!(k in I18N[lang])) out.push(`${lang}:${k}`);
    return { out, n:jaTexts.size };
  });
  check(missing.n > 40 && !missing.out.length, `人形の文言（${missing.n}件）が7言語の辞書にそろう`, missing.out.slice(0, 12).join(' '));
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
} finally {
  if (d) await d.close();
  if (browser) await browser.close();
  fs.rmSync(TMP, { recursive:true, force:true });
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
