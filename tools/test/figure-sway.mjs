/** なびき（ポニーテール・マント。層の sway）の試験。
 * A. core：値の検証・同じ値なら同じ形・風の向き・体にめり込まない・コマ撮りで波が1周する
 * B. 命令：add／set／消す・左右反転・保存と読み込み
 * C. 描き方：5つの表示で絵に出る・頭を外すと髪が消える・動く HTML でも描ける
 * D. 画面：ボタンとスライダー・元に戻す
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-sway.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), J = JSON.stringify;
let fails = 0;
const check = (ok, name, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + info}`); if (!ok) fails++; };

console.log('--- A. core ---');
{
  const fig = o => core.normalizeFigure(o), L = o => fig(o).layer, D = core.RANGES;
  const one = L({ sway:{ items:['cape'] } });
  check(J(one.sway) === J({ items:['cape'], dir:0, rise:0, power:D.swayPower.def, shape:0 }), '付ける物だけ渡すと、残りは既定', J(one.sway));
  check(!('sway' in L({})), '使わない人形の中身は変わらない');
  const two = core.normalizeFigure({ sway:{ power:999, dir:-500, shape:2.4 } }, one).layer;
  check(J(two.sway) === J({ items:['cape'], dir:-180, rise:0, power:100, shape:2 }), '渡した値だけ変わり、範囲に収める', J(two.sway));
  check(!core.normalizeFigure({ sway:null }, one).layer.sway && !core.normalizeFigure({ sway:{ items:[] } }, one).layer.sway, 'null か空の items で消える');
  check([{ items:['skirt'] }, { items:'cape' }, { power:'x' }, { wind:1 }, 3, []].every(sway => !fig({ sway }).ok), '知らない物・値・項目は断る');
  check(J(core.normalizeFigure({ preset:'run' }, one).layer.sway) === J(one.sway), '棚のポーズを選び直しても残る');
  const pts = l => core.figureSwayParts(l).flatMap(q => [...q.part.pos]), mean = (a, k) => { let s = 0; for (let i = k; i < a.length; i += 3) s += a[i]; return s / (a.length / 3); };
  const mk = (sway, o = {}) => L({ preset:'stand', ...o, sway:{ items:['tail', 'cape'], ...sway } });
  const a = pts(mk({ power:60 }));
  core.figureSwayParts(mk({ power:61 }));
  check(a.every(Number.isFinite) && J(a) === J(pts(mk({ power:60 }))) && J(a) !== J(pts(mk({ power:60, shape:1 }))), '同じ値なら同じ形・波の形の番号で変わる');
  const calm = pts(mk({ power:0 })), at = s => { const p = pts(mk({ power:80, ...s })); return [0, 1, 2].map(k => mean(p, k) - mean(calm, k)); };
  const dirs = { back:at({ dir:0 }), left:at({ dir:90 }), right:at({ dir:-90 }), up:at({ dir:0, rise:80 }) };
  check(dirs.back[2] < -.15 && dirs.left[0] > .1 && dirs.right[0] < -.1 && dirs.up[1] > dirs.back[1] + .05, '0°は後ろ・90°は人形の左・−90°は右・吹き上げは上へ流れる', J(dirs));
  let low = 9, bad = 0;
  for (const model of core.FIG3D_BODIES) for (const preset of ['stand', 'run', 'sit', 'crouch', 'jump', 'supine']) for (const power of [0, 100]){ const p = pts(mk({ power }, { model, preset })); if (!p.every(Number.isFinite)) bad++; for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i]); }
  check(!bad && low > -.02, '2つの人形・6つのポーズで、値が壊れず、床の下へ抜けない', J([bad, low]));
  // マントの布が、胴の芯（腰〜胸の線から 9cm）に入らない
  const n = mk({ power:0 }), sk = core.fig3dFigure(n.model).skeleton, j = core.poseJoints(n.pose, sk).joints, c = core.figureSwayParts(n).find(q => q.prop === 'cape').part.pos; let min = 9;
  for (let i = 0; i < c.length; i += 3) if (c[i + 1] > j.hips[1] && c[i + 1] < j.chest[1]) min = Math.min(min, Math.hypot(c[i] - j.hips[0], c[i + 2] - j.hips[2]));
  check(min > .09, 'マントが胴にめり込まない', String(min));
  check(core.figureSwayParts(mk({}, { missing:['head'] })).every(q => q.prop === 'cape'), '頭を外すと、ポニーテールも消える');
  const M = core.normalizeFigure({ sway:{ items:['tail'] }, motion:{ keys:[{ preset:'stand' }, { preset:'walk' }], step:500 } }).layer;
  const f = ms => core.figureAt(M, ms).sway.at;
  check(f(0) === 0 && f(500) === .5 && f(1000) === 0 && M.sway.at === undefined, 'コマ撮りは1周で波が戻る。層は書き換えない', J([f(0), f(500), f(1000)]));
  const t = performance.now(); pts(mk({ power:73 })); console.log(`   1体の計算：${Math.round(performance.now() - t)}ms（この計算機）`);
}

const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
const page = await browser.newPage(); const errors = collectPageErrors(page);
await page.goto(pathToFileURL(path.join(root, 'studio.html')).href); await page.evaluate(() => window.KOMA_READY);
const api = (n, a) => page.evaluate(([n, a]) => KomaAPI.call(n, a), [n, a]), layer = id => page.evaluate(id => state.panels.flatMap(p => p.layers).find(l => l.id === id), id);

console.log('--- B. 命令 ---');
const pid = await page.evaluate(() => state.panels[0].id);
const A = await api('figure', { action:'add', panelId:pid, preset:'run', model:'dora', sway:{ items:['tail', 'cape'], dir:30 } });
check(A.ok && (await layer(A.layerId)).sway.dir === 30, 'add で付けて置ける', J(A));
await api('figure', { action:'set', layerId:A.layerId, mirrorPose:true });
check((await layer(A.layerId)).sway.dir === -30, 'ポーズの左右反転で、風の向きも反転する');
const bad = await api('figure', { action:'set', layerId:A.layerId, sway:{ items:['wing'] } });
check(!bad.ok && /tail/.test(bad.error.hint), '知らない物は、使える値を添えて断る', J(bad));
const saved = await page.evaluate(() => snapshot()), r = await api('project', { action:'load', data:saved });
check(r.ok && J((await layer(A.layerId)).sway) === J({ items:['tail', 'cape'], dir:-30, rise:0, power:55, shape:0 }), '保存して開いても同じ', J(r));

console.log('--- C. 描き方 ---');
const pic = await page.evaluate(() => {
  const col = { ink:'#111111', paper:'#ffffff', accent:'#ee3355' }, box = { x:0, y:0, w:400, h:400 }, out = {};
  const shot = (mode, sway, o = {}) => { const c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d', { willReadFrequently:true }); drawFigure(x, normalizeFigure({ model:'dora', mode, pose:{ camera:{ yaw:60 } }, ...o, ...(sway ? { sway } : {}) }).layer, box, col); return x.getImageData(0, 0, 400, 400).data; };
  const diff = (a, b) => { let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 60) n++; return n; };
  for (const [m] of FIG_MODES){ const base = shot(m); out[m] = ['tail', 'cape'].map(k => diff(base, shot(m, { items:[k] }))); }
  return out;
});
check(Object.keys(pic).length === 5 && Object.values(pic).every(([t, c]) => t > 150 && c > 1500), '5つの表示のどれでも、体の外にポニーテールとマントが描かれる', J(pic));
await api('figure', { action:'set', layerId:A.layerId, motion:{ keys:[{ preset:'run' }, { preset:'walk' }], step:400 } });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-sway-')), file = path.join(tmp, 'moving.html');
fs.writeFileSync(file, await page.evaluate(() => movingHtmlText([movingPageData()])));
const mv = await browser.newPage(), mvErr = collectPageErrors(mv); await mv.goto(pathToFileURL(file).href);
const mov = await mv.evaluate(() => { const c = document.querySelector('canvas'), at = ms => { KOMA_MOVING.draw(ms); return c.toDataURL(); }; return [at(0) !== at(200), typeof figureSwayParts]; }).catch(e => [String(e)]);
check(mov[0] === true && mov[1] === 'function' && !mvErr.length, '動く HTML を開くと、なびきの入った人形が動く', J([mov, mvErr]));
await mv.close(); fs.rmSync(tmp, { recursive:true });

console.log('--- D. 画面 ---');
await api('figure', { action:'set', layerId:A.layerId, sway:null, motion:null });
await page.evaluate(id => { state.sel = { kind:'panel', i:0 }; state.selLayer = id; syncInspector({ keepLayerSelection:true }); render(); }, A.layerId);
const click = s => page.evaluate(s => document.querySelector(s).click(), s), ui = () => page.evaluate(() => [document.querySelector('#fig-sway-box').hidden, document.querySelectorAll('#fig-sway .on').length]);
check(J(await ui()) === '[true,0]', '付けていないときは、風の欄を出さない', J(await ui()));
await click('#fig-sway [data-fig-sway="cape"]'); await page.waitForFunction(id => state.panels[0].layers.find(l => l.id === id).sway, A.layerId);
check(J(await ui()) === '[false,1]', 'マントを押すと付いて、風の欄が出る', J(await ui()));
await page.evaluate(() => { const e = document.getElementById('fig-sway-dir'); e.value = '90'; e.dispatchEvent(new Event('input', { bubbles:true })); e.dispatchEvent(new Event('change', { bubbles:true })); });
await click('#fig-sway-shape'); await page.waitForFunction(id => state.panels[0].layers.find(l => l.id === id).sway.shape === 1, A.layerId);
check((await layer(A.layerId)).sway.dir === 90 && await page.textContent('#fig-sway-dir-v') === '90°', 'スライダーとボタンで、向きと波の形が変わる', J((await layer(A.layerId)).sway));
await click('#fig-sway [data-fig-sway="cape"]'); await page.waitForFunction(id => !state.panels[0].layers.find(l => l.id === id).sway, A.layerId);
await click('#btn-undo'); await page.waitForTimeout(300); check((await layer(A.layerId)).sway?.shape === 1, '元に戻すと、なびきも戻る');
check(!errors.length, '画面のエラーが無い', J(errors));
await browser.close();
console.log(fails ? `\nFAIL ${fails} 件` : '\nすべて PASS'); process.exit(fails ? 1 : 0);
