/**
 * 3Dデッサン人形のモデル（GLB）の読み込みと、受け入れ規約の検査（docs/figure3d/model-contract.md）の試験。ブラウザを使わない。
 * GLB は別の実装（Python・tools/test/lib/glb_ref.py）で書いたものを読む。
 *
 *   A. 正しいモデル：仮人形を書き出した GLB は、誤りも警告も無く読め、線画（塗り・輪郭・アタリ・胴の組）が仮人形と同じになる
 *   B. 書き方の違い：部品の親子（相対の位置）・32ビットの番号・飛び飛びの並び（byteStride）・分かれた頂点（UV の継ぎ目）でも同じ形になる
 *   C. 誤り（描けない）：GLB でない・途中で切れている・圧縮・外のファイル・部品が無い・回転のある部品や親・量子化した位置
 *   D. 警告（描けるが規約から外れる）：材質・画像（大きさも読む）・スキニング・アニメーション・知らないノード・閉じていない・裏返し・
 *      三角形の数・大きさ・単位（cm）・床・原点・アンカー・線・境目を描かない組の名前
 *   E. 入力のバイト列を書き換えない。同じものを読めば同じ結果
 *   F. 体型の表（extras.komacut.body）：読めば仮人形と同じ体型で描ける。場面の extras・JSON の文字でもよい。不正な表は警告、無ければ体型は変わらない
 *
 * 使い方: node tools/test/figure3d-glb.mjs
 */
