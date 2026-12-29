/**
 * ポーズ編集の「かんたん」モードの追従の測定（監査 REPORT.md と同じ条件）。
 * 立つ・歩く × 4カメラ × 10点 × 上下左右60px = 320回。Dora・左右反転なし・等倍・制限あり。
 * 点の選択が目的どおりか、カーソルと点の差（px）を測る。届く範囲は 3px 以内を合格にする。
 *
 * 使い方: node tools/test/figure3d-easy-follow.mjs（要 Chromium）
 */
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
let failures = 0;
const check = (cond, name, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!cond) failures++; };
const POINTS = ['leftHand', 'rightHand', 'leftLowerArm', 'rightLowerArm', 'leftFoot', 'rightFoot', 'leftLowerLeg', 'rightLowerLeg', 'hips', 'gaze'];
const CAMS = [{ n:'正面', yaw:0, pitch:0 }, { n:'斜め', yaw:35, pitch:5 }, { n:'横', yaw:90, pitch:0 }, { n:'背面', yaw:180, pitch:0 }];
const DIRS = [{ n:'左', dx:-60, dy:0 }, { n:'右', dx:60, dy:0 }, { n:'上', dx:0, dy:-60 }, { n:'下', dx:0, dy:60 }];
let browser = null;
try {
  browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
  const page = await browser.newPage({ viewport:{ width:1440, height:960 }, locale:'ja-JP' });
  const errs = []; collectPageErrors(page, errs);
  await page.goto(url.pathToFileURL(STUDIO).href); await page.waitForFunction(() => window.KOMA_READY);
  await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'v4ochi' });
    state.sel = { kind:'panel', i:3 }; syncInspector(); render(); openPalette('pal-figure');
    const r = await KomaAPI.call('figure', { action:'add', panelId:'p4', preset:'stand', model:'dora' });
    state.sel = { kind:'panel', i:3 }; state.selLayer = r.layerId; syncInspector(); render(); openFigureEditor(selectedFigure()); figeditSetMode('easy');
  });
  const results = [];
  for (const pose of ['stand', 'walk']) for (const cam of CAMS){
    for (const key of POINTS) for (const dir of DIRS){
      await page.evaluate(({ pose, cam }) => {
        if (FIGEDIT.followRaf){ cancelAnimationFrame(FIGEDIT.followRaf); FIGEDIT.followRaf = 0; } FIGEDIT.follow = null; FIGEDIT.drag = null;
        const F = figureFromPose(pose, { model:FIGEDIT.draft.model, facing:'right' });
        FIGEDIT.draft.pose = F.pose; FIGEDIT.draft.preset = pose; FIGEDIT.draft.facing = 'right';
        FIGEDIT.draft.pose.camera = { preset:'front', yaw:cam.yaw, pitch:cam.pitch, fov:30 };
        FIGEDIT.view = { zoom:1, panX:0, panY:0 }; figeditSyncAll(); figeditRender();
      }, { pose, cam });
      const s = await page.evaluate(key => { const q = figeditHandleScreen(key), r = document.getElementById('figedit-canvas').getBoundingClientRect(); return { q, c:[r.left + q[0], r.top + q[1]] }; }, key);
      await page.mouse.move(s.c[0], s.c[1]); await page.mouse.down();
      const pre = await page.evaluate(key => {
        const d = FIGEDIT.drag, E = figeditPreview(), q0 = figeditHandleScreen(key), other = d && d.key !== key, qs = other && figeditHandleScreen(d.key);
        const to = poseProjector(E.pose.camera), near = other && qs && Math.hypot(qs[0] - q0[0], qs[1] - q0[1]) <= 6;
        return { sel:d && d.key, overlap:!!near, front:!!near && to(figeditHandleWorld(E, d.key)).z <= to(figeditHandleWorld(E, key)).z + 1e-4 };
      }, key);
      await page.mouse.move(s.c[0] + dir.dx, s.c[1] + dir.dy, { steps:12 });
      const info = await page.evaluate(({ key, dx, dy }) => {
        const q = figeditHandleScreen(key), d = FIGEDIT.drag, E = figeditPreview(), sk = fig3dFigure(E.model).skeleton, J = poseJoints(E.pose, sk);
        let reach = false;
        if (d && d.mode === 'hips') reach = true;
        else if (d && d.mode === 'ik' && d.start){
          const z = FIGEDIT.view.zoom || 1, target = [0, 1, 2].map(i => d.start.world[i] + d.start.cam.right[i] * dx / z / d.start.sx + d.start.cam.up[i] * dy / z / d.start.sy);
          const side = d.bone.startsWith('left') ? 'left' : 'right', arm = d.bone.endsWith('Hand'), S = J.joints[side + (arm ? 'UpperArm' : 'UpperLeg')];
          const la = Math.hypot(...sk.rest[side + (arm ? 'LowerArm' : 'LowerLeg')].map((v, i) => v - sk.rest[side + (arm ? 'UpperArm' : 'UpperLeg')][i]));
          const lb = Math.hypot(...sk.rest[side + (arm ? 'Hand' : 'Foot')].map((v, i) => v - sk.rest[side + (arm ? 'LowerArm' : 'LowerLeg')][i]));
          reach = Math.hypot(...target.map((v, i) => v - S[i])) <= la + lb - 1e-3;
          // 制限（poseLimit）まで含めて届くか。届かない目標は3pxの対象にしない
          if (reach && d.startPose){
            const M = { leftHand:['leftUpperArm','leftLowerArm','leftHand'], rightHand:['rightUpperArm','rightLowerArm','rightHand'], leftFoot:['leftUpperLeg','leftLowerLeg','leftFoot'], rightFoot:['rightUpperLeg','rightLowerLeg','rightFoot'] }[d.bone];
            if (M){
              const pole = arm ? [side === 'left' ? .5 : -.5, 0, -1] : [0, 0, 1];
              const sol = poseTwoBoneIK(d.startPose, sk, M[0], M[1], M[2], target, pole, { limit:true });
              const end = poseJoints(sol, sk).joints[M[2]];
              reach = Math.hypot(...end.map((v, i) => v - target[i])) < 1e-3;
            }
          }
        } else if (d && d.mode === 'joint'){
          const upper = d.bone.replace('Lower', 'Upper'), S = J.joints[upper], ray = figeditRay(d.last);
          const la = Math.hypot(...sk.rest[d.bone].map((v, i) => v - sk.rest[upper][i])), oc = ray.eye.map((v, i) => v - S[i]), b = oc.reduce((s, v, i) => s + v * ray.dir[i], 0), c = oc.reduce((s, v) => s + v * v, 0) - la * la;
          reach = b * b - c >= 0;
        } else if (d && d.mode === 'gaze'){
          const fc = poseFaceCenter(E.pose, sk), ray = figeditRay(d.last), oc = ray.eye.map((v, i) => v - fc[i]), b = oc.reduce((s, v, i) => s + v * ray.dir[i], 0), c = oc.reduce((s, v) => s + v * v, 0) - .09;
          reach = b * b - c >= 0;
        }
        return { q, mode:d && d.mode, reach };
      }, { key, dx:dir.dx, dy:dir.dy });
      await page.mouse.up();
      const err = Math.hypot(info.q[0] - (s.q[0] + dir.dx), info.q[1] - (s.q[1] + dir.dy));
      results.push({ pose, cam:cam.n, key, dir:dir.n, sel:pre.sel, overlap:pre.overlap, front:pre.front, mode:info.mode, reach:info.reach, err });
    }
  }
  const all = results.map(r => r.err), overlaps = results.filter(r => r.sel !== r.key && r.overlap && r.front), sels = results.filter(r => r.sel !== r.key && !(r.overlap && r.front));
  const avg = all.reduce((a, b) => a + b, 0) / all.length, max = Math.max(...all);
  const reach = results.filter(r => r.reach && r.sel === r.key);
  const ravg = reach.reduce((a, b) => a + b.err, 0) / Math.max(1, reach.length), rmax = Math.max(...reach.map(r => r.err));
  check(sels.length === 0, `押した点が目的の点として選ばれる（重なった${overlaps.length}回は手前の点を選ぶ）`, JSON.stringify(sels.slice(0, 6)));
  check(reach.length > 0 && rmax <= 3, `届く範囲は、カーソルとの差が3px以内（最大 ${rmax.toFixed(2)}px・平均 ${ravg.toFixed(2)}px）`, JSON.stringify(reach.filter(r => r.err > 3).slice(0, 6)));
  check(!errs.length, '画面で例外が出ない', errs.join(' | '));
  console.log(`\n全320回：差の最大 ${max.toFixed(2)}px・平均 ${avg.toFixed(2)}px／選択の失敗 ${sels.length}回`);
  console.log(`届く範囲（${reach.length}回）：最大 ${rmax.toFixed(2)}px・平均 ${ravg.toFixed(2)}px／重なって手前を選んだ ${overlaps.length}回`);
  const groups = {};
  for (const r of results){ const k = r.key.replace(/^(left|right)/, ''); groups[k] = groups[k] || { n:0, ok:0, sum:0, max:0 };
    const g = groups[k]; g.n++; if (r.reach && r.sel === r.key){ g.ok++; g.sum += r.err; g.max = Math.max(g.max, r.err); } }
  for (const [k, g] of Object.entries(groups)) console.log(`  ${k}：届く ${g.ok}/${g.n}回・最大 ${g.max.toFixed(2)}px・平均 ${(g.sum / Math.max(1, g.ok)).toFixed(2)}px`);
} catch (e) {
  console.log('FAIL 例外: ' + (e && e.stack || e)); failures++;
} finally {
  if (browser) await browser.close();
}
console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
