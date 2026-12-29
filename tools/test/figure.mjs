/**
 * 人形（#76・3Dデッサン人形）の受け入れ試験。KomaAPI の figure 命令・保存・古い作品の置き換え・仕様の往復・書き出し・MCP・画面の操作。
 *
 *   1. describe：figure があり、delete だけ破壊的。棚のポーズ・Pose JSON・人形・表示が引数説明に出る
 *   2. add：x・y を省くと床をコマの下端へ。不正な値は断り、2Dの書き方は FIGURE_2D（3Dの書き方の案内つき）。作品と Undo を変えない
 *   3. set：棚のポーズ・大きさ・向き・人形・カメラを変えても床が動かない。同じ値なら何もしない。骨を渡すと custom・直した点は warnings
 *   4. delete・Undo：各操作が Undo 1段で戻る
 *   5. 往復：state detail・仕様・保存と読み込み（版6）で値が変わらない。壊れた保存データは読まない
 *   6. 古い作品（版5まで）の2Dの人形：作業ファイル・起動時の自動保存のどちらでも3Dの人形に置き換えて開き、
 *      数と warnings（FIGURE_2D_REPLACED）を返し、画面で知らせる。引き継ぐものは引き継ぐ。
 *      棚のポーズは同じ id、手で動かしたポーズは立ち。足元は2Dの足の裏の高さにそろう（画素で測る）
 *   7. setPanel・applySpec：layers でも人形を扱える（人形の範囲で検査。2Dの書き方は FIGURE_2D）
 *   8. 書き出し：人形は描かれる。非表示なら描かれない。選択中の印は写らない。clip:false はコマの外にも描く。
 *      表示（線画・陰影・シルエット）で絵が変わる。陰影を描くまで WebGL を作らない
 *   9. MCP：実際のサーバーで figure を呼べる。仕様の往復で骨の回転が消えない。2Dの書き方は黙って捨てずに FIGURE_2D
 *  10. 画面：置く・棚・人形・表示・アタリ・左右反転・持ち物の先のドラッグ・体ごとの移動・スライダーが、それぞれ Undo 1段。右クリックのメニュー
 *  11. 文言：人形のパレットの文言とポーズ名が7言語の辞書にそろっている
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
import * as C from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';
import { HOSTED_URL, routeHosted } from './lib/hosted.mjs';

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
// 回転は保存のとき長さ1にそろえる（normalizePose）ので、近いかで比べる
const nearQ = (a, b) => Array.isArray(a) && a.length === 4 && a.every((v, i) => Math.abs(v - b[i]) < 1e-3);
// 2Dの人形（作業ファイルの版5まで）の層
const OLD = { kind:'figure', pose:'run', body:'female', facing:'left', joints:{ torso:-20, neck:-6, armFar:[62, 78], armNear:[-48, 82], legFar:[-30, -62], legNear:[52, -44], foot:[20, 96] },
  turn:.85, bodyYaw:40, faceYaw:.8, facePitch:.1, roll:10, marks:['sweat'], props:['sword', 'book'], propHands:{ sword:'far' }, missing:['legFar'], chair:true,
  swordAngle:-30, gunAngle:0, flowerAngle:0, bookAngle:12, shieldAngle:0, scale:110, x:-20, y:16, opacity:80, visible:true, clip:false,
  motion:{ keys:[{ pose:'stand' }, { pose:'walk' }], smooth:true, step:500 } };

delete process.env.KOMA_SERVER;
let d = null, browser = null;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-figure-'));
try {
  d = await new StudioDriver({ session:false, actor:'test:figure' }).open();
  const page = d.page;
  const undoN = () => page.evaluate(() => undoStack.length);
  const spec = () => d.call('state', { format:'spec' });
  // 床（腰の真下の y=0 の点）と腰のページの位置
  const floor = lid => page.evaluate(id => {
    for (let i = 0; i < state.panels.length; i++){ const L = state.panels[i].layers.find(x => x.id === id);
      if (L){ const V = figurePlacement(L, bbox(panelShape(i))), f = poseProjector(L.pose.camera)([0, 0, 0]); return { y:+(V.oy + f.y * V.k).toFixed(2), x:+V.ax.toFixed(2) }; } }
    return null; }, lid);

  console.log('\n--- 1. describe ---');
  const desc = (await d.call('describe', {})).commands.find(c => c.name === 'figure');
  check(!!desc && desc.destructive === true && same(desc.destructiveIf, [{ action:['delete'] }]), 'figure があり、delete だけ破壊的', JSON.stringify(desc && desc.destructiveIf));
  check(desc && /'walk'/.test(desc.args.preset) && /'slash'/.test(desc.args.preset) && /bones/.test(desc.args.pose) && /leftUpperArm/.test(desc.args.pose)
    && /watari/.test(desc.args.model) && /silhouette/.test(desc.args.mode) && !!desc.args.mirrorPose && /leftHand/.test(desc.args.ik) && /FIGURE_2D/.test(desc.doc), '引数説明に棚のポーズ・Pose JSON の骨・人形・表示、説明に2Dの書き方のエラー', JSON.stringify(desc && desc.args).slice(0, 300));

  console.log('\n--- 2. add ---');
  await d.call('applyTemplate', { templateId:'v4ochi' });
  const u0 = await undoN(), s0 = await spec();
  for (const [args, code] of [[{ action:'add', panelId:'nope' }, 'PANEL_NOT_FOUND'], [{ action:'add', panelId:'p4', preset:'fly' }, 'BAD_FIGURE'],
                              [{ action:'add', panelId:'p4', joints:{ armNear:[90, 0] } }, 'FIGURE_2D'], [{ action:'add', panelId:'p4', pose:'walk' }, 'FIGURE_2D'],
                              [{ action:'add', panelId:'p4', body:'female' }, 'FIGURE_2D'], [{ action:'grow', panelId:'p4' }, 'BAD_ACTION'],
                              [{ panelId:'p4' }, 'BAD_ACTION'], [{ action:'set', layerId:'nope' }, 'LAYER_NOT_FOUND'], [{ action:'set' }, 'MISSING_ARG']]){
    const r = await d.call('figure', args);
    check(r.ok === false && r.error.code === code, `${JSON.stringify(args)} は ${code}`, JSON.stringify(r));
  }
  { const r = await d.call('figure', { action:'add', panelId:'p4', bodyYaw:90 });
    check(/pose\.camera\.yaw/.test(r.error.hint) && /preset:'walk'/.test(r.error.hint), '2Dの書き方の hint に3Dの書き方（例つき）', r.error.hint); }
  check(same(await spec(), s0) && await undoN() === u0, '断ったとき作品も Undo も変わらない');
  const a1 = await d.call('figure', { action:'add', panelId:'p4', preset:'walk' });
  check(a1.ok && typeof a1.layerId === 'string' && a1.preset === 'walk' && await undoN() === u0 + 1, 'add は Undo 1段', JSON.stringify(a1));
  const bx = await page.evaluate(() => { const b = bbox(panelShape(3)); return { y:b.y + b.h * .96, cx:b.x + b.w / 2 }; });
  check(Math.abs((await floor(a1.layerId)).y - bx.y) < 1, 'x・y を省くと床をコマの下端（4%上）に置く', JSON.stringify({ f:await floor(a1.layerId), bx }));

  console.log('\n--- 3. set ---');
  for (const change of [{ preset:'run' }, { scale:150 }, { facing:'left' }, { model:'dora' }, { pose:{ camera:{ yaw:60, pitch:20 } } }]){
    const before = await floor(a1.layerId), u = await undoN();
    const r = await d.call('figure', { action:'set', layerId:a1.layerId, ...change });
    const after = await floor(a1.layerId);
    check(r.ok && Math.abs(before.y - after.y) < 1.5 && Math.abs(before.x - after.x) < 1.5 && await undoN() === u + 1,
          `${Object.keys(change)[0]} を変えても床が動かず、Undo 1段`, JSON.stringify({ r, before, after }));
  }
  { const u = await undoN(), r = await d.call('figure', { action:'set', layerId:a1.layerId, scale:150 });
    check(r.ok && r.unchanged === true && await undoN() === u, '同じ値の set は unchanged で、Undo を積まない', JSON.stringify(r)); }
  { const r = await d.call('figure', { action:'set', layerId:a1.layerId, pose:{ bones:{ head:[0, .2588, 0, .9659], tail:[0, 0, 0, 1] } } });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.preset === 'custom' && nearQ(L.pose.bones.head, [0, .2588, 0, .9659]) && !!L.pose.bones.leftUpperLeg && r.warnings.some(w => w.code === 'POSE_UNKNOWN_BONE' && w.path === 'pose.bones.tail'),
          '骨を渡すとその骨だけ変わり custom。直した点は warnings', JSON.stringify({ r, bones:L && Object.keys(L.pose.bones) })); }
  { const before = await spec(), u = await undoN(), r = await d.call('figure', { action:'set', layerId:a1.layerId, joints:{ neck:10 } });
    check(r.ok === false && r.error.code === 'FIGURE_2D' && same(await spec(), before) && await undoN() === u, 'set に2Dの書き方を渡すと FIGURE_2D で、何も変えない', JSON.stringify(r)); }
  { const r = await d.call('figure', { action:'set', layerId:a1.layerId, x:12, y:34, scale:80, build:.5, mode:'silhouette', face:false });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.x === 12 && L.y === 34 && L.build === .5 && L.mode === 'silhouette' && L.face === false, 'x・y を渡したら床の保持より優先する。体型・表示・アタリも変えられる', JSON.stringify(L)); }

  console.log('\n--- 4. delete・Undo ---');
  const a2 = await d.call('figure', { action:'add', panelId:'p1', preset:'slash', facing:'left', props:['sword', 'bag'], marks:['anger'], propHands:{ sword:'both' } });
  const withTwo = await spec(), u4 = await undoN();
  const del = await d.call('figure', { action:'delete', layerId:a2.layerId });
  check(del.ok && figs(await d.call('state', { detail:true })).length === 1 && await undoN() === u4 + 1, 'delete は Undo 1段で消える', JSON.stringify(del));
  await d.call('undo', {});
  check(same(await spec(), withTwo), 'Undo で消す前にそっくり戻る');

  console.log('\n--- 5. 往復 ---');
  const st1 = figs(await d.call('state', { detail:true }));
  { const sp = await spec(); const r = await d.call('applySpec', sp.spec || sp);
    check(r.ok && same(figs(await d.call('state', { detail:true })), st1), '仕様（state format:spec → applySpec）で人形の値が変わらない', JSON.stringify(r)); }
  const saved = (await d.call('project', { action:'save' })).data;
  { await d.call('applyTemplate', { templateId:'v4' });
    const r = await d.call('project', { action:'load', data:saved });
    check(r.ok && !r.figures3d && !r.warnings && JSON.parse(saved).v === 6 && same(figs(await d.call('state', { detail:true })), st1), '保存（版6）→読み込みで人形の値が変わらない', JSON.stringify(r));
    const broken = JSON.parse(saved);
    broken.pages[0].panels.flatMap(p => p.layers || []).find(L => L.kind === 'figure').joints = { armFar:'up' };
    const before = await spec();
    const r2 = await d.call('project', { action:'load', data:JSON.stringify(broken) });
    check(r2.ok === false && same(await spec(), before), '版6で人形の値が壊れた保存データは読まず、作品は変わらない', JSON.stringify(r2)); }

  console.log('\n--- 6. 古い作品の2Dの人形 ---');
  // 版5の作業ファイル：今の作品の人形を2Dの人形に入れ替えたもの
  const v5 = JSON.parse(saved);
  v5.v = 5;
  let n2d = 0;
  for (const p of v5.pages[0].panels) p.layers = (p.layers || []).map(L => L.kind === 'figure' ? (n2d++, { ...structuredClone(OLD), id:L.id }) : L);
  { const r = await d.call('project', { action:'load', data:JSON.stringify(v5) });
    const F = figs(await d.call('state', { detail:true }));
    check(r.ok && r.figures3d === n2d && n2d === 2 && r.figuresStand === 0 && r.figuresMotion === 2 && r.warnings.length === 1 && r.warnings[0].code === 'FIGURE_2D_REPLACED'
      && r.warnings[0].message === '2Dの人形 2 体を3Dの人形に置き換えました。コマ撮りの記録は外しました。', '版5の作業ファイルは開け、置き換えた数（棚のポーズ0・立ち0・コマ撮り2）と warnings を返す', JSON.stringify(r));
    const L = F[0];
    check(F.length === 2 && L.preset === 'run' && same(L.pose, C.figureFromPose('run').pose) && L.model === 'dora' && L.facing === 'left' && L.scale === 110 && L.x === -20 && L.opacity === 80 && L.clip === false && L.chair === true
      && same(L.marks, ['sweat']) && same(L.props, ['sword', 'book']) && same(L.missing, ['rightLeg']) && same(L.propAngles, { sword:{ v:-30 }, gun:{ v:0 }, flower:{ v:0 }, book:{ v:12 }, shield:{ v:0 } }) && same(L.propHands, { book:'right' }) && !L.motion && !L.joints && !L.bodyYaw,
      '引き継ぐ（位置・大きさ・左右・体型・漫符・持ち物・持つ手・外した部位・椅子）・引き継がない（2Dのポーズの値とコマ撮り）・棚のポーズは同じ id（run）', JSON.stringify(L).slice(0, 400));
    // 足元：置き換えた3Dの人形の外側の線の下端が、2Dの足の裏の高さ（走る・女 .426）に来る
    const foot = await page.evaluate(({ id, old }) => {
      const pi = state.panels.findIndex(p => (p.layers || []).some(L => L.id === id)), L = state.panels[pi].layers.find(L => L.id === id), box = figureBoxOf(pi);
      const b = figureBounds(L, box), V = figurePlacement(L, box);
      return { x:L.x, y:L.y, bottom:b.y + b.h + 1.3 * V.lw, box, sole:figure2dSole(old) };
    }, { id:L.id, old:OLD });
    const target = foot.box.y + foot.box.h / 2 + OLD.y + foot.sole * .8 * foot.box.h * OLD.scale / 100;
    check(Math.abs(foot.bottom - target) < 1.5 && foot.x === -20 && foot.y !== OLD.y, '置き換えた人形の足元を2Dの足の裏の高さにそろえる（x はそのまま・y だけ動く）', JSON.stringify({ foot, target }));
    check(Math.abs(foot.sole - .426) < 1e-9, '走る（女）の2Dの足の裏は .426（腰から下へ、立ち姿の高さの割合）', foot.sole);
    const resaved = JSON.parse((await d.call('project', { action:'save' })).data);
    check(resaved.v === 6 && !JSON.stringify(resaved).includes('"joints"'), '保存し直すと版6（2Dの項目は残らない）'); }
  { const vb = structuredClone(v5); vb.pages[0].panels[0].layers.find(L => L.kind === 'figure').joints = 'broken';
    const r = await d.call('project', { action:'load', data:JSON.stringify(vb) });
    check(r.ok && r.figures3d === 2, '2Dの値が壊れていても、置き換えて開く（開けなくならない）', JSON.stringify(r)); }
  // 手で動かしたポーズは立ちポーズに戻し、その数だけ「うち M 体は…」を足す（コマ撮りが無ければ3文目は出さない）
  { const vc = structuredClone(v5);
    for (const p of vc.pages[0].panels) for (const L of (p.layers || [])) if (L.kind === 'figure'){ L.pose = 'custom'; delete L.motion; }
    const r = await d.call('project', { action:'load', data:JSON.stringify(vc) });
    const F = figs(await d.call('state', { detail:true }));
    check(r.ok && F.length === 2 && F.every(L => L.preset === 'stand' && same(L.pose, C.figureFromPose('stand').pose)) && r.figuresStand === 2 && r.figuresMotion === 0
      && r.warnings[0].message === '2Dの人形 2 体を3Dの人形に置き換えました。うち 2 体は、ポーズを立ちポーズに戻しました。',
      '手で動かしたポーズ（custom）は立ちポーズにし、その数を知らせる（コマ撮りが無ければ3文目は出さない）', JSON.stringify(r)); }
  // 画面：作業ファイルを開くと知らせる
  { await page.evaluate(() => { document.getElementById('msg').textContent = ''; });
    await page.evaluate(t => openWorkFileText(t, 'old.koma.json'), JSON.stringify(v5));
    const m = await page.evaluate(() => document.getElementById('msg').textContent);
    check(/作業ファイルを開きました/.test(m) && /2Dの人形 2 体を3Dの人形に置き換えました/.test(m) && /コマ撮りの記録は外しました/.test(m), '作業ファイルを開くと、置き換えたこと（と外したコマ撮り）を画面で知らせる', m); }

  console.log('\n--- 7. setPanel・applySpec ---');
  await d.call('project', { action:'load', data:saved });
  { const detail = await d.call('state', { detail:true }), p4 = detail.panels.find(p => p.id === 'p4');
    const layers = p4.layers.map(L => L.kind === 'figure' ? { ...L, pose:{ bones:{ ...L.pose.bones, chest:[.1305, 0, 0, .9914] } } } : L);
    const r = await d.call('setPanel', { panelId:'p4', layers });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L && nearQ(L.pose.bones.chest, [.1305, 0, 0, .9914]) && !!L.pose.bones.head, 'layers の置き換えで人形を扱える（骨の回転が保たれる）', JSON.stringify(r)); }
  { const r = await d.call('setPanel', { panelId:'p4', layerAction:'update', layerId:a1.layerId, layer:{ scale:5000 } });
    const L = figs(await d.call('state', { detail:true })).find(x => x.id === a1.layerId);
    check(r.ok && L.scale === 400, 'layerAction update は人形の範囲で丸める（画像の範囲ではない）', JSON.stringify(L && L.scale)); }
  { const before = await spec(), u = await undoN();
    const r = await d.call('setPanel', { panelId:'p4', layerAction:'update', layerId:a1.layerId, layer:{ rot:10 } });
    check(r.ok === false && r.error.code === 'BAD_FIGURE' && same(await spec(), before) && await undoN() === u, '人形に画像の項目（rot）を渡すと断る', JSON.stringify(r)); }
  { const r = await d.call('setPanel', { panelId:'p2', layerAction:'add', layer:{ kind:'figure', preset:'sit', model:'dora' } });
    check(r.ok && figs(await d.call('state', { detail:true })).some(L => L.panelId === 'p2' && L.preset === 'sit' && L.model === 'dora'), 'layerAction add で人形を足せる', JSON.stringify(r)); }
  for (const [mut, code] of [[L => { L.marks = ['star']; }, 'BAD_FIGURE'], [L => { L.joints = { torso:5 }; }, 'FIGURE_2D']]){
    const sp = await spec(), bad = structuredClone(sp.spec || sp);
    mut(bad.pages[0].panels[3].layers.find(L => L.kind === 'figure'));
    const before = await spec(), r = await d.call('applySpec', bad);
    check(r.ok === false && r.error.code === code && same(await spec(), before), `仕様の人形が不正なら applySpec 全体を断る（${code}）`, JSON.stringify(r));
  }

  console.log('\n--- 8. 書き出し ---');
  const png = async () => {
    const r = await d.call('export', { what:'png', inline:true });
    if (!r.ok || typeof r.dataUrl !== 'string' || !r.dataUrl.startsWith('data:image/png')) throw new Error('書き出しに失敗: ' + JSON.stringify(r).slice(0, 200));
    return r.dataUrl;
  };
  { await d.call('applyTemplate', { templateId:'v4ochi' });
    const empty = await png();
    const f = await d.call('figure', { action:'add', panelId:'p4', preset:'stand', props:['sword'], marks:['sweat'] });
    const shown = await png();
    check(shown !== empty, '人形は書き出しに描かれる');
    // 新しく置いた人形は足元が基準：描いた画素のいちばん下が、コマの下端から4%上に来る（計算ではなく画素で測る）
    const pixelFoot = await page.evaluate(id => {
      const pi = state.panels.findIndex(p => (p.layers || []).some(L => L.id === id));
      const L = state.panels[pi].layers.find(L => L.id === id), box = figureBoxOf(pi);
      const W = Math.ceil(box.w), H = Math.ceil(box.h), cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
      // ローカルの座標（コマの左上を 0,0）に置き直す。x・y はどちらもコマの中心からのずれなので、そのまま使える
      drawFigure(c, { ...L, props:[], marks:[] }, { x:0, y:0, w:box.w, h:box.h }, { ink:'#1b1b1b', paper:'#ffffff', accent:'#c33' });   // 足元を見るので、持ち物・漫符は外す
      const d = c.getImageData(0, 0, W, H).data; let bottom = -1;
      for (let y = 0; y < H; y++){ for (let x = 0; x < W; x++){ const i = (y * W + x) * 4; if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200){ bottom = y; break; } } }
      return { bottom:bottom + 1, H, W };
    }, f.layerId);
    // 足の部品は関節の約2cm下まで形がある（身長1.72mの約1.2%＝コマの高さの約0.9%）。線の太さと丸めを足して、
    // コマの高さの1.5%を許容にする（固定のpxにしない：コマや人形の大きさを変えても同じ割合で見る）
    const footTol = pixelFoot.H * .026;   // 本番の足はつま先が前に長く、床の点より投影で下がる（実測 2.4%）
    check(pixelFoot.bottom >= pixelFoot.H * .96 - footTol && pixelFoot.bottom <= pixelFoot.H * .96 + footTol,
      `新しく置いた人形の足元を画素で測っても、コマの下端から4%上に来る（許容はコマの高さの2.6%＝${footTol.toFixed(1)}px）`, JSON.stringify(pixelFoot));
    check(await page.evaluate(() => FIG3D_GL.gl === null && !FIG3D_GL.none), '線画だけなら WebGL を作らない（3D機能は使うまで初期化しない）');
    await page.evaluate(id => { state.sel = { kind:'panel', i:3 }; state.selLayer = id; render(); }, f.layerId);
    check(await png() === shown, '選択中の印（外接矩形・持ち物の先の赤い輪）は書き出しに写らない');
    await d.call('figure', { action:'set', layerId:f.layerId, mode:'silhouette' });
    const sil = await png();
    await d.call('figure', { action:'set', layerId:f.layerId, mode:'shaded' });
    const shaded = await png();
    check(sil !== shown && shaded !== shown && shaded !== sil && await page.evaluate(() => !!FIG3D_GL.gl || FIG3D_GL.none), '表示（線画・シルエット・陰影）で絵が変わる。陰影で初めて WebGL を作る');
    await d.call('figure', { action:'set', layerId:f.layerId, mode:'line', visible:false });
    check(await png() === empty, '非表示の人形は描かれない（何も置かないのと同じ）');
    await d.call('figure', { action:'set', layerId:f.layerId, visible:true, x:700, scale:180 });   // コマの右外へはみ出す
    const clipped = await png();
    await d.call('figure', { action:'set', layerId:f.layerId, clip:false });
    check(await png() !== clipped, 'clip:false はコマの外にも描く'); }

  console.log('\n--- 9. MCP ---');
  { const env = { ...process.env, KOMA_SESSION:path.join(TMP, 'mcp.json') };
    for (const k of Object.keys(env)) if (k.startsWith('KOMA_') && !['KOMA_SESSION', 'KOMA_CHROMIUM'].includes(k)) delete env[k];
    const client = new Client({ name:'koma-figure', version:'1.0' });
    await client.connect(new StdioClientTransport({ command:process.execPath, args:[path.join(ROOT, 'tools/src/mcp.mjs')], env }));
    const raw = async (name, args = {}) => (await client.callTool({ name, arguments:args })).content.find(x => x.type === 'text').text;
    const call = async (name, args = {}) => JSON.parse(await raw(name, args));
    try {
      const tool = (await client.listTools()).tools.find(t => t.name === 'figure'), P = tool && tool.inputSchema.properties;
      // pose は「Pose JSON のオブジェクト」と「古い書き方の文字列」のどちらも受ける（anyOf）。型で先に弾かない
      const poseObj = P && P.pose && (P.pose.anyOf ? P.pose.anyOf.find(s => s.properties) : P.pose);
      check(P && P.preset.enum.includes('walk') && poseObj && poseObj.properties.bones && P.model.enum.includes('dora') && P.mode.enum.includes('shaded'),
        'MCP に figure が登録され、棚のポーズ・Pose JSON・人形・表示がある');
      check(P && (P.pose.anyOf || []).some(s => s.type === 'string') && JSON.stringify(P.motion).includes('"type":"string"'),
        'MCP の pose（コマ撮りの各枚も）が、古い書き方の文字列を受け取れる（FIGURE_2D まで届く）');
      await call('applyTemplate', { templateId:'v4' });
      const r = await call('figure', { action:'add', panelId:'p2', preset:'aim', pose:{ bones:{ neck:[.1305, 0, 0, .9914] } } });
      check(r.ok === true, 'MCP で figure add を呼べる', JSON.stringify(r));
      const before = figs(await call('state', { detail:true }));
      const sp = await call('state', { format:'spec' });
      const r2 = await call('applySpec', sp.spec || sp);
      check(r2.ok === true && same(figs(await call('state', { detail:true })), before) && nearQ(before[0].pose.bones.neck, [.1305, 0, 0, .9914]),
            'MCP の仕様の往復で骨の回転が消えない', JSON.stringify({ r2, neck:before[0] && before[0].pose.bones.neck }));
      check(P.ik && P.ik.properties && P.ik.properties.leftHand && P.ik.properties.lookAt && P.ik.properties.hips && P.ik.properties.leftElbow, 'MCP に位置指定（ik）の引数（手・足・腰・肘/膝・lookAt）がある', JSON.stringify(P.ik));
      const rik = await call('figure', { action:'set', layerId:r.layerId, ik:{ leftHand:[.5, 1.2, .2], lookAt:[0, 1.6, 2] } });
      check(rik.ok === true, 'MCP で ik を渡してポーズを付けられる', JSON.stringify(rik));
      const rbad = await raw('figure', { action:'set', layerId:r.layerId, ik:{ leftHand:[1, 2] } });
      check(/BAD_FIGURE/.test(rbad), 'MCP の ik が不正なら BAD_FIGURE', rbad.slice(0, 300));
      // 命令・コマの設定・仕様の流し込み・コマ撮りの4経路で、古い書き方（pose:'walk' と joints）を FIGURE_2D で断る
      const bad2d = [];
      const fig2d = async (name, args) => {
        const t = await raw(name, args);
        if (!/FIGURE_2D/.test(t) || !/pose:\{bones|preset:'walk'/.test(t)) bad2d.push(`${name} ${JSON.stringify(args)} => ${t.slice(0, 160)}`);
      };
      await fig2d('figure', { action:'set', layerId:r.layerId, pose:'walk' });
      await fig2d('figure', { action:'set', layerId:r.layerId, joints:{ armNear:[90, 0] } });
      await fig2d('figure', { action:'set', layerId:r.layerId, motion:{ keys:[{ pose:'walk' }] } });
      await fig2d('figure', { action:'set', layerId:r.layerId, motion:{ keys:[{ joints:{ torso:5 } }] } });
      await fig2d('setPanel', { panelId:'p2', layerAction:'update', layerId:r.layerId, layer:{ pose:'walk' } });
      await fig2d('setPanel', { panelId:'p2', layerAction:'update', layerId:r.layerId, layer:{ joints:{ torso:5 } } });
      { const sp2 = await call('state', { format:'spec' }), base = sp2.spec || sp2;
        for (const [k, v] of [['pose', 'walk'], ['joints', { torso:5 }]]){
          const spec2 = structuredClone(base), L = spec2.pages[0].panels.flatMap(p => p.layers || []).find(x => x.kind === 'figure');
          if (!L){ bad2d.push('applySpec: 人形が仕様に無い'); continue; }
          L[k] = v; await fig2d('applySpec', spec2);
        } }
      check(!bad2d.length, 'MCP の4経路（命令・コマの設定・仕様・コマ撮り）で、pose:\'walk\' と joints は FIGURE_2D（3Dの案内つき）', bad2d.join(' | '));
    } finally { await client.close(); } }

  console.log('\n--- 10. 画面の操作 ---');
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
  check(await gp.evaluate(() => document.querySelectorAll('#fig-shelf canvas').length === FIG_POSES.filter(p => p.group === 'daily').length), '棚の見本は日常のポーズの数だけ描く');
  await gp.click('[data-fig-group="fight"]');   // 「殴る」は戦うの棚
  u = await gu(); await gp.click('#fig-shelf [data-pose="punch"]');
  check((await sel()).preset === 'punch' && await gu() === u + 1, '棚でポーズが変わり、Undo 1段');
  for (const [selr, key, v] of [['[data-fig-body="dora"]', 'model', 'dora'], ['[data-fig-mode="silhouette"]', 'mode', 'silhouette'], ['#fig-face', 'face', false], ['#fig-mirror', 'facing', 'left']]){
    u = await gu(); await gp.click(selr);
    check((await sel())[key] === v && await gu() === u + 1, `${selr} で ${key} が ${v} になり、Undo 1段`);
  }
  await gp.click('[data-fig-mode="line"]');
  await gp.click('#fig-props [data-fig-v="sword"]');
  check((await gp.evaluate(() => document.querySelectorAll('#fig-hands [data-fig-hand="sword"]').length)) === 3, '剣を持つと、持つ手の行（右手・左手・両手）が出る');
  const scr = key => gp.evaluate(k => { const f = selectedFigure(), H = figureHandles(f.L, figureBoxOf(f.pi)); return pageToScreen(H[k][0], H[k][1]); }, key);
  const dragBy = async (from, dx, dy) => { await gp.mouse.move(from[0], from[1]); await gp.mouse.down(); await gp.mouse.move(from[0] + dx, from[1] + dy, { steps:6 }); await gp.mouse.up(); };
  u = await gu(); const a0 = (await sel()).propAngles.sword, pr0 = (await sel()).pose;
  await dragBy(await scr('sword'), 40, -30);
  const L1 = await sel();
  check(!same(L1.propAngles.sword, a0) && same(L1.pose, pr0) && await gu() === u + 1, '持ち物の先の赤い輪のドラッグで、剣の向きだけ変わり Undo 1段', JSON.stringify([a0, L1.propAngles.sword]));
  u = await gu();
  await dragBy(await scr('sword'), 0, 0);   // 動かさなければ Undo を積まない
  check(await gu() === u, '輪を押して離しただけでは Undo を積まない');
  const body = await gp.evaluate(() => { const f = selectedFigure(), V = figurePlacement(f.L, figureBoxOf(f.pi)); return pageToScreen(V.ax, V.ay - V.k * .3); });
  const x0 = L1.x;
  await dragBy(body, -60, 0);
  check((await sel()).x < x0 && await gu() === u + 1, '体をつかむと体ごと動き、Undo 1段');
  const chest = await gp.evaluate(() => { const f = selectedFigure(), V = figurePlacement(f.L, figureBoxOf(f.pi)); return pageToScreen(V.ax, V.ay - V.k * .3); });
  await gp.mouse.click(chest[0], chest[1], { button:'right' });
  const menu = await gp.evaluate(() => [...document.querySelectorAll('#ctx-menu button')].map(b => b.dataset.act));
  check(['delete', 'front', 'back', 'vis'].every(a => menu.includes(a)), '人形の上の右クリックで人形のメニューが出る', menu.join(','));
  await gp.keyboard.press('Escape'); await gp.evaluate(() => closeCtxMenu());
  for (const [id, key] of [['fig-spin', 'yaw'], ['fig-scale', 'scale']]){
    u = await gu(); const before = await sel();
    await gp.locator('#' + id).scrollIntoViewIfNeeded();   // パレットの中で画面の外にあることがある
    const b = await gp.locator('#' + id).boundingBox();
    await gp.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await gp.mouse.down();
    await gp.mouse.move(b.x + b.width * .7, b.y + b.height / 2, { steps:8 }); await gp.mouse.up();
    const after = await sel(), changed = key === 'yaw' ? after.pose.camera.yaw !== before.pose.camera.yaw : after.scale !== before.scale;
    check(changed && await gu() === u + 1, `スライダー（${id}）の1回のドラッグは Undo 1段`, JSON.stringify({ u, now:await gu(), cam:after.pose.camera, scale:after.scale }));
  }
  check(!errs.length, '画面で例外が出ない', errs.join(' | '));

  console.log('\n--- 11. 文言 ---');
  const missing = await gp.evaluate(() => {
    const jaTexts = new Set();
    // data-i18n-built の要素は、JS が数などを入れて組み立てる文言（見出しは下で元の文言を足す）
    const walk = n => { if (n.nodeType === 3){ const t = n.textContent.trim(); if (/[぀-ヿ一-鿿]/.test(t)) jaTexts.add(t); } else if (!(n.nodeType === 1 && n.hasAttribute('data-i18n-built'))) n.childNodes.forEach(walk); };
    I18N.lang === 'ja' && walk(document.getElementById('pal-figure'));
    FIG_POSES.forEach(p => jaTexts.add(p.name)); [...FIG_MODES, ...FIG_PARTS].forEach(r => jaTexts.add(r[1]));
    ['人形', '自由なポーズ', '🧍 人形を置く', '＋ もう1体置く', '右手', '左手', '両手',
      '2Dの人形 {n} 体を3Dの人形に置き換えました。', 'うち {n} 体は、ポーズを立ちポーズに戻しました。', 'コマ撮りの記録は外しました。'].forEach(k => jaTexts.add(k));
    // コマ撮り（#76 第3段階）の組み立てる文言
    ['記録 {n}枚', '（あと1枚で動きます）', '■ 止める', '▶ 動かしてみる', '記録は{n}枚までです'].forEach(k => jaTexts.add(k));
    const out = [];
    for (const lang of ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt']) for (const k of jaTexts) if (!(k in I18N[lang])) out.push(`${lang}:${k}`);
    return { out, n:jaTexts.size };
  });
  check(missing.n > 40 && !missing.out.length, `人形の文言（${missing.n}件）が7言語の辞書にそろう`, missing.out.slice(0, 12).join(' '));

  console.log('\n--- 6b. 起動時の自動保存からの復元 ---');
  { const hp = await browser.newPage({ viewport:{ width:1440, height:960 }, locale:'ja-JP' });
    const herrs = []; collectPageErrors(hp, herrs);
    await routeHosted(hp, STUDIO);
    await hp.goto(HOSTED_URL);
    await hp.waitForFunction(() => window.KOMA_READY);
    await hp.evaluate(j => { localStorage.setItem('koma-studio', j); }, JSON.stringify(v5));
    await hp.reload();
    await hp.waitForFunction(() => window.KOMA_READY);
    const r = await hp.evaluate(async () => ({ figs:(await KomaAPI.call('state', { detail:true })).panels.flatMap(p => (p.layers || []).filter(L => L.kind === 'figure')),
      status:document.getElementById('save-status').textContent, msg:document.getElementById('msg').textContent }));
    check(r.figs.length === 2 && r.figs.every(L => L.preset === 'run' && L.model === 'dora' && L.pose && !L.joints), '起動時の自動保存（版5）も、2Dの人形を棚の同じ id（run）の3Dの人形に置き換えて開く', JSON.stringify(r.figs.map(L => L.preset)));
    check(/2Dの人形 2 体を3Dの人形に置き換えました/.test(r.status) && /コマ撮りの記録は外しました/.test(r.status) && /2Dの人形 2 体を3Dの人形に置き換えました/.test(r.msg) && /コマ撮りの記録は外しました/.test(r.msg), '起動時の復元でも、置き換えたこと（と外したコマ撮り）を画面で知らせる（保存の欄と知らせ）', JSON.stringify([r.status, r.msg]));
    check(!herrs.length, '起動時の復元で例外が出ない', herrs.join(' | '));
    await hp.close(); }

  console.log('\n--- 6c. 古い作品のサンプルを3つの経路で読む（極端な値も） ---');
  // 棚のポーズ・手で動かしたポーズ・持ち物と両手持ち・コマ撮り・極端な値を1つの作品に入れる
  const mkOld = (id, extra) => ({ ...structuredClone(OLD), id, motion:undefined, ...extra });
  const sample = structuredClone(v5), sp = sample.pages[0].panels;
  for (const p of sp) p.layers = (p.layers || []).filter(L => L.kind !== 'figure');
  sp[0].layers.push(mkOld('oldA', { pose:'slash', props:['sword'], propHands:{ sword:'both' }, motion:{ keys:[{ pose:'stand' }, { pose:'walk' }], smooth:true, step:500 }, x:-30, y:10 }));
  sp[1].layers.push(mkOld('oldB', { pose:'custom', props:['sword', 'book'], propHands:{ sword:'near' }, x:20, y:-10 }));
  sp[2].layers.push(mkOld('oldC', { pose:'walk', props:['book'], propHands:{ book:'far' }, x:0, y:0 }));
  sp[3].layers.push(mkOld('oldD', { pose:'stand', props:[], propHands:undefined, x:1e308, y:-1e308, scale:1e308, opacity:-1e308, swordAngle:1e308, gunAngle:-1e308, flowerAngle:Number.MIN_VALUE }));
  const sampleJson = JSON.stringify(sample);
  const grab = pg => pg.evaluate(() => {
    const out = [];
    state.panels.forEach((p, pi) => {
      const box = figureBoxOf(pi); if (!box) return;
      for (const L of p.layers || []) if (L.kind === 'figure'){
        const b = figureBounds(L, box), V = figurePlacement(L, box);
        out.push({ id:L.id, preset:L.preset, model:L.model, x:L.x, y:L.y, scale:L.scale, opacity:L.opacity, props:L.props,
          propHands:L.propHands || null, motion:!!L.motion, foot:+(b.y + b.h + 1.3 * V.lw).toFixed(3),
          finite:[L.x, L.y, L.scale, L.opacity, b.y, b.h, b.y + b.h + 1.3 * V.lw].every(Number.isFinite) });
      }
    });
    return out;
  });
  const msg = '2Dの人形 4 体を3Dの人形に置き換えました。うち 1 体は、ポーズを立ちポーズに戻しました。コマ撮りの記録は外しました。';
  const r1 = await d.call('project', { action:'load', data:sampleJson }), s1 = await grab(d.page);
  const saved1 = (await d.call('project', { action:'save' })).data;
  const r1b = await d.call('project', { action:'load', data:saved1 }), s1b = await grab(d.page);
  const hp2 = await browser.newPage({ viewport:{ width:1440, height:960 }, locale:'ja-JP' }), herrs2 = [];
  collectPageErrors(hp2, herrs2);
  await routeHosted(hp2, STUDIO); await hp2.goto(HOSTED_URL); await hp2.waitForFunction(() => window.KOMA_READY);
  await hp2.evaluate(j => localStorage.setItem('koma-studio', j), sampleJson);
  const r2 = await hp2.evaluate(async () => KomaAPI.call('project', { action:'loadBrowser' })), s2 = await grab(hp2);
  const saved2 = await hp2.evaluate(async () => (await KomaAPI.call('project', { action:'save' })).data);
  await hp2.evaluate(j => localStorage.setItem('koma-studio', j), saved2);
  const r2b = await hp2.evaluate(async () => KomaAPI.call('project', { action:'loadBrowser' })), s2b = await grab(hp2);
  await hp2.evaluate(j => localStorage.setItem('koma-studio', j), sampleJson);
  await hp2.reload(); await hp2.waitForFunction(() => window.KOMA_READY);
  const s3 = await grab(hp2), note3 = await hp2.evaluate(() => ({ status:document.getElementById('save-status').textContent, msg:document.getElementById('msg').textContent }));
  const saved3 = await hp2.evaluate(async () => (await KomaAPI.call('project', { action:'save' })).data);
  await hp2.evaluate(j => localStorage.setItem('koma-studio', j), saved3);
  await hp2.reload(); await hp2.waitForFunction(() => window.KOMA_READY);
  const s3b = await grab(hp2);
  await hp2.close();
  const has = (s, id) => s.find(x => x.id === id);
  check(r1.ok && r1.figures3d === 4 && r1.figuresStand === 1 && r1.figuresMotion === 1 && r1.warnings[0].message === msg,
    '作業ファイルを開く：置き換え4体・立ち1体・コマ撮り1体と、知らせ3文', JSON.stringify(r1));
  check(r2.ok && r2.figures3d === 4 && r2.figuresStand === 1 && r2.figuresMotion === 1 && r2.warnings[0].message === msg,
    '前回の続き（loadBrowser）：置き換え4体・立ち1体・コマ撮り1体と、知らせ3文', JSON.stringify(r2));
  check(note3.status.includes(msg) && note3.msg.includes(msg), '起動時の自動復元：知らせ3文を画面（保存の欄と知らせ）に出す', JSON.stringify(note3));
  check(same(s1, s2) && same(s1, s3), '3つの経路で、置き換えた人形の値（位置・ポーズ・持ち物・持つ手・コマ撮り・足元）が同じ', JSON.stringify({ s1, s2, s3 }));
  check(same(s1, s1b) && same(s2, s2b) && same(s3, s3b), '3つの経路とも、保存（版6）→開き直すと値が変わらない');
  check(has(s1, 'oldA').propHands?.sword === 'both' && has(s1, 'oldB').propHands?.sword === 'left' && has(s1, 'oldC').propHands?.book === 'right',
    '持つ手：両手はそのまま、手前→左手、奥→右手', JSON.stringify(s1.map(x => [x.id, x.propHands])));
  check(has(s1, 'oldA').preset === 'slash' && has(s1, 'oldB').preset === 'stand' && has(s1, 'oldC').preset === 'walk' && has(s1, 'oldD').preset === 'stand'
    && s1.every(x => !x.motion),
    '棚のポーズは同じ id、手で動かしたポーズは立ち。コマ撮りは全員から外す（棚のポーズの stand は「立ちに戻した」に数えない）');
  check(s1.every(x => x.finite), 'すべての足元と値が有限（極端な値でも Infinity/null にしない）', JSON.stringify(s1));
  check(Math.abs(has(s1, 'oldD').x) === 1e5 && Math.abs(has(s1, 'oldD').y) <= 1e5 && has(s1, 'oldD').scale === 400 && has(s1, 'oldD').opacity === 0,
    '極端な値（1e308・-1e308・最小の数）は、新しい人形と同じ範囲にそろえる', JSON.stringify(has(s1, 'oldD')));
  check(!herrs2.length, '古い作品の読み込みで例外が出ない', herrs2.join(' | '));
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