import path from 'node:path';
import url from 'node:url';
import { mannequinJob, mannequinGlb, writeGlb } from './lib/glb-model.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const C = await import(path.join(HERE, '../../src/core.mjs'));
let failures = 0;
const check = (cond, name, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`); if (!cond) failures++; };
const codes = r => [...r.errors, ...r.warnings].map(w => w.code);
const mul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2], a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
const deg = C.quatAxisAngle, X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1];
const POSES = [C.poseStand(), C.normalizePose({ root:{ position:[.05, -.1, .1] }, bones:{ hips:deg(Y, 30), spine:deg(X, 20), leftUpperArm:mul(deg(Y, -70), deg(Z, -40)), leftLowerArm:deg(Y, -100), rightUpperLeg:deg(X, -60), head:deg(Y, 40) } }).pose];
const CAMS = [{ yaw:0, pitch:0, fov:30 }, { yaw:35, pitch:5, fov:30 }, { yaw:150, pitch:-20, fov:0 }];

const first = mannequinGlb('watari');
if (!first){ console.log('SKIP Python が無いので、GLB の試験を飛ばす'); process.exit(0); }

/** 線画の部品を比べる。塗りは並びまで同じ・輪郭とアタリは線分の集まりとして比べる（頂点の番号の振り方で、線分の順と端の順が変わるため） */
function sameDrawing(model, mesh, label, opt = {}){
  const bad = [];
  // 線分の集まりが同じか（向きは問わない。座標は 1e-5 まで。GLB の位置は原点からの float なので、足し戻すと最後の桁がずれる）
  const segs = a => { const out = []; for (let i = 0; i < a.length; i += 4) out.push([a[i], a[i + 1], a[i + 2], a[i + 3]]); return out; };
  const near = (s, t) => [[0, 1, 2, 3], [2, 3, 0, 1]].some(o => o.every((k, i) => Math.abs(s[i] - t[k]) <= 1e-5));
  const sameSegs = (a, b) => { const B = segs(b), used = new Uint8Array(B.length); return a.length === b.length && segs(a).every(s => { const k = B.findIndex((t, i) => !used[i] && near(s, t)); if (k < 0) return false; used[k] = 1; return true; }); };
  for (const pose of POSES) for (const camera of CAMS){
    const P = { ...pose, camera }, A = C.figure3dDrawParts(model, P, model.skeleton, opt), B = C.figure3dDrawParts(mesh, P, mesh.skeleton, opt);
    if (A.map(p => p.bone).join() !== B.map(p => p.bone).join()){ bad.push(`並び ${camera.yaw}`); continue; }
    A.forEach((p, i) => {
      const q = B[i];
      if (p.fill.length !== q.fill.length || p.fill.some((v, k) => Math.abs(v - q.fill[k]) > 1e-5)) bad.push(`塗り ${p.bone} ${camera.yaw}`);
      if (!sameSegs(p.line, q.line)) bad.push(`輪郭 ${p.bone} ${camera.yaw}`);
      if (!sameSegs(p.mark, q.mark)) bad.push(`アタリ ${p.bone} ${camera.yaw}`);
    });
  }
  check(bad.length === 0, `${label}：線画（塗り・輪郭・アタリ・胴の組）が仮人形と同じ（姿勢2つ×カメラ3つ）`, bad.slice(0, 4).join(', '));
}

console.log('--- A. 正しいモデル ---');
for (const body of C.FIG3D_BODIES){
  const bytes = mannequinGlb(body), r = C.fig3dModelFromGlb(bytes), mesh = C.fig3dMannequin(body);
  check(r.ok && r.errors.length === 0 && r.warnings.length === 0, `${body}：誤りも警告も無く読める`, JSON.stringify([...r.errors, ...r.warnings]));
  if (!r.ok) continue;
  const s = r.stats;
  check(s.tris === mesh.tris && s.verts === mesh.parts.reduce((n, p) => n + p.pos.length / 3, 0) && s.bytes === bytes.length && s.embedded === 4 * Math.ceil(bytes.length / 3),
    `${body}：三角形 ${s.tris}・頂点 ${s.verts}・大きさ ${Math.round(s.bytes / 1024)}KB（埋め込むと ${Math.round(s.embedded / 1024)}KB）を数える`);
  check(Math.abs(s.height - 1.705) < 1e-3 && Object.keys(s.anchors).length === 4 && s.marks === 26 && s.seamless.length === 2 && s.materials === 0,
    `${body}：身長（足の裏から頭まで）${s.height}m・アンカー4つ・線26本・境目を描かない組2つ`, JSON.stringify(s));
  check(C.FIG3D_BONES.every(([b]) => r.model.skeleton.rest[b].every((v, k) => Math.abs(v - mesh.skeleton.rest[b][k]) < 1e-6)), `${body}：骨の位置は部品の原点（関節）から取る`);
  check(Math.abs(r.model.skeleton.tips.headTop[1] - 1.72) < 1e-3 && Math.abs(r.model.skeleton.tips.leftToe[2] - .165) < .01, `${body}：頭のてっぺん・つま先は形から取る`);
  sameDrawing(r.model, mesh, body);
}

console.log('--- B. 書き方の違い ---');
{
  const mesh = C.fig3dMannequin('watari');
  for (const [label, opt] of [['部品の親子（相対の位置）', { nested:true }], ['32ビットの番号', { uint32:true }], ['飛び飛びの並び（byteStride）', { stride:true }], ['分かれた頂点（三角形ごと）', { split:true }]]){
    const r = C.fig3dModelFromGlb(mannequinGlb('watari', j => ({ ...j, opt:{ ...j.opt, ...opt } })));
    check(r.ok && r.warnings.length === 0, `${label}：誤りも警告も無く読める`, JSON.stringify([...r.errors, ...r.warnings]));
    if (r.ok){ check(r.stats.verts === C.fig3dModelFromGlb(first).stats.verts, `${label}：同じ位置の頂点は1つにつなぐ（頂点 ${r.stats.verts}）`); sameDrawing(r.model, mesh, label); }
  }
}

console.log('--- C. 誤り（描けない） ---');
{
  const edit = f => mannequinGlb('watari', j => { f(j); return j; });
  const bad = Buffer.from(first); bad[0] = 0;
  const cases = [
    ['GLB でない', bad, 'GLB_BAD_HEADER'],
    ['途中で切れている', first.subarray(0, first.length - 100), 'GLB_BAD_HEADER'],
    ['Draco で圧縮', edit(j => { j.opt.draco = true; }), 'MODEL_COMPRESSED'],
    ['外のファイルを指すバッファ', edit(j => { j.opt.uri = true; }), 'GLB_EXTERNAL_BUFFER'],
    ['部品が無い（左足）', edit(j => { j.parts = j.parts.filter(p => p.name !== 'part_leftFoot'); }), 'MODEL_MISSING_PART'],
    ['回転のある部品（頭）', edit(j => { j.opt.rotate = 'part_head'; }), 'MODEL_PART_TRANSFORM'],
    ['量子化した位置（頭）', edit(j => { j.opt.quantize = 'part_head'; }), 'GLB_BAD_ACCESSOR'],
  ];
  for (const [label, bytes, code] of cases){
    const r = C.fig3dModelFromGlb(bytes);
    check(!r.ok && r.model === null && r.errors.some(e => e.code === code && e.message), `${label} → ${code}`, JSON.stringify(r.errors));
  }
  const r = C.fig3dModelFromGlb(edit(j => { j.opt.rotate_parent = true; }));
  check(!r.ok && r.errors.filter(e => e.code === 'MODEL_PART_TRANSFORM').length === 17, '回転のある親（Armature）の下にある → 17個の部品がすべて MODEL_PART_TRANSFORM');
  check(C.fig3dModelFromGlb(edit(j => { j.parts = j.parts.filter(p => p.name !== 'part_leftFoot'); })).errors.find(e => e.code === 'MODEL_MISSING_PART').path === 'part_leftFoot', '誤りには場所（ノード名）が付く');
}

console.log('--- D. 警告（描けるが規約から外れる） ---');
{
  const edit = f => mannequinGlb('watari', j => { f(j); return j; });
  const scale = (j, k, dy = 0) => { for (const p of [...j.parts, ...j.lines]){ p.pos = p.pos.map((v, i) => v * k + (i % 3 === 1 ? dy : 0)); p.origin = p.origin.map((v, i) => v * k + (i === 1 ? dy : 0)); } for (const e of j.empties) if (e.translation) e.translation = e.translation.map((v, i) => v * k + (i === 1 ? dy : 0)); };
  const headOf = j => j.parts.find(p => p.name === 'part_head');
  const cases = [
    ['材質が2つ', j => { j.opt.materials = 2; }, 'MODEL_MATERIALS'],
    ['スキニング', j => { j.opt.skin = true; }, 'MODEL_SKIN'],
    ['アニメーション', j => { j.opt.anim = true; }, 'MODEL_ANIMATION'],
    ['知らないノード', j => { j.opt.extra = ['Camera', 'Light']; }, 'MODEL_EXTRA_NODE'],
    ['閉じていない（頭の三角形を1つ抜く）', j => { headOf(j).idx = headOf(j).idx.slice(3); }, 'MODEL_OPEN_MESH'],
    ['裏返し（頭の面の向きが逆）', j => { const h = headOf(j); for (let t = 0; t < h.idx.length; t += 3) [h.idx[t + 1], h.idx[t + 2]] = [h.idx[t + 2], h.idx[t + 1]]; }, 'MODEL_INSIDE_OUT'],
    ['大きすぎる（余計な 400KB）', j => { j.opt.big = 400 * 1024; }, 'MODEL_SIZE'],
    ['単位が cm（100倍）', j => scale(j, 100), 'MODEL_HEIGHT'],
    ['床から浮いている（+0.3m）', j => scale(j, 1, .3), 'MODEL_FLOOR'],
    ['原点のずれ（左前腕の原点を手首へ）', j => { j.parts.find(p => p.name === 'part_leftLowerArm').origin = j.parts.find(p => p.name === 'part_leftHand').origin.map((v, i) => v + (i === 0 ? .3 : 0)); }, 'MODEL_ORIGIN'],
    ['アンカーが無い', j => { j.empties = j.empties.filter(e => !e.name.startsWith('attach_')); }, 'MODEL_ANCHOR_MISSING'],
    ['知らない骨の線', j => { j.lines.push({ ...j.lines[0], name:'line_tail' }); }, 'MODEL_BAD_LINE'],
    ['知らない骨の組', j => { j.empties.push({ name:'seamless_chest_tail' }); }, 'MODEL_BAD_SEAMLESS'],
  ];
  for (const [label, f, code] of cases){
    const r = C.fig3dModelFromGlb(edit(f));
    check(r.ok && r.model && r.warnings.some(w => w.code === code && w.message), `${label} → 描けるが ${code}`, JSON.stringify(codes(r)));
  }
  const png = C.fig3dModelFromGlb(edit(j => { j.opt.image = 'png'; })), jpg = C.fig3dModelFromGlb(edit(j => { j.opt.image = 'jpeg'; }));
  check(png.warnings.some(w => w.code === 'MODEL_TEXTURE') && png.stats.textures[0].w === 64 && png.stats.textures[0].h === 32 && jpg.stats.textures[0].w === 48 && jpg.stats.textures[0].h === 24,
    '画像 → MODEL_TEXTURE。PNG・JPEG の大きさを見出しから読む（64×32・48×24）', JSON.stringify([png.stats.textures, jpg.stats.textures]));
  const anchors = C.fig3dModelFromGlb(edit(j => { j.empties = j.empties.filter(e => !e.name.startsWith('attach_')); }));
  check(anchors.warnings.filter(w => w.code === 'MODEL_ANCHOR_MISSING').map(w => w.path).join() === 'attach_headTop,attach_leftWrist,attach_rightWrist,attach_neck', 'アンカーの警告は4つの名前を場所に持つ');
  const few = C.fig3dModelFromGlb(edit(j => { for (const p of j.parts) p.idx = p.idx.slice(0, Math.floor(p.idx.length / 6) * 3); }));
  check(few.ok && few.warnings.some(w => w.code === 'MODEL_TRIANGLES') && few.stats.tris < 3000, `三角形が少ない（${few.stats.tris}）→ MODEL_TRIANGLES`);
  const noN = C.fig3dModelFromGlb(edit(j => { j.lines[0].nrm = null; })), withN = C.fig3dModelFromGlb(first);
  const seg = r => C.figure3dDrawParts(r.model, { ...C.poseStand(), camera:{ yaw:20, pitch:0, fov:30 } }, r.model.skeleton).find(p => p.bones.includes('head')).mark.length / 4;
  check(noN.ok && Math.abs(seg(noN) - seg(withN)) <= 2, `法線の無い線は、部品の近い頂点の法線を使う（見える線分 ${seg(noN)}／法線ありで ${seg(withN)}）`);
}

console.log('--- E. 入力を書き換えない ---');
{
  const copy = Buffer.from(first), a = C.fig3dModelFromGlb(first), b = C.fig3dModelFromGlb(first);
  check(Buffer.compare(copy, first) === 0 && JSON.stringify(a.stats) === JSON.stringify(b.stats) && a.model.tris === b.model.tris, '読んでもバイト列は変わらず、同じものを読めば同じ結果');
  const r = C.readGlb(first.buffer.slice(first.byteOffset, first.byteOffset + first.length));
  check(r.ok && r.json.asset.version === '2.0' && r.bin.length > 0, 'ArrayBuffer でも読める');
}

console.log('--- F. 体型の表 ---');
{
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const body of C.FIG3D_BODIES){
    const mesh = C.fig3dMannequin(body), r = C.fig3dModelFromGlb(mannequinGlb(body));
    check(r.ok && same(r.model.build, mesh.build) && r.stats.build.length === Object.keys(mesh.build).length, `${body}：体型の表を読む（${r.stats.build.length}個の部品）`);
    sameDrawing(r.model, mesh, `${body} 体型1`, { build:1 });
  }
  const mesh = C.fig3dMannequin('dora');
  for (const [label, opt] of [['場面の extras', { body_at:'scene' }], ['JSON の文字', { body_text:true }]]){
    const r = C.fig3dModelFromGlb(mannequinGlb('dora', j => ({ ...j, opt:{ ...j.opt, ...opt } })));
    check(r.ok && r.warnings.length === 0 && same(r.model.build, mesh.build), `${label} に入れた表も読む`, JSON.stringify(r.warnings));
  }
  const bad = C.fig3dModelFromGlb(mannequinGlb('dora', j => ({ ...j, opt:{ ...j.opt, body:{ chest:[[1, 1, 1], [9, 1, 1]], tail:[[1, 1, 1], [1, 1, 1]], hips:[[1, 1, 1], [1.1, 1, 1.2]] } } })));
  check(bad.ok && bad.warnings.filter(w => w.code === 'MODEL_BAD_BODY').map(w => w.path).join() === 'chest,tail' && same(Object.keys(bad.model.build), ['hips']), '不正な行（範囲の外の数・知らない骨）は MODEL_BAD_BODY で外し、読める行は使う', JSON.stringify(bad.warnings));
  const notObj = C.fig3dModelFromGlb(mannequinGlb('dora', j => ({ ...j, opt:{ ...j.opt, body:5 } })));
  check(notObj.ok && notObj.warnings.some(w => w.code === 'MODEL_BAD_BODY') && notObj.model.build === null, '表がオブジェクトでない → MODEL_BAD_BODY。体型は変えられない');
  const none = C.fig3dModelFromGlb(mannequinGlb('dora', j => { delete j.opt.body; return j; }));
  const P = { ...C.poseStand(), camera:{ yaw:35, pitch:5, fov:30 } }, fills = o => JSON.stringify(C.figure3dDrawParts(none.model, P, none.model.skeleton, o).map(p => [...p.fill]));
  check(none.ok && none.warnings.length === 0 && none.model.build === null && fills({ build:1 }) === fills({}), '表の無い人形は、体型を渡しても変わらない（警告もしない）');
  const morph = C.fig3dModelFromGlb(mannequinGlb('dora', j => ({ ...j, opt:{ ...j.opt, morph:'part_chest' } })));
  check(morph.ok && morph.warnings.length === 0 && morph.stats.tris === mesh.tris, 'morph target（body_full）を持つ人形も読める（今は読まない。体型は表で変える）', JSON.stringify(morph.warnings));
}

console.log(failures ? `\n${failures} 件の失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
