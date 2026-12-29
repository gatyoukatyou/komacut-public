/** 本番GLBの再発防止。開いた蓋、胴の陰影差、隠れた胸の線を実データで検査する。 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fig3dModelFromGlb, figure3dDrawParts, poseDefault } from '../../src/core.mjs';
let failures = 0;
const check = (ok, message) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${message}`); if (!ok) failures++; };
for (const name of ['watari', 'dora']){
  const r = fig3dModelFromGlb(fs.readFileSync(fileURLToPath(new URL(`../../docs/figure3d/models/${name}.glb`, import.meta.url))));
  check(r.ok && !r.errors.length && !r.warnings.length, `${name}: 本番GLBは誤り・警告0（蓋の閉じ・向き・原点・予算） ${JSON.stringify([...r.errors, ...r.warnings])}`);
  if (!r.model) continue;
  const m = r.model;
  for (const [a, b] of m.seamless){
    const A = m.parts.find(p => p.bone === a), B = m.parts.find(p => p.bone === b), lookup = new Map();
    for (let k = 0; k < A.pos.length; k += 3) lookup.set(Array.from(A.pos.subarray(k, k+3), v => Math.round(v*1e5)).join(','), Array.from(A.nrm.subarray(k, k+3)));
    let shared = 0, worst = 0;
    for (let k = 0; k < B.pos.length; k += 3){
      const n = lookup.get(Array.from(B.pos.subarray(k, k+3), v => Math.round(v*1e5)).join(','));
      if (n){ shared++; worst = Math.max(worst, Math.hypot(...n.map((v, j) => v-B.nrm[k+j]))); }
    }
    check(shared >= 64 && worst < 1e-4, `${name}: ${a}/${b} は同じ表面と法線を共有（${shared}頂点、最大差 ${worst}）`);
  }
  const draw = (mesh, yaw) => { const pose = poseDefault(); pose.camera = { yaw, pitch:0, fov:30 }; return figure3dDrawParts(mesh, pose, mesh.skeleton); };
  const marks = (mesh, yaw) => draw(mesh, yaw).reduce((n, p) => n+p.mark.length/4, 0);
  if (name === 'dora'){
    const front = marks(m, 0), side = marks(m, 90), back = marks(m, 180);
    check(front === 64 && side < front && back === 0, `Dora: 胸の線は前64区間、横は見えている前面だけ、後ろ0区間（実測 ${front}/${side}/${back}）`);
    const segments = draw(m, 0).flatMap(p => Array.from(p.mark)), degree = new Map();
    for (let k = 0; k < segments.length; k += 2){
      const key = segments.slice(k, k+2).map(v => Math.round(v*1e5)).join(','); degree.set(key, (degree.get(key) || 0)+1);
    }
    check([...degree.values()].filter(n => n === 1).length === 2 && [...degree.values()].every(n => n <= 2), 'Dora: 正面の胸の線は両端が2つの一続きの曲線（細切れの線を残さない）');
    const occ = { bone:'chest', pos:new Float32Array([-.5,1,.5, .5,1,.5, .5,1.5,.5, -.5,1.5,.5]), idx:new Uint16Array([0,1,2,0,2,3]), edges:new Int32Array(), nrm:new Float32Array(12), marks:[] };
    check(marks({ ...m, parts:[...m.parts, occ] }, 0) === 0, 'Dora: 別の面で胸の線を覆うと、前向きの線も全て隠れる');
  }
}
process.exitCode = failures ? 1 : 0;
