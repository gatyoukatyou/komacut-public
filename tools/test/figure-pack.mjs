/** 服を着た人形（追加パック。figures/<名前>.js）の試験。
 * A. core：6体とも読める・受け入れの決まり・スカートの型紙と中の脚・座っても布の外へ体が出ない・線が布に付いてくる・壊れたファイルは断る
 * B. 読み込み：起動では読まない・使うときに読む・書き出しは届くのを待つ
 * C. 命令と保存：選ぶ・着替える・風・保存と読み直し・動くコマの HTML
 * D. ファイルが無いとき：標準の人形で描き、名前は残す・命令は断る
 * E. 画面・英語・koma serve
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-pack.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';
import { createServer } from '../src/server.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), ids = Object.keys(core.FIG3D_PACK), J = JSON.stringify;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const layer = raw => { const r = core.normalizeFigure(raw); if (!r.ok) throw Error(r.message); return r.layer; };

console.log('--- A. core ---');
{
  const std = Object.fromEntries(core.FIG3D_BODIES.map(m => [m, fs.readFileSync(path.join(root, 'docs/figure3d/models', `${m}.glb`)).toString('base64')]));
  core.fig3dAdoptModels(std);
  check(J(fs.readdirSync(path.join(root, 'figures')).sort()) === J(core.FIG3D_FILES.map(k => k + '.js').sort()), 'figures/ に、一覧のファイル（人形と椅子）だけがある');
  let asked = []; core.fig3dOnMissing(id => asked.push(id));
  check(core.fig3dFigure('maid') === core.fig3dFigure('dora') && J(asked) === '["maid"]' && !core.fig3dPackReady('maid'), '読む前は近い標準の人形で描き、読みに行く合図を出す', J(asked));
  core.fig3dOnMissing(null);
  for (const id of ids) await import(pathToFileURL(path.join(root, 'figures', id + '.js')).href);
  const files = globalThis.KOMACUT_FIGURES;
  check(!core.fig3dAdoptPack(null).ok && !core.fig3dAdoptPack({ ...files.maid, format: 'x' }).ok && !core.fig3dAdoptPack({ ...files.maid, id: 'x' }).ok && !core.fig3dAdoptPack({ ...files.maid, glb: 'AAAA' }).ok
    && !core.fig3dAdoptPack({ ...files.maid, skirt: { ...files.maid.skirt, grid: [[1]] } }).ok && !core.fig3dPackReady('maid'), '壊れたファイルは断り、何も入れない');
  for (const id of ids) {
    const r = core.fig3dModelFromGlb(Buffer.from(files[id].glb, 'base64')), codes = [...new Set(r.warnings.map(w => w.code))], size = fs.statSync(path.join(root, 'figures', id + '.js')).size;
    const a = core.fig3dAdoptPack(files[id]), m = core.fig3dFigure(id);
    check(r.ok && a.ok && m.parts.length === 17 && !codes.includes('MODEL_OPEN_MESH') && !codes.includes('MODEL_INSIDE_OUT') && !codes.includes('MODEL_FLOOR') && !codes.includes('MODEL_HEIGHT') && size < 400 * 1024 && !!m.skirt === !!core.FIG3D_PACK[id].skirt, `${id}：17部品が閉じて読める・高さと床・大きさ（400KB 未満）`, J([codes, size, a]));
  }
  for (const id of ids.filter(k => core.FIG3D_PACK[k].skirt)) for (const preset of ['stand', 'sit', 'run']) {
    const L = layer({ model: id, preset }), pose = core.figurePose(L), parts = core.figureSwayParts(L, pose), p = parts[0].part, n = p.pos.length / 3, mk = p.marks[0];
    let far = 0; for (let i = 0; i < mk.pos.length; i += 3) { let d = 9; for (let k = 0; k < p.pos.length; k += 3) d = Math.min(d, Math.hypot(p.pos[k] - mk.pos[i], p.pos[k + 1] - mk.pos[i + 1], p.pos[k + 2] - mk.pos[i + 2])); far = Math.max(far, d); }
    const J3 = core.poseJoints(pose, core.fig3dFigure(id).skeleton).joints, hem = []; for (let k = 3 * (n / 2 - 56); k < 3 * n / 2; k += 3) hem.push(p.pos[k + 1]);
    check(parts.length === 1 && p.pos.every(Number.isFinite) && far < .05 && mk.pos.length > 100 && Math.min(...p.pos.filter((_, i) => i % 3 === 1)) > -.02, `${id}・${preset}：スカートは1枚・線は布の上・床の下へ出ない`, J([parts.length, far, mk.pos.length]));
    if (preset === 'sit' && id !== 'maid') { let front = -9; for (let k = 2; k < 3 * n / 2; k += 3) front = Math.max(front, p.pos[k]); check(front > J3.leftUpperLeg[2] + .2, `${id}・座る：布が腿の上を膝の方へ伸びる（腰にたまらない）`, front); }
  }
  const own = layer({ model: 'sailor' }), other = layer({ model: 'sailor', sway: { items: ['longskirt'] } });
  check(core.figureSwayParts(other).length === 1 && core.figureSwayParts(other)[0].prop === 'longskirt' && core.figureSwayParts(own)[0].prop === 'own', '別のスカートを付けると、着替える（2枚重ならない）');
  const wind = layer({ model: 'maid', sway: { power: 80, dir: 90 } });
  check(J(wind.sway.items) === '[]' && wind.sway.power === 80 && J([...core.figureSwayParts(wind)[0].part.pos.slice(-30)]) !== J([...core.figureSwayParts(layer({ model: 'maid' }))[0].part.pos.slice(-30)]), '初めから着ているスカートも、風だけで形が変わる');
  check(!layer({ model: 'suit', sway: { power: 80 } }).sway && !layer({ model: 'watari', sway: { items: [] } }).sway && !core.normalizeFigure({ model: 'suit' }, wind).layer?.sway?.items?.length, 'スカートの無い人形では、風だけは残さない');
  check(core.normalizeFigure({ model: 'nobody' }).ok === false, '一覧に無い名前は断る');
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const open = async (url, locale = 'ja-JP') => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale })).newPage(), errs = collectPageErrors(page), ext = [], got = [];
  page.on('request', r => { const m = /figures\/(\w+)\.js/.exec(r.url()); if (m) got.push(m[1]); });
  await page.route(/^https?:/, r => { const u = new URL(r.request().url()); if (u.hostname === '127.0.0.1') return r.continue(); ext.push(u.href); return r.abort(); });
  await page.goto(url); await page.evaluate(() => window.KOMA_READY);
  return { page, errs, ext, got, api: (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]) };
};
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-pack-'));
let srv;
try {
  const { page, errs, ext, got, api } = await open(pathToFileURL(path.join(root, 'studio.html')).href);
  const P = (await api('state')).panels.map(p => p.id);
  console.log('--- B. 読み込み ---');
  const s = await api('figure', { action: 'add', panelId: P[0], model: 'dora' });
  check(s.ok && !got.length, '標準の人形だけなら、ファイルを読まない', J(got));
  const a = await api('figure', { action: 'add', panelId: P[1], model: 'sailor', mode: 'toon', preset: 'sit' });
  check(a.ok && J(got) === '["sailor"]' && await page.evaluate(() => fig3dPackReady('sailor')), '使う人形のファイルだけを、置くときに読む', J([a, got]));
  const work = await page.evaluate(() => snapshot());
  console.log('--- C. 命令と保存 ---');
  const swap = await api('figure', { action: 'set', layerId: a.layerId, sway: { power: 60, dir: 90 } });
  const L = await page.evaluate(id => state.panels[1].layers.find(l => l.id === id), a.layerId);
  check(swap.ok && L.model === 'sailor' && J(L.sway.items) === '[]' && L.sway.power === 60, '風だけを付けられる', J([swap, L.sway]));
  const html = await page.evaluate(async () => { const p = state.panels[1]; return typeof movingHtmlText === 'function' ? movingHtmlText([{ items: [{ k: 'fig', L: p.layers.find(l => l.kind === 'figure') }] }]) : null; });
  check(!!html && html.includes('fig3dAdoptPack({') && !html.includes('"id":"maid"') && !/<\/script[^>]*>[^]*fig3dAdoptPack\(/.test(html.slice(html.indexOf('fig3dAdoptPack({'), html.indexOf('fig3dAdoptPack({') + 1000)), '動くコマの HTML には、使っている人形だけを一緒に入れる');
  // 別のページで開き直す：読みに行き、届いてから描き直す
  const two = await open(pathToFileURL(path.join(root, 'studio.html')).href);
  await two.page.evaluate(async d => { await restore(d); render(); }, work);
  const ready = await two.page.waitForFunction(() => fig3dPackReady('sailor'), null, { timeout: 8000 }).then(() => true, () => false);
  check(ready && J(two.got) === '["sailor"]' && await two.page.evaluate(() => state.panels[1].layers.some(l => l.model === 'sailor')), '保存した作品を開くと、使っている人形を1回だけ読んで描く', J(two.got));
  check(two.errs.length === 0, '開き直した画面の例外と警告が0件', J(two.errs)); await two.page.context().close();

  console.log('--- E. 画面 ---');
  await page.evaluate(id => { state.sel = { kind: 'panel', i: 1 }; state.selLayer = id; syncInspector({ keepLayerSelection: true }); render(); syncFigurePalette(); }, a.layerId);
  check(await page.locator('#fig-dressed [data-fig-body]').count() === ids.length && await page.locator('#fig-dressed .on').textContent() === 'セーラー服' && await page.locator('#fig-sway-box').isVisible(), '服を着た人形のボタンが並び、選んだものが分かる・風の欄が出る');
  await page.click('[data-fig-body="suit"]');
  const ok = await page.waitForFunction(id => state.panels[1].layers.find(l => l.id === id).model === 'suit', a.layerId, { timeout: 8000 }).then(() => true, () => false);
  check(ok && got.includes('suit') && !(await page.evaluate(id => state.panels[1].layers.find(l => l.id === id).sway, a.layerId)), 'ボタンで着替えられる（スカートが無くなれば、風も外れる）');
  await page.evaluate(() => I18N.set ? I18N.set('en') : setLang('en'));
  await nextFrames(page);
  const en = await page.evaluate(() => $('fig-dressed').textContent + '|' + $('figedit-bodies').textContent + '|' + $('fig-dressed-h').textContent);
  check(!/[ぁ-んァ-ヶ一-龠]/.test(en) && /Maid/.test(en), '英語の画面では、人形の名前も英語', en);
  check(!ext.length && errs.length === 0, 'よそのサイトへ通信しない・例外と警告が0件', J([ext, errs]));

  console.log('--- D. ファイルが無いとき ---');
  fs.copyFileSync(path.join(root, 'studio.html'), path.join(TMP, 'studio.html'));
  const bare = await open(pathToFileURL(path.join(TMP, 'studio.html')).href);
  await bare.page.evaluate(async d => { await restore(d); render(); }, work);
  const told = await bare.page.waitForFunction(() => /figures\/sailor\.js/.test($('msg').textContent), null, { timeout: 8000 }).then(() => true, () => false);
  const kept = await bare.page.evaluate(() => { render(); return snapshot(); });
  check(told && kept.includes('"model":"sailor"') && bare.got.length === 1, '標準の人形で描いて1度だけ知らせ、作品の中の名前は残す', J([told, bare.got]));
  const q = (await bare.api('state')).panels[0].id, no = await bare.api('figure', { action: 'add', panelId: q, model: 'maid' });
  check(no.ok === false && no.error.code === 'FIGURE_FILE_NOT_FOUND' && /figures\/maid\.js/.test(no.error.message), '命令では、足りないファイルの名前を出して断る', J(no));
  await bare.page.context().close();

  console.log('--- E2. koma serve ---');
  srv = createServer({ studio: path.join(root, 'studio.html') }); await new Promise(r => (srv.server || srv).listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${(srv.server || srv).address().port}`;
  const st = await Promise.all(['figures/maid.js', 'figures/nobody.js', 'figures/..%2Fstudio.js', 'figures/constructor.js'].map(async f => { const r = await fetch(`${base}/${f}`); return [r.status, r.headers.get('content-type')]; }));
  check(st[0][0] === 200 && /javascript/.test(st[0][1]) && st.slice(1).every(x => x[0] === 404), 'koma serve は、一覧にある人形だけを渡す', J(st));
} finally { await browser.close(); if (srv) (srv.server || srv).close(); fs.rmSync(TMP, { recursive: true, force: true }); }
console.log(failures ? `\nFAIL ${failures}件` : '\nすべて PASS'); process.exit(failures ? 1 : 0);
