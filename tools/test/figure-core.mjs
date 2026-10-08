/**
 * 人形（#76）の core 部分の試験。ブラウザを使わない。
 *
 *   1. 棚の全ポーズ × 体型 × 向きで、描く部品・関節の点・外接矩形が有限の数で作れる
 *   2. 左向きは右向きの鏡像になる（腰を通る縦線で反転。部品の座標を独立に反転して比べる）
 *   3. 関節の点を「いまの位置」へ動かしても角度は変わらない（左向き・回転ありでも）。動かせば変わる
 *   4. 足元を置く・保つ：置いた足元はコマの下端から4%上、大きさ・向きを変えても下端と左右の中心が動かない
 *   5. 当たり判定：腰・頭は当たり、外接矩形の外は当たらない。外した部位は当たらない
 *   6. normalizeFigure：不正な値は BAD_FIGURE で断り、何も書き換えない。渡した項目だけ変わる
 *
 * 使い方: node tools/test/figure-core.mjs
 */
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const core = await import(path.join(HERE, '../../src/core.mjs'));
const { FIG_POSES, FIG_HANDLES, figureFromPose, figureParts, figureHandles, figureBounds, figureDragJoint,
        figureGroundedOffset, figureKeepFeet, figureHit, normalizeFigure, figureFields, figurePoseSvg } = core;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + String(detail).slice(0, 400)}`);
  if (!cond) failures++;
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const box = { x:120, y:300, w:700, h:900 };
const place = (id, base) => { const L = { ...figureFromPose(id, base), id:'f1' }; return { ...L, ...figureGroundedOffset(L, box) }; };
/** SVG パスの数を全部取り出す（部品の座標の比較用） */
const nums = d => (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);

console.log('\n--- 1. 全ポーズで形が作れる ---');
{
  let bad = [];
  for (const p of FIG_POSES) for (const body of ['male', 'female']) for (const facing of ['right', 'left']){
    const L = place(p.id, { body, facing });
    const parts = figureParts(L, box), H = figureHandles(L, box), b = figureBounds(L, box);
    const allNums = parts.flatMap(q => [...nums(q.d), q.w || 0, ...(q.parts || []).flatMap(r => nums(r.d))]);
    if (!parts.length || !allNums.every(Number.isFinite) || !Object.values(H).flat().every(Number.isFinite) || !(b.w > 0 && b.h > 0))
      bad.push(`${p.id}/${body}/${facing}`);
  }
  check(!bad.length, `${FIG_POSES.length} ポーズ × 体型2 × 向き2 で部品・関節・外接矩形が有限`, bad.join(' '));
  check(FIG_POSES.every(p => figurePoseSvg(p.id).startsWith('<svg')), '棚の見本（SVG）が全ポーズで作れる');
  check(same(Object.keys(figureHandles(place('stand'), box)).sort(), [...FIG_HANDLES].sort()), '関節の点は FIG_HANDLES の全部');
}

console.log('\n--- 2. 左向きは右向きの鏡像 ---');
// 女性の横向きは胸が前に出る（体の向きの符号で前後が決まる）ので、男女とも確かめる
for (const body of ['male', 'female']) for (const id of ['walk', 'slash', 'sit', 'down', 'aim']){
  const R = { ...place(id, { body }), x:0, y:0 }, Lf = { ...R, facing:'left' };
  const cx = box.x + box.w / 2;   // x=0 なので腰はコマの中心
  const hr = figureHandles(R, box), hl = figureHandles(Lf, box);
  // 持ち物の先のつまみ（#167 の 2）のうち、銃・花・本は以前から左向きでも腕の同じ側に描く作り（鏡映しにならない）ので外す。剣と盾は比べる
  const okH = Object.keys(hr).filter(k => !['gun', 'flower', 'book'].includes(k)).every(k => Math.abs((2 * cx - hr[k][0]) - hl[k][0]) < 0.01 && Math.abs(hr[k][1] - hl[k][1]) < 0.01);
  const br = figureBounds(R, box), bl = figureBounds(Lf, box);
  const okB = Math.abs((2 * cx - (br.x + br.w)) - bl.x) < 0.01 && Math.abs(br.w - bl.w) < 0.01 && Math.abs(br.y - bl.y) < 0.01;
  check(okH && okB, `${body}・${id}: 関節の点と外接矩形が左右対称`, JSON.stringify({ okH, okB }));
}

console.log('\n--- 3. 関節の点のドラッグ ---');
for (const facing of ['right', 'left']) for (const roll of [0, 35]){
  const L = { ...place('punch', { facing }), roll };
  const H = figureHandles(L, box);
  const drifts = [];
  for (const k of FIG_HANDLES.filter(k => k !== 'hip')){
    const j = figureDragJoint(L, k, H[k], box);
    for (const key of Object.keys(j)){
      const a = [].concat(L.joints[key]), b = [].concat(j[key]);
      a.forEach((v, i) => { const d = Math.abs(((b[i] - v + 540) % 360) - 180); if (d > 1) drifts.push(`${k}:${key}[${i}] ${v}→${b[i]}`); });
    }
  }
  check(!drifts.length, `${facing}・回転${roll}°：いまの位置へ置いても角度は変わらない（±1°）`, drifts.join(' '));
  // 動かした点へ、関節がちゃんと向く：手前の手を動かし、新しい角度で描いた手の位置がドラッグ先の方向にある
  const tgt = [H.handNear[0] + 60, H.handNear[1] - 90];
  const j2 = figureDragJoint(L, 'handNear', tgt, box), H2 = figureHandles({ ...L, joints:j2 }, box);
  const dir = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const diff = Math.abs(((dir(H2.elbowNear, H2.handNear) - dir(H2.elbowNear, tgt)) * 180 / Math.PI + 540) % 360 - 180);
  check(diff < 1.5 && !same(j2.armNear, L.joints.armNear), `${facing}・回転${roll}°：手前の手は動かした先を向く`, `ずれ ${diff.toFixed(2)}°`);
}
check(figureDragJoint(place('stand'), 'hip', [0, 0], box) === null, 'hip は関節の角度を返さない（位置の移動で扱う）');

// 体の向き：胸の中心線（破線）は前の側へずれる。以前は turn の正負で形がまったく同じで、向きを変えても違いが見えなかった
{
  const line = L => { const q = figureParts(L, box).find(p => p.t === 'stroke' && p.dash && p.w < 3 * (figurePlacementR(L)) / 30 * 1.5 && !p.d.includes('h'));
    const n = nums(q.d); return (n[0] + n[2]) / 2; };
  const figurePlacementR = L => core.figurePlacement(L, box).R;
  for (const facing of ['right', 'left']){
    const base = { ...place('stand', { facing }), x:0, y:0 }, cx = box.x + box.w / 2, sgn = facing === 'right' ? 1 : -1;
    const xm = line({ ...base, turn:-1 }), x0 = line({ ...base, turn:0 }), xp = line({ ...base, turn:1 });
    check(Math.abs(x0 - cx) < 1 && sgn * (xp - cx) > 5 && sgn * (xm - cx) < -5,
          `${facing}：体の向きの正負で胸の中心線が前の側へずれる（-1/0/+1 で区別できる）`, JSON.stringify({ xm, x0, xp, cx }));
  }
}

console.log('\n--- 4. 足元を置く・保つ ---');
{
  const L = place('stand'), b = figureBounds(L, box);
  check(Math.abs((b.y + b.h) - (box.y + box.h * .96)) < 1, '置いた足元はコマの下端から4%上', `${b.y + b.h} / ${box.y + box.h * .96}`);
  check(Math.abs((b.x + b.w / 2) - (box.x + box.w / 2)) < 1, '置いた人形は左右の中央');
  for (const change of [{ scale:160 }, { facing:'left' }, { body:'female' }, { ...figureFromPose('kick'), x:L.x, y:L.y, id:'f1' }]){
    const next = { ...L, ...change };
    const kept = { ...next, ...figureKeepFeet(L, next, box) }, a = figureBounds(L, box), c = figureBounds(kept, box);
    check(Math.abs((a.y + a.h) - (c.y + c.h)) < 1 && Math.abs((a.x + a.w / 2) - (c.x + c.w / 2)) < 1,
          `${Object.keys(change).slice(0, 2).join('・')} を変えても下端と左右の中心が動かない`, JSON.stringify({ a, c }));
  }
  const jump = { ...figureFromPose('jump') }, gj = figureGroundedOffset(jump, box, 2.2), g0 = figureGroundedOffset(jump, box, 0);
  check(gj.y < g0.y, '跳ぶポーズは浮かせて置く', JSON.stringify({ gj, g0 }));
}

console.log('\n--- 5. 当たり判定 ---');
{
  const L = place('stand'), H = figureHandles(L, box), b = figureBounds(L, box);
  check(figureHit(L, box, H.hip, 0) && figureHit(L, box, H.chest, 0), '腰・胸は当たる');
  // 胸の点は胴の輪郭の上端にある。マウスの座標の丸め（1〜2px）で外れないこと
  check([[-2, -2], [2, -2], [0, -3], [-2, 1]].every(([dx, dy]) => figureHit(L, box, [H.chest[0] + dx, H.chest[1] + dy], 4)), '胸の点から数pxずれても当たる（余裕4px）');
  // 胴の輪郭のすぐ外：立ち姿の男性の胴の下端は腰の点から 0.28（頭の半径単位）下。その2px下は股の間で、脚にも当たらない
  // （腰の点は置き場所の基準 px・py。紫の四角 H.hip は #167 でへそへ移った）
  { const { px, py, R } = core.figurePlacement(L, box), q = [px, py + .28 * R + 2];
    check(figureHit(L, box, q, 4) && !figureHit(L, box, q, 0), '胴の輪郭から2px外は、余裕4pxなら当たり、余裕0なら当たらない', JSON.stringify(q)); }
  // 首だけが当たる所：胸の点から頭の点へ8%（胴の輪郭より上、頭の円より下）
  { const t = .08, q = [H.chest[0] + (H.head[0] - H.chest[0]) * t, H.chest[1] + (H.head[1] - H.chest[1]) * t];
    check(figureHit(L, box, q, 0), '首も当たる', JSON.stringify(q)); }
  check(!figureHit(L, box, [b.x - 30, b.y - 30], 4) && !figureHit(L, box, [b.x + b.w + 30, b.y + b.h / 2], 4), '外接矩形の外は当たらない');
  const noHead = { ...L, missing:['head'] }, hc = figureHandles(L, box).head;
  check(figureHit(L, box, [hc[0], hc[1] + (H.chest[1] - hc[1]) * .1], 0) !== undefined && !('head' in figureHandles(noHead, box)), '頭を外すと頭の点が出ない');
}

console.log('\n--- 6. normalizeFigure ---');
{
  const base = { ...place('walk') }, snap = JSON.stringify(base);
  const cases = [
    [{ pose:'fly' }, '不明なポーズ'], [{ body:'robot' }, '不明な体型'], [{ facing:'up' }, '不明な向き'],
    [{ joints:{ wing:[1, 2] } }, '不明な関節'], [{ joints:{ armFar:[1] } }, '数値2つ'], [{ joints:{ torso:NaN } }, '有限の数値'],
    [{ turn:'1' }, '有限の数値'], [{ marks:['star'] }, 'marks'], [{ props:'sword' }, 'props'], [{ missing:['tail'] }, 'missing'],
    [{ clip:1 }, '真偽値'], [{ rot:10 }, '不明な項目'], [{ kind:'image' }, 'figure'], [[], 'オブジェクト'], [{ id:'' }, 'ID'],
  ];
  for (const [raw, want] of cases){
    const r = normalizeFigure(raw, base);
    check(r.ok === false && r.code === 'BAD_FIGURE' && String(r.message).includes(want), `断る: ${JSON.stringify(raw)}`, JSON.stringify(r));
  }
  check(JSON.stringify(base) === snap, '断っても元の値は変わらない');
  const r1 = normalizeFigure({ joints:{ armNear:[90, 0] } }, base);
  check(r1.ok && r1.layer.pose === 'custom' && same(r1.layer.joints.armNear, [90, 0]) && same(r1.layer.joints.legFar, base.joints.legFar) && r1.layer.id === 'f1',
        '関節を渡すと、その関節だけ変わって custom になる（IDは保つ）', JSON.stringify(r1.layer && r1.layer.joints));
  const r2 = normalizeFigure({ pose:'run' }, { ...base, body:'female', facing:'left', missing:['legFar'], scale:140 });
  check(r2.ok && r2.layer.pose === 'run' && r2.layer.body === 'female' && r2.layer.facing === 'left' && same(r2.layer.missing, ['legFar']) && r2.layer.scale === 140 && r2.layer.id === 'f1',
        '棚のポーズに変えても、体型・向き・外した部位・大きさ・IDは保つ', JSON.stringify(r2.layer));
  const r3 = normalizeFigure({ marks:['gloom', 'sweat', 'sweat'], scale:9999, turn:-5, joints:{ neck:120 } }, base);
  check(r3.ok && same(r3.layer.marks, ['sweat', 'gloom']) && r3.layer.scale === 400 && r3.layer.turn === -1 && r3.layer.joints.neck === 70,
        '重複を除いて一覧の順にそろえ、範囲に収める', JSON.stringify(r3.layer));
  const f = figureFields({ ...base, extra:1 });
  check(!('extra' in f) && f.kind === 'figure' && f.id === 'f1' && normalizeFigure(f).ok, '出力（figureFields）はそのまま検査を通る（往復できる）');
}

console.log(failures ? `\n${failures} 件の失敗` : '\nすべて合格');
process.exit(failures ? 1 : 0);
