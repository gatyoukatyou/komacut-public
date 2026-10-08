/** validateSpec が null 要素で TypeError にならず BAD_SPEC を返すこと。
 * M-30: 数値の正規化・反復上限・紙面潰れの検査。
 * 使い方: node tools/test/validate-spec.mjs（ブラウザ不要・高速）
 */
import { validateSpec, bleedEdges, unmixEdges, fromPage, removeBackground, checkPlanLayers, planPanelLayerNeed } from '../../src/core.mjs';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const codes = (spec) => {
  try { return validateSpec(spec).map(p => p.code); }
  catch (e) { return ['THREW:' + e.message.slice(0, 60)]; }
};

check(codes({ pages: [null] }).includes('BAD_SPEC'), 'pages:[null] は BAD_SPEC（例外なし）', codes({ pages: [null] }).join(','));
check(codes({ pages: [{ panels: [null] }] }).includes('BAD_SPEC'), 'panels:[null] は BAD_SPEC', codes({ pages: [{ panels: [null] }] }).join(','));
check(codes({ pages: [{ panels: [{ balloons: [null] }] }] }).includes('BAD_SPEC'), 'balloons:[null] は BAD_SPEC');
check(codes({ pages: 'x' }).length > 0, 'pages 非配列も問題を返す（例外なし）', codes({ pages: 'x' }).join(','));
check(codes({ pages: [{ panels: 'x' }] }).length > 0, 'panels 非配列も問題を返す（例外なし）');
check(codes({ pages: [{ template: 'v4' }] }).length === 0, '正常仕様は問題なし');
check(codes(null).includes('BAD_SPEC'), 'null 仕様は BAD_SPEC');

console.log('\n--- M-30: 数値の正規化・反復上限・紙面潰れ ---');
{
  // 反復数は上限付き。"10"+1="101" も 1e7 もハングしない（タイムアウト付きで確認）
  const rgba = new Uint8ClampedArray(16 * 16 * 4).fill(255);
  const bg = new Uint8Array(16 * 16);
  const t0 = Date.now();
  bleedEdges(rgba, 16, 16, bg, 10000000);
  check(Date.now() - t0 < 5000, 'bleed 1e7 pass でも終わる（上限付き）', `${Date.now() - t0}ms`);
  const t1 = Date.now();
  bleedEdges(rgba, 16, 16, bg, '10' + 1);
  check(Date.now() - t1 < 5000, 'bleed "101" でも終わる', `${Date.now() - t1}ms`);
  const t2 = Date.now();
  unmixEdges(rgba, 16, 16, bg, [255, 0, 255], 1000000, 1000000);
  check(Date.now() - t2 < 5000, 'unmix 巨大 ring/gap でも終わる', `${Date.now() - t2}ms`);
  // 正常系が壊れていないこと（2 pass で透明画素が埋まる）
  const r2 = new Uint8ClampedArray([255, 0, 255, 255, 10, 20, 30, 255, 10, 20, 30, 255, 255, 0, 255, 255]);
  const b2 = new Uint8Array([1, 0, 0, 1]);
  bleedEdges(r2, 2, 2, b2, 2);
  check(r2[0] === 10 && r2[1] === 20, 'bleed の通常動作は保たれる', [...r2.slice(0, 4)].join(','));
  // 不正 tol は既定に落ちる（例外なし）
  // 白はキー色（マゼンタ）から距離255。既定の許容なら残り、最大の許容（442）なら消える
  const r3 = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  const r4 = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  removeBackground(r3, 4, 4, { tol: 'huge' });
  removeBackground(r4, 4, 4, {});
  check(r3.every((v, i) => v === r4[i]) && r3[3] === 255, '不正 tol は既定の許容に落ちる（例外なし・背景を消しすぎない）', [...r3.slice(0, 4)].join(','));
  // 潰れた紙面の fromPage は NaN を明示する（黙った零除にしない）
  const fp = fromPage(0, 0, false, { W: 1080, H: 1920, margin: 540, top: 0, bottom: 0 });
  check(Number.isNaN(fp[0]) && Number.isNaN(fp[1]), '潰れた紙面は NaN を返す', JSON.stringify(fp));
  const fp2 = fromPage(540, 960, false, { W: 1080, H: 1920, margin: 40, top: 0, bottom: 0 });
  check(fp2.every(Number.isFinite), '通常紙面は有限値', JSON.stringify(fp2));
  // 仕様の段階で潰れを断る
  check(codes({ page: { margin: 540 }, pages: [{ template: 'v4' }] }).includes('BAD_SPEC'), '潰れる margin は BAD_SPEC');
  check(codes({ page: { margin: NaN }, pages: [{ template: 'v4' }] }).includes('BAD_PAGE_NUMBER'), 'NaN margin は BAD_PAGE_NUMBER');
  check(codes({ page: { margin: 40 }, pages: [{ template: 'v4' }] }).length === 0, '通常 margin は通る');
}

console.log('\n--- M-31: 検証器の自壊を塞ぐ ---');
{
  const t = (fn) => { try { fn(); return 'ok'; } catch (e) { return 'THREW:' + e.message.slice(0, 40); } };
  check(t(() => validateSpec({ pages: 'x' })) === 'ok', 'pages 文字列でも例外なし');
  check(t(() => validateSpec({ pages: [{ panels: [{ balloons: 'x' }] }] })) === 'ok', 'balloons 文字列でも例外なし');
  check(codes({ pages: [{ panels: [{ balloons: 'x' }] }] }).includes('BAD_SPEC'), 'balloons 非配列は BAD_SPEC');
  const badCount = checkPlanLayers([{ lines: [] }], [0], NaN);
  check(badCount.ok === false && badCount.code === 'BAD_COUNT', 'count:NaN は素通ししない', JSON.stringify(badCount).slice(0, 100));
  check(checkPlanLayers([{ lines: [] }], [0], 1).ok === true, '正常 count は通る');
  check(planPanelLayerNeed({ lines: 'xy' }) === planPanelLayerNeed({ lines: [] }), 'lines 文字列は空扱い（文字数え防止）');
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
