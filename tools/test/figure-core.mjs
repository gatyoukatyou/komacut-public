/**
 * 人形（#76・3Dデッサン人形）の core 部分の試験。ブラウザを使わない。
 *
 *   1. 棚の全ポーズ × 人形 × 向き × 表示で、形の部品・持ち物などの部品・つまみ・外接矩形が有限の数で作れる。立つは立ちポーズ（poseStand）と同じ
 *   2. 左向きは右向きの鏡像になる（腰を通る縦線で反転。外接矩形とつまみを独立に反転して比べる）
 *   3. 置き方：立ち姿の身長がコマの高さの80%・床をコマの下端から4%上に置く・大きさを変えても床が動かない・棚のポーズを変えても位置は変わらない
 *   4. 当たり判定：腰・胸は当たり、外接矩形の外は当たらない。外した部位は当たらない
 *   5. normalizeFigure：不正な値は BAD_FIGURE。2Dの書き方は FIGURE_2D で、3Dの書き方を返す。入力も元の層も書き換えない。
 *      Pose JSON は渡したものだけ変わる（骨は渡した骨・null で回転なし・カメラは渡した値・preset はその角度）。直した点は warnings
 *   6. 古い2Dの人形の置き換え（figureFrom2d）：引き継ぐもの・引き継がないもの・壊れた値。
 *      棚のポーズは同じ id、手で動かしたポーズは立ち。足の裏の表（男女）と、足元を2Dの高さにそろえる figureOnSole
 *   7. コマ撮り：記録の検査・ある時刻の姿勢（骨は球面の補間・真ん中で切り替え・繰り返し）・2Dの書き方の記録は断る
 *   8. 持ち物の先のつまみ：持っている持ち物だけ・外した手には出ない。今の位置へ動かせば値は変わらず、30度回した先へ動かせば30度になる（回した姿・左向きでも）
 *   9. 両手持ち：もう片方の手が握る所へ届く（剣・銃・本）。届かなければ握る所へ向けて伸ばす。層の姿勢は書き換えない
 *  10. 持ち物などの部品：持ち物は手の奥行き・椅子は奥・漫符は手前。正面では持ち物の絵が2Dと同じ形（初めに持っていた手は元の向き、もう片方は鏡映し）。
 *      背中から見ると、顔の側の漫符は描かない
 *
 * 使い方: node tools/test/figure-core.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
C.fig3dAdoptModels({ props:Object.fromEntries(C.FIG3D_PROP_KINDS.map(k => [k, fs.readFileSync(path.join(root, 'docs/figure3d/models', `prop-${k}.glb`)).toString('base64')])) });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };
const box = { x:40, y:30, w:320, h:420 };
const fin = v => typeof v === 'number' && Number.isFinite(v);
const make = (raw = {}) => { const r = C.normalizeFigure({ preset:'stand', ...raw }); if (!r.ok) throw new Error(r.message); return r.layer; };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));

console.log('--- 1. 棚の全ポーズで描ける ---');
{
  let bad = [];
  for (const p of C.FIG_POSES) for (const model of C.FIG3D_BODIES) for (const facing of ['right', 'left']) for (const mode of ['line', 'silhouette']){
    const L = make({ preset:p.id, model, facing, mode, props:C.FIG_PROPS.map(x => x[0]), marks:C.FIG_MARKS.map(x => x[0]), chair:true });
    const body = C.figureBody(L), X = C.figureExtras(L, box), b = C.figureBounds(L, box), H = C.figureHandles(L, box);
    const nums = [...body.flatMap(q => [...q.fill, ...q.line]), b.x, b.y, b.w, b.h, ...Object.values(H).flat(), ...X.props.map(q => q.z)];
    if (!body.length || !nums.every(fin) || !(b.w > 0 && b.h > 0) || !X.back.length || !X.props.length || !X.front.length) bad.push(`${p.id}/${model}/${facing}/${mode}`);
  }
  check(bad.length === 0, `棚の ${C.FIG_POSES.length} ポーズ × 人形2 × 向き2 × 表示2 で、部品・外接矩形・つまみが有限の数`, bad.join(','));
  check(C.FIG_POSES.length === 19 && new Set(C.FIG_POSES.map(p => p.id)).size === 19 && C.FIG_POSES.every(p => C.FIG_GROUPS.some(g => g[0] === p.group)), '棚は19個（2Dの棚と同じ id）・分類は日常・戦う');
  check(JSON.stringify(make().pose.bones) === JSON.stringify(C.poseStand().bones), '立つ（stand）の骨は立ちポーズ（poseStand）と同じ');
  check(C.normalizeFigure({}).layer.preset === 'stand' && C.normalizeFigure({}).layer.model === 'watari' && C.normalizeFigure({}).layer.mode === 'line' && C.normalizeFigure({}).layer.face === true && C.normalizeFigure({}).layer.build === 0,
    '何も渡さないと、立つ・Watari・線画・アタリあり・体型0');
}

console.log('--- 2. 左向きは鏡像 ---');
{
  let worst = 0;
  for (const p of C.FIG_POSES){
    const R = make({ preset:p.id, props:['sword', 'book', 'shield'], x:17, y:-9 }), Lf = { ...R, facing:'left' };
    const a = C.figureBounds(R, box), b = C.figureBounds(Lf, box), ax = box.x + box.w / 2 + R.x;
    worst = Math.max(worst, Math.abs((2 * ax - (a.x + a.w)) - b.x), Math.abs(a.w - b.w), Math.abs(a.y - b.y), Math.abs(a.h - b.h));
    const hr = C.figureHandles(R, box), hl = C.figureHandles(Lf, box);
    for (const k of Object.keys(hr)) worst = Math.max(worst, Math.abs(2 * ax - hr[k][0] - hl[k][0]), Math.abs(hr[k][1] - hl[k][1]));
  }
  check(worst < 1e-6, '外接矩形とつまみは、腰（x）を通る縦の線で反転した位置', worst);
}

console.log('--- 3. 置き方 ---');
{
  const L = make(), b = C.figureBounds(L, box);
  check(Math.abs(b.h / box.h - .8) < .015, `立ち姿の身長はコマの高さの80%（${(b.h / box.h * 100).toFixed(1)}%）`);
  const g = C.figureGroundedOffset(L, box), G = { ...L, ...g }, f = C.figureBounds(G, box);
  check(Math.abs(f.y + f.h - (box.y + box.h * .96)) < box.h * .01 && Math.abs(f.x + f.w / 2 - (box.x + box.w / 2)) < 1, '床をコマの下端から4%上に、体の中心をコマの中央に置く', JSON.stringify([f.y + f.h, box.y + box.h * .96]));
  const sit = { ...G, ...C.figureFromPose('sit', G) }, jump = { ...G, ...C.figureFromPose('jump', G) };
  check(sit.x === G.x && sit.y === G.y, '棚のポーズを変えても位置（腰の点）は変わらない');
  { const S = { ...sit, ...C.figureGroundedOffset(sit, box) }, b = C.figureBounds(S, box), V = C.figurePlacement(S, box);
    check(b.y + b.h + 1.3 * V.lw <= box.y + box.h - 2, '座る：右足（線の外側まで）がコマの下端から出ない', JSON.stringify([b.y + b.h + 1.3 * V.lw, box.y + box.h])); }
  const jb = C.figureBounds({ ...jump, ...C.figureGroundedOffset(jump, box) }, box);
  check(jb.y + jb.h < box.y + box.h * .96 - 5, '跳ぶは床から浮いたまま置く（Pose JSON の root で腰を上げている）', jb.y + jb.h);
  const big = { ...G, scale:150 }, kept = { ...big, ...C.figureKeepFeet(G, big, box) }, fb = C.figureBounds(kept, box);
  check(Math.abs(fb.y + fb.h - (f.y + f.h)) < 1.5, '大きさを変えても床（足の裏）は動かない', JSON.stringify([fb.y + fb.h, f.y + f.h]));
  const side = { ...G, pose:{ ...G.pose, camera:{ yaw:90, pitch:0, fov:30 } } }, sb = C.figureBounds({ ...side, ...C.figureKeepFeet(G, side, box) }, box);
  check(Math.abs(sb.y + sb.h - (f.y + f.h)) < 2 && sb.w < f.w * .7, '横から見ても床は動かない（カメラの縦軸の回転。幅は細くなる）', JSON.stringify([sb.y + sb.h, f.y + f.h, sb.w, f.w]));
}

console.log('--- 4. 当たり判定 ---');
{
  const L = make(), V = C.figurePlacement(L, box), b = C.figureBounds(L, box);
  const chest = [V.ax, V.ay - V.k * .3];
  check(C.figureHit(L, box, [V.ax, V.ay], 0) && C.figureHit(L, box, chest, 0), '腰と胸は当たる');
  check(!C.figureHit(L, box, [b.x - 6, b.y + b.h / 2], 2) && !C.figureHit(L, box, [b.x + b.w / 2, b.y - 6], 2), '外接矩形の外は当たらない');
  check(C.figureHit(L, box, [b.x - 1, b.y + b.h * .5], 0) === false && C.figureHit(L, box, [b.x - 1, b.y + b.h * .5], 30), '余裕（tol）の分だけ外でも当たる');
  const headC = [V.ax, V.oy + C.poseProjector(L.pose.camera)([0, 1.62, 0]).y * V.k];
  check(C.figureHit(L, box, headC, 0) && !C.figureHit({ ...L, missing:['head'] }, box, headC, 0), '頭は当たり、外すと当たらない');
}

console.log('--- 5. normalizeFigure ---');
{
  const base = make({ props:['sword'], marks:['sweat'] }), snap = JSON.stringify(base);
  const bad = [
    [null, 'BAD_FIGURE'], [[], 'BAD_FIGURE'], [{ kind:'image' }, 'BAD_FIGURE'], [{ preset:'dance' }, 'BAD_FIGURE'], [{ model:'male' }, 'BAD_FIGURE'], [{ mode:'glow' }, 'BAD_FIGURE'],
    [{ facing:'up' }, 'BAD_FIGURE'], [{ scale:'big' }, 'BAD_FIGURE'], [{ build:Infinity }, 'BAD_FIGURE'], [{ face:1 }, 'BAD_FIGURE'], [{ marks:['tears'] }, 'BAD_FIGURE'],
    [{ props:'sword' }, 'BAD_FIGURE'], [{ missing:['tail'] }, 'BAD_FIGURE'], [{ propHands:{ flower:'both' } }, 'BAD_FIGURE'], [{ propHands:{ sword:'mouth' } }, 'BAD_FIGURE'],
    [{ propHands:[] }, 'BAD_FIGURE'], [{ pose:7 }, 'BAD_FIGURE'], [{ id:'' }, 'BAD_FIGURE'], [{ hat:true }, 'BAD_FIGURE'], [{ motion:{ keys:'x' } }, 'BAD_FIGURE_MOTION'],
    [{ body:'female' }, 'FIGURE_2D'], [{ joints:{ armNear:[90, 0] } }, 'FIGURE_2D'], [{ turn:.5 }, 'FIGURE_2D'], [{ bodyYaw:90 }, 'FIGURE_2D'], [{ faceYaw:.3 }, 'FIGURE_2D'],
    [{ facePitch:.3 }, 'FIGURE_2D'], [{ roll:90 }, 'FIGURE_2D'], [{ pose:'walk' }, 'FIGURE_2D'], [{ propHands:{ sword:'near' } }, 'FIGURE_2D'], [{ missing:['armFar'] }, 'FIGURE_2D'],
    [{ motion:{ keys:[{ joints:{ torso:5 } }] } }, 'FIGURE_2D'],
  ];
  const wrong = bad.filter(([raw, code]) => { const r = C.normalizeFigure(raw, base); return r.ok || r.code !== code || !r.message || !r.hint; }).map(([raw]) => JSON.stringify(raw));
  check(wrong.length === 0, `不正な値 ${bad.length} 通りは断る（2Dの書き方は FIGURE_2D）`, wrong.join(' '));
  const h = C.normalizeFigure({ joints:{} }).hint, hp = C.normalizeFigure({ pose:'run' }).hint;
  check(/pose:\{bones/.test(h) && /preset:'walk'/.test(h) && /preset/.test(hp) && /run/.test(hp), '2Dの書き方の hint に3Dの書き方（Pose JSON・preset）', h + ' / ' + hp);
  check(JSON.stringify(base) === snap, '検査しても元の層を書き換えない');
  const raw = { pose:{ bones:{ head:[0, .259, 0, .966] } } }, rs = JSON.stringify(raw), r = C.normalizeFigure(raw, base);
  check(JSON.stringify(raw) === rs && r.ok && r.layer.preset === 'custom', '骨を渡すと custom。入力も書き換えない');
  check(JSON.stringify(Object.keys(r.layer.pose.bones)) === JSON.stringify(['head', 'leftUpperArm', 'rightUpperArm']), '渡した骨だけ変わり、ほかの骨はそのまま', JSON.stringify(r.layer.pose.bones));
  const n = C.normalizeFigure({ pose:{ bones:{ leftUpperArm:null } } }, r.layer).layer;
  check(!n.pose.bones.leftUpperArm && n.pose.bones.head && n.pose.bones.rightUpperArm, 'null の骨は回転なしに戻す');
  const cam = C.normalizeFigure({ pose:{ camera:{ pitch:20 } } }, C.normalizeFigure({ pose:{ camera:{ yaw:90, fov:0 } } }, base).layer).layer;
  check(cam.pose.camera.yaw === 90 && cam.pose.camera.pitch === 20 && cam.pose.camera.fov === 0 && cam.preset === 'stand', 'カメラは渡した値だけ変わり、カメラだけなら棚のポーズのまま', JSON.stringify([cam.pose.camera, cam.preset]));
  const pr = C.normalizeFigure({ pose:{ camera:{ preset:'side' } } }, cam).layer.pose.camera;
  check(pr.preset === 'side' && pr.yaw === 90 && pr.pitch === 0 && pr.fov === 0, 'カメラの preset を渡すとその角度（fov は保つ）', JSON.stringify(pr));
  const w = C.normalizeFigure({ pose:{ bones:{ head:[0, 0, 0, 2], tail:[0, 0, 0, 1] }, camera:{ pitch:120 } } }, base);
  check(w.ok && JSON.stringify(w.warnings.map(x => x.code + ':' + x.path)) === JSON.stringify(['POSE_UNKNOWN_BONE:pose.bones.tail', 'POSE_QUAT_NORMALIZED:pose.bones.head', 'POSE_CLAMPED:pose.camera.pitch']),
    'Pose JSON を直した点は warnings（path は pose. から）', JSON.stringify(w.warnings));
  const pre = C.normalizeFigure({ preset:'slash' }, { ...cam, propHands:{ book:'right' }, propAngles:{ sword:{ v:-10, h:30 } }, x:12 }).layer;
  check(pre.preset === 'slash' && pre.props.includes('sword') && !pre.propHands && JSON.stringify(pre.propAngles) === JSON.stringify({ sword:{ v:50 } }) && pre.x === 12 && pre.pose.camera.yaw === 90,
    '棚のポーズを選ぶと骨・持ち物・持つ手・持ち物の向きはそのポーズの値、位置とカメラは保つ', JSON.stringify([pre.props, pre.propHands, pre.propAngles, pre.pose.camera]));
  const ph = C.normalizeFigure({ propHands:{ sword:'left', book:'right' } }, base).layer;
  check(JSON.stringify(ph.propHands) === JSON.stringify({ sword:'left', book:'right' }) && !C.normalizeFigure({ propHands:{ sword:'right' } }, ph).layer.propHands.sword && !C.normalizeFigure({ propHands:null }, ph).layer.propHands,
    '持つ手：初めの手と同じなら持たない・null で戻す');
  const cl = C.normalizeFigure({ scale:9999, opacity:-5, build:3, propAngles:{ sword:{ v:400, h:-999 } } }, base).layer;
  check(cl.scale === C.FIG_SCALE_MAX && cl.opacity === 0 && cl.build === 1 && cl.propAngles.sword.v === 180 && cl.propAngles.sword.h === -180, '範囲の外は端にそろえる');
  check(JSON.stringify(C.normalizeFigure({ marks:['gloom', 'sweat', 'gloom'] }).layer.marks) === JSON.stringify(['sweat', 'gloom']), '漫符は重なりを除き、一覧の順');
  const again = C.normalizeFigure(C.figureFields(pre), pre);
  check(again.ok && JSON.stringify(C.figureFields(again.layer)) === JSON.stringify(C.figureFields(pre)) && !again.warnings.length, '整えた値をもう一度通しても変わらない（冪等）');
}

console.log('--- 6. 古い2Dの人形の置き換え ---');
{
  const old = { kind:'figure', id:'l9', pose:'walk', body:'female', facing:'left', joints:{ torso:5, armNear:[90, 10] }, turn:.8, bodyYaw:120, faceYaw:.5, facePitch:.2, roll:30,
    scale:120, x:30, y:-12, opacity:70, visible:false, clip:false, marks:['sweat', 'gloom'], props:['sword', 'book', 'shield', 'gun'], propHands:{ sword:'far', book:'both', shield:'near' },
    missing:['armFar', 'legNear', 'head'], chair:true, swordAngle:-20, gunAngle:15, flowerAngle:3, bookAngle:-7, shieldAngle:9, motion:{ keys:[{ pose:'stand' }, { pose:'run' }], smooth:true, step:500 } };
  const L = C.figureFrom2d(structuredClone(old)), again = C.normalizeFigure(C.figureFields(L));
  check(again.ok && L.kind === 'figure' && L.id === 'l9', '置き換えた人形は3Dの人形の検査を通る（id は保つ）');
  check(L.model === 'dora' && L.facing === 'left' && L.scale === 120 && L.x === 30 && L.y === -12 && L.opacity === 70 && L.visible === false && L.clip === false && L.chair === true,
    '引き継ぐ：体型（女性→Dora）・左右・大きさ・位置・透明度・表示・はみ出し・椅子');
  check(JSON.stringify(L.marks) === JSON.stringify(['sweat', 'gloom']) && JSON.stringify(L.props) === JSON.stringify(['sword', 'gun', 'book', 'shield']) && JSON.stringify(L.propAngles) === JSON.stringify({ sword:{ v:-20 }, gun:{ v:15 }, flower:{ v:3 }, book:{ v:-7 }, shield:{ v:9 } }),
    '引き継ぐ：漫符・持ち物・持ち物の向き');
  check(JSON.stringify(L.missing) === JSON.stringify(['head', 'rightArm', 'leftLeg']), '外した部位：手前→左・奥→右', JSON.stringify(L.missing));
  check(JSON.stringify(L.propHands) === JSON.stringify({ gun:'left', book:'both' }), '持つ手：手前→左手・奥→右手（3Dの初めの手と同じ剣の右手・盾の左手は持たない。2Dの初めの手の銃は左手）', JSON.stringify(L.propHands));
  check(L.preset === 'walk' && JSON.stringify(L.pose) === JSON.stringify(C.figureFromPose('walk').pose) && !L.motion, '棚のポーズは同じ id（walk）の3Dのポーズにする。コマ撮りは引き継がない');
  check(C.figureFrom2d({ pose:'custom', body:'male' }).preset === 'stand' && !C.figureFrom2d({ pose:undefined }).motion, '手で動かしたポーズ（custom）と、ポーズが無いものは立ちポーズ');
  // 2Dの足の裏の表：棚の19ポーズ×男女。手で動かしたポーズは、その場で立ち上がったとして立つの値
  check(C.FIG_POSES.every(p => fin(C.figure2dSole({ pose:p.id })) && fin(C.figure2dSole({ pose:p.id, body:'female' })))
    && C.figure2dSole({ pose:'walk', body:'male' }) === .5047 && C.figure2dSole({ pose:'walk', body:'female' }) === .4979
    && C.figure2dSole({ pose:'custom', body:'male' }) === .5417 && C.figure2dSole({ pose:'custom', body:'female' }) === .5375,
    '2Dの足の裏の表：棚の19ポーズ×男女。手で動かしたポーズは立つの値（男 .5417・女 .5375）');
  // 足元を2Dの足の裏の高さにそろえる（置き換えた3Dの人形の外側の線の下端が、2Dの足の裏のページの高さに来る）
  const soleCase = (F, sole) => {
    const y0 = F.y, target = box.y + box.h / 2 + y0 + sole * .8 * box.h * F.scale / 100;
    const G = { ...F, y:C.figureOnSole(F, box, sole) }, b = C.figureBounds(G, box), V = C.figurePlacement(G, box);
    return { dy:G.y - y0, gap:b.y + b.h + 1.3 * V.lw - target, x:G.x };
  };
  const s1 = soleCase(L, C.figure2dSole(old)), s2 = soleCase({ ...L, facing:'right', scale:200, y:-40 }, C.figure2dSole(old)), s3 = soleCase({ ...L, model:'watari', scale:60 }, .0859);
  check(Math.abs(s1.gap) < 1 && Math.abs(s2.gap) < 1 && Math.abs(s3.gap) < 1 && s1.x === L.x && s2.x === L.x,
    'figureOnSole：足元（外側の線まで）を2Dの足の裏の高さにそろえる（大きさ・向き・人形が違っても）。x は変えない',
    JSON.stringify([s1, s2, s3]));
  // 古い作品の極端な値でも、新しい人形と同じ範囲に入れて有限にする（保存で null にしない）
  const ex = C.figureFrom2d({ pose:'stand', body:'male', x:1e308, y:1e308, scale:1e308, opacity:1e308, swordAngle:1e308, gunAngle:-1e308, flowerAngle:1e-308, bookAngle:Number.MIN_VALUE });
  const en = C.figureFrom2d({ pose:'stand', body:'female', x:-1e308, y:-1e308, scale:-1e308, opacity:-1e308, swordAngle:-1e308 });
  const xa = ex.propAngles;
  check([ex.x, ex.y, ex.scale, ex.opacity, xa.sword.v, xa.gun.v, xa.flower.v, xa.book.v].every(fin)
    && ex.x === 1e5 && ex.y === 1e5 && ex.scale === 400 && ex.opacity === 100 && xa.sword.v === 180 && xa.gun.v === -180 && xa.flower.v === 1e-308 && xa.book.v === Number.MIN_VALUE
    && en.x === -1e5 && en.y === -1e5 && en.scale === 10 && en.opacity === 0 && en.propAngles.sword.v === -180,
    '古い人形の極端な値（1e308・-1e308・最小の数）は、新しい人形と同じ範囲にそろえる', JSON.stringify({ ex, en }));
  const ey = [[1e308, 1e308], [-1e308, -1e308], [1e308, 50], [-1e308, 50]].map(([y, scale]) => C.figureOnSole({ ...L, y, scale }, box, .5));
  check(ey.every(v => fin(v) && Math.abs(v) <= 1e5), 'figureOnSole は極端な値でも有限の範囲に収める（Infinity にしない）', JSON.stringify(ey));
  const m = C.figureFrom2d({ body:'male' });
  check(m.model === 'watari' && m.facing === 'right' && m.scale === 100 && m.x === 0 && !m.marks.length && !m.propHands, '男性→Watari。足りない値は既定');
  const broken = C.figureFrom2d({ scale:'x', x:NaN, opacity:900, marks:'sweat', props:['laser', 'flower'], propHands:{ flower:'both', ufo:'near' }, missing:['wing', 'foreNear'], visible:'no', swordAngle:999 });
  check(C.normalizeFigure(C.figureFields(broken)).ok && broken.scale === 100 && broken.x === 0 && broken.opacity === 100 && !broken.marks.length && JSON.stringify(broken.props) === JSON.stringify(['flower'])
    && JSON.stringify(broken.propHands) === JSON.stringify({ flower:'left' }) && JSON.stringify(broken.missing) === JSON.stringify(['leftFore']) && broken.visible === true && broken.propAngles.sword.v === 180,
    '壊れた値は読めた分だけ引き継ぎ、残りは既定（両手で持てない花の両手は外す）', JSON.stringify(C.figureFields(broken)));
  check(C.normalizeFigure(C.figureFields(C.figureFrom2d(null))).ok && C.normalizeFigure(C.figureFields(C.figureFrom2d([1]))).ok, 'オブジェクトでなくても立ちポーズの人形にする');
}

console.log('--- 7. コマ撮り ---');
{
  const base = make();
  const r = C.normalizeFigure({ motion:{ keys:[{ preset:'stand', x:0 }, { preset:'walk', x:40, marks:['sweat'] }, { pose:{ camera:{ yaw:120 } } }], step:400 } }, base);
  check(r.ok && r.layer.motion.keys.length === 3 && r.layer.motion.step === 400 && r.layer.motion.smooth === true && C.figureMotionTotal(r.layer) === 1200, '記録3枚・1周 1200ms');
  const L = r.layer, k = L.motion.keys;
  check(JSON.stringify(C.figureAt(L, 0).pose) === JSON.stringify(k[0].pose) && C.figureAt(L, 400).x === 40 && C.figureAt(L, 1200).x === 0, '記録の時刻はその1枚・最後から最初へ戻って繰り返す');
  const mid = C.figureAt(L, 200), lerp = C.poseLerp(k[0].pose, k[1].pose, (1 - Math.cos(Math.PI * .5)) / 2);
  check(JSON.stringify(mid.pose) === JSON.stringify(lerp) && near(mid.x, 20, 1e-9), '真ん中の時刻は補う（骨は poseLerp・位置は直線）');
  check(JSON.stringify(C.figureAt(L, 190).marks) === JSON.stringify([]) && JSON.stringify(C.figureAt(L, 210).marks) === JSON.stringify(['sweat']), '漫符などは真ん中で次の1枚に切り替える');
  const yaw = C.figureAt(L, 1000).pose.camera.yaw;
  check(near(yaw, 60, 1e-3), `カメラの向きは近い向きへ回る（120°→0° の真ん中は 60°: ${yaw}）`);
  const hard = C.normalizeFigure({ motion:{ keys:k, smooth:false } }, base).layer;
  check(JSON.stringify(C.figureAt(hard, 300).pose) === JSON.stringify(k[0].pose), 'なめらかにしないと1枚ずつ切り替える');
  check(!C.normalizeFigure({ motion:{ keys:Array(C.FIG_MOTION_MAX + 1).fill({}) } }, base).ok && C.normalizeFigure({ motion:null }, L).layer.motion === undefined, `記録は${C.FIG_MOTION_MAX}枚まで・null で消す`);
  const kept = C.normalizeFigure({ preset:'run' }, L).layer;
  check(kept.motion && kept.motion.keys.length === 3, '棚のポーズを選び直しても記録は残る');
  check(Object.keys(C.figureMotionKey(L)).every(f => !['id', 'visible', 'clip', 'motion'].includes(f)), '1枚に id・表示・はみ出し・記録は入れない');
}

console.log('--- 8. 持ち物の先のつまみ ---');
{
  const props = ['sword', 'gun', 'flower', 'book', 'shield', 'bag'];
  const L = make({ props }), H = C.figureHandles(L, box);
  check(JSON.stringify(Object.keys(H).sort()) === JSON.stringify(['book', 'flower', 'gun', 'shield', 'sword']), '持っている持ち物の先につまみ（カバンには無い）', Object.keys(H));
  check(!C.figureHandles({ ...L, missing:['rightFore'] }, box).sword && C.figureHandles({ ...L, missing:['rightFore'] }, box).book, '持つ手（前腕）を外すと、その手の持ち物のつまみは出ない');
  let worst = 0, bad = [];
  for (const [extra, label] of [[{}, '正面'], [{ facing:'left' }, '左向き'], [{ pose:{ ...L.pose, camera:{ yaw:120, pitch:15, fov:30 } } }, '回した姿'], [{ propHands:{ sword:'left', book:'right', shield:'right', gun:'left', flower:'left' } }, '持ち替え']]){
    const F = { ...L, ...extra };
    for (const k of ['sword', 'gun', 'flower', 'book', 'shield']){
      const [v0] = C.figurePropAngle(F, k), h = C.figureHandles(F, box)[k], withA = a => ({ ...F, propAngles:{ ...F.propAngles, [k]:a } });
      const same = C.figureDragProp(F, k, h, box);
      if (Math.abs(same.v - v0) > .15 || Math.abs(same.h) > .15 || same.twist !== 0) bad.push(`${label}/${k}: 今の位置→${JSON.stringify(same)}`);
      // 上下に30度回した先へ動かすと、写した先がそこへ来る（本は絵の幅がカメラを向くので、角度ではなく先の位置で見る）
      const target = C.figureHandles(withA({ v:v0 + 30 }), box)[k], to = C.figureDragProp(F, k, target, box), got = C.figureHandles(withA(to), box)[k];
      worst = Math.max(worst, Math.hypot(got[0] - target[0], got[1] - target[1]));
      // 左右にも振った先（手前側）へ動かすと、上下と左右の両方が変わって先がついてくる
      const t2 = C.figureHandles(withA({ v:v0 + 20, h:35 }), box)[k], to2 = C.figureDragProp(withA({ v:v0, h:10 }), k, t2, box), got2 = C.figureHandles(withA(to2), box)[k];
      worst = Math.max(worst, Math.hypot(got2[0] - t2[0], got2[1] - t2[1]));
      if (k === 'sword' && label === '正面' && !(Math.abs(to2.h - 35) < .2 && Math.abs(((to2.v - v0 - 20 + 540) % 360) - 180) < .2)) bad.push(`${label}/sword: 左右 35・上下 +20 → ${JSON.stringify(to2)}`);
    }
  }
  check(bad.length === 0, 'つまみを今の位置へ動かしても値は変わらない（正面・左向き・回した姿・持ち替え）', bad.join(' '));
  check(worst <= 1, `つまみを動かした先に、持ち物の先がついてくる（上下だけ・上下と左右。ずれ ${worst.toFixed(2)}px）`);
  const c = C.figureDragProp(L, 'bag', [0, 0], box), d = C.figureDragProp(L, 'sword', [NaN, 0], box);
  check(c === null && d === null && C.figureDragProp({ ...L, props:[] }, 'sword', H.sword, box) === null, 'カバン・不正な点・持っていない持ち物は null');
}

console.log('--- 9. 両手持ち ---');
{
  const sk = C.fig3dMannequin('watari').skeleton;
  // もう片方の手の握る所（手首から指先へ 35%）を写したページ座標
  const otherGrip = (L, k) => {
    const P = C.figurePose(L), J = C.poseJoints(P, sk), o = C.FIG_PROP_HAND[k] === 'right' ? 'left' : 'right', w = J.joints[o + 'Hand'];
    const V = C.figurePlacement(L, box, P), q = C.poseProjector(P.camera)(w.map((v, i) => v + (J.tips[o + 'HandTip'][i] - v) * .35));
    return { P, o, pt:[V.ox + q.x * V.k, V.oy + q.y * V.k] };
  };
  let bad = [];
  for (const [preset, k] of [['slash', 'sword'], ['aim', 'gun'], ['stand', 'book'], ['ready', 'sword']]){
    const L = make({ preset, props:[k], propHands:{ [k]:'both' } }), { P, o } = otherGrip(L, k), m = C.FIG_PROP_HAND[k];
    const J1 = C.poseJoints(P, sk);
    if (!['UpperArm', 'LowerArm'].some(b => JSON.stringify(P.bones[o + b]) !== JSON.stringify(L.pose.bones[o + b]))) bad.push(`${preset}/${k}: もう片方の腕が動かない`);
    if (!['UpperArm', 'LowerArm', 'Hand'].every(b => JSON.stringify(P.bones[m + b]) === JSON.stringify(L.pose.bones[m + b]))) bad.push(`${preset}/${k}: 持つ手が動いた`);
    const lens = [dist(J1.joints[o + 'UpperArm'], J1.joints[o + 'LowerArm']), dist(J1.joints[o + 'LowerArm'], J1.joints[o + 'Hand'])];
    if (Math.abs(lens[0] - .28) > 1e-6 || Math.abs(lens[1] - .25) > 1e-6) bad.push(`${preset}/${k}: 骨の長さ ${lens}`);
  }
  check(bad.length === 0, '両手持ち：もう片方の腕だけが動き（骨の長さは保つ）、持つ手は動かない', bad.join(' '));
  // 剣：3D の剣の柄の握る所（u = −0.5、単位 FIG_UNIT = 0.15m → x = −0.075m）を出し、もう片方の手と比べる。届かないときは、肩から握る所へ腕をまっすぐ伸ばす
  const gaps = [];
  for (const preset of ['slash', 'ready', 'stand', 'run']){
    const L = make({ preset, props:['sword'], propHands:{ sword:'both' } }), { P } = otherGrip(L, 'sword'), J = C.poseJoints(P, sk);
    const m = C.fig3dHeldProps(L, P, sk)[0].mat, V = C.figurePlacement(L, box, P), q = C.poseProjector(P.camera)([m[12] - .075 * m[0], m[13] - .075 * m[1], m[14] - .075 * m[2]]);
    const g = [V.ox + q.x * V.k, V.oy + q.y * V.k];
    const straight = Math.abs(dist(J.joints.leftUpperArm, J.joints.leftHand) - .53) < 1e-3;
    gaps.push(`${preset}:${dist(otherGrip(L, 'sword').pt, g).toFixed(2)}px${straight ? '（伸ばす）' : ''}`);
    if (!(dist(otherGrip(L, 'sword').pt, g) < 1.5 || straight)) bad.push(preset);
  }
  check(bad.length === 0 && /^slash:0\.\d+px$/.test(gaps[0]) && /^ready:0\.\d+px$/.test(gaps[1]), `剣の両手持ち：斬る・構えるでは柄の握る所へ届く。届かないポーズは腕を伸ばす（${gaps.join(' ')}）`);
  // 銃・本：両手にすると、もう片方の手が持ち物へ近づく
  const closer = [['aim', 'gun'], ['stand', 'book']].map(([preset, k]) => {
    const one = make({ preset, props:[k] }), two = make({ preset, props:[k], propHands:{ [k]:'both' } }), h = C.figureHandles(two, box)[k];
    return [k, Math.round(dist(otherGrip(one, k).pt, h)), Math.round(dist(otherGrip(two, k).pt, h))];
  });
  check(closer.every(([, a, b]) => b <= a), '銃・本：両手にすると、もう片方の手が持ち物へ近づく（前→後 px。先のつまみまで）', JSON.stringify(closer));
  const far = make({ preset:'stand', props:['sword'], propHands:{ sword:'both' }, propAngles:{ sword:{ v:180 } } }), { P } = otherGrip(far, 'sword'), J = C.poseJoints(P, sk);
  check(Math.abs(dist(J.joints.leftUpperArm, J.joints.leftHand) - .53) < .02, '届かなければ握る所へ向けて腕を伸ばす', dist(J.joints.leftUpperArm, J.joints.leftHand));
  const L = make({ preset:'stand', props:['sword'], propHands:{ sword:'both' } }), before = JSON.stringify(L);
  C.figurePose(L);
  check(JSON.stringify(L) === before, '層の姿勢は書き換えない（描く姿勢だけ変える）');
  const one = C.figurePose(make({ props:['sword', 'gun'], propHands:{ sword:'both', gun:'both' } })), first = C.figurePose(make({ props:['sword'], propHands:{ sword:'both' } }));
  check(JSON.stringify(one) === JSON.stringify(first), '両手持ちは1つだけ（一覧の順で最初の持ち物）');
  check(JSON.stringify(C.figurePose(make({ props:['sword'], propHands:{ sword:'both' }, missing:['leftFore'] }))) === JSON.stringify(make().pose), '前腕を外していたら腕を合わせない');
}

console.log('--- 10. 持ち物などの部品 ---');
{
  const L = make({ props:['sword', 'book', 'gun'], marks:['sweat', 'anger', 'blush', 'gloom', 'surprise'], chair:true }), X = C.figureExtras(L, box), B = C.figureBody(L);
  check(X.back.length === 1 && X.back[0].dash && X.props.length === 1 && B.some(p => p.prop === 'sword') && B.some(p => p.prop === 'book'), '椅子は奥・銃は2D部品・剣と本は3D部品');
  const kinds = X.front.map(q => q.t + (q.c || ''));
  check(kinds.includes('clip') && X.front.some(q => q.c === 'accent') && X.front.length >= 6, '漫符：照れ・縦線は頭の中・怒りは差し色', JSON.stringify(kinds));
  const back = C.figureExtras({ ...L, pose:{ ...L.pose, camera:{ yaw:180, pitch:0, fov:30 } } }, box).front;
  check(!back.some(q => q.t === 'clip' || q.c === 'accent') && back.length === 4, '背中から見ると、顔の側の漫符（照れ・縦線・怒り）は描かない（汗と驚きだけ）', back.length);
  // 正面の持ち物の絵：初めに持っていた手（剣は左手）では元の向き、もう片方（右手）では鏡映し。どちらも剣の先は体の内側（腰の縦の線の側）へ向く
  const tip = (hand, facing = 'right') => { const F = make({ props:['sword'], propHands:{ sword:hand }, facing }), V = C.figurePlacement(F, box); return [C.figureHandles(F, box).sword[0] - V.ax, V]; };
  const [l] = tip('left'), [r] = tip('right'), sideL = C.figurePlacement(make(), box);
  const hx = side => { const F = make(), J = C.poseJoints(F.pose, C.fig3dMannequin('watari').skeleton), V = C.figurePlacement(F, box); return V.ox + C.poseProjector(F.pose.camera)(J.joints[side + 'Hand']).x * V.k - V.ax; };
  check(hx('left') > 0 && hx('right') < 0 && Math.abs(l) < Math.abs(hx('left')) && Math.abs(r) < Math.abs(hx('right')), '正面では左手は画面の右・右手は左。剣の先はどちらの手でも内側へ向く', JSON.stringify([l, r, hx('left'), hx('right')]));
  check(Math.abs(l + r) < 1e-6, '左手と右手の剣は、腰の縦の線で鏡に映した位置', l + r);
  const sil = C.figureExtras({ ...L, mode:'silhouette' }, box);
  check(JSON.stringify(sil) === JSON.stringify(X), '表示を変えても部品は同じ（色は描く側で変える）');
}

console.log('--- 11. 編集画面の部品の選択（figure3dPartAt） ---');
{
  const partAt = (L, pt) => C.figure3dPartAt(L, box, pt);
  const partCenters = L => {
    const V = C.figurePlacement(L, box), out = [];
    for (const part of C.figureBody(L)) if (!part.prop) for (let i = 0; i < part.fill.length && i < 60; i += 6){
      const x = V.ox + (part.fill[i] + part.fill[i + 2] + part.fill[i + 4]) / 3 * V.k;
      const y = V.oy + (part.fill[i + 1] + part.fill[i + 3] + part.fill[i + 5]) / 3 * V.k;
      out.push({ bone:part.bone, bones:part.bones, z:part.z, pt:[V.flip ? 2 * V.ax - x : x, y] });
    }
    return out;
  };
  const L = make({ preset:'stand' });
  const picked = ['leftHand', 'rightHand', 'head', 'chest', 'leftFoot'].map(b => {
    const p = partCenters(L).find(q => q.bones.includes(b)), got = p && partAt(L, p.pt);
    return [b, got, !!(p && p.bones.includes(got))];
  });
  check(picked.every(x => x[2]), '立ち姿：手・頭・胸・足の部品の上を指すと、その部品の骨が選ばれる', JSON.stringify(picked));
  check(partAt(L, [box.x - 100, box.y - 100]) === null && partAt(L, [box.x + box.w + 100, box.y + box.h + 100]) === null,
    '部品の外を指すと null');
  // 手前の部品：ある部品の三角形の上を指したとき、それより奥の部品を選ばない
  let bad = [];
  for (const preset of ['stand', 'slash', 'aim', 'shock', 'sit', 'crouch']) for (const model of C.FIG3D_BODIES){
    const F = make({ preset, model, props:['sword'], marks:['sweat'] });
    const parts = C.figureBody(F), centers = partCenters(F);
    for (const c of centers){
      const got = partAt(F, c.pt); if (!got) continue;
      const gp = parts.find(p => p.bones.includes(got));
      if (!gp || gp.z > c.z + 1e-6) bad.push(`${preset}/${model}/${c.bone}:${c.z}->${got}:${gp && gp.z}`);
    }
  }
  check(bad.length === 0, '重なっているときは、いちばん手前（奥行き z が小さい）部品の骨を選ぶ', bad.slice(0, 5));
  // 左向き（描くときに鏡に映す）でも、同じ部品を選べる
  const F = make({ preset:'stand', facing:'left', x:17, y:-9 }), V = C.figurePlacement(F, box);
  const p = partCenters({ ...F, facing:'right' }).find(q => q.bones.includes('leftHand'));
  const q = [2 * V.ax - p.pt[0], p.pt[1]];
  check(C.figure3dPartAt({ ...F, facing:'right' }, box, p.pt) === 'leftHand', '右向きの手の位置で左手が選べる');
  check(C.figure3dPartAt(F, box, q) === 'leftHand', '左向きでも、鏡に映した同じ位置で左手が選べる');
}

if (failures){ console.log(`\n${failures} 件失敗`); process.exit(1); }
console.log('\nすべて PASS');
