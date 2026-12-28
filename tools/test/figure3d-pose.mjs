/**
 * 3Dデッサン人形の骨格と Pose JSON（docs/figure3d/pose-format.md）の試験。ブラウザを使わない。
 *
 *   1. 骨格：仕様の17本・親が先・左右対称・体型2つ（身長は同じ）
 *   2. 検証：仕様の例は警告なしで読める。整えた結果をもう一度通すと、同じものが警告なしで返る（冪等）
 *   3. 検証：不正な値は既定値に戻して警告を返す。境界の値（ちょうど・少し外）を入れる。入力は書き換えない
 *   4. 関節の位置と2Dへの写し方を、別の実装（Python。回転行列で計算）と比べる
 *   5. 写し方の向き：正面・横・上から・下から・平行投影・遠近・カメラより後ろ
 *   6. 左右反転：2回で元に戻る。反転した姿勢の関節は、元の姿勢の関節の鏡像
 *   7. 可動範囲：肘・膝の逆曲がりだけ直す。境目ちょうどは直さない。ねじりは保つ（行列で別に確かめる）
 *   8. 途中の姿勢：両端・長さ1・近い側を通る・yaw の 180 度またぎ・平行投影の切り替え
 *   9. 立ちポーズ
 *
 * 使い方: node tools/test/figure3d-pose.mjs
 */
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const core = await import(path.join(HERE, '../../src/core.mjs'));
const { POSE_FORMAT, FIG3D_BONES, FIG3D_BODIES, POSE_CAMERA_PRESETS, POSE_VIEW, fig3dSkeleton, poseDefault, normalizePose,
        poseJoints, poseProjector, poseProject, poseLimit, poseMirror, poseLerp, poseStand, quatAxisAngle,
        poseRotate, poseBoneAxis, poseEuler, poseQuatEuler, poseTwoBoneIK, poseLookAt, poseIK, poseTorsoAngles, poseTorsoSet } = core;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const nearV = (a, b, eps) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));
/** 種から決まる乱数（試験を毎回同じにする） */
function rng(seed){
  return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
/** 一様に散らばる長さ1のクォータニオン */
const randQuat = R => { const u1 = R(), u2 = R(), u3 = R(), a = Math.sqrt(1 - u1), b = Math.sqrt(u1);
  return [a * Math.sin(2 * Math.PI * u2), a * Math.cos(2 * Math.PI * u2), b * Math.sin(2 * Math.PI * u3), b * Math.cos(2 * Math.PI * u3)]; };
const NAMES = FIG3D_BONES.map(b => b[0]);
const randPose = (R, n = 17) => ({ root:{ position:[R() * .6 - .3, R() * .6 - .3, R() * .6 - .3] },
  bones:Object.fromEntries(NAMES.filter(() => R() < n / 17).map(b => [b, randQuat(R)])),
  camera:{ yaw:R() * 720 - 360, pitch:R() * 160 - 80, fov:[0, 5, 30, 90, 5 + R() * 85][Math.floor(R() * 5)] } });

/* 行列で回す（core のクォータニオンの式とは別の書き方。7 の確かめに使う） */
const mat = ([x, y, z, w]) => [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];
const mv = (m, v) => m.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const mT = m => [0, 1, 2].map(i => m.map(r => r[i]));
const mm = (a, b) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
/** 軸と角度の回転行列（ロドリゲスの式） */
const axisMat = (k, t) => { const c = Math.cos(t), s = Math.sin(t), C = 1 - c, [x, y, z] = k;
  return [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]]; };
/** 骨の向きを変えずに残る、骨の軸回りのねじりの角度（度） */
function twistDeg(q, along){
  const R = mat(q), d = mv(R, along), ax = cross(along, d), sn = Math.hypot(...ax);
  const swing = sn < 1e-12 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : axisMat(unit(ax), Math.atan2(sn, dot(along, d)));
  const T = mm(mT(swing), R), p = Math.abs(along[1]) < .9 ? unit(cross(along, [0, 1, 0])) : unit(cross(along, [1, 0, 0])), Tp = mv(T, p);
  return Math.atan2(dot(along, cross(p, Tp)), dot(p, Tp)) * 180 / Math.PI;
}

