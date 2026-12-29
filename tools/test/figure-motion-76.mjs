/** 人形のコマ撮り（#76 第3段階）の試験。人形は3D（1枚＝Pose JSON を含む姿勢）。
 * A. core：記録の検査と整え方・棚のポーズを選び直しても記録が残る・ある時刻の姿勢（骨は球面の補間・切り替え・繰り返し・近い向きへ回る）
 * B. API：figure の motion で記録する・消す・不正な値は断る（undo も積まない）・undo・state と spec に出る・applySpec で戻る
 * C. 保存：作業ファイルに残る
 * D. 書き出し：PNG は今の姿勢のまま（記録で変わらない）。GIF は記録どおりに動く（別の実装 Pillow で開いて確かめる）。
 *    動く素材も記録も無いページは NO_ANIM
 * E. 画面：記録・枚数・動かしてみる（止める）・なめらか・1枚の長さ・記録を消す。動かしている人形をつかむと止まる。
 *    書き出しの欄に GIF・動画が出る
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-motion-76.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

console.log('--- A. core ---');
{
  const { normalizeFigure, normalizeFigureMotion, figureAt, figureMotionTotal, figureFromPose, poseLerp, FIG_MOTION_MAX, RANGES } = core;
  const base = { ...figureFromPose('stand'), id: 'l1' };
  const r = normalizeFigure({ motion: { keys: [{ preset: 'stand' }, { preset: 'walk', x: 40 }], step: 400 } }, base);
  check(r.ok && r.layer.motion.keys.length === 2 && r.layer.motion.smooth === true && r.layer.motion.step === 400, '記録を検査して整える（なめらかが既定）', JSON.stringify(r.ok && { n: r.layer.motion.keys.length, smooth: r.layer.motion.smooth, step: r.layer.motion.step }));
  check(r.ok && r.layer.motion.keys[1].x === 40 && r.layer.motion.keys[1].preset === 'walk' && Array.isArray(r.layer.motion.keys[1].pose.bones.leftUpperLeg) && r.layer.motion.keys[0].scale === 100,
    '各1枚は渡した項目だけ今の人形から変わる（姿勢の全項目と Pose JSON を持つ）');
  const S = RANGES.figMotionStep;
  check(normalizeFigureMotion({ keys: [{}, {}], step: 5 }, base).motion.step === S.min && normalizeFigureMotion({ keys: [{}, {}], step: 1e6 }, base).motion.step === S.max, '1枚の長さは範囲に丸める', `${S.min}〜${S.max}`);
  check(normalizeFigureMotion(null, base).motion === null && normalizeFigureMotion({ keys: [] }, base).motion === null, 'null・0枚は「記録なし」');
  const bads = [
    [{ keys: 'x' }, /配列/], [{ keys: [{ id: 'x' }] }, /使えない項目: id/], [{ keys: [{ motion: {} }] }, /使えない項目: motion/],
    [{ keys: new Array(FIG_MOTION_MAX + 1).fill({}) }, /までです/], [{ keys: [{}], smooth: 'yes' }, /smooth/], [{ keys: [{}], step: 'x' }, /step/],
    [{ keys: [{ preset: 'nope' }] }, /不明なポーズ/], [{ keys: [{}], speed: 2 }, /不明な項目/], [[1], /オブジェクト/],
  ];
  const got = bads.map(([m, re]) => { const x = normalizeFigure({ motion: m }, base); return !x.ok && x.code === 'BAD_FIGURE_MOTION' && re.test(x.message); });
  check(got.every(Boolean), '不正な記録は BAD_FIGURE_MOTION で断る（配列でない・使えない項目・枚数・型・不明なポーズ）', JSON.stringify(got));
  const again = normalizeFigure({ preset: 'run' }, r.layer);
  check(again.ok && again.layer.motion && again.layer.motion.keys.length === 2, '棚のポーズを選び直しても記録は残る');
  check(!('motion' in normalizeFigure({ motion: null }, r.layer).layer), 'motion:null で記録を消す');
  // ある時刻の姿勢
  const L = r.layer, k0 = L.motion.keys[0], k1 = L.motion.keys[1];
  check(figureMotionTotal(L) === 800 && figureMotionTotal(base) === 0 && figureAt(base, 123) === base, '1周＝枚数×1枚の長さ。記録の無い人形はそのまま', String(figureMotionTotal(L)));
  const a0 = figureAt(L, 0), a1 = figureAt(L, 400), aLoop = figureAt(L, 800 + 400);
  check(JSON.stringify(a0.pose) === JSON.stringify(k0.pose) && JSON.stringify(a1.pose) === JSON.stringify(k1.pose) && a1.x === 40 && aLoop.x === 40, '記録の時点ではその1枚の姿勢。最後の次は最初へ戻る');
  const mid = figureAt(L, 200);
  check(near(mid.x, 20) && JSON.stringify(mid.pose) === JSON.stringify(poseLerp(k0.pose, k1.pose, (1 - Math.cos(Math.PI / 2)) / 2)), 'なめらか：真ん中では半分まで動く（骨は球面の補間。ゆっくり動き出して、ゆっくり止まる）', JSON.stringify([mid.x]));
  const early = figureAt(L, 40);
  check(early.x > 0 && early.x < 40 * 0.1 * 0.5, 'なめらか：動き出しはゆっくり（直線で補うより遅い）', String(early.x));
  const hard = normalizeFigure({ motion: { keys: [{ x: 0 }, { x: 40 }], smooth: false, step: 400 } }, base).layer;
  check(figureAt(hard, 399).x === 0 && figureAt(hard, 400).x === 40, 'なめらかでないとき：1枚ずつ切り替える', JSON.stringify([figureAt(hard, 399).x, figureAt(hard, 400).x]));
  const wrap = normalizeFigure({ motion: { keys: [{ propAngles: { sword: { v: 170, h: 80 } }, pose: { camera: { yaw: 170 } } }, { propAngles: { sword: { v: -170, h: 40 } }, pose: { camera: { yaw: -170 } } }], step: 400 } }, base).layer;
  check(near(Math.abs(figureAt(wrap, 200).propAngles.sword.v), 180, 1e-6) && near(figureAt(wrap, 200).propAngles.sword.h, 60, 1e-6) && near(Math.abs(figureAt(wrap, 200).pose.camera.yaw), 180, 1e-6), '持ち物の向きとカメラの向きは近い向きへ回る（170°→-170° は 180° を通る）', JSON.stringify([figureAt(wrap, 200).propAngles.sword, figureAt(wrap, 200).pose.camera.yaw]));
  const flip = normalizeFigure({ motion: { keys: [{ facing: 'right', model: 'watari' }, { facing: 'left', model: 'dora' }], step: 400 } }, base).layer;
  check(figureAt(flip, 150).facing === 'right' && figureAt(flip, 250).facing === 'left' && figureAt(flip, 250).model === 'dora', '向き・人形などは、真ん中で次の1枚に切り替わる');
  const two = normalizeFigure({ motion: { keys: [{ joints: { torso: 5 } }] } }, base);
  check(!two.ok && two.code === 'FIGURE_2D' && /motion\.keys\[0\]/.test(two.message), '2Dの書き方の記録は FIGURE_2D で断る（何枚目かを添える）', JSON.stringify(two));
  check(!('id' in L.motion.keys[0]) && !('visible' in L.motion.keys[0]) && figureAt(L, 200).id === 'l1', '記録には id・表示の切り替えを持たない（描くときは層の値を使う）');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL']); } catch (_) { havePillow = false; }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. API ---');
  const b = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id, preset: 'stand' });
    out.id = f.layerId;
    const r = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, motion: { keys: [{}, { preset: 'walk' }, { preset: 'run', x: 30 }], step: 300 } });
    const L = () => state.panels[0].layers.find(x => x.id === f.layerId);
    out.set = { ok: r.ok, n: L().motion.keys.length, step: L().motion.step };
    const depth = undoStack.length;
    const bad = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, motion: { keys: [{ id: 'x' }] } });
    out.bad = { code: bad.error && bad.error.code, same: L().motion.keys.length === 3, depth: undoStack.length === depth };
    const st = await KomaAPI.call('state', { detail: true });
    out.state = !!st.panels[0].layers.find(x => x.id === f.layerId).motion;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const sf = spec.pages[0].panels[0].layers.find(x => x.kind === 'figure');
    out.spec = sf.motion && sf.motion.keys.length;
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, motion: null });
    out.cleared = !('motion' in L());
    await KomaAPI.call('undo', {});
    out.undo = L().motion && L().motion.keys.length;
    await KomaAPI.call('project', { action: 'clear' });
    const ra = await KomaAPI.call('applySpec', spec);
    const L2 = state.panels[0].layers.find(x => x.kind === 'figure');
    out.applied = { ok: ra.ok, n: L2 && L2.motion && L2.motion.keys.length, step: L2 && L2.motion && L2.motion.step };
    return out;
  });
  check(b.set.ok && b.set.n === 3 && b.set.step === 300, 'figure の motion で記録する', JSON.stringify(b.set));
  check(b.bad.code === 'BAD_FIGURE_MOTION' && b.bad.same && b.bad.depth, '不正な記録は断り、何も変えず undo も積まない', JSON.stringify(b.bad));
  check(b.state && b.spec === 3, 'state detail・spec に記録が出る', JSON.stringify([b.state, b.spec]));
  check(b.cleared && b.undo === 3, 'motion:null で消し、undo で戻る', JSON.stringify([b.cleared, b.undo]));
  check(b.applied.ok && b.applied.n === 3 && b.applied.step === 300, 'applySpec で記録ごと戻る', JSON.stringify(b.applied));

  console.log('--- C. 保存 ---');
  const c = await page.evaluate(async () => {
    const data = (await KomaAPI.call('project', { action: 'save' })).data;
    const saved = JSON.parse(data).pages[0].panels[0].layers.find(x => x.kind === 'figure').motion;
    await KomaAPI.call('project', { action: 'clear' });
    const r = await KomaAPI.call('project', { action: 'load', data });
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    return { saved: saved && saved.keys.length, ok: r.ok, loaded: L && L.motion && L.motion.keys.length };
  });
  check(c.saved === 3 && c.ok && c.loaded === 3, '作業ファイルに記録が残り、開くと戻る', JSON.stringify(c));

  console.log('--- D. 書き出し ---');
  const d = await page.evaluate(async () => {
    const out = {};
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    await KomaAPI.call('figure', { action: 'set', layerId: L.id, preset: 'jump' });   // 今の姿勢を、記録のどの1枚とも違うものにする
    const png1 = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const keep = L.motion;
    await KomaAPI.call('figure', { action: 'set', layerId: L.id, motion: null });
    const png2 = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    out.pngSame = png1 === png2;
    out.none = (await KomaAPI.call('export', { what: 'gif', inline: true })).error?.code;
    await KomaAPI.call('figure', { action: 'set', layerId: L.id, motion: keep });
    document.getElementById('an-fps').value = '12';
    const g = await KomaAPI.call('export', { what: 'gif', inline: true });
    out.gif = { ok: g.ok, url: g.dataUrl, total: figureMotionTotal(L) };
    out.fig = FIG_MOTION.export;
    return out;
  });
  check(d.pngSame, 'PNG は今の姿勢のまま（記録があっても同じ絵）');
  check(d.none === 'NO_ANIM', '動く素材も記録も無いページの GIF は NO_ANIM', String(d.none));
  check(d.gif.ok && d.fig === false, 'コマ撮りの人形があれば GIF を書き出せる（書き出し後は画面を止めた状態に戻す）', JSON.stringify({ ok: d.gif.ok, fig: d.fig }));
  if (havePillow && d.gif.ok) {
    const file = path.join(os.tmpdir(), `koma-motion-${process.pid}.gif`);
    fs.writeFileSync(file, Buffer.from(d.gif.url.split(',')[1], 'base64'));
    const out = execFileSync('python3', ['-c', `
import sys,json
from PIL import Image, ImageChops
im=Image.open(sys.argv[1]); n=im.n_frames; fr=[]
for i in range(n):
  im.seek(i); fr.append(im.convert('RGB').copy())
moved=sum(1 for f in fr[1:] if ImageChops.difference(fr[0],f).getbbox())
print(json.dumps({'frames':n,'moved':moved,'loop':im.info.get('loop')}))`, file], { encoding: 'utf8' }).trim();
    fs.rmSync(file, { force: true });
    const g = JSON.parse(out), want = Math.max(2, Math.round(d.gif.total / 1000 * 12));
    check(g.frames === want && g.moved >= g.frames - 2 && g.loop === 0, '別の実装（Pillow）で開くと、1周ぶんのコマがあり人形が動いている', `${out} want=${want}`);
  } else console.log('SKIP Pillow が無いので GIF の中身は確かめない');

  console.log('--- E. 画面 ---');
  const e = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id, preset: 'stand' });
    state.sel = { kind: 'panel', i: 0 }; state.selLayer = f.layerId; syncInspector({ keepLayerSelection: true }); render();
    const $ = id => document.getElementById(id);
    const L = () => state.panels[0].layers.find(x => x.id === f.layerId);
    const tick = () => new Promise(r => setTimeout(r, 30));
    out.start = { count: $('fig-mcount').textContent, play: $('fig-play').disabled, clear: $('fig-mclear').disabled, exportBox: $('anim-export').style.display };
    const d0 = undoStack.length;
    $('fig-rec').click(); await tick();
    out.one = { count: $('fig-mcount').textContent, play: $('fig-play').disabled, steps: undoStack.length - d0 };
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, preset: 'walk' });
    $('fig-rec').click(); await tick();
    out.two = { count: $('fig-mcount').textContent, play: $('fig-play').disabled, exportBox: $('anim-export').style.display, keys: L().motion.keys.map(k => k.preset) };
    $('fig-play').click(); await new Promise(r => setTimeout(r, 250));
    out.playing = { on: FIG_MOTION.play, t: ANIM.t, label: $('fig-play').textContent, pressed: $('fig-play').getAttribute('aria-pressed') };
    $('fig-play').click(); await tick();
    out.stopped = { on: FIG_MOTION.play, label: $('fig-play').textContent };
    $('fig-smooth').click(); await tick();
    out.smooth = L().motion.smooth;
    $('fig-mstep').value = '800'; $('fig-mstep').dispatchEvent(new Event('input')); $('fig-mstep').dispatchEvent(new Event('change')); await tick();
    out.step = { step: L().motion.step, text: $('fig-mstep-v').textContent };
    // 動かしている人形をつかむと止まる
    setFigurePlay(true);
    const b = figureBounds(L(), figureBoxOf(0));
    const pt = [b.x + b.w / 2, b.y + b.h * 0.45];
    const r = canvas.getBoundingClientRect();
    const toClient = q => { const s = r.width / canvas.width; return [r.left + q[0] * s, r.top + q[1] * s]; };
    out.grabAt = toClient(pt);
    return out;
  });
  check(e.start.count === '記録 0枚' && e.start.play && e.start.clear && e.start.exportBox === 'none', '記録が無いとき：0枚・動かせない・消せない・書き出しの欄は出ない', JSON.stringify(e.start));
  check(/記録 1枚/.test(e.one.count) && /あと1枚/.test(e.one.count) && e.one.play && e.one.steps === 1, '「記録」で1枚増え、undo を1段積む。1枚ではまだ動かない', JSON.stringify(e.one));
  check(e.two.count === '記録 2枚' && !e.two.play && e.two.exportBox === 'block' && JSON.stringify(e.two.keys) === '["stand","walk"]', '2枚で動かせるようになり、書き出しの欄に GIF・動画が出る', JSON.stringify(e.two));
  check(e.playing.on && e.playing.t > 0 && e.playing.label === '■ 止める' && e.playing.pressed === 'true', '「動かしてみる」で動き出し、「止める」に変わる', JSON.stringify(e.playing));
  check(!e.stopped.on && e.stopped.label === '▶ 動かしてみる', 'もう一度押すと止まる', JSON.stringify(e.stopped));
  check(e.smooth === false && e.step.step === 800 && e.step.text === '800ms', '「なめらか」と「1枚の長さ」を変えられる', JSON.stringify([e.smooth, e.step]));
  await page.mouse.move(e.grabAt[0], e.grabAt[1]);
  await page.mouse.down(); await page.mouse.up();
  const e2 = await page.evaluate(async () => {
    const out = { play: FIG_MOTION.play };
    document.getElementById('fig-mclear').click(); await new Promise(r => setTimeout(r, 30));
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    out.cleared = !L.motion; out.count = document.getElementById('fig-mcount').textContent;
    // 記録の上限：ボタンが押せなくなり、それでも呼ばれたら増やさずに知らせる
    await KomaAPI.call('figure', { action: 'set', layerId: L.id, motion: { keys: new Array(FIG_MOTION_MAX).fill({}) } });
    syncFigurePalette();
    out.fullDisabled = document.getElementById('fig-rec').disabled;
    document.getElementById('fig-rec').onclick(); await new Promise(r => setTimeout(r, 30));
    out.fullKeys = L.motion ? L.motion.keys.length : -1;
    out.fullMsg = document.getElementById('msg').textContent;
    return out;
  });
  check(e2.play === false, '動かしている人形をつかむと止まる（直す姿勢と動きが食い違わない）', JSON.stringify(e2));
  check(e2.cleared && e2.count === '記録 0枚', '「記録を消す」で消える', JSON.stringify(e2));
  check(e2.fullDisabled && e2.fullKeys === 20 && e2.fullMsg === '記録は20枚までです', '記録が上限（20枚）なら「記録」は押せず、呼ばれても API に送らずに知らせる（訳のある短い知らせ）', JSON.stringify([e2.fullDisabled, e2.fullKeys, e2.fullMsg]));
  const en = await page.evaluate(async () => {
    setLang('en'); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const t = [...document.querySelectorAll('#fig-edit h3')].map(h => h.textContent.trim()).find(s => /Stop motion/.test(s));
    const out = { h3: t, rec: document.getElementById('fig-rec').textContent, count: document.getElementById('fig-mcount').textContent };
    setLang('ja');
    return out;
  });
  check(!!en.h3 && en.rec === '● Record this pose' && en.count === '20 recorded', '英語の画面', JSON.stringify(en));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
