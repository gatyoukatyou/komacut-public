/**
 * 3Dデッサン人形の仮人形（Watari・Dora）と、線画の部品の一覧の試験。ブラウザを使わない。
 *
 *   1. 形：骨ごとに部品が1つ・面の数は 3千〜5千（設計案 §4）・頂点の番号は Uint16 に収まる
 *   2. 閉じた形：どの辺も三角形2つに挟まれ、向きがそろい（辺を逆向きにたどる）、外向きが表（体積が正）
 *   3. 体型の差：身長は同じ。Watari は肩幅が広く、Dora は骨盤が広く胸が前に出る。足は床の近く
 *   4. 骨との合い方：腕・脚の部品は関節から次の関節までを覆う。指先・つま先は骨格の末端の近く
 *   5. 部品を動かす行列（poseBoneMatrices）は poseJoints と一致する。陰影の行列（poseViewProjection）は poseProjector と同じ所に写す
 *   6. 線画の部品：表の三角形は「法線がカメラを向く三角形」（3Dで別に求めたもの）と一致する。輪郭は表と裏の境目
 *   7. 前後：腕を胴の前に置くと前腕は胸より後に（手前に）描き、後ろに置くと先に（奥に）描く。横から見ると手前の腕が後
 *   8. 消す部品（hide）・カメラより後ろの部品は出さない
 *
 * 使い方: node tools/test/figure3d-mannequin.mjs
 */
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const core = await import(path.join(HERE, '../../src/core.mjs'));
const { FIG3D_BONES, FIG3D_BODIES, POSE_VIEW, fig3dSkeleton, fig3dMannequin, figure3dDrawParts, poseBoneMatrices, poseViewProjection,
        poseProjector, poseCamera, poseJoints, normalizePose, poseMirror, poseStand, poseDefault, quatAxisAngle } = core;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const NAMES = FIG3D_BONES.map(b => b[0]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vtx = (p, i) => [p.pos[3 * i], p.pos[3 * i + 1], p.pos[3 * i + 2]];
const range = (p, j) => { let lo = Infinity, hi = -Infinity; for (let i = j; i < p.pos.length; i += 3){ lo = Math.min(lo, p.pos[i]); hi = Math.max(hi, p.pos[i]); } return [lo, hi]; };
const partOf = (m, b) => m.parts.find(p => p.bone === b);
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2], a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const deg = quatAxisAngle, X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
/** 腕を胴の前で組む・腕を背中へ回す（画面の試験と同じ姿勢） */
const POSES = {
  stand: poseStand(),
  armsFront: normalizePose({ bones:{ leftUpperArm:mul(deg(Y, -70), deg(Z, -40)), leftLowerArm:deg(Y, -100), rightUpperArm:mul(deg(Y, 70), deg(Z, 40)), rightLowerArm:deg(Y, 100), spine:deg(X, 10) } }).pose,
  // 手を背中の真ん中で組む（上腕を下げて後ろへ振り、内側へねじって、肘を曲げる。右腕は左の鏡）
  armsBack: (() => { const L = normalizePose({ bones:{ leftUpperArm:mul(deg(Y, 35), mul(deg(Z, -60), deg(X, 135))), leftLowerArm:deg(Y, -70) } }).pose;
    return { ...L, bones:{ ...L.bones, ...poseMirror(L).bones } }; })(),
};
const cam = (pose, camera) => ({ ...pose, camera:{ fov:30, ...camera } });