console.log('\n--- 1. 骨格 ---');
{
  const SPEC = ['hips', 'spine', 'chest', 'neck', 'head', 'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
    'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
  check(same(NAMES, SPEC), '骨は仕様の17本で、仕様の順に並ぶ', NAMES.join(','));
  check(FIG3D_BONES.every(([b, p], i) => (i === 0 ? p === null : NAMES.indexOf(p) >= 0 && NAMES.indexOf(p) < i)), '根元は hips だけで、どの骨も親より後ろに並ぶ');
  const mirror = n => n.replace(/^left/, '#').replace(/^right/, 'left').replace(/^#/, 'right');
  for (const body of FIG3D_BODIES){
    const S = fig3dSkeleton(body);
    const sym = [...Object.keys(S.rest).map(k => [S.rest[k], S.rest[mirror(k)]]), ...Object.keys(S.tips).map(k => [S.tips[k], S.tips[mirror(k)]])];
    check(Object.keys(S.rest).length === 17 && sym.every(([a, b]) => b && near(a[0], -b[0], 0) && a[1] === b[1] && a[2] === b[2]), `${body}：17本の関節と末端が左右対称`);
    check(S.tips.headTop[1] === 1.72 && Math.min(S.tips.leftToe[1], S.rest.leftFoot[1]) >= 0, `${body}：身長 1.72m・足は床（y=0）より上`);
  }
  const W = fig3dSkeleton('watari'), D = fig3dSkeleton('dora');
  check(W.rest.leftUpperArm[0] > D.rest.leftUpperArm[0] && W.rest.leftUpperLeg[0] < D.rest.leftUpperLeg[0] && W.tips.headTop[1] === D.tips.headTop[1],
    '体型：Watari は肩幅が広く骨盤が狭い。Dora はその逆。身長は同じ');
  let threw = false; try { fig3dSkeleton('robot'); } catch (_){ threw = true; /* 断られるのが正しい */ }
  check(threw, '知らない体型は断る');
}

console.log('\n--- 2. 検証：仕様の例・冪等 ---');
{
  const example = { format:'komacut-pose', version:1, skeleton:'vrm1-humanoid', restPose:'T', root:{ position:[0, 0, 0] },
    bones:{ hips:[0, 0, 0, 1], leftUpperArm:[0, 0, -0.38, 0.92] }, camera:{ preset:'threeQuarter', yaw:35, pitch:5, fov:30 },
    meta:{ name:{ en:'Standing', ja:'立ち' }, tags:['basic'], source:'komacut', license:'CC0-1.0' } };
  const r = normalizePose(example), q = r.pose.bones.leftUpperArm;
  check(r.warnings.length === 0, '仕様の例は警告なしで読める', JSON.stringify(r.warnings));
  check(near(Math.hypot(...q), 1, 2e-6) && near(q[2] / q[3], -0.38 / 0.92, 1e-5), '長さが少しずれた回転（0.995）は、黙って長さ1にそろえる', q);
  check(same(r.pose.camera, { preset:'threeQuarter', yaw:35, pitch:5, fov:30 }) && same(r.pose.meta, example.meta), 'カメラと meta はそのまま');
  const again = normalizePose(r.pose);
  check(same(again.pose, r.pose) && again.warnings.length === 0, '整えた結果をもう一度通すと、同じものが警告なしで返る');
  check(same(normalizePose({}).pose, poseDefault()) && normalizePose({}).warnings.length === 0, '空のオブジェクトは既定の姿勢（警告なし）');
  const R = rng(1);
  let bad = [];
  for (let i = 0; i < 300; i++){
    const raw = randPose(R);
    for (const b of Object.keys(raw.bones)) raw.bones[b] = raw.bones[b].map(v => v * (.98 + R() * .04));   // 長さ 0.98〜1.02
    if (R() < .3) raw.root.position = raw.root.position.map(v => v * 50);                                // 一部は ±10m の外
    const a = normalizePose(raw), b = normalizePose(a.pose), P = a.pose;
    const okShape = Object.values(P.bones).every(q => near(Math.hypot(...q), 1, 1e-5) && q[3] >= 0)
      && P.camera.pitch >= -89 && P.camera.pitch <= 89 && P.camera.yaw > -180 && P.camera.yaw <= 180
      && (P.camera.fov === 0 || (P.camera.fov >= 5 && P.camera.fov <= 90)) && P.root.position.every(v => Math.abs(v) <= 10);
    if (!same(a.pose, b.pose) || b.warnings.length || !okShape) bad.push(i);
  }
  check(bad.length === 0, 'でたらめな姿勢300個：整えた結果は範囲の中で、もう一度通しても変わらない', bad.slice(0, 5));
}

console.log('\n--- 3. 検証：不正な値と境界 ---');
{
  const D = poseDefault();
  const codes = r => r.warnings.map(w => w.code + (w.path ? ':' + w.path : ''));   // 「code@場所」はメールアドレスの形に見えて、公開用の書き出しの検査に当たる
  const cases = [
    ['null', null, ['POSE_NOT_OBJECT'], P => same(P, D)],
    ['配列', [], ['POSE_NOT_OBJECT'], P => same(P, D)],
    ['不明な項目', { foo:1 }, ['POSE_UNKNOWN_FIELD:foo'], P => !('foo' in P)],
    ['format 違い', { format:'other' }, ['POSE_BAD_FORMAT:format'], P => P.format === POSE_FORMAT],
    ['version 2（新しい）', { version:2 }, ['POSE_NEWER_VERSION:version'], P => P.version === 1],
    ['version 0', { version:0 }, ['POSE_BAD_VERSION:version']],
    ['version 1.5', { version:1.5 }, ['POSE_BAD_VERSION:version']],
    ['skeleton 違い', { skeleton:'mixamo' }, ['POSE_BAD_SKELETON:skeleton']],
    ['restPose A', { restPose:'A' }, ['POSE_BAD_REST:restPose']],
    ['root が数', { root:5 }, ['POSE_BAD_ROOT:root'], P => same(P.root.position, [0, 0, 0])],
    ['腰の位置が2つ', { root:{ position:[0, 0] } }, ['POSE_BAD_ROOT:root.position'], P => same(P.root.position, [0, 0, 0])],
    ['腰の位置に NaN', { root:{ position:[0, NaN, 0] } }, ['POSE_BAD_ROOT:root.position']],
    ['腰の位置 ちょうど10m', { root:{ position:[10, -10, 0] } }, [], P => same(P.root.position, [10, -10, 0])],
    ['腰の位置 10m を少し外', { root:{ position:[10.000001, 0, -11] } }, ['POSE_CLAMPED:root.position'], P => same(P.root.position, [10, 0, -10])],
    ['root の不明な項目', { root:{ position:[0, 0, 0], z:1 } }, ['POSE_UNKNOWN_FIELD:root.z']],
    ['bones が配列', { bones:[] }, ['POSE_BAD_BONES:bones'], P => same(P.bones, {})],
    ['VRM の肩の骨（まだ無い）', { bones:{ leftShoulder:[0, 0, 0, 1] } }, ['POSE_UNSUPPORTED_BONE:bones.leftShoulder'], P => same(P.bones, {})],
    ['VRM の指の骨', { bones:{ rightLittleDistal:[0, 0, 0, 1] } }, ['POSE_UNSUPPORTED_BONE:bones.rightLittleDistal']],
    ['不明な骨', { bones:{ tail:[0, 0, 0, 1] } }, ['POSE_UNKNOWN_BONE:bones.tail']],
    ['数が3つの回転', { bones:{ head:[0, 0, 0] } }, ['POSE_BAD_QUAT:bones.head'], P => !('head' in P.bones)],
    ['長さ0の回転', { bones:{ head:[0, 0, 0, 0] } }, ['POSE_BAD_QUAT:bones.head'], P => !('head' in P.bones)],
    ['文字の回転', { bones:{ head:'x' } }, ['POSE_BAD_QUAT:bones.head']],
    ['長さ 1.0099（そろえるだけ）', { bones:{ head:[0, 0, 0, 1.0099] } }, [], P => same(P.bones.head, [0, 0, 0, 1])],
    ['長さ 1.0101（警告してそろえる）', { bones:{ head:[0, 0, 0, 1.0101] } }, ['POSE_QUAT_NORMALIZED:bones.head'], P => same(P.bones.head, [0, 0, 0, 1])],
    ['w が負（同じ回転なので符号をそろえる）', { bones:{ head:[0, -0.6, 0, -0.8] } }, [], P => same(P.bones.head, [0, 0.6, 0, 0.8])],
    ['骨の並びは骨の順にそろう', { bones:{ rightFoot:[0, 0, 0, 1], hips:[0, 0, 0, 1] } }, [], P => same(Object.keys(P.bones), ['hips', 'rightFoot'])],
    ['camera が数', { camera:3 }, ['POSE_BAD_CAMERA:camera'], P => same(P.camera, D.camera)],
    ['不明なプリセット', { camera:{ preset:'top' } }, ['POSE_BAD_CAMERA:camera.preset'], P => same(P.camera, { yaw:0, pitch:0, fov:30 })],
    ['プリセット side', { camera:{ preset:'side' } }, [], P => same(P.camera, { preset:'side', yaw:90, pitch:0, fov:30 })],
    ['プリセットと同じ角度', { camera:{ preset:'side', yaw:90 } }, [], P => P.camera.preset === 'side'],
    ['プリセットと違う角度（名前を外す）', { camera:{ preset:'side', yaw:91 } }, [], P => same(P.camera, { yaw:91, pitch:0, fov:30 })],
    ['yaw 540 → 180', { camera:{ yaw:540 } }, [], P => P.camera.yaw === 180],
    ['yaw -180 → 180', { camera:{ yaw:-180 } }, [], P => P.camera.yaw === 180],
    ['yaw -179.5', { camera:{ yaw:-179.5 } }, [], P => P.camera.yaw === -179.5],
    ['pitch 89（ちょうど）', { camera:{ pitch:89 } }, [], P => P.camera.pitch === 89],
    ['pitch 89.0001（少し外）', { camera:{ pitch:89.0001 } }, ['POSE_CLAMPED:camera.pitch'], P => P.camera.pitch === 89],
    ['pitch -90', { camera:{ pitch:-90 } }, ['POSE_CLAMPED:camera.pitch'], P => P.camera.pitch === -89],
    ['fov 0（平行投影）', { camera:{ fov:0 } }, [], P => P.camera.fov === 0],
    ['fov 5（ちょうど）', { camera:{ fov:5 } }, [], P => P.camera.fov === 5],
    ['fov 4.99（少し外）', { camera:{ fov:4.99 } }, ['POSE_CLAMPED:camera.fov'], P => P.camera.fov === 5],
    ['fov 90（ちょうど）', { camera:{ fov:90 } }, [], P => P.camera.fov === 90],
    ['fov 90.01（少し外）', { camera:{ fov:90.01 } }, ['POSE_CLAMPED:camera.fov'], P => P.camera.fov === 90],
    ['fov -1', { camera:{ fov:-1 } }, ['POSE_CLAMPED:camera.fov'], P => P.camera.fov === 5],
    ['fov が文字', { camera:{ fov:'30' } }, ['POSE_BAD_CAMERA:camera.fov'], P => P.camera.fov === 30],
    ['camera の不明な項目', { camera:{ zoom:2 } }, ['POSE_UNKNOWN_FIELD:camera.zoom']],
    ['meta が文字', { meta:'x' }, ['POSE_BAD_META:meta'], P => !('meta' in P)],
    ['名前の言語が不正', { meta:{ name:{ ja:'立ち', japanese:'x' } } }, ['POSE_BAD_META:meta.name'], P => same(P.meta, { name:{ ja:'立ち' } })],
    ['名前 100 文字（ちょうど）', { meta:{ name:{ ja:'😀'.repeat(100) } } }, [], P => [...P.meta.name.ja].length === 100],
    ['名前 101 文字（文字の単位で切る）', { meta:{ name:{ ja:'😀'.repeat(101) } } }, ['POSE_BAD_META:meta.name'], P => P.meta.name.ja === '😀'.repeat(100)],
    ['タグが配列でない', { meta:{ tags:'basic' } }, ['POSE_BAD_META:meta.tags'], P => !('meta' in P)],
    ['タグに数が混じる・重複', { meta:{ tags:['a', 1, 'a', 'b'] } }, ['POSE_BAD_META:meta.tags'], P => same(P.meta.tags, ['a', 'b'])],
    ['タグ 21 個', { meta:{ tags:Array.from({ length:21 }, (_, i) => 't' + i) } }, ['POSE_BAD_META:meta.tags'], P => P.meta.tags.length === 20],
    ['license が数', { meta:{ license:1 } }, ['POSE_BAD_META:meta.license'], P => !('meta' in P)],
    ['source 101 文字', { meta:{ source:'s'.repeat(101) } }, ['POSE_BAD_META:meta.source'], P => P.meta.source.length === 100],
    ['meta の不明な項目', { meta:{ author:'x' } }, ['POSE_UNKNOWN_FIELD:meta.author']],
  ];
  for (const [name, raw, want, test] of cases){
    const before = JSON.stringify(raw), r = normalizePose(raw);
    const ok = same(codes(r), want) && (!test || test(r.pose)) && JSON.stringify(raw) === before && r.warnings.every(w => typeof w.message === 'string' && w.message);
    check(ok, name, `codes=${JSON.stringify(codes(r))} pose=${JSON.stringify(r.pose)}`);
  }
}

console.log('\n--- 4. 別の実装（Python・回転行列）と比べる ---');
{
  const R = rng(4), cases = [], ours = [];
  for (let i = 0; i < 60; i++){
    const body = FIG3D_BODIES[i % 2], S = fig3dSkeleton(body), raw = randPose(R);
    const pose = raw;   // 検証を通さない（丸める前の同じ数で比べる）
    const { joints, tips } = poseJoints(pose, S), to = poseProjector(pose.camera);
    ours.push({ joints, tips, proj:Object.fromEntries([...Object.entries(joints), ...Object.entries(tips)].map(([k, p]) => { const v = to(p); return [k, [v.x, v.y, v.z]]; })) });
    cases.push({ rest:S.rest, tipsRest:S.tips, bones:pose.bones, root:pose.root.position, camera:pose.camera });
  }
  let theirs = null;
  try {
    theirs = JSON.parse(execFileSync(process.env.KOMA_PDF_PYTHON || 'python3', ['-I', path.join(HERE, 'lib/pose3d_ref.py')],
      { input:JSON.stringify({ bones:FIG3D_BONES, tips:{ headTop:'head', leftHandTip:'leftHand', rightHandTip:'rightHand', leftToe:'leftFoot', rightToe:'rightFoot' },
        target:POSE_VIEW.target, frame:POSE_VIEW.frame, cases }) }).toString());
  } catch (e){
    if (e.code === 'ENOENT') console.log('SKIP Python が無いので、別の実装との照合を飛ばす');
    else throw e;
  }
  if (theirs){
    let worst = 0, where = '';
    for (let i = 0; i < ours.length; i++) for (const key of ['joints', 'tips', 'proj']) for (const [k, v] of Object.entries(ours[i][key])){
      const w = theirs[i][key][k], d = Math.max(...v.map((x, j) => Math.abs(x - w[j])));
      if (!(d <= worst)){ worst = d; where = `${i} ${key}.${k}`; }
    }
    check(worst < 1e-9, `60個の姿勢（体型2つ・平行投影と遠近）で、関節・末端・写した点が Python の答えと一致（最大の差 ${worst.toExponential(1)}）`, where);
  }
}

console.log('\n--- 5. 写し方の向き ---');
{
  const S = fig3dSkeleton('watari'), T = poseDefault();
  const at = cam => poseProject({ ...T, camera:{ ...T.camera, ...cam } }, S);
  const F = at({ yaw:0, pitch:0, fov:30 });
  check(F.tips.leftHandTip.x > 0 && near(F.tips.leftHandTip.x, -F.tips.rightHandTip.x, 1e-12) && F.tips.headTop.y < F.joints.hips.y,
    '正面：人形の左手は画面の右、左右は同じ幅、頭は腰より上（y が小さい）');
  const O = at({ yaw:0, pitch:0, fov:0 }), J = poseJoints(T, S);
  check(near(O.joints.leftHand.x, J.joints.leftHand[0], 1e-12) && near(O.joints.hips.y - O.tips.headTop.y, J.tips.headTop[1] - J.joints.hips[1], 1e-12),
    '平行投影の正面：写した長さは3Dの長さ（メートル）のまま');
  const to = poseProjector({ yaw:0, pitch:0, fov:30 }), mid = to(POSE_VIEW.target), a = to([.5, POSE_VIEW.target[1], .5]), b = to([.5, POSE_VIEW.target[1], 0]);
  check(near(mid.x, 0, 1e-12) && near(mid.y, 0, 1e-12) && a.x > b.x && a.z < b.z, '注視点は (0, 0) に写り、手前の点ほど大きく写る（遠近）');
  const Sd = at({ yaw:90, pitch:0, fov:30 });
  check(Sd.tips.leftHandTip.z < Sd.joints.leftHand.z && Sd.joints.leftHand.z < Sd.joints.chest.z && Sd.joints.chest.z < Sd.joints.rightHand.z,
    '横（yaw 90）：人形の左側から見る。左手が手前、右手が奥');
  check(Sd.tips.leftToe.x < Sd.joints.leftFoot.x, '横（yaw 90）：人形は画面の左を向く（つま先が足首より左）');
  const Ab = at(POSE_CAMERA_PRESETS.above), Be = at(POSE_CAMERA_PRESETS.below);
  check(Ab.tips.headTop.z < Ab.tips.leftToe.z && Be.tips.leftToe.z < Be.tips.headTop.z, '上からは頭が手前、下からはつま先が手前');
  const behind = poseProjector({ yaw:0, pitch:0, fov:30 })([0, .86, 10]);
  check(behind.z <= 0 && Number.isFinite(behind.x) && Number.isFinite(behind.y), 'カメラより後ろの点は z ≤ 0 で、数は有限（描く側で外せる）', JSON.stringify(behind));
}

console.log('\n--- 6. 左右反転 ---');
{
  const R = rng(6);
  let bad = [];
  for (let i = 0; i < 100; i++){
    const P = normalizePose({ ...randPose(R), meta:{ name:{ ja:'例' } } }).pose, M = poseMirror(P), MM = poseMirror(M);
    if (!same(MM, P)) { bad.push(`2回 ${i}`); continue; }
    if (!same(M.camera, P.camera) || !same(M.meta, P.meta)) bad.push(`カメラ・meta ${i}`);
    for (const body of FIG3D_BODIES){
      const S = fig3dSkeleton(body), a = poseJoints(P, S), b = poseJoints(M, S);
      const swap = n => n.startsWith('left') ? 'right' + n.slice(4) : n.startsWith('right') ? 'left' + n.slice(5) : n;
      const swapTip = n => n.replace(/^left/, '#').replace(/^right/, 'left').replace(/^#/, 'right');
      const okJ = NAMES.every(n => nearV(b.joints[n], [-a.joints[swap(n)][0], a.joints[swap(n)][1], a.joints[swap(n)][2]], 1e-9));
      const okT = Object.keys(a.tips).every(n => nearV(b.tips[n], [-a.tips[swapTip(n)][0], a.tips[swapTip(n)][1], a.tips[swapTip(n)][2]], 1e-9));
      if (!okJ || !okT) bad.push(`鏡像 ${i} ${body}`);
    }
  }
  check(bad.length === 0, '100個の姿勢：2回で元に戻り、関節と末端は元の鏡像（左右の名前を入れ替えて x を反転）。カメラと meta は変えない', bad.slice(0, 5));
}

console.log('\n--- 7. 可動範囲（肘・膝の逆曲がり） ---');
{
  const Y = [0, 1, 0], X = [1, 0, 0], Z = [0, 0, 1];
  const qd = (axis, deg) => quatAxisAngle(axis, deg);
  const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
    a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const lim = bones => poseLimit(normalizePose({ bones }).pose);
  const dirOf = (q, along) => mv(mat(q), along);
  let r = lim({ leftLowerArm:qd(Y, -90) });
  check(r.limited.length === 0, '左肘を前へ90度曲げる（前腕が +Z）：直さない');
  r = lim({ leftLowerArm:qd(Y, 60) });
  check(same(r.limited, ['leftLowerArm']) && nearV(dirOf(r.pose.bones.leftLowerArm, X), [1, 0, 0], 2e-6), '左肘を後ろへ曲げる：まっすぐに戻す', JSON.stringify(r));
  r = lim({ leftLowerArm:qd(Z, 30) });
  check(r.limited.length === 0, '左肘を上へ曲げる（前後の向きは0＝境目ちょうど）：直さない');
  const tilt = (deg, back) => { const d = unit([Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), -back]); const ax = unit(cross(X, d)); return quatAxisAngle(ax, Math.acos(dot(X, d)) * 180 / Math.PI); };
  r = lim({ leftLowerArm:tilt(30, .001) });
  check(same(r.limited, ['leftLowerArm']) && nearV(dirOf(r.pose.bones.leftLowerArm, X), unit([Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), 0]), 5e-6),
    '少しだけ後ろ（0.001）：境目（上へ30度の向き）まで戻す');
  const twisted = mul(tilt(30, .7), qd(X, 40));   // 後ろ上へ向けて、前腕を軸回りに40度ねじる
  r = lim({ leftLowerArm:twisted });
  const q2 = r.pose.bones.leftLowerArm;
  check(same(r.limited, ['leftLowerArm']) && near(twistDeg(q2, X), 40, 1e-3) && near(dirOf(q2, X)[2], 0, 5e-6) && dirOf(q2, X)[1] > .4,
    'ねじった前腕を戻しても、ねじり（40度）は保ち、上への向きも残る', `twist=${twistDeg(q2, X)} dir=${dirOf(q2, X)}`);
  r = lim({ rightLowerArm:qd(Y, 90) });
  check(r.limited.length === 0, '右肘を前へ曲げる：直さない');
  r = lim({ rightLowerArm:qd(Y, -90) });
  check(same(r.limited, ['rightLowerArm']), '右肘を後ろへ曲げる：直す');
  r = lim({ leftLowerLeg:qd(X, 60), rightLowerLeg:qd(X, 120) });
  check(r.limited.length === 0, '膝を後ろへ曲げる（すねが −Z）：直さない');
  r = lim({ leftLowerLeg:qd(X, -60), rightLowerLeg:qd(X, -10) });
  check(same(r.limited, ['leftLowerLeg', 'rightLowerLeg']) && nearV(dirOf(r.pose.bones.leftLowerLeg, [0, -1, 0]), [0, -1, 0], 2e-6), '膝を前へ曲げる（逆曲がり）：まっすぐに戻す');
  const R = rng(7);
  let bad = [];
  for (let i = 0; i < 200; i++){
    const P = normalizePose(randPose(R)).pose, A = poseLimit(P), B = poseLimit(A.pose);
    const others = NAMES.filter(n => !/LowerArm|LowerLeg/.test(n)).every(n => same(A.pose.bones[n], P.bones[n]));
    const changed = NAMES.filter(n => !same(A.pose.bones[n], P.bones[n]));
    if (!others || B.limited.length || !same(changed, A.limited) || !same({ ...A.pose, bones:0 }, { ...P, bones:0 })) bad.push(i);
  }
  check(bad.length === 0, '200個の姿勢：直すのは肘と膝だけで、直した骨は limited の一覧と一致し、もう一度かけても直す骨は無い', bad.slice(0, 5));
}

console.log('\n--- 8. 途中の姿勢 ---');
{
  const R = rng(8);
  let bad = [];
  for (let i = 0; i < 100; i++){
    const a = normalizePose(randPose(R, 10)).pose, b = normalizePose(randPose(R, 10)).pose;
    const at0 = poseLerp(a, b, 0), at1 = poseLerp(a, b, 1), mid = poseLerp(a, b, .5);
    const eq = (p, q) => NAMES.every(n => nearV(p.bones[n] || [0, 0, 0, 1], q.bones[n] || [0, 0, 0, 1], 2e-6));
    if (!eq(at0, a) || !eq(at1, b) || !nearV(at1.root.position, b.root.position, 1e-6)) bad.push(`両端 ${i}`);
    if (!Object.values(mid.bones).every(q => near(Math.hypot(...q), 1, 1e-5))) bad.push(`長さ ${i}`);
    const neg = { ...b, bones:Object.fromEntries(Object.entries(b.bones).map(([k, q]) => [k, q.map(v => -v)])) };
    if (!eq(poseLerp(a, neg, .5), mid)) bad.push(`符号 ${i}`);
  }
  check(bad.length === 0, '100組：t=0 と t=1 は両端、途中も長さ1、q と −q のどちらで持っても同じ途中になる', bad.slice(0, 5));
  const A = normalizePose({ camera:{ yaw:170, pitch:0, fov:30 } }).pose, B = normalizePose({ bones:{ head:quatAxisAngle([0, 1, 0], 90) }, camera:{ yaw:-170, pitch:40, fov:50 } }).pose;
  const M = poseLerp(A, B, .5), h = M.bones.head;
  check(M.camera.yaw === 180 && M.camera.pitch === 20 && M.camera.fov === 40, 'yaw 170 と −170 の真ん中は 180（近い側を通る）。pitch と fov は直線', JSON.stringify(M.camera));
  check(nearV(h, quatAxisAngle([0, 1, 0], 45), 2e-6), '回転なしと縦軸90度の真ん中は、縦軸45度');
  const Po = normalizePose({ camera:{ fov:0 } }).pose, Pp = normalizePose({ camera:{ fov:30 } }).pose;
  check(poseLerp(Po, Pp, .4).camera.fov === 0 && poseLerp(Po, Pp, .6).camera.fov === 30, '平行投影と遠近の間は、途中で切り替える');
}

console.log('\n--- 9. 立ちポーズ ---');
{
  for (const body of FIG3D_BODIES){
    const S = fig3dSkeleton(body), P = poseStand(), { joints, tips } = poseJoints(P, S);
    const ok = normalizePose(P).warnings.length === 0 && same(normalizePose(P).pose, P)
      && tips.leftHandTip[1] < joints.leftUpperArm[1] - .5 && tips.leftHandTip[0] > joints.leftUpperLeg[0]
      && near(tips.leftHandTip[0], -tips.rightHandTip[0], 1e-6) && near(tips.leftHandTip[1], tips.rightHandTip[1], 1e-6) && nearV(tips.leftToe, S.tips.leftToe, 1e-12);
    check(ok, `${body}：腕を下ろし、手は腿の外側で左右対称。足はそのまま。検証を通しても変わらない`, JSON.stringify(tips));
  }
}

console.log('\n--- 10. 編集画面の計算（トラックボール回転・角度・骨の軸） ---');
{
  const S = fig3dSkeleton('watari'), P = poseDefault();
  // 親が回っていない骨は、世界の軸の回転がそのままローカルの回転になる
  const cy = poseRotate(P, 'chest', [0, 1, 0], 30);
  check(nearV(cy.bones.chest, quatAxisAngle([0, 1, 0], 30), 2e-6), '親が回っていない骨は、世界の縦軸30度がそのままローカルの回転になる');
  const hx = poseRotate(cy, 'head', [1, 0, 0], 20);
  { const want = mm(axisMat([1, 0, 0], 20 * Math.PI / 180), mat(poseJoints(cy, S).rot.head)), got = mat(poseJoints(hx, S).rot.head);
    check(want.flat().every((v, k) => near(v, got.flat()[k], 2e-6)), '親が回っていても、頭は世界の横軸で20度回る', JSON.stringify([want, got])); }
  // 別の実装（行列）で、回したあとの世界の向きを比べる
  const R = rng(10), bad = []; let worst = 0;
  for (let i = 0; i < 100; i++){
    const pose = normalizePose(randPose(R, 8)).pose, bone = NAMES[Math.floor(R() * NAMES.length)];
    const axis = unit([R() - .5, R() - .5, R() - .5]), deg = R() * 360 - 180;
    const before = poseJoints(pose, S).rot, after = poseJoints(poseRotate(pose, bone, axis, deg), S).rot;
    const want = mm(axisMat(axis, deg * Math.PI / 180), mat(before[bone]));
    const got = mat(after[bone]), diff = Math.max(...want.flat().map((v, k) => Math.abs(v - got.flat()[k])));
    worst = Math.max(worst, diff);
    if (!(diff <= 1e-5)) bad.push(`${bone}/${i}:${diff}`);
  }
  check(bad.length === 0, `100個：世界の軸の回転は、回す前の向きにその回転をかけたものと一致する（行列で別に計算。最大差 ${worst.toExponential(2)}）`, bad.slice(0, 5));
  // 角度の往復
  let ebad = [];
  for (let i = 0; i < 100; i++){
    const x = R() * 120 - 60, y = R() * 120 - 60, z = R() * 120 - 60, e = poseEuler(poseQuatEuler(x, y, z));
    if (!['x', 'y', 'z'].every(k => near(e[k], { x, y, z }[k], 5e-4))) ebad.push([x, y, z, e]);
  }
  check(ebad.length === 0, '100個：X・Y・Z の角度 → 回転 → 角度 が元に戻る（±60度）', JSON.stringify(ebad.slice(0, 2)));
  // 骨の軸（ねじり）
  const ax = (bone, pose = P) => poseBoneAxis(pose, bone, S);
  check(nearV(ax('leftUpperArm'), [1, 0, 0], 1e-9) && nearV(ax('rightUpperArm'), [-1, 0, 0], 1e-9)
    && nearV(ax('head'), [0, 1, 0], 1e-9) && nearV(ax('leftHand'), [1, 0, 0], 1e-9) && nearV(ax('leftFoot'), unit([0, -.06, .16]), 1e-9),
    '骨の軸：上腕は外側、頭は上、手は指先、足はつま先の向き', JSON.stringify(['leftUpperArm', 'head', 'leftHand', 'leftFoot'].map(b => [b, ax(b)])));
  const samePose = JSON.stringify(P);
  check(JSON.stringify(poseRotate(P, 'tail', [0, 1, 0], 30)) === samePose && JSON.stringify(poseRotate(P, 'head', [0, 0, 0], 30)) === samePose,
    '知らない骨・長さ0の軸は何もしない');
}

console.log('\n--- 11. かんたんモードの IK・体の傾き ---');
{
  const S = fig3dSkeleton('watari'), P = poseStand(), J0 = poseJoints(P, S);
  const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  // 手首を届く所へ
  const S0 = J0.joints.leftUpperArm, dir = unit([.2, -.3, .5]), target = S0.map((v, i) => v + dir[i] * .42);
  const K = poseTwoBoneIK(P, S, 'leftUpperArm', 'leftLowerArm', 'leftHand', target, [.5, 0, -1]);
  const JK = poseJoints(K, S), len1 = dist(JK.joints.leftUpperArm, JK.joints.leftLowerArm), len2 = dist(JK.joints.leftLowerArm, JK.joints.leftHand);
  check(dist(JK.joints.leftHand, target) < 1e-5 && near(len1, .28, 5e-4) && near(len2, .25, 5e-4),
    '腕のIK：届く手首の位置に来て、上腕・前腕の長さを保つ', JSON.stringify({ hand:JK.joints.leftHand, target, len1, len2 }));
  check(poseLimit(K).limited.length === 0, '腕のIK：肘が逆に曲がらない（poseLimit で直す所が無い）', JSON.stringify(poseLimit(K).limited));
  // 届かない所は、届く一番遠い所まで
  const far = S0.map((v, i) => v + [1, 0, 0][i] * .9), KF = poseTwoBoneIK(P, S, 'leftUpperArm', 'leftLowerArm', 'leftHand', far, [.5, 0, -1]);
  const hf = poseJoints(KF, S).joints.leftHand;
  check(near(dist(S0, hf), .53, 2e-3) && Math.abs(hf[0] - (S0[0] + .53)) < 2e-3, '腕のIK：届かない所は、腕をまっすぐ伸ばした所まで', JSON.stringify(hf));
  // 脚：膝は前に曲がる
  const F0 = J0.joints.leftUpperLeg, ft = [F0[0] + .05, F0[1] - .2, F0[2] + .25];
  const LK = poseTwoBoneIK(P, S, 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', ft, [0, 0, 1]), JL = poseJoints(LK, S);
  check(dist(JL.joints.leftFoot, ft) < 1e-5 && JL.joints.leftLowerLeg[2] > JL.joints.leftUpperLeg[2] - 1e-6,
    '脚のIK：足首が目標に来て、膝が前（+Z）へ曲がる', JSON.stringify({ foot:JL.joints.leftFoot, knee:JL.joints.leftLowerLeg }));
  // 頭の向き
  const hd = [0, 1.6, 2], LK2 = poseLookAt(P, S, hd), J2 = poseJoints(LK2, S), face = unit(mv(mat(J2.rot.head), [0, 0, 1]));
  const want = unit(hd.map((v, i) => v - J2.joints.head[i]));
  check(dot(face, want) > .999 && JSON.stringify(LK2.bones.neck) !== JSON.stringify(P.bones.neck) && JSON.stringify(LK2.bones.head) !== JSON.stringify(P.bones.head),
    '頭のIK：首と頭で回し分け、頭の正面が目標の方向を向く', JSON.stringify({ face, want, neck:LK2.bones.neck, head:LK2.bones.head }));
  // まとめて（右手も届く所）
  const R0 = J0.joints.rightUpperArm, rt = R0.map((v, i) => v + unit([-.2, -.3, .5])[i] * .42);
  const all = poseIK(P, S, { leftHand:target, rightHand:rt, leftFoot:[.12, .1, .15], rightFoot:[-.12, .1, .15], lookAt:[0, 1.6, 2] });
  const JA = poseJoints(all, S);
  check(dist(JA.joints.leftHand, target) < 1e-4 && dist(JA.joints.rightHand, rt) < 1e-4 && dist(JA.joints.leftFoot, [.12, .1, .15]) < 1e-4
    && dist(JA.joints.rightFoot, [-.12, .1, .15]) < 1e-4, 'poseIK：手足の複数の目標をまとめて解ける', JSON.stringify({ lh:JA.joints.leftHand, rh:JA.joints.rightHand, rt, lf:JA.joints.leftFoot, rf:JA.joints.rightFoot }));
  // 腰の位置（足は床のまま）・肘/膝の向き
  const HQ = poseIK(P, S, { hips:[0, .85, 0], leftFoot:S.rest.leftFoot, rightFoot:S.rest.rightFoot }), JH = poseJoints(HQ, S);
  check(dist(JH.joints.hips, [0, .85, 0]) < 1e-5 && dist(JH.joints.leftFoot, S.rest.leftFoot) < 1e-4 && dist(JH.joints.rightFoot, S.rest.rightFoot) < 1e-4
    && JH.joints.leftLowerLeg[2] > S.rest.leftLowerLeg[2], 'poseIK：腰を下げると、足を床に残したまま膝が曲がる', JSON.stringify({ hips:JH.joints.hips, lf:JH.joints.leftFoot, knee:JH.joints.leftLowerLeg }));
  const bent = poseTwoBoneIK(P, S, 'leftUpperArm', 'leftLowerArm', 'leftHand', S0.map((v, i) => v + unit([.2, -.3, .5])[i] * .35), [.5, 0, -1]);
  const E0 = poseJoints(bent, S).joints.leftLowerArm, W0 = poseJoints(bent, S).joints.leftHand, EQ = poseIK(bent, S, { leftElbowPole:[-.3, 0, -1] }), JE = poseJoints(EQ, S);
  check(dist(JE.joints.leftHand, W0) < 1e-3 && dist(JE.joints.leftLowerArm, E0) > .01, 'poseIK：肘の向きだけを変えると、手首はそのままで肘が回る', JSON.stringify({ e0:E0, e1:JE.joints.leftLowerArm, w0:W0, w1:JE.joints.leftHand }));
  const bentLeg = poseTwoBoneIK(P, S, 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', [F0[0] + .05, F0[1] - .25, F0[2] + .2], [0, 0, 1]);
  const K0 = poseJoints(bentLeg, S).joints.leftLowerLeg, A0 = poseJoints(bentLeg, S).joints.leftFoot, KQ = poseIK(bentLeg, S, { leftKneePole:[-.3, 0, 1] }), JKN = poseJoints(KQ, S);
  check(dist(JKN.joints.leftFoot, A0) < 1e-3 && dist(JKN.joints.leftLowerLeg, K0) > .01, 'poseIK：膝の向きだけを変えると、足首はそのままで膝が回る', JSON.stringify({ k0:K0, k1:JKN.joints.leftLowerLeg, a0:A0, a1:JKN.joints.leftFoot }));
  // 体の角度（今の姿勢を映す）
  const T1 = poseTorsoSet(P, { twist:30, bend:20, lean:10 }), A1 = poseTorsoAngles(T1);
  check(near(A1.twist, 30, 5e-4) && near(A1.bend, 20, 5e-4) && near(A1.lean, 10, 5e-4), '体の角度：背骨と胸を合わせた回転を、ひねり・前かがみ・横に分けて読める', JSON.stringify(A1));
  const T2 = poseTorsoSet(T1, { ...A1, twist:-40 }), A2 = poseTorsoAngles(T2);
  check(near(A2.twist, -40, 5e-4) && near(A2.bend, 20, 5e-4) && near(A2.lean, 10, 5e-4), '体の角度：1つだけ変えても、ほかの2つは保たれる', JSON.stringify(A2));
  const T3 = poseTorsoSet(T1, { twist:0, bend:0, lean:0 });
  check(!T3.bones.spine && !T3.bones.chest, '体の角度：全部0なら、背骨と胸の回転を持たない');
}

console.log(failures ? `\n${failures} 件の失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
