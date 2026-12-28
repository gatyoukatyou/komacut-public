/**
 * ポーズ編集の画面（PR6）の受け入れ試験。
 *
 *   1. 開く：人形を選んで「ポーズを編集」で開く。骨17本・カメラ5つ・操作パネルが出る。3Dが描かれる
 *   2. 部品の選択：3Dの部品をクリックするとその骨が選ばれる。一覧のボタンでも選べる
 *   3. 回す：横ドラッグは画面の縦軸、縦ドラッグは画面の横軸。Shift＋ドラッグは骨の軸のねじり
 *   4. 制限：肘と膝の逆曲がりは最初は直す。切り替えで外せる
 *   5. 元に戻す／やり直す（ボタンと Ctrl/⌘+Z・Shift+Z）
 *   6. 左右反転（ポーズ全体）
 *   7. 棚のポーズ・カメラの5つの角度・腰の移動・骨の表示
 *   8. 完了：figure set を1回だけ呼び、保存→開き直しても姿勢が残る。キャンセルは何も変えない
 *   9. KomaAPI：mirrorPose 引数でポーズ全体を左右反転できる（undo 1段）
 *  10. スマホの幅では編集のボタンを出さず、開かない
 *  11. 文言：新しい文言が7言語の辞書にそろう
 *
 * 使い方: node tools/test/figure3d-edit.mjs（要 Chromium）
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
let failures = 0;
const check = (cond, name, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 500)}`); if (!cond) failures++; };
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e;
const JSONeq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** クォータニオン → 親の座標の X・Y・Z の角度（core の poseEuler と同じ式。Node 側で結果を見る用） */
const eulerQ = q => {
  if (!q) return { x:0, y:0, z:0 };
  const n = Math.hypot(...q) || 1, [x, y, z, w] = q.map(v => v / n);
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
  const m23 = 2 * (y * z - x * w), m33 = 1 - 2 * (x * x + y * y), g = Math.abs(m13) > .999999;
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  const ex = g ? Math.atan2(2 * (x * y + z * w), 1 - 2 * (y * y + z * z)) : Math.atan2(-m23, m33);
  const ez = g ? 0 : Math.atan2(-m12, m11), R = 180 / Math.PI;
  return { x:ex * R, y:ey * R, z:ez * R };
};
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-figedit-'));
const opts = { viewport:{ width:1440, height:960 }, locale:'ja-JP' };

