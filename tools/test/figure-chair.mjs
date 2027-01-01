/** 椅子の形（層の chair:'solid'・figures/chair.js）の試験。
 * A. core：受け入れる値・点線の目安は不変・座面と背もたれの位置・脚が床まで届く・体が座面の下や背もたれの後ろへ出ない・スカートを敷く
 * B. 画面と命令：使うときだけ読む・前後関係（前から見た体は椅子に隠れない・後ろから見た背もたれは体に隠れない）・保存・コマ撮り・動くコマの HTML・ボタン・英語
 * C. ファイルが無いとき：点線の目安で描き、値は残す・命令は断る
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-chair.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), J = JSON.stringify;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const layer = raw => { const r = core.normalizeFigure(raw); if (!r.ok) throw Error(r.message); return r.layer; };
const box = { x: 0, y: 0, w: 400, h: 500 }, world = ({ part, mat }) => { const o = []; for (let i = 0; i < part.pos.length; i += 3) o.push([0, 1, 2].map(k => mat[k] * part.pos[i] + mat[4 + k] * part.pos[i + 1] + mat[8 + k] * part.pos[i + 2] + mat[12 + k])); return o; };

console.log('--- A. core ---');
{
  core.fig3dAdoptModels(Object.fromEntries(core.FIG3D_BODIES.map(m => [m, fs.readFileSync(path.join(root, 'docs/figure3d/models', `${m}.glb`)).toString('base64')])));
  const guide = core.figureExtras(layer({ preset: 'sit' }), box).back, asked = []; core.fig3dOnMissing(id => asked.push(id));
  check(layer({ preset: 'sit' }).chair === true && guide.length === 1 && !!guide[0].dash && !asked.length, '棚の「座る」は、これまでどおり点線の目安（ファイルも読みに行かない）');
  check(J(core.figureExtras(layer({ preset: 'sit', chair: 'solid' }), box).back) === J(guide) && J(asked) === '["chair"]' && !core.figureChairParts(layer({ preset: 'sit', chair: 'solid' })).length, 'ファイルを読む前は、点線の目安で描いて読みに行く合図を出す', J(asked));
  core.fig3dOnMissing(null);
  for (const id of core.FIG3D_FILES) await import(pathToFileURL(path.join(root, 'figures', id + '.js')).href);
  const F = globalThis.KOMACUT_FIGURES;
  check(!core.fig3dAdoptPack({ ...F.chair, id: 'desk' }).ok && !core.fig3dAdoptPack({ ...F.chair, glb: 'AAAA' }).ok && !core.fig3dAdoptPack({ ...F.chair, seat: null }).ok && !core.fig3dPackReady('chair'), '壊れたファイルは断り、何も入れない');
  check(core.FIG3D_FILES.every(id => core.fig3dAdoptPack(F[id]).ok) && fs.statSync(path.join(root, 'figures/chair.js')).size < 8192, '椅子を読める・8KB 未満');
  check(!core.normalizeFigure({ chair: 'x' }).ok && !core.normalizeFigure({ chair: 1 }).ok && layer({ chair: false }).chair === false, '受け入れる値は true・solid・false だけ');
  const solid = layer({ preset: 'sit', chair: 'solid' });
  check(core.normalizeFigure({ preset: 'stand' }, solid).layer.chair === false && core.normalizeFigure({ preset: 'sit' }, solid).layer.chair === 'solid', '棚のポーズを選び直すと、座るポーズだけが椅子を保つ');
  check(!core.figureExtras(solid, box).back.length && J(core.figureExtras(layer({ preset: 'sit' }), box).back) === J(guide), '椅子の形を出すときは点線を出さない・点線の目安は、椅子を読んだあとも同じ');
  check(J(core.figurePackUsed([{ panels: [{ layers: [{ ...solid, kind: 'figure' }] }] }])) === '["chair"]' && J(core.figurePackUsed([{ panels: [{ layers: [{ ...layer({ preset: 'sit' }), kind: 'figure' }] }] }])) === '[]', '椅子の形を使う作品だけが、ファイルを要る');
  for (const model of core.FIG3D_MODELS) for (const build of [0, 80]) {
    const L = layer({ model, build, preset: 'sit', chair: 'solid' }), pose = core.figurePose(L), [body, legs] = core.figureChairParts(L, pose).map(world), cloth = core.figureSwayParts(L, pose), M = core.poseJoints(pose, core.fig3dFigure(model).skeleton).joints;
    const ys = body.map(p => p[1]), low = Math.min(...legs.map(p => p[1])), seat = Math.min(...ys) + .063, hipZ = M.hips[2], back = Math.min(...body.map(p => p[2])), front = Math.max(...body.filter(p => p[1] < seat + .01).map(p => p[2]));
    check(low < .03 && low > -.2 && Math.abs(Math.max(...legs.map(p => p[1])) - (Math.min(...ys) + .02)) < .03 && seat < M.leftUpperLeg[1] && seat > M.leftUpperLeg[1] - .2 && front > hipZ + .1 && back < hipZ - .08, `${model}・体型${build}：脚は床まで・座面は腿のすぐ下・腰は座面の上`, J([low, seat, M.leftUpperLeg, front, back, hipZ]));
    if (cloth.length) { const p = cloth[0].part.pos; let bad = 0, n = 0; for (let i = 0; i < p.length; i += 3) { if (Math.abs(p[i] - M.hips[0]) > .15 || p[i + 2] < hipZ - .1 || p[i + 2] > front - .04) continue; n++; if (p[i + 1] < seat - .01) bad++; } check(n > 50 && bad === 0, `${model}・体型${build}：スカートは座面を突き抜けない`, J([n, bad])); }
  }
  const lie = layer({ preset: 'sit', chair: 'solid', pose: { bones: { hips: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] } } });
  check(core.figureChairParts(lie).every(p => p.mat.every(Number.isFinite)), '腰が真上を向いたポーズでも、形が壊れない');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const open = async file => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' })).newPage(), errs = collectPageErrors(page), ext = [], got = [];
  page.on('request', r => { const m = /figures\/(\w+)\.js/.exec(r.url()); if (m) got.push(m[1]); });
  await page.route(/^https?:/, r => { ext.push(r.request().url()); return r.abort(); });
  await page.goto(pathToFileURL(file).href); await page.evaluate(() => window.KOMA_READY);
  return { page, errs, ext, got, api: (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]) };
};
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-chair-'));
try {
  const { page, errs, ext, got, api } = await open(path.join(root, 'studio.html')), P = (await api('state')).panels.map(p => p.id);
  console.log('--- B. 画面と命令 ---');
  const a = await api('figure', { action: 'add', panelId: P[0], preset: 'sit' });
  check(a.ok && !got.length, '点線の目安だけなら、ファイルを読まない', J(got));
  const s = await api('figure', { action: 'set', layerId: a.layerId, chair: 'solid' });
  check(s.ok && J(got) === '["chair"]', '椅子を選ぶと、椅子のファイルだけを読む', J([s, got]));
  // 前後関係：椅子ありと椅子なしの絵の差で見る
  const order = await page.evaluate(() => {
    const draw = (mode, yaw, chair) => { const L = normalizeFigure({ preset: 'sit', chair, mode, pose: { camera: { yaw, pitch: 5, fov: 30 } } }).layer, c = document.createElement('canvas'); c.width = c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 400); drawFigure(x, L, { x: 0, y: 0, w: 400, h: 400 }, { ink: '#111', paper: '#fff', accent: '#e4533d' }); return x.getImageData(0, 0, 400, 400).data; };
    const base = (() => { const h = poseJoints(normalizeFigure({ preset: 'sit' }).layer.pose, fig3dFigure('watari').skeleton).rot.hips, z = qRot(h, [0, 0, 1]); return Math.atan2(z[0], z[2]) * 180 / Math.PI; })();
    const torso = (mode, yaw) => {   // 腰から胸の高さの、体の真ん中の細い帯で、椅子を足したときに変わった点の割合
      const A = draw(mode, base + yaw, false), B = draw(mode, base + yaw, 'solid'), R = draw('line', base + yaw, false);   // R＝測る範囲を決める線画

      let n = 0, d = 0, top = 400, bot = 0; for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) if (R[4 * (400 * y + x)] < 128){ top = Math.min(top, y); bot = Math.max(bot, y); }
      const y0 = Math.round(top + (bot - top) * .3), y1 = Math.round(top + (bot - top) * .5); let l = 400, r = 0; for (let y = top; y < y0; y++) for (let x = 0; x < 400; x++) if (R[4 * (400 * y + x)] < 128){ l = Math.min(l, x); r = Math.max(r, x); }
      const mid = (l + r) >> 1; for (let y = y0; y < y1; y++) for (let x = mid - 15; x < mid + 15; x++){ n++; if (Math.abs(A[4 * (400 * y + x)] - B[4 * (400 * y + x)]) > 40) d++; }
      return d / n; };
    return ['line', 'toon', 'shaded'].map(m => [m, torso(m, 0), torso(m, 180)]);
  });
  check(order.every(([, f]) => f < .01), '正面から見た胴は、椅子に隠れない（線画・トゥーン・陰影）', J(order));
  check(order.every(([, , b]) => b > .01), '真後ろから見ると、背もたれが胴の手前に描かれる（線画・トゥーン・陰影）', J(order));
  const rec = await page.evaluate(id => { const d = snapshot(); return { has: d.includes('"chair":"solid"'), html: typeof movingHtmlText === 'function' ? movingHtmlText([{ items: [{ k: 'fig', L: state.panels[0].layers.find(l => l.id === id) }] }]) : '' , d }; }, a.layerId);
  check(rec.has && rec.html.includes('fig3dAdoptPack({') && rec.html.includes('komacut-stand/1","id":"chair"'), '保存に値が残り、動くコマの HTML には椅子を一緒に入れる');
  const mo = core.figurePackUsed([{ panels: [{ layers: [{ ...layer({ preset: 'stand' }), kind: 'figure', motion: { keys: [{ chair: 'solid' }] } }] }] }]);
  check(J(mo) === '["chair"]', 'コマ撮りの途中だけで使う椅子も、読む物に入る');
  await page.evaluate(id => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, a.layerId);
  const val = () => page.evaluate(id => state.panels[0].layers.find(l => l.id === id).chair, a.layerId), press = async (b, want) => { await page.evaluate(b => $(b).click(), b); return page.waitForFunction(([id, w]) => state.panels[0].layers.find(l => l.id === id).chair === w, [a.layerId, want], { timeout: 5000 }).then(() => true, () => false); };
  const on = () => page.evaluate(() => [$('fig-chair').classList.contains('on'), $('fig-chair-solid').classList.contains('on')]);
  const first = await on(), steps = [await press('fig-chair', true), J(await on()), await press('fig-chair-solid', 'solid'), J(await on()), await press('fig-chair-solid', false), J(await on())];
  check(J(first) === '[false,true]' && J(steps) === J([true, '[true,false]', true, '[false,true]', true, '[false,false]']), '「椅子の目安」と「椅子」のボタンで、どちらか1つを選べる・もう一度押すと消える', J([first, steps, await val()]));
  await page.evaluate(() => I18N.set ? I18N.set('en') : setLang('en')); await nextFrames(page);
  check(await page.evaluate(() => $('fig-chair-solid').textContent) === 'Chair' && !ext.length && errs.length === 0, '英語の画面では Chair・よそのサイトへ通信しない・例外と警告が0件', J([ext, errs]));
  await page.context().close();

  console.log('--- C. ファイルが無いとき ---');
  fs.copyFileSync(path.join(root, 'studio.html'), path.join(TMP, 'studio.html'));
  const bare = await open(path.join(TMP, 'studio.html'));
  await bare.page.evaluate(async d => { await restore(d); render(); }, rec.d);
  const told = await bare.page.waitForFunction(() => /figures\/chair\.js/.test($('msg').textContent) && /点線/.test($('msg').textContent), null, { timeout: 8000 }).then(() => true, () => false);
  const kept = await bare.page.evaluate(() => { render(); const L = state.panels[0].layers.find(l => l.kind === 'figure'); return [L.chair, figureExtras(L, { x: 0, y: 0, w: 400, h: 400 }).back.length]; });
  check(told && J(kept) === '["solid",1]' && bare.got.length === 1, '点線の目安で描いて1度だけ知らせ、作品の中の値は残す', J([told, kept, bare.got]));
  const q = (await bare.api('state')).panels[1].id, no = await bare.api('figure', { action: 'add', panelId: q, preset: 'sit', chair: 'solid' });
  check(no.ok === false && no.error.code === 'FIGURE_FILE_NOT_FOUND' && /figures\/chair\.js/.test(no.error.message), '命令では、足りないファイルの名前を出して断る', J(no));
} finally { await browser.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(failures ? `\nFAIL ${failures}件` : '\nすべて PASS'); process.exit(failures ? 1 : 0);