console.log('\n--- 1〜2. 形と閉じ方 ---');
for (const body of FIG3D_BODIES){
  const m = fig3dMannequin(body);
  check(m === fig3dMannequin(body), `${body}：作った形は使い回す`);
  check(m.parts.length === 17 && NAMES.every(n => m.parts.filter(p => p.bone === n).length === 1), `${body}：骨ごとに部品が1つ`);
  check(m.tris >= 3000 && m.tris <= 5000, `${body}：面の数は3千〜5千（${m.tris}）`);
  check(m.parts.every(p => p.pos.length / 3 < 65536 && p.pos.every(Number.isFinite) && p.nrm.every(Number.isFinite)), `${body}：頂点の番号が Uint16 に収まり、数は有限`);
  let bad = [];
  for (const p of m.parts){
    const dir = new Map();
    for (let t = 0; t < p.idx.length; t += 3) for (let e = 0; e < 3; e++){
      const a = p.idx[t + e], b = p.idx[t + (e + 1) % 3], k = a + ',' + b;
      dir.set(k, (dir.get(k) || 0) + 1);
    }
    const okEdges = [...dir.entries()].every(([k, n]) => { const [a, b] = k.split(','); return n === 1 && dir.get(b + ',' + a) === 1; });
    const okList = p.edges.length / 4 === dir.size / 2 && [...Array(p.edges.length / 4).keys()].every(e => p.edges[4 * e + 3] >= 0);
    let vol = 0;
    for (let t = 0; t < p.idx.length; t += 3) vol += dot(vtx(p, p.idx[t]), cross(vtx(p, p.idx[t + 1]), vtx(p, p.idx[t + 2]))) / 6;
    const c = [0, 1, 2].map(j => range(p, j)).map(([lo, hi]) => (lo + hi) / 2);
    let out = 0; for (let i = 0; i < p.pos.length / 3; i++) if (dot([p.nrm[3 * i], p.nrm[3 * i + 1], p.nrm[3 * i + 2]], sub(vtx(p, i), c)) > 0) out++;
    if (!okEdges || !okList || !(vol > 0) || out < .97 * p.pos.length / 3) bad.push(`${p.bone} 辺${okEdges && okList} 体積${vol.toFixed(5)} 外向き${out}/${p.pos.length / 3}`);
  }
  check(bad.length === 0, `${body}：どの部品も閉じていて、辺の向きがそろい、外向きが表（体積が正・法線が外向き）`, bad.join(' / '));
}

console.log('\n--- 3〜4. 体型の差と骨との合い方 ---');
{
  const W = fig3dMannequin('watari'), D = fig3dMannequin('dora');
  const top = m => Math.max(...m.parts.map(p => range(p, 1)[1])), bottom = m => Math.min(...m.parts.map(p => range(p, 1)[0]));
  const halfW = (m, b) => range(partOf(m, b), 0)[1], front = (m, b) => range(partOf(m, b), 2)[1];
  check(Math.abs(top(W) - 1.72) < .01 && Math.abs(top(D) - top(W)) < 1e-9, `身長は 1.72m で同じ（${top(W).toFixed(3)}m）`);
  check(bottom(W) >= 0 && bottom(W) < .03 && bottom(D) >= 0 && bottom(D) < .03, `足の裏は床（y=0）の少し上（${bottom(W).toFixed(3)}m）`);
  const dw = halfW(W, 'chest') - halfW(D, 'chest'), dh = halfW(D, 'hips') - halfW(W, 'hips'), db = front(D, 'chest') - front(W, 'chest');
  check(dw >= .015, `肩幅：Watari の胸の幅が Dora より広い（片側 ${(dw * 100).toFixed(1)}cm）`);
  check(dh >= .01, `骨盤：Dora の腰の幅が Watari より広い（片側 ${(dh * 100).toFixed(1)}cm）`);
  check(db >= .02, `胸：Dora の胸が Watari より前に出る（${(db * 100).toFixed(1)}cm）`);
  let bad = [];
  for (const body of FIG3D_BODIES){
    const S = fig3dSkeleton(body), m = fig3dMannequin(body), R = S.rest;
    for (const [part, a, b, axis] of [['leftUpperArm', 'leftUpperArm', 'leftLowerArm', 0], ['leftLowerArm', 'leftLowerArm', 'leftHand', 0],
      ['leftUpperLeg', 'leftUpperLeg', 'leftLowerLeg', 1], ['leftLowerLeg', 'leftLowerLeg', 'leftFoot', 1], ['spine', 'spine', 'chest', 1], ['neck', 'neck', 'head', 1]]){
      const [lo, hi] = range(partOf(m, part), axis), u = Math.min(R[a][axis], R[b][axis]), v = Math.max(R[a][axis], R[b][axis]);
      if (!(lo <= u && hi >= v)) bad.push(`${body} ${part}`);
    }
    if (Math.abs(range(partOf(m, 'leftHand'), 0)[1] - S.tips.leftHandTip[0]) > .01) bad.push(`${body} 指先`);
    if (Math.abs(range(partOf(m, 'leftFoot'), 2)[1] - S.tips.leftToe[2]) > .02) bad.push(`${body} つま先`);
    if (Math.abs(range(partOf(m, 'leftUpperArm'), 0)[0] - range(partOf(m, 'rightUpperArm'), 0)[1] * -1) > 1e-6) bad.push(`${body} 左右`);
  }
  check(bad.length === 0, '腕・脚・胴・首の部品は関節から次の関節までを覆い、指先とつま先は骨格の末端の近く。左右対称', bad.join(', '));
}

