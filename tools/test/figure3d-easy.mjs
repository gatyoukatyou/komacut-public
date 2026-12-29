/**
 * 「かんたん」モード（PR7）の受け入れ試験。
 *
 *   1. 開くと「かんたん」。手・足・頭の点、体の傾きの3つ、絵付きの棚が出る
 *   2. 手首・足首・頭をつまんで動かす（IK）。関節がついてきて、骨の長さを保つ
 *   3. 体の傾き（ひねり・前かがみ／反る・横に傾く）。離すとスライダーは0に戻る
 *   4. 棚のポーズ、元に戻す／やり直す、左右反転
 *   5. 「くわしい」への切り替えで、PR6 の操作パネルになる
 *   6. 完了で figure set 1回（undo 1段）、キャンセルは変更なし
 *   7. KomaAPI の ik（位置指定）と、不正な値の断り
 *   8. 文言が7言語の辞書にそろう
 *
 * 使い方: node tools/test/figure3d-easy.mjs（要 Chromium）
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-figeasy-'));
let browser = null;
try {
  browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
  const page = await browser.newPage({ viewport:{ width:1440, height:960 }, locale:'ja-JP' });
  const errs = []; collectPageErrors(page, errs);
  await page.goto(url.pathToFileURL(STUDIO).href);
  await page.waitForFunction(() => window.KOMA_READY);
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const open = async () => {
    await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId:'v4ochi' });
      state.sel = { kind:'panel', i:3 }; syncInspector(); render(); openPalette('pal-figure');
      const r = await KomaAPI.call('figure', { action:'add', panelId:'p4', preset:'stand' });
      state.sel = { kind:'panel', i:3 }; state.selLayer = r.layerId; syncInspector(); render();
      window.__feLayer = r.layerId;
      openFigureEditor(selectedFigure());
    });
    await frames();
  };
  const handle = key => page.evaluate(key => {
    const h = FIGEDIT_HANDLES.find(x => x.key === key), q = figeditHandleScreen(h.key), r = document.getElementById('figedit-canvas').getBoundingClientRect();
    return [r.left + q[0], r.top + q[1]];
  }, key);
  const drag = async (from, dx, dy, shift = false) => {
    await page.mouse.move(from[0], from[1]);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(from[0] + dx, from[1] + dy, { steps:8 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await frames();
  };
  const dragHold = async (from, dx, dy) => {
    await page.mouse.move(from[0], from[1]); await page.mouse.down();
    await page.mouse.move(from[0] + dx, from[1] + dy, { steps:6 }); await frames();
  };
  const resetCase = async (camera, facing) => page.evaluate(({ camera, facing }) => {
    if (FIGEDIT.followRaf){ cancelAnimationFrame(FIGEDIT.followRaf); FIGEDIT.followRaf = 0; }
    FIGEDIT.follow = null; FIGEDIT.drag = null;
    const model = FIGEDIT.draft.model, sk = fig3dFigure(model).skeleton;
    let P = figureFromPose('stand', { model, facing }).pose;
    P = poseIK(P, sk, { leftHand:[.5, 1.15, .25], rightHand:[-.5, 1.15, .25], leftFoot:[.3, .4, .3], rightFoot:[-.3, .4, .3], lookAt:[0.7, 1.4, 0.7] }, { limit:true });
    FIGEDIT.draft.pose = P; FIGEDIT.draft.preset = 'custom'; FIGEDIT.draft.facing = facing;
    FIGEDIT.draft.pose.camera = { preset:'front', yaw:camera.yaw, pitch:camera.pitch, fov:30 };
    FIGEDIT.view = { zoom:1, panX:0, panY:0 };
    figeditSyncAll(); figeditRender();
  }, { camera, facing });
  const joint = bone => page.evaluate(bone => FIGEDIT.draft && poseJoints(FIGEDIT.draft.pose, fig3dFigure(FIGEDIT.draft.model).skeleton).joints[bone], bone);
  const setSlider = (id, v) => page.evaluate(({ id, v }) => { const R = document.getElementById(id); R.dispatchEvent(new Event('pointerdown')); R.value = v; R.dispatchEvent(new Event('input')); R.dispatchEvent(new Event('change')); }, { id, v });

  console.log('\n--- 1. 開く ---');
  await open();
  {
    const st = await page.evaluate(() => ({ mode:FIGEDIT.mode, easy:!document.getElementById('figedit-panel-easy').hidden, detail:!document.getElementById('figedit-panel').hidden,
      shelf:document.querySelectorAll('#fe-shelf canvas').length, handles:FIGEDIT_HANDLES.length, sliders:['fe-twist', 'fe-bend', 'fe-lean'].every(id => !!document.getElementById(id)) }));
    check(st.mode === 'easy' && st.easy && !st.detail && st.shelf === 19 && st.handles === 10 && st.sliders, '開くと「かんたん」。10個の点・体の傾き3つ・絵付きの棚（19ポーズ）が出る', JSON.stringify(st));
    const ink = await page.evaluate(() => { const c = document.getElementById('figedit-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++; return { n, all:c.width * c.height }; });
    check(ink.n > 3000 && ink.n < ink.all * .5, '人形と点が描かれる', JSON.stringify(ink));
  }

  console.log('\n--- 2. 手・足・頭をつまんで動かす（IK） ---');
  {
    const p0 = await joint('leftHand'), u0 = await joint('leftLowerArm'), h = await handle('leftHand'), u = await page.evaluate(() => undoStack.length);
    await drag(h, 50, -40);
    const p1 = await joint('leftHand'), u1 = await joint('leftLowerArm'), und = await page.evaluate(() => undoStack.length);
    check(p1[0] > p0[0] + .03 && p1[1] > p0[1] + .02 && !JSONeq(u1, u0) && und === u,
      '手首を右上へつまむと、手首が右上へ動き、肘もついてくる（作品の undo は増えない）', JSON.stringify({ p0, p1, u0, u1, und }));
    const L = await page.evaluate(() => { const P = FIGEDIT.draft.pose, S = fig3dFigure(FIGEDIT.draft.model).skeleton, J = poseJoints(P, S), R = S.rest; return { a:Math.hypot(...J.joints.leftUpperArm.map((v, i) => v - J.joints.leftLowerArm[i])), b:Math.hypot(...J.joints.leftLowerArm.map((v, i) => v - J.joints.leftHand[i])), ra:Math.hypot(...R.leftUpperArm.map((v, i) => v - R.leftLowerArm[i])), rb:Math.hypot(...R.leftLowerArm.map((v, i) => v - R.leftHand[i])) }; });
    check(near(L.a, L.ra, 1e-3) && near(L.b, L.rb, 1e-3), 'IK のあとも、上腕・前腕の長さを保つ', JSON.stringify(L));
    const f0 = await joint('rightFoot'), fh = await handle('rightFoot');
    await drag(fh, -35, -30);
    const f1 = await joint('rightFoot');
    check(f1[0] < f0[0] - .02 && f1[1] > f0[1] + .02, '足首をつまむと、足首が動き、膝がついてくる', JSON.stringify({ f0, f1 }));
    const head0 = await page.evaluate(() => ({ h:FIGEDIT.draft.pose.bones.head || null, n:FIGEDIT.draft.pose.bones.neck || null })), hh = await handle('gaze');
    await drag(hh, 60, 0);
    const head1 = await page.evaluate(() => { const q = FIGEDIT.draft.pose.bones.head, J = poseJoints(FIGEDIT.draft.pose, fig3dFigure(FIGEDIT.draft.model).skeleton); return { h:q || null, n:FIGEDIT.draft.pose.bones.neck || null, dir:(() => { const [x, y, z, w] = J.rot.head; return [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]; })() }; });
    check(!JSONeq(head1.h, head0.h) && !JSONeq(head1.n, head0.n) && head1.dir[0] > .2, '頭をつまむと、首と頭が回って、その方向を見る', JSON.stringify({ head0, head1 }));
    const gd = await page.evaluate(() => { const E = figeditPreview(), g = figeditGazeWorld(E), sk = fig3dFigure(E.model).skeleton; return Math.hypot(...g.point.map((v, i) => v - poseFaceCenter(E.pose, sk)[i])); });
    check(near(gd, .3, 1e-6), '視線の点は、顔の中心から顔の前方0.3mにある', gd);
    // 届かない所へ動かしても、腕を伸ばした所まで（例外なし）
    const far = await handle('leftHand'); await drag(far, 500, 0);
    const sh = await joint('leftUpperArm'), lh = await joint('leftHand');
    const armMax = await page.evaluate(() => { const R = fig3dFigure(FIGEDIT.draft.model).skeleton.rest; return Math.hypot(...R.leftUpperArm.map((v, i) => v - R.leftLowerArm[i])) + Math.hypot(...R.leftLowerArm.map((v, i) => v - R.leftHand[i])); });
    check(Math.hypot(...lh.map((v, i) => v - sh[i])) <= armMax + 1e-3, '届かない所へ動かしても、届く一番遠い所まで（腕の長さを超えない）', JSON.stringify({ sh, lh, armMax }));
    // 腰：足は床に置いたまま、膝を曲げてしゃがむ
    const feet0 = await page.evaluate(() => { const J = poseJoints(FIGEDIT.draft.pose, fig3dFigure(FIGEDIT.draft.model).skeleton); return { l:J.joints.leftFoot, r:J.joints.rightFoot, root:(FIGEDIT.draft.pose.root && FIGEDIT.draft.pose.root.position) || [0, 0, 0], knees:[J.joints.leftLowerLeg, J.joints.rightLowerLeg] }; });
    const hipHandle = await handle('hips');
    await drag(hipHandle, 0, 40);
    const feet1 = await page.evaluate(() => { const J = poseJoints(FIGEDIT.draft.pose, fig3dFigure(FIGEDIT.draft.model).skeleton); return { l:J.joints.leftFoot, r:J.joints.rightFoot, root:(FIGEDIT.draft.pose.root && FIGEDIT.draft.pose.root.position) || [0, 0, 0], knees:[J.joints.leftLowerLeg, J.joints.rightLowerLeg] }; });
    const d3 = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    check(d3(feet0.l, feet1.l) < 1e-3 && d3(feet0.r, feet1.r) < 1e-3 && feet1.root[1] < feet0.root[1] && !JSONeq(feet0.knees, feet1.knees),
      '腰の点を下げると、足は床のまま膝が曲がってしゃがむ（手は体と一緒に動く）', JSON.stringify({ feet0, feet1 }));
    // 肘：曲げた腕で、手首はそのまま、肘の向きだけ変える
    await page.evaluate(() => document.querySelector('#fe-shelf [data-pose="block"]').click());
    await frames();
    const el0 = await joint('leftLowerArm'), wr0 = await joint('leftHand'), eh = await handle('leftLowerArm');
    await drag(eh, 45, 0);
    const el1 = await joint('leftLowerArm'), wr1 = await joint('leftHand');
    check(d3(el0, el1) > .01 && d3(wr0, wr1) > .01, '肘の点を普通に引くと、上腕が回って肘が動き、手首もその先についてくる', JSON.stringify({ el0, el1, wr0, wr1 }));
    // Shift は手首を固定して肘を軸のまわりに回す。円を真横から見ると横のドラッグでは動かないので、円の接線方向へ引く
    const tangent = async (side, lower, upper, end) => page.evaluate(({ side, lower, upper, end }) => {
      const E = figeditPreview(), sk = fig3dFigure(E.model).skeleton, J = poseJoints(E.pose, sk), S = J.joints[upper], W = J.joints[end], E0 = J.joints[lower];
      const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0), nrm = a => { const n = Math.hypot(...a); return n ? a.map(v => v / n) : a; };
      const ax = nrm(sub(W, S)), t = dot(sub(E0, S), ax), C = S.map((v, i) => v + ax[i] * t), u = nrm(sub(E0, C));
      const v = nrm([ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]]);
      const r = Math.hypot(...sub(E0, C)), Ep = C.map((x, i) => x + u[i] * Math.cos(.4) * r + v[i] * Math.sin(.4) * r);
      const a = figeditWorldBox(E, E0), b = figeditWorldBox(E, Ep), d = [b[0] - a[0], b[1] - a[1]], n = Math.hypot(...d) || 1;
      return { dx:d[0] / n * 50, dy:d[1] / n * 50 };
    }, { side, lower, upper, end });
    const wr2 = await joint('leftHand'), el2 = await joint('leftLowerArm'), te = await tangent('left', 'leftLowerArm', 'leftUpperArm', 'leftHand');
    await drag(await handle('leftLowerArm'), te.dx, te.dy, true);
    const wr3 = await joint('leftHand'), el3 = await joint('leftLowerArm');
    check(d3(wr2, wr3) < 1e-3 && d3(el2, el3) > 1e-3, 'Shift＋ドラッグは手首を固定したまま肘の向きだけ変える（F4）', JSON.stringify({ el2, el3, wr2, wr3 }));
    const kn0 = await joint('leftLowerLeg'), an0 = await joint('leftFoot'), kh = await handle('leftLowerLeg');
    await drag(kh, 35, 0);
    const kn1 = await joint('leftLowerLeg'), an1 = await joint('leftFoot');
    check(d3(kn0, kn1) > .01 && d3(an0, an1) > .01, '膝の点を普通に引くと、腿が回って膝が動き、足首もその先についてくる', JSON.stringify({ kn0, kn1, an0, an1 }));
    const an2 = await joint('leftFoot'), kn2 = await joint('leftLowerLeg'), tk = await tangent('left', 'leftLowerLeg', 'leftUpperLeg', 'leftFoot');
    await drag(await handle('leftLowerLeg'), tk.dx, tk.dy, true);
    const an3 = await joint('leftFoot'), kn3 = await joint('leftLowerLeg');
    check(d3(an2, an3) < 1e-3 && d3(kn2, kn3) > 1e-3, 'Shift＋ドラッグは足首を固定したまま膝の向きだけ変える（F4）', JSON.stringify({ kn2, kn3, an2, an3 }));
  }

  console.log('\n--- 2b. どの向きでも、右に引けば点が右へ動く ---');
  {
    const cams = [{ n:'正面', yaw:0, pitch:0 }, { n:'斜め', yaw:35, pitch:5 }, { n:'横', yaw:90, pitch:0 },
      { n:'背面', yaw:180, pitch:0 }, { n:'上から', yaw:0, pitch:45 }, { n:'下から', yaw:0, pitch:-30 }];
    const keys = ['leftHand', 'leftLowerArm', 'leftFoot', 'leftLowerLeg', 'hips', 'gaze'];
    const bad = [];
    for (const cam of cams) for (const facing of ['right', 'left']) for (const key of keys){
      if (key === 'gaze' && cam.n === '下から') continue;   // 視線は現在の向きから100度までの制限に当たる
      await resetCase(cam, facing);
      const before = await handle(key), r = await page.evaluate(() => document.getElementById('figedit-canvas').getBoundingClientRect()), local = [before[0] - r.left, before[1] - r.top];
      if (local[0] < 0 || local[1] < 0 || local[0] > r.width || local[1] > r.height){ bad.push(`${cam.n}/${facing}/${key}:画面外`); continue; }
      await dragHold(before, 35, -30);
      const sel = await page.evaluate(() => FIGEDIT.drag && FIGEDIT.drag.key), after = await handle(key);
      await page.mouse.up();
      if (sel !== key) bad.push(`${cam.n}/${facing}/${key}:別の点(${sel})`);
      else if (/Lower(Arm|Leg)$/.test(key) ? after[0] < before[0] - 2 : !(after[0] > before[0] + 2 && after[1] < before[1] - 2)) bad.push(`${cam.n}/${facing}/${key}:${before}->${after}`);
    }
    check(bad.length === 0, '6つの点 × 6カメラ × 左右反転：右・上に引くと、画面で右・上へ動く', bad.slice(0, 8).join(' / '));
  }

  console.log('\n--- 2c. 腰を離すと中央に戻る ---');
  {
    await resetCase({ yaw:0, pitch:0 }, 'right');
    const hh = await handle('hips'), pan0 = await page.evaluate(() => [FIGEDIT.view.panX, FIGEDIT.view.panY]);
    await drag(hh, 0, 25);
    await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
    const panSmall = await page.evaluate(() => [FIGEDIT.view.panX, FIGEDIT.view.panY]);
    check(JSONeq(pan0, panSmall), '画面の中に収まっている操作では、離したあとに画面が自動で動かない（F6）', JSON.stringify({ pan0, panSmall }));
    // 拡大・平行移動のあとは、表示に zoom と pan を掛けた範囲で「枠から出たか」を見る
    const keepCase = async (z, px, py, dy, center) => {
      await resetCase({ yaw:0, pitch:0 }, 'right');
      await page.evaluate(({ z, px, py, center }) => {
        FIGEDIT.view = { zoom:z, panX:px, panY:py };
        if (center){ const q = figeditHandleScreen('hips'), b = FIGEDIT.box; FIGEDIT.view.panX = b.x + b.w / 2 - q[0]; FIGEDIT.view.panY = b.y + b.h / 2 - q[1]; }
        figeditRender();
      }, { z, px, py, center });
      const pre = await page.evaluate(() => {
        const E = figeditPreview(), b = figureBounds(E, FIGEDIT.box), box = FIGEDIT.box, v = FIGEDIT.view;
        const x = v.panX + b.x * v.zoom, y = v.panY + b.y * v.zoom, w = b.w * v.zoom, h = b.h * v.zoom;
        return { out:x < 0 || x + w > FIGEDIT.canvasW || y < 0 || y + h > FIGEDIT.canvasH, pan:[v.panX, v.panY] };   // 見えている範囲は3Dの枠そのもの
      });
      const hh = await handle('hips'); await drag(hh, 0, dy);
      await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
      const post = await page.evaluate(() => [FIGEDIT.view.panX, FIGEDIT.view.panY]);
      return { out:pre.out, moved:!JSONeq(pre.pan, post), pan:pre.pan, post };
    };
    const kPan = await keepCase(1, 300, 0, -10, false);
    check(kPan.out && kPan.moved, '平行移動で人形が枠の外にあるときは、離すと中央へ寄せる（F6）', JSON.stringify(kPan));
    const kSmall = await keepCase(.5, 0, 0, 10, false);
    check(!kSmall.out && !kSmall.moved, '拡大しても人形が枠の中にあるときは、離しても画面が動かない（F6）', JSON.stringify(kSmall));
    const kZoom = await keepCase(1.3, -120.6, -200, -10, false);
    check(kZoom.out && kZoom.moved, '拡大して人形が枠の外にあるときは、離すと中央へ寄せる（F6）', JSON.stringify(kZoom));
    const kBig = await keepCase(2, 0, 0, -30, true);
    check(kBig.out && kBig.moved, '2倍で人形が枠より大きくても、離すと中央へ寄せる（F6）', JSON.stringify(kBig));
    await resetCase({ yaw:0, pitch:0 }, 'right');
    const hh2 = await handle('hips'); await drag(hh2, 0, 420);
    await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
    const st = await page.evaluate(() => { const q = figeditHandleScreen('hips'), b = FIGEDIT.box; return { q, cx:b.x + b.w / 2, cy:b.y + b.h / 2, w:b.w, h:b.h }; });
    check(Math.abs(st.q[0] - st.cx) <= st.w * .1 && Math.abs(st.q[1] - st.cy) <= st.h * .1, '腰を大きく動かして離すと、人形の中心が画面の中央20%に戻る', JSON.stringify(st));
    // 中央に戻すボタンと、何もない所のダブルクリック
    await page.evaluate(() => { FIGEDIT.view.zoom = 2; FIGEDIT.view.panX = 80; FIGEDIT.view.panY = 40; figeditRender(); });
    await page.click('#figedit-center');
    await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
    const b1 = await page.evaluate(() => ({ z:FIGEDIT.view.zoom, q:figeditHandleScreen('hips'), b:FIGEDIT.box }));
    const centered = a => Math.abs(a.q[0] - (a.b.x + a.b.w / 2)) <= a.b.w * .1 && Math.abs(a.q[1] - (a.b.y + a.b.h / 2)) <= a.b.h * .1;
    check(b1.z === 2 && centered(b1), '「中央に戻す」は、拡大率を保ったまま人形を中央へ戻す', JSON.stringify(b1));
    await page.evaluate(() => { FIGEDIT.view.zoom = 2; FIGEDIT.view.panX = 80; FIGEDIT.view.panY = 40; figeditRender(); });
    const r = await page.evaluate(() => document.getElementById('figedit-canvas').getBoundingClientRect());
    await page.mouse.dblclick(r.left + 12, r.top + 12);
    await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
    const b2 = await page.evaluate(() => ({ z:FIGEDIT.view.zoom, q:figeditHandleScreen('hips'), b:FIGEDIT.box }));
    check(b2.z === 2 && centered(b2), '何もない所のダブルクリックでも、拡大率を保ったまま中央へ戻る', JSON.stringify(b2));
    await page.click('#figedit-zoom1');
    await page.waitForFunction(() => !FIGEDIT.followRaf && !FIGEDIT.follow, { timeout:1500 }).catch(() => {});
    const b3 = await page.evaluate(() => ({ z:FIGEDIT.view.zoom, q:figeditHandleScreen('hips'), b:FIGEDIT.box }));
    check(b3.z === 1 && centered(b3), '「等倍」ボタンで、等倍に戻して中央へ寄せる', JSON.stringify(b3));
  }

  console.log('\n--- 3. 体の傾き ---');
  {
    await page.evaluate(() => { FIGEDIT.draft.pose = figureFromPose('stand', { model:FIGEDIT.draft.model }).pose; FIGEDIT.draft.preset = 'stand'; FIGEDIT.view = { zoom:1, panX:0, panY:0 }; FIGEDIT.history = []; FIGEDIT.redo = []; figeditSyncAll(); figeditRender(); });
    await page.evaluate(() => figeditSetMode('easy'));
    for (const [id, kind] of [['fe-twist', 'twist'], ['fe-bend', 'bend'], ['fe-lean', 'lean']]){
      const before = await page.evaluate(() => ({ s:FIGEDIT.draft.pose.bones.spine || null, c:FIGEDIT.draft.pose.bones.chest || null })), u = await page.evaluate(() => FIGEDIT.history.length);
      await setSlider(id, 30);
      const after = await page.evaluate(() => ({ s:FIGEDIT.draft.pose.bones.spine || null, c:FIGEDIT.draft.pose.bones.chest || null }));
      const h = await page.evaluate(() => FIGEDIT.history.length);
      check(!JSONeq(before.s, after.s) && !JSONeq(before.c, after.c) && h === u + 1,
        `体の「${kind}」スライダーで背骨と胸が傾き、undo 1段`, JSON.stringify({ before, after, u, h }));
    }
    const vals = await page.evaluate(() => ['fe-twist', 'fe-bend', 'fe-lean'].map(id => +document.getElementById(id).value));
    check(vals.every(v => Math.abs(v - 30) <= 1), '傾きのスライダーは、動かした角度をそのまま表示する（0に戻さない）', JSON.stringify(vals));
    await page.evaluate(() => document.querySelector('#fe-shelf [data-pose="look"]').click());
    const lookVals = await page.evaluate(() => ['fe-twist', 'fe-bend', 'fe-lean'].map(id => +document.getElementById(id).value));
    check(lookVals.some(v => Math.abs(v) > 1), '棚の「振り向く」を選ぶと、体の傾きのつまみがその姿勢の値になる', JSON.stringify(lookVals));
  }

  console.log('\n--- 4. 棚・undo/redo・反転 ---');
  {
    await page.evaluate(() => document.querySelector('#fe-shelf [data-pose="slash"]').click());
    const sh = await page.evaluate(() => ({ preset:FIGEDIT.draft.preset, props:FIGEDIT.draft.props }));
    await page.evaluate(() => document.getElementById('fe-undo').click());
    const back = await page.evaluate(() => FIGEDIT.draft.preset);
    check(sh.preset === 'slash' && sh.props.includes('sword') && back !== 'slash', '絵付きの棚からポーズを選べ、元に戻すで戻る', JSON.stringify({ sh, back }));
    await page.evaluate(() => document.getElementById('fe-redo').click());
    const re = await page.evaluate(() => FIGEDIT.draft.preset);
    check(re === 'slash', 'やり直すで棚のポーズに戻る');
    const before = await page.evaluate(() => ({ l:FIGEDIT.draft.pose.bones.leftUpperArm || null, r:FIGEDIT.draft.pose.bones.rightUpperArm || null }));
    await page.evaluate(() => document.getElementById('fe-mirror').click());
    const after = await page.evaluate(() => ({ l:FIGEDIT.draft.pose.bones.leftUpperArm || null, r:FIGEDIT.draft.pose.bones.rightUpperArm || null }));
    const mir = q => q && [q[0], -q[1], -q[2], q[3]];
    check(mir(before.l) && JSONeq(after.r, mir(before.l)) && JSONeq(after.l, mir(before.r)), 'かんたんモードでも左右反転できる', JSON.stringify({ before, after }));
  }

  console.log('\n--- 5. くわしいへの切り替え ---');
  {
    await page.evaluate(() => document.querySelector('[data-figedit-mode2="detailed"]').click());
    const st = await page.evaluate(() => ({ m:FIGEDIT.mode, easy:!document.getElementById('figedit-panel-easy').hidden, detail:!document.getElementById('figedit-panel').hidden }));
    await page.evaluate(() => document.querySelector('[data-figedit-mode2="easy"]').click());
    const st2 = await page.evaluate(() => ({ m:FIGEDIT.mode, easy:!document.getElementById('figedit-panel-easy').hidden, detail:!document.getElementById('figedit-panel').hidden }));
    check(st.m === 'detailed' && !st.easy && st.detail && st2.m === 'easy' && st2.easy && !st2.detail, '「くわしい」で PR6 の操作パネル、戻すと「かんたん」', JSON.stringify({ st, st2 }));
  }

  console.log('\n--- 5b. 画面の移動（右ボタン・スペース）と持ち物のつまみ ---');
  {
    await page.evaluate(() => figeditSetMode('easy'));
    await frames();
    const cv = await page.evaluate(() => { const r = document.getElementById('figedit-canvas').getBoundingClientRect(); return { left:r.left, top:r.top }; });
    const u0 = await page.evaluate(() => FIGEDIT.history.length);
    await page.mouse.move(cv.left + 300, cv.top + 200);
    await page.mouse.down({ button:'right' });
    await page.mouse.move(cv.left + 340, cv.top + 230, { steps:6 });
    await page.mouse.up({ button:'right' });
    await frames();
    const pan = await page.evaluate(() => ({ x:FIGEDIT.view.panX, y:FIGEDIT.view.panY, u:FIGEDIT.history.length }));
    check(Math.abs(pan.x) > 10 && Math.abs(pan.y) > 10 && pan.u === u0, '右ボタンのドラッグで画面が動き、undo に載せない', JSON.stringify(pan));
    await page.keyboard.down(' ');
    await page.mouse.move(cv.left + 300, cv.top + 200);
    await page.mouse.down();
    await page.mouse.move(cv.left + 270, cv.top + 200, { steps:6 });
    await page.mouse.up();
    await page.keyboard.up(' ');
    await frames();
    const pan2 = await page.evaluate(() => ({ x:FIGEDIT.view.panX, y:FIGEDIT.view.panY }));
    check(pan2.x <= pan.x - 10, 'スペースキーを押しながらのドラッグでも画面が動く', JSON.stringify(pan2));
    await page.evaluate(() => { FIGEDIT.view.zoom = 1; FIGEDIT.view.panX = 0; FIGEDIT.view.panY = 0; figeditSchedule(); });
    // 持ち物のつまみ：剣を持たせると prop の点が出て、ドラッグで剣の向きが変わり undo 1段
    // 剣は長いので、等倍では先が枠の外に出る姿勢がある。少し引いて（60%）先まで見える状態でつまむ
    await page.evaluate(() => { FIGEDIT.draft.props = ['sword']; FIGEDIT.view = { zoom:.6, panX:FIGEDIT.canvasW * .2, panY:FIGEDIT.canvasH * .2 }; figeditSyncAll(); figeditSchedule(); });
    await frames();
    const has = await page.evaluate(() => figeditHandles().some(h => h.key === 'prop:sword'));
    check(has, '剣を持たせると、剣の先に向きをつまむ点が出る');
    const s0 = await page.evaluate(() => ({ a:figurePropAngle(FIGEDIT.draft, 'sword'), p:FIGEDIT.draft.preset, pose:FIGEDIT.draft.pose }));
    const pt = await page.evaluate(() => { const q = figeditHandleScreen('prop:sword'), r = document.getElementById('figedit-canvas').getBoundingClientRect(); return [r.left + q[0], r.top + q[1]]; });
    const u1 = await page.evaluate(() => FIGEDIT.history.length);
    await drag(pt, 30, -25);
    const s1 = await page.evaluate(() => ({ a:figurePropAngle(FIGEDIT.draft, 'sword'), p:FIGEDIT.draft.preset, pose:FIGEDIT.draft.pose, u:FIGEDIT.history.length }));
    const after = await page.evaluate(() => { const q = figeditHandleScreen('prop:sword'), r = document.getElementById('figedit-canvas').getBoundingClientRect(); return [r.left + q[0], r.top + q[1]]; });
    const gap = Math.hypot(after[0] - (pt[0] + 30), after[1] - (pt[1] - 25));
    check(gap <= 3, `剣の点は、手を中心とする球の上でカーソルについてくる（差 ${gap.toFixed(1)}px）`);
    check(Math.hypot(s1.a[0] - s0.a[0], s1.a[1] - s0.a[1]) > 1 && s1.u === u1 + 1 && s1.p === s0.p && JSONeq(s1.pose, s0.pose),
      '剣の点をつまむと、向きが変わり、undo 1段（骨の姿勢は変わらない）', JSON.stringify({ s0: { a:s0.a, p:s0.p }, s1: { a:s1.a, p:s1.p, u:s1.u } }));
    await page.evaluate(() => figeditSetMode('detailed'));
    const rows = await page.evaluate(() => [...document.querySelectorAll('[data-figedit-prop]')].map(x => x.dataset.figeditProp));
    check(rows.join() === 'sword:v,sword:h', 'くわしいモードに、持っている持ち物の向きのスライダーが上下・左右の2本出る', JSON.stringify(rows));
    await page.evaluate(() => figeditSetMode('easy'));
  }

  console.log('\n--- 6. 完了・キャンセル ---');
  {
    const before = await page.evaluate(() => JSON.stringify(FIGEDIT.draft.pose));
    const baseBefore = await page.evaluate(() => JSON.stringify(FIGEDIT.base.pose));
    await page.evaluate(() => { window.__u = undoStack.length; document.getElementById('figedit-done').click(); });
    await page.waitForFunction(() => document.getElementById('figedit-modal').hidden);
    const done = await page.evaluate(() => { const L = state.panels[3].layers.find(x => x.id === window.__feLayer); return { pose:JSON.stringify(L.pose), undo:undoStack.length - window.__u }; });
    check(done.pose === before && done.pose !== baseBefore && done.undo === 1, '完了で figure set が1回（undo 1段）で、編集した姿勢が層に入る', JSON.stringify({ applied:done.pose === before, changed:done.pose !== baseBefore, undo:done.undo }));
    const state0 = await page.evaluate(async () => JSON.stringify(await KomaAPI.call('state', { detail:true })));
    await page.evaluate(() => { state.sel = { kind:'panel', i:3 }; state.selLayer = window.__feLayer; syncInspector(); render(); openPalette('pal-figure'); openFigureEditor(selectedFigure()); });
    await frames();
    const hh = await handle('gaze'); await drag(hh, 40, 0);
    await page.evaluate(() => { window.__u = undoStack.length; document.getElementById('figedit-cancel').click(); });
    const cancel = await page.evaluate(async () => ({ hidden:document.getElementById('figedit-modal').hidden, state:JSON.stringify(await KomaAPI.call('state', { detail:true })), undo:undoStack.length - window.__u }));
    check(cancel.hidden && cancel.state === state0 && cancel.undo === 0, 'キャンセルは作品・undo を変えない', JSON.stringify({ hidden:cancel.hidden, undo:cancel.undo }));
  }

  console.log('\n--- 7. KomaAPI の ik ---');
  {
    const r = await page.evaluate(async () => {
      const id = window.__feLayer, L = state.panels[3].layers.find(x => x.id === id), sk = fig3dFigure(L.model).skeleton, J = poseJoints(L.pose, sk);
      const S = J.joints.rightUpperArm, t = [S[0] - .1, S[1] - .2, S[2] + .35], u = undoStack.length;
      const a = await KomaAPI.call('figure', { action:'set', layerId:id, ik:{ rightHand:t } });
      const L2 = state.panels[3].layers.find(x => x.id === id), J2 = poseJoints(L2.pose, sk), h = J2.joints.rightHand;
      // コマの中の位置・大きさ・左右反転・カメラを変えても、同じ ik は同じポーズになる
      const a3 = await KomaAPI.call('figure', { action:'set', layerId:id, x:100, scale:200, facing:'left', pose:{ camera:{ yaw:90, pitch:10, fov:30 } }, ik:{ rightHand:t } });
      const L4 = state.panels[3].layers.find(x => x.id === id), J4 = poseJoints(L4.pose, sk);
      const same = Object.keys(J2.joints).every(b => Math.hypot(...J2.joints[b].map((v, i) => v - J4.joints[b][i])) < 1e-5);
      // 腰・肘・膝の向きも指定できる
      const a2 = await KomaAPI.call('figure', { action:'set', layerId:id, ik:{ hips:[0, .9, 0], leftFoot:[.09, .08, 0], rightFoot:[-.09, .08, 0], leftElbowPole:[.5, 0, -1], rightKneePole:[0, 0, 1] } });
      const L3 = state.panels[3].layers.find(x => x.id === id), J3 = poseJoints(L3.pose, sk), hip = J3.joints.hips, lf = J3.joints.leftFoot, rf = J3.joints.rightFoot;
      const bad = await KomaAPI.call('figure', { action:'set', layerId:id, ik:{ rightHand:[1, 2] } });
      const d = (x, y) => Math.hypot(...x.map((v, i) => v - y[i]));
      return { ok:a.ok && a2.ok && a3.ok, undo:undoStack.length - u, t, h, dist:d(h, t), hip, lf, rf, hipOk:d(hip, [0, .9, 0]) < 1e-3, footOk:d(lf, [.09, .08, 0]) < 1e-3 && d(rf, [-.09, .08, 0]) < 1e-3,
        same, bad:bad.ok === false && bad.error.code === 'BAD_FIGURE' };
    });
    check(r.ok && r.dist < 1e-3 && r.undo >= 1 && r.hipOk && r.footOk && r.same && r.bad,
      'KomaAPI の ik：手首・腰・足・肘/膝の向きを指定でき、コマの位置・大きさ・左右反転・カメラを変えても同じポーズ。不正な値は BAD_FIGURE',
      JSON.stringify(r));
  }

  console.log('\n--- 8. 文言 ---');
  {
    const miss = await page.evaluate(() => {
      const keys = ['かんたん', 'くわしい', 'つまんで動かす', '中央に戻す', '体の傾き', 'ひねり', '前かがみ／反る', '横に傾く',
        '点をドラッグすると関節がついてきます。肘と膝は自然に曲がります。',
        '棚のポーズを選んでから、点で手直しできます。',
        '点をドラッグ／空所をドラッグでカメラ／ホイールで拡大', '3Dの人形。点をドラッグして動かします'];
      return ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'].flatMap(l => keys.filter(k => !(k in I18N[l])).map(k => l + ':' + k));
    });
    check(!miss.length, 'かんたんモードの文言が7言語の辞書にそろう', miss.slice(0, 12).join(' '));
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