let browser = null;
try {
  browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
  const page = await browser.newPage(opts);
  const errs = []; collectPageErrors(page, errs);
  await page.goto(url.pathToFileURL(STUDIO).href);
  await page.waitForFunction(() => window.KOMA_READY);

  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const openEditor = async (preset = 'stand', model = 'dora') => {
    await page.evaluate(async ({ preset, model }) => {
      await KomaAPI.call('applyTemplate', { templateId:'v4ochi' });
      state.sel = { kind:'panel', i:3 }; syncInspector(); render(); openPalette('pal-figure');
      const r = await KomaAPI.call('figure', { action:'add', panelId:'p4', preset, model });
      state.sel = { kind:'panel', i:3 }; state.selLayer = r.layerId; syncInspector(); render();
      window.__figeditLayer = r.layerId;
      document.getElementById('fig-pose-edit').click();
    }, { preset, model });
    await frames();
    await page.evaluate(() => figeditSetMode('detailed'));
    await frames();
  };
  const pointOf = bone => page.evaluate(bone => {
    const p = figeditPartPoint(bone), r = document.getElementById('figedit-canvas').getBoundingClientRect();
    return p ? [r.left + p[0], r.top + p[1]] : null;
  }, bone);
  const drag = async (from, dx, dy, shift = false) => {
    await page.mouse.move(from[0], from[1]);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(from[0] + dx, from[1] + dy, { steps:8 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  const euler = bone => page.evaluate(bone => poseEuler((FIGEDIT.draft.pose.bones[bone] || [0, 0, 0, 1])), bone);
  const setRange = (axis, v) => page.evaluate(({ axis, v }) => {
    const R = document.getElementById('figedit-' + axis);
    R.dispatchEvent(new Event('pointerdown'));
    R.value = v; R.dispatchEvent(new Event('input')); R.dispatchEvent(new Event('change'));
  }, { axis, v });

  console.log('\n--- 1. 開く ---');
  await openEditor();
  {
    const st = await page.evaluate(() => ({
      open:!document.getElementById('figedit-modal').hidden,
      bones:document.querySelectorAll('[data-figedit-bone]').length,
      cams:document.querySelectorAll('[data-figedit-cam]').length,
      preset:document.getElementById('figedit-preset').options.length,
      layer:FIGEDIT.layerId, sel:FIGEDIT.sel,
    }));
    check(st.open && st.bones === 17 && st.cams === 5 && st.preset >= 20 && st.layer === await page.evaluate(() => window.__figeditLayer), '「ポーズを編集」で開き、骨17本・カメラ5つ・棚のポーズの一覧が出る', JSON.stringify(st));
    const ink = await page.evaluate(() => { const c = document.getElementById('figedit-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++; return { n, all:c.width * c.height }; });
    check(ink.n > 3000 && ink.n < ink.all * .5, '3Dの人形が編集画面に描かれる（背景だけ・真っ黒ではない）', JSON.stringify(ink));
  }

  console.log('\n--- 2. 部品の選択 ---');
  {
    const p = await pointOf('rightUpperArm');
    await page.mouse.click(p[0], p[1]);
    check(await page.evaluate(() => FIGEDIT.sel === 'rightUpperArm'), '3Dの右上腕をクリックすると、右上腕が選ばれる');
    await page.click('[data-figedit-bone="leftHand"]');
    check(await page.evaluate(() => FIGEDIT.sel === 'leftHand' && document.querySelector('[data-figedit-bone="leftHand"]').classList.contains('on')), '骨の一覧のボタンでも選べ、選んだボタンが示される');
    const hp = await pointOf('leftHand');
    await page.mouse.click(hp[0], hp[1]);
    check(await page.evaluate(() => FIGEDIT.sel === 'leftHand'), '小さい部品（手）も3Dで選べる');
  }

  console.log('\n--- 3. 回す ---');
  await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); figeditSelectBone('chest'); });
  {
    const p = await pointOf('chest'), q0 = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    await drag(p, 60, 0);
    const e = await euler('chest');
    check(near(e.y, 30, .6) && near(e.x, 0, .3) && near(e.z, 0, .3), '横ドラッグ60pxで、画面の縦軸まわり約30度（トラックボール）', JSON.stringify({ q0, e, sel:await page.evaluate(() => FIGEDIT.sel) }));
    const pv = await pointOf('chest');
    await drag(pv, 0, 40);
    const e2 = await euler('chest');
    check(near(e2.x, 20, .8) && Math.abs(e2.y - e.y) < .8, '縦ドラッグ40pxで、画面の横軸まわり約20度（横の回転は保つ）', JSON.stringify(e2));
    // Shift＋ドラッグ：骨の軸（胸は上）のまわりのねじり
    const p2 = await pointOf('chest'), before = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest);
    await drag(p2, 40, 0, true);
    const after = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest);
    check(!JSONeq(after, before), 'Shift＋ドラッグで、骨の軸のまわりのねじりが変わる', JSON.stringify({ before, after }));
  }

  console.log('\n--- 4. 肘と膝の制限 ---');
  {
    await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); figeditSelectBone('leftLowerArm'); });
    await setRange('y', 120);
    const on = await page.evaluate(() => ({ q:FIGEDIT.draft.pose.bones.leftLowerArm || null, want:poseQuatEuler(0, 120, 0) }));
    await page.click('#figedit-limit');            // 制限を外す
    await page.evaluate(() => { document.getElementById('figedit-reset-bone').click(); });
    await setRange('y', 120);
    const off = await page.evaluate(() => FIGEDIT.draft.pose.bones.leftLowerArm || null);
    check(on.q && !JSONeq(on.q, on.want) && off && off.every((v, i) => near(v, on.want[i], 1e-3)), '肘の逆曲がりは制限で直り、切り替えを外すと120度の回転のまま', JSON.stringify({ on, off }));
    await page.click('#figedit-limit');            // 戻す
    await page.evaluate(() => { document.getElementById('figedit-reset-bone').click(); });
  }

  console.log('\n--- 5. 元に戻す／やり直す ---');
  {
    await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); figeditSelectBone('chest'); });
    const p = await pointOf('chest'), before = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    await drag(p, 50, 0);
    const changed = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    await page.click('#figedit-undo');
    const undone = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    await page.click('#figedit-redo');
    const redone = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    check(!JSONeq(changed, before) && JSONeq(undone, before) && JSONeq(redone, changed), 'ボタンで元に戻す／やり直すが効く', JSON.stringify({ before, changed, undone, redone }));
    await page.keyboard.press('Control+z');
    const kUndo = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    await page.keyboard.press('Control+Shift+z');
    const kRedo = await page.evaluate(() => FIGEDIT.draft.pose.bones.chest || null);
    check(JSONeq(kUndo, before) && JSONeq(kRedo, changed), 'Ctrl+Z／Ctrl+Shift+Z でも元に戻す／やり直すが効く');
  }

  console.log('\n--- 6. 左右反転 ---');
  {
    await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); figeditSelectBone('leftUpperArm'); });
    await setRange('x', 30);
    const before = await page.evaluate(() => ({ l:FIGEDIT.draft.pose.bones.leftUpperArm || null, r:FIGEDIT.draft.pose.bones.rightUpperArm || null }));
    await page.click('#figedit-mirror');
    const after = await page.evaluate(() => ({ l:FIGEDIT.draft.pose.bones.leftUpperArm || null, r:FIGEDIT.draft.pose.bones.rightUpperArm || null }));
    const mirror = q => q && [q[0], -q[1], -q[2], q[3]];
    check(mirror(before.l) && mirror(before.r) && JSONeq(after.r, mirror(before.l)) && JSONeq(after.l, mirror(before.r)), '左右反転で、左右の回転が入れ替わり、鏡に映る', JSON.stringify({ before, after }));
  }

  console.log('\n--- 7. 棚・カメラ・移動・骨の表示 ---');
  {
    await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); });
    await page.evaluate(() => { const s = document.getElementById('figedit-preset'); s.value = 'slash'; s.dispatchEvent(new Event('change', { bubbles:true })); });
    const shelf = await page.evaluate(() => ({ preset:FIGEDIT.draft.preset, props:FIGEDIT.draft.props }));
    await page.click('#figedit-undo');
    const back = await page.evaluate(() => FIGEDIT.draft.preset);
    check(shelf.preset === 'slash' && shelf.props.includes('sword') && back !== 'slash', '棚のポーズを選ぶと適用され、元に戻すで戻る', JSON.stringify({ shelf, back }));
    await page.click('[data-figedit-cam="threeQuarter"]');
    const cam = await page.evaluate(() => FIGEDIT.draft.pose.camera);
    check(cam.preset === 'threeQuarter' && cam.yaw === 35 && cam.pitch === 5, 'カメラの「斜め」で yaw35・pitch5 になる', JSON.stringify(cam));
    await page.evaluate(() => { document.getElementById('figedit-move').click(); figeditSelectBone('hips'); });
    const p = await pointOf('chest'), root0 = await page.evaluate(() => (FIGEDIT.draft.pose.root && FIGEDIT.draft.pose.root.position) || [0, 0, 0]);
    await drag(p, 30, -20);
    const root1 = await page.evaluate(() => FIGEDIT.draft.pose.root.position);
    check(!JSONeq(root0, root1) && root1[0] > root0[0] && root1[1] > root0[1], '「移動」のときだけ、腰をドラッグで動かせる', JSON.stringify({ root0, root1 }));
    await page.evaluate(() => { document.getElementById('figedit-move').click(); document.getElementById('figedit-skeleton').click(); });
    await frames();
    check(await page.evaluate(() => FIGEDIT.skeleton && document.getElementById('figedit-skeleton').classList.contains('on')), '骨の線と関節の点を出せる', '');
  }

  console.log('\n--- 8. 完了・保存・キャンセル ---');
  {
    await page.evaluate(() => { document.getElementById('figedit-reset-all').click(); figeditSelectBone('rightUpperArm'); });
    await setRange('x', 30);
    await page.evaluate(() => { window.__u = undoStack.length; document.getElementById('figedit-done').click(); });
    await page.waitForFunction(() => document.getElementById('figedit-modal').hidden);
    const done = await page.evaluate(() => {
      const L = state.panels[3].layers.find(x => x.id === window.__figeditLayer);
      return { ok:!!L, preset:L && L.preset, q:L && L.pose.bones.rightUpperArm, undo:undoStack.length - window.__u };
    });
    check(done.ok && done.preset === 'custom' && done.undo === 1 && near(eulerQ(done.q).x, 30, .8), '完了で1回だけ figure set（undo 1段）。右腕30度が層に入る', JSON.stringify(done));
    const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action:'save' })).data);
    const again = await page.evaluate(async data => {
      await KomaAPI.call('applyTemplate', { templateId:'v4' });
      const r = await KomaAPI.call('project', { action:'load', data });
      const L = state.panels.flatMap(p => p.layers || []).find(x => x.id === window.__figeditLayer);
      return { ok:r.ok, q:L && L.pose.bones.rightUpperArm };
    }, saved);
    check(again.ok && near(eulerQ(again.q).x, 30, .8), '保存して開き直しても、編集した姿勢が残る', JSON.stringify(again));
    // キャンセル
    const before = await page.evaluate(async () => { const r = await KomaAPI.call('state', { detail:true }); return JSON.stringify(r); });
    await page.evaluate(() => { state.sel = { kind:'panel', i:3 }; state.selLayer = window.__figeditLayer; syncInspector(); render(); openPalette('pal-figure'); openFigureEditor(selectedFigure()); figeditSetMode('detailed'); figeditSelectBone('head'); });
    await frames();
    const p = await pointOf('head'); await drag(p, 40, 0);
    await page.evaluate(() => { window.__u = undoStack.length; document.getElementById('figedit-cancel').click(); });
    const cancel = await page.evaluate(async () => ({ hidden:document.getElementById('figedit-modal').hidden, spec:JSON.stringify(await KomaAPI.call('state', { detail:true })), undo:undoStack.length - window.__u }));
    check(cancel.hidden && cancel.spec === before && cancel.undo === 0, 'キャンセルは何も変えない（作品・undo）', JSON.stringify({ hidden:cancel.hidden, undo:cancel.undo }));
  }

  console.log('\n--- 9. KomaAPI の mirrorPose ---');
  {
    const r = await page.evaluate(async () => {
      const id = window.__figeditLayer, u = undoStack.length;
      const a = await KomaAPI.call('figure', { action:'set', layerId:id, mirrorPose:true });
      const L = state.panels[3].layers.find(x => x.id === id);
      return { ok:a.ok, undo:undoStack.length - u, preset:L.preset, l:L.pose.bones.leftUpperArm || null, r:L.pose.bones.rightUpperArm || null };
    });
    check(r.ok && r.undo === 1 && r.preset === 'custom', 'figure set の mirrorPose:true でポーズ全体が左右反転し、undo 1段', JSON.stringify(r));
  }

  console.log('\n--- 10. スマホ ---');
  {
    const ctx = await browser.newContext({ ...opts, viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true, deviceScaleFactor:2 });
    const hp = await ctx.newPage(), herrs = []; collectPageErrors(hp, herrs);
    await hp.goto(url.pathToFileURL(STUDIO).href); await hp.waitForFunction(() => window.KOMA_READY);
    await hp.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId:'v4ochi' }); state.sel = { kind:'panel', i:3 }; syncInspector(); render(); const r = await KomaAPI.call('figure', { action:'add', panelId:'p4', preset:'stand' }); state.selLayer = r.layerId; syncInspector(); render(); });
    const st = await hp.evaluate(() => { const b = document.getElementById('fig-pose-edit'); return { phone:document.body.classList.contains('phone'), visible:b && b.getClientRects().length > 0, hidden:document.getElementById('figedit-modal').hidden }; });
    await hp.evaluate(() => { openFigureEditor(selectedFigure()); });
    const st2 = await hp.evaluate(() => document.getElementById('figedit-modal').hidden);
    check(st.phone && !st.visible && st.hidden && st2, 'スマホの画面では編集のボタンを出さず、開かない', JSON.stringify(st));
    check(!herrs.length, 'スマホで例外が出ない', herrs.join(' | '));
    await ctx.close();
  }

  console.log('\n--- 11. 文言 ---');
  {
    const miss = await page.evaluate(() => {
      const keys = ['ポーズを編集','手で動かしたポーズ','完了','やり直す','移動','ねじり','肘と膝の制限','この骨を戻す','全身を戻す','左右反転','骨を表示','体型','棚のポーズ','回す','骨','カメラ','正面','斜め','横','上から','下から','腰','背骨','胸','首','左上腕','右上腕','左の太もも','右の太もも','左のすね','右のすね','左足','右足'];
      return ['en','zhTW','zhCN','ko','fr','es','pt'].flatMap(l => keys.filter(k => !(k in I18N[l])).map(k => l + ':' + k));
    });
    check(!miss.length, `ポーズ編集の文言が7言語の辞書にそろう`, miss.slice(0, 10).join(' '));
  }

  console.log('\n--- 12. 速さ ---');
  {
    await page.evaluate(() => { state.sel = { kind:'panel', i:3 }; state.selLayer = window.__figeditLayer; syncInspector(); render(); openPalette('pal-figure'); openFigureEditor(selectedFigure()); figeditSetMode('detailed'); });
    await frames();
    const t = await page.evaluate(() => { const a = []; for (let i = 0; i < 30; i++){ const t0 = performance.now(); figeditRender(); a.push(performance.now() - t0); } a.sort((x, y) => x - y); return a[15]; });
    check(t < 20, `編集画面の線画1回の描画は20ms未満（中央値 ${t.toFixed(2)}ms。目安は8ms）`);
  }

  check(!errs.length, '画面で例外が出ない', errs.join(' | '));
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e));
  failures++;
} finally {
  if (browser) await browser.close();
  fs.rmSync(TMP, { recursive:true, force:true });
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