console.log('\n--- 5. 行列 ---');
{
  const S = fig3dSkeleton('watari'), parent = Object.fromEntries(FIG3D_BONES);
  let worst = 0;
  for (const raw of [POSES.armsFront, POSES.armsBack, normalizePose({ root:{ position:[.1, -.2, .3] }, bones:{ hips:deg(Y, 40), spine:deg(X, 20), head:deg(Z, -30), leftUpperLeg:deg(X, -70) } }).pose]){
    const M = poseBoneMatrices(raw, S), { joints } = poseJoints(raw, S);
    NAMES.forEach((b, i) => {
      const apply = (p, k) => [0, 1, 2].map(j => M[16 * k + j] * p[0] + M[16 * k + 4 + j] * p[1] + M[16 * k + 8 + j] * p[2] + M[16 * k + 12 + j]);
      worst = Math.max(worst, ...sub(apply(S.rest[b], i), joints[b]).map(Math.abs));   // 自分の関節
      if (parent[b]) worst = Math.max(worst, ...sub(apply(S.rest[b], NAMES.indexOf(parent[b])), joints[b]).map(Math.abs));   // 親の部品から見ても同じ所
    });
  }
  check(worst < 1e-6, `部品を動かす行列で基準の関節を動かすと、poseJoints の関節になる（最大の差 ${worst.toExponential(1)}m）`);
  let bad = 0;
  for (const camera of [{ yaw:0, pitch:0, fov:30 }, { yaw:35, pitch:5, fov:30 }, { yaw:-120, pitch:-40, fov:70 }, { yaw:90, pitch:60, fov:0 }]){
    const W = 600, H = 800, { view, proj } = poseViewProjection(camera, W, H), to = poseProjector(camera);
    for (const p of [[0, .86, 0], [.5, 1.6, -.3], [-.7, .1, .4], [.2, 1.9, .9]]){
      const m4 = (M, v) => [0, 1, 2, 3].map(j => M[j] * v[0] + M[4 + j] * v[1] + M[8 + j] * v[2] + M[12 + j] * v[3]);
      const c = m4(proj, m4(view, [...p, 1])), q = to(p), px = (c[0] / c[3] + 1) / 2 * W, py = (1 - c[1] / c[3]) / 2 * H;
      if (Math.abs(px - (W / 2 + q.x * H / POSE_VIEW.frame)) > 1e-3 || Math.abs(py - (H / 2 + q.y * H / POSE_VIEW.frame)) > 1e-3 || Math.abs(c[2] / c[3]) > 1) bad++;
    }
  }
  check(bad === 0, '陰影の行列で写した点は、poseProjector で写した点と同じ画素に来て、奥行きは描ける範囲に入る（遠近・平行投影）');
}

console.log('\n--- 6. 表の三角形と輪郭 ---');
{
  let bad = [];
  for (const body of FIG3D_BODIES) for (const [pn, pose] of Object.entries(POSES)) for (const camera of [{ yaw:0, pitch:0 }, { yaw:35, pitch:5 }, { yaw:90, pitch:0 }, { yaw:200, pitch:-30 }]){
    const S = fig3dSkeleton(body), m = fig3dMannequin(body), P = cam(pose, camera), parts = figure3dDrawParts(m, P, S, { seam:false });
    const M = poseBoneMatrices(P, S), { eye } = poseCamera(P.camera), to = poseProjector(P.camera);
    for (const part of m.parts){
      const k = NAMES.indexOf(part.bone), W = i => { const v = vtx(part, i); return [0, 1, 2].map(j => M[16 * k + j] * v[0] + M[16 * k + 4 + j] * v[1] + M[16 * k + 8 + j] * v[2] + M[16 * k + 12 + j]); };
      // 3Dで「法線がカメラを向く」三角形（ほぼ真横を向くものは、どちらでもよいので数えない）
      const want = new Set(), loose = new Set();
      for (let t = 0; t < part.idx.length; t += 3){
        const [a, b, c] = [part.idx[t], part.idx[t + 1], part.idx[t + 2]].map(W), n = cross(sub(b, a), sub(c, a)), v = sub(eye, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
        const cos = dot(n, v) / Math.hypot(...n) / Math.hypot(...v), key = [a, b, c].map(p => { const q = to(p); return Math.fround(q.x).toFixed(5) + ',' + Math.fround(q.y).toFixed(5); }).join(';');   // 部品の座標は Float32Array
        if (cos > .02) want.add(key); else if (cos > -.02) loose.add(key);
      }
      const got = parts.find(q => q.bone === part.bone), have = new Set();
      for (let i = 0; i < got.fill.length; i += 6) have.add([0, 2, 4].map(j => got.fill[i + j].toFixed(5) + ',' + got.fill[i + j + 1].toFixed(5)).join(';'));
      const missing = [...want].filter(x => !have.has(x)).length, extra = [...have].filter(x => !want.has(x) && !loose.has(x)).length;
      if (missing || extra || got.line.length % 4 || !got.line.length) bad.push(`${body} ${pn} yaw${camera.yaw} ${part.bone} 欠け${missing} 余分${extra}`);
    }
  }
  check(bad.length === 0, '体型2つ×姿勢3つ×カメラ4つ：表の三角形は、3Dで求めた「法線がカメラを向く三角形」と一致し、どの部品にも輪郭がある', bad.slice(0, 4).join(' / '));
  const S = fig3dSkeleton('watari'), F = figure3dDrawParts(fig3dMannequin('watari'), cam(poseDefault(), { yaw:0, pitch:0 }), S, { seam:false });
  const xs = F.flatMap(p => [...p.fill].filter((_, i) => i % 2 === 0));
  check(Math.abs(Math.min(...xs) + Math.max(...xs)) < 1e-4 && F.every((p, i) => i === 0 || F[i - 1].z >= p.z), '正面の T ポーズは左右対称で、部品は奥から並ぶ');
}

console.log('\n--- 7. 前後 ---');
{
  for (const body of FIG3D_BODIES){
    const S = fig3dSkeleton(body), m = fig3dMannequin(body);
    for (const camera of [{ yaw:0, pitch:0 }, { yaw:35, pitch:5 }, { yaw:-35, pitch:5 }]){
      const order = pose => figure3dDrawParts(m, cam(pose, camera), S, { seam:false }).map(p => p.bone), at = (o, b) => o.indexOf(b);
      const F = order(POSES.armsFront), B = order(POSES.armsBack);
      check(['leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand'].every(b => at(F, b) > at(F, 'chest') && at(F, b) > at(F, 'spine')),
        `${body} yaw${camera.yaw}：腕を胴の前で組むと、前腕と手は胸・腹より手前に描く`, F.join(','));
      // 斜めから見ると、カメラ側の腕は背中へ回しても胴の横に出る（重なりの正しさは画面の試験で深さと比べる）。ここでは奥の側の腕を見る
      const back = camera.yaw > 0 ? ['rightLowerArm', 'rightHand'] : camera.yaw < 0 ? ['leftLowerArm', 'leftHand'] : ['leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand'];
      check(back.every(b => at(B, b) < at(B, 'chest') && at(B, b) < at(B, 'spine')),
        `${body} yaw${camera.yaw}：腕を背中へ回すと、${camera.yaw ? '奥の側の' : ''}前腕と手は胸・腹より奥に描く`, B.join(','));
    }
    const side = figure3dDrawParts(m, cam(POSES.stand, { yaw:90, pitch:0 }), S, { seam:false }).map(p => p.bone);
    check(side.indexOf('leftUpperArm') > side.indexOf('chest') && side.indexOf('chest') > side.indexOf('rightUpperArm'), `${body} 横から：手前の左腕は胸より手前、奥の右腕は胸より奥`);
  }
}

console.log('\n--- 8. 消す部品・カメラより後ろ ---');
{
  const S = fig3dSkeleton('dora'), m = fig3dMannequin('dora');
  const hid = figure3dDrawParts(m, POSES.stand, S, { hide:['head', 'leftHand'], seam:false }).map(p => p.bone);
  check(hid.length === 15 && !hid.includes('head') && !hid.includes('leftHand'), 'hide に入れた部品は出さない');
  const near = normalizePose({ root:{ position:[0, 0, 1.5] }, camera:{ yaw:0, pitch:0, fov:90 } }).pose;   // 画角90度はカメラが 1.1m の所にあり、人形がカメラを越える
  const got = figure3dDrawParts(m, near, S, { seam:false });
  check(got.length < 17 && got.every(p => p.fill.every(Number.isFinite)), `カメラより後ろにかかる部品は出さない（${17 - got.length}個を外した）`);
}

console.log('\n--- 9. 頭のアタリと、胴の境目を描かない組 ---');
{
  const S = fig3dSkeleton('watari'), m = fig3dMannequin('watari'), head = partOf(m, 'head');
  check(head.marks.length === 2 && head.marks.every(k => k.tag === 'face' && k.pos.length % 6 === 0 && k.pos.length === k.nrm.length), '頭に印の線（アタリ）が2本ある（縦と横）');
  const segs = (camera, opt = {}) => { const p = figure3dDrawParts(m, cam(POSES.stand, camera), S, opt).find(q => q.bones.includes('head')); return p.mark.length / 4; };
  const front = segs({ yaw:0, pitch:0 }), back = segs({ yaw:180, pitch:0 }), side = segs({ yaw:90, pitch:0 });
  check(front >= 20 && back === 0 && side > 0 && side < front, `アタリは前から見える（${front}本）・横からは半分ほど（${side}本）・後ろからは見えない（${back}本）`);
  check(segs({ yaw:0, pitch:0 }, { face:false }) === 0, 'face:false でアタリを描かない');
  const merged = figure3dDrawParts(m, cam(POSES.stand, { yaw:35, pitch:5 }), S), torso = merged.filter(p => p.merged);
  check(torso.length === 1 && same(torso[0].bones.slice().sort(), ['chest', 'hips', 'spine']) && merged.length === 15, '胸・腹・腰は1つにまとめる（境目を描かない組。ほかの部品はそのまま）', merged.map(p => p.bone).join(','));
  const single = figure3dDrawParts(m, cam(POSES.stand, { yaw:35, pitch:5 }), S, { seam:false }), part = b => single.find(p => p.bone === b);
  check(torso[0].fill.length === ['chest', 'spine', 'hips'].reduce((n, b) => n + part(b).fill.length, 0) && torso[0].line.length <= ['chest', 'spine', 'hips'].reduce((n, b) => n + part(b).line.length, 0), 'まとめた組の塗りは3部品の合計、輪郭は隠れた区間を除いたもの');
  const hipsHidden = figure3dDrawParts(m, cam(POSES.stand, { yaw:0, pitch:0 }), S, { hide:['spine'] });
  check(hipsHidden.filter(p => p.merged).length === 0, '腹を消すと、胸と腰はつながらないので、まとめない');
}

console.log('\n--- 10. 体型（0＝標準〜1＝肉感的） ---');
{
  const { fig3dScales } = core;
  const ext = (parts, bone, k) => { const p = parts.find(q => q.bone === bone); let lo = Infinity, hi = -Infinity; for (let i = k; i < p.fill.length; i += 2){ lo = Math.min(lo, p.fill[i]); hi = Math.max(hi, p.fill[i]); } return [lo, hi]; };
  const width = (parts, bone, k = 0) => { const [lo, hi] = ext(parts, bone, k); return hi - lo; };
  for (const body of FIG3D_BODIES){
    const m = fig3dMannequin(body), S = m.skeleton, s0 = fig3dScales(m, 0), s1 = fig3dScales(m, 1), half = fig3dScales(m, .5);
    check(Object.values(s0).every(v => same(v, [1, 1, 1])) && Object.entries(s1).every(([k, v]) => same(v, m.build[k][1])) && Object.entries(half).every(([k, v]) => v.every((x, i) => Math.abs(x - (1 + m.build[k][1][i]) / 2) < 1e-12)),
      `${body}：体型0は拡大なし・1は表の値・0.5は真ん中`);
    check(same(fig3dScales(m, 1.5), s1) && same(fig3dScales(m, -1), s0) && same(fig3dScales(m, NaN), s0), `${body}：体型は 0〜1 に収める（範囲の外・数でない値）`);
    const P = cam(poseDefault(), { yaw:0, pitch:0 }), a = figure3dDrawParts(m, P, S, { seam:false }), b0 = figure3dDrawParts(m, P, S, { seam:false, build:0 }), b1 = figure3dDrawParts(m, P, S, { seam:false, build:1 });
    check(JSON.stringify(a.map(p => [...p.fill])) === JSON.stringify(b0.map(p => [...p.fill])), `${body}：体型0は、体型を渡さないときと同じ絵`);
    check(['head', 'leftFoot', 'leftHand'].every(bn => same(ext(b1, bn, 1), ext(a, bn, 1))), `${body}：体型1でも頭・足・手の高さは変わらない（身長は同じ）`);
    const r = (bn, k = 0) => width(b1, bn, k) / width(a, bn, k);
    if (body === 'watari') check(r('chest') > 1.08 && r('leftUpperArm', 1) > 1.15 && r('leftUpperLeg') > 1.1, `Watari 体型1：胸の幅 ×${r('chest').toFixed(2)}・上腕の太さ ×${r('leftUpperArm', 1).toFixed(2)}・腿 ×${r('leftUpperLeg').toFixed(2)}（筋肉）`);
    else {
      const side = cam(poseDefault(), { yaw:90, pitch:0 }), d0 = figure3dDrawParts(m, side, S, { seam:false }), d1 = figure3dDrawParts(m, side, S, { seam:false, build:1 });
      const depth = width(d1, 'chest') / width(d0, 'chest'), hipD = width(d1, 'hips') / width(d0, 'hips');
      check(r('spine') < .95 && r('hips') > 1.08 && depth > 1.1 && hipD > 1.1, `Dora 体型1：腰回り ×${r('spine').toFixed(2)}（細く）・骨盤 ×${r('hips').toFixed(2)}・胸の厚み ×${depth.toFixed(2)}・尻の厚み ×${hipD.toFixed(2)}（曲線）`);
    }
  }
  const plain = { ...fig3dMannequin('watari'), build:undefined }, P = cam(POSES.stand, { yaw:35, pitch:5 });
  check(JSON.stringify(figure3dDrawParts(plain, P, plain.skeleton, { build:1 }).map(p => [...p.fill])) === JSON.stringify(figure3dDrawParts(plain, P, plain.skeleton).map(p => [...p.fill])), '体型の表の無い人形は、体型を渡しても変わらない');
}

console.log(failures ? `\n${failures} 件の失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
