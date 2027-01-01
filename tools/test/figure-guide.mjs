/** 人形の下絵（人形を置いたコマの画像生成で、人形をポーズと構図の見本として画像AIに渡す）の試験。画像AIは偽物で、外へはつながない。
 * A. core：縦横比の選び方・参照の順と枚数・番号の合った指示文・送れないときは断る・要求の本文
 * B. 単発：下絵が1枚入る・区切り線と漫符が無い・戻した絵が人形と重なる・人形の設定は不変・人形なし／非表示／オフは今までと同じ本文
 * C. 参照との組み合わせ：画風の見本・人物の参照・上限・OpenAI互換・人物を分けて作るコマ・描き直し
 * D. まとめて作る・assets refs の内訳・切り替えの保存と複製・画面のボタン
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-guide.mjs
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as core from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'), J = JSON.stringify;
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 700)}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const A = core.figureGuideAspect, C = core.composeImageRefs, I = core.imageRefInstruction, S = 'data:image/png;base64,';
  check(A(327, 142) === '21:9' && A(100, 100) === '1:1' && A(300, 400) === '3:4' && A(90, 400) === '9:16' && A(1600, 900) === '16:9', 'コマにいちばん近い縦横比を選ぶ');
  const r = C({ styleSrc: S + 'S', guideSrc: S + 'G', assetSrcs: [S + 'P'] });
  check(r.ok && J(r.refs) === J([S + 'S', S + 'G', S + 'P']) && r.guideIndex === 2 && r.characterCount === 1, '順は 画風の見本 → 下絵 → 人物の参照', J(r));
  const two = C({ guideSrc: S + 'G', assetSrcs: [S + 'P', S + 'Q'] }), t1 = I(r), t2 = I(two);
  check(/FIRST attached image is a STYLE/.test(t1) && /SECOND attached image is a POSE AND LAYOUT GUIDE/.test(t1) && /from the THIRD onward\) are character/.test(t1), '指示文の番号が合う（見本・下絵・人物）', t1);
  check(two.guideIndex === 1 && /^the FIRST attached image is a POSE/.test(t2) && /from the SECOND onward/.test(t2) && !/STYLE/.test(t2), '指示文の番号が合う（下絵・人物2枚）', t2);
  check(!/character references/.test(I(C({ guideSrc: S + 'G' }))) && /no bald head/.test(t2) && /no bare feet/.test(t2), '下絵だけなら人物の参照の文は無い・坊主頭や素足は写さないと書く');
  const over = C({ guideSrc: S + 'G', assetSrcs: [S + 'P', S + 'Q', S + 'R'] }), no = C({ guideSrc: S + 'G', supportsRefs: false });
  check(!over.ok && over.error.code === 'TOO_MANY_REFS' && !no.ok && no.error.code === 'FIGURE_GUIDE_UNSUPPORTED' && /オフ/.test(over.error.hint + no.error.hint), '上限を超える・参照を使えない提供元では断る', J([over.error, no.error]));
  const full = C({ styleSrc: S + 'S', guideSrc: S + 'G', assetSrcs: [S + 'P', S + 'Q'] });
  check(full.ok && !full.styleRefIncluded && full.guideIndex === 1 && full.notices[0].code === 'STYLE_REF_OVER_LIMIT', '人物2枚と下絵で3枚になると、画風の見本は送らず知らせる（今までの決まり）', J(full.notices));
  check(J(core.googleImageBody('x', [], '')) === J({ contents: [{ role: 'user', parts: [{ text: 'x' }] }] }) && core.googleImageBody('x', [S + 'AAAA'], 'y', '3:4').generationConfig.imageConfig.aspectRatio === '3:4', '縦横比は、渡したときだけ本文に入る');
  const spec = v => J(core.validateSpec({ pages: [{ template: 'v4-even', panels: [{ figureGuide: v }] }] }));
  check(/BAD_FIGURE_GUIDE/.test(spec('x')) && !/BAD_FIGURE_GUIDE/.test(spec(false)) && !/BAD_FIGURE_GUIDE/.test(spec(undefined)), '仕様の figureGuide は真偽値だけ', spec('x'));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' })).newPage(), errs = collectPageErrors(page), reqs = [];
  // 偽の画像AI：最後に届いた下絵（無ければ白い絵）を、そのまま返す
  let index = 0;
  await page.route(/^https?:/, async r => {
    const body = JSON.parse(r.request().postData() || '{}'), im = (body.contents?.[0].parts || []).filter(p => p.inlineData).map(p => p.inlineData.data);
    reqs.push({ body, im, text: body.contents?.[0].parts[0].text || '' });
    const data = im[index] || 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: J({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data } }] }, finishReason: 'STOP' }] }) });
  });
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href); await page.evaluate(() => window.KOMA_READY);
  const api = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]), set = (panelId, o) => api('setPanel', { panelId, ...o });
  await api('project', { action: 'ui', mode: 'ai' }); await api('aiStatus', { action: 'set', which: 'image', provider: 'google', apiKey: 'test-key' });
  const P = (await api('state')).panels.map(p => p.id);
  const gen = async (i, redraw = false) => { reqs.length = 0; return page.evaluate(async ([i, redraw]) => { const m = [], before = undoStack.length, s = snapshot(), r = await genOnePanel(i, { redraw, msg: (t, c, d) => m.push([t, c, d]) }); return { r, m, same: s === snapshot(), undo: undoStack.length - before }; }, [i, redraw]); };
  const undoImages = i => page.evaluate(i => { const p = state.panels[i]; p.layers = p.layers.filter(l => l.kind !== 'image'); render(); }, i);

  console.log('--- B. 単発 ---');
  await set(P[0], { prompt: 'a girl runs' });
  const none = await gen(0), plain = J(reqs[0].body); await undoImages(0);
  check(none.r.ok && reqs[0].im.length === 0 && !/generationConfig/.test(plain) && !/GUIDE/.test(plain), '人形なしのコマは、画像も縦横比も送らない');
  const f = await api('figure', { action: 'add', panelId: P[0], preset: 'run', marks: ['sweat', 'anger'], mode: 'toon' }), L0 = await page.evaluate(() => J0 = JSON.stringify(state.panels[0].layers.find(l => l.kind === 'figure')));
  const on = await gen(0);
  check(f.ok && on.r.ok && reqs.length === 1 && reqs[0].im.length === 1 && /FIRST attached image is a POSE/.test(reqs[0].text) && reqs[0].body.generationConfig.imageConfig.aspectRatio === '21:9', '人形のあるコマは、下絵が1枚入り、縦横比も頼む', J([on.r, reqs[0]?.text]));
  check(L0 === await page.evaluate(() => JSON.stringify(state.panels[0].layers.find(l => l.kind === 'figure'))), '作品の人形の設定は変わらない');
  const px = await page.evaluate(async src => {
    const p = state.panels[0], poly = panelShape(0), b = bbox(poly), L = p.layers.find(l => l.kind === 'figure'), I = p.layers.find(l => l.kind === 'image');
    const k = 3, W = Math.round(b.w * k), H = Math.round(b.h * k), cv = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.setTransform(k, 0, 0, k, -b.x * k, -b.y * k); return x; };
    const fig = o => { const x = cv(); drawFigure(x, { ...L, mode: 'line', face: false, marks: [], jointLines: false, ...o }, b, { ink: '#111111', paper: '#ffffff', accent: '#ffffff' }); return x; };
    const dark = x => { const d = x.getImageData(0, 0, W, H).data, a = new Uint8Array(W * H); for (let i = 0; i < a.length; i++) a[i] = d[4 * i] < 128 ? 1 : 0; return a; };
    const grow = (a, r) => { const o = new Uint8Array(a.length); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (a[y * W + x]) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const u = x + i, v = y + j; if (u >= 0 && v >= 0 && u < W && v < H) o[v * W + u] = 1; } return o; };
    const x = cv(); drawPanelLayer(x, p, p.layers.indexOf(I), poly);
    const got = dark(x), want = dark(fig({})), joints = dark(fig({ jointLines: true })), near = (a, b) => { const g = grow(b, 2 * k); let n = 0, m = 0; for (let i = 0; i < a.length; i++) if (a[i]) { n++; if (!g[i]) m++; } return [n, m]; };
    const near0 = grow(want, k); let line = 0, kept = 0; for (let i = 0; i < joints.length; i++) if (joints[i] && !near0[i]) { line++; if (got[i]) kept++; }   // 区切り線だけの所に、線が残っていないか
    return { a: near(got, want), b: near(want, got), line, kept };
  });
  check(px.a[0] > 500 && px.a[1] === 0 && px.b[1] === 0, '戻した絵の線は、どれもコマの人形の線と重なる（漫符も写っていない）', J(px));
  check(px.line > 50 && px.kept === 0, '下絵に区切り線が無い', J(px));
  await undoImages(0);
  await set(P[0], { figureGuide: false }); const off = await gen(0); await undoImages(0);
  check(off.r.ok && J(reqs[0].body) === plain, '「人形を下絵にする」をオフにすると、人形なしのときと同じ本文', reqs[0].text);
  await set(P[0], { figureGuide: true });
  await page.evaluate(() => { state.panels[0].layers.find(l => l.kind === 'figure').visible = false; }); await gen(0); await undoImages(0);
  check(J(reqs[0].body) === plain, '非表示の人形は送らない');
  await page.evaluate(() => { state.panels[0].layers.find(l => l.kind === 'figure').visible = true; });

  console.log('--- C. 参照との組み合わせ ---');
  const ids = await page.evaluate(async () => { const o = []; for (const c of ['#f00', '#0f0', '#00f', '#ff0']) { const k = document.createElement('canvas'); k.width = k.height = 32; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 32, 32); o.push((await KomaAPI.call('assets', { action: 'add', src: k.toDataURL() })).id); } return o; });
  const b64 = await page.evaluate(ids => ids.map(id => state.assets.find(a => a.id === id).src.split(',')[1]), ids);
  await page.evaluate(id => { state.styleRef = id; }, ids[0]); await set(P[0], { refAssets: [ids[1]] }); index = 1;
  const mix = await gen(0); await undoImages(0);
  check(mix.r.ok && reqs[0].im.length === 3 && reqs[0].im[0] === b64[0] && reqs[0].im[2] === b64[1] && /SECOND attached image is a POSE/.test(reqs[0].text) && /from the THIRD onward/.test(reqs[0].text), '見本・下絵・人物の順で届き、指示文の番号と合う', reqs[0]?.text);
  const refs = await api('assets', { action: 'refs', panelId: P[0] });
  check(refs.ok && refs.count === 3 && J(refs.figureGuide) === J({ index: 2, figures: 1, aspect: '21:9' }) && reqs[0].text.endsWith(refs.instruction), 'assets refs の内訳は、実際に送る物と同じ', J(refs));
  await page.evaluate(() => { state.styleRef = null; }); await set(P[0], { refAssets: ids.slice(1) }); index = 0;
  const over = await gen(0);
  check(over.r.code === 'TOO_MANY_REFS' && !reqs.length && over.same && over.undo === 0 && /オフ/.test(over.m.at(-1)[2]), '上限を超えるときは、画像AIを呼ばず作品も元に戻す記録も変えない', J(over));
  await set(P[0], { figureGuide: false }); const over2 = await gen(0); await undoImages(0);
  check(over2.r.ok && reqs[0].im.length === 3, 'オフにすれば、今までどおり参照3枚で作れる');
  await set(P[0], { figureGuide: true, refAssets: [] });
  await api('aiStatus', { action: 'set', which: 'image', provider: 'openai', apiKey: 'test-key' });
  const oai = await gen(0);
  check(oai.r.code === 'FIGURE_GUIDE_UNSUPPORTED' && !reqs.length && oai.same && oai.undo === 0, 'OpenAI互換では、画像AIを呼ばずに理由を出す', J(oai));
  await api('aiStatus', { action: 'set', which: 'image', provider: 'google', apiKey: 'test-key' });
  await gen(0); const re = await page.evaluate(() => { $('p-edit').value = 'make it red'; }).then(() => gen(0, true));
  check(re.r.ok && reqs[0].im.length === 1 && !/GUIDE/.test(reqs[0].text) && !reqs[0].body.generationConfig, '描き直しは今の絵だけを渡す（下絵は足さない）', reqs[0]?.text); await undoImages(0);
  await set(P[0], { cast: [{ prompt: 'a boy' }] }); const cast = await gen(0), cr = await api('assets', { action: 'refs', panelId: P[0] });
  check(reqs.length >= 1 && reqs.every(q => !q.im.length && !/GUIDE/.test(q.text)) && /下絵は使われません/.test(cast.m[0][2] || '') && cr.notices.some(n => n.code === 'FIGURE_GUIDE_CAST') && cr.figureGuide === null, '人物を分けて作るコマでは下絵を使わず、作り始める前に知らせる', J([cast.m[0], cr]));
  await set(P[0], { cast: null }); await undoImages(0);

  console.log('--- D. まとめて作る・切り替え・画面 ---');
  const pair = await api('figure', { action: 'add', panelId: P[1], boocaPose: 'uchimata@1.15' }); await set(P[1], { prompt: 'judo' }); await set(P[2], { prompt: 'sky' });
  reqs.length = 0; const bt = await api('assets', { action: 'batchStart' }); await page.waitForFunction(() => !batchGen.running, null, { timeout: 30000 });
  check(pair.ok && bt.ok && J(reqs.map(r => r.im.length)) === '[1,1,0]' && await page.evaluate(() => batchGen.failed.length === 0), 'まとめて作るでも、人形のあるコマにだけ下絵が入る', J([bt, reqs.map(r => r.im.length)]));
  check((await api('assets', { action: 'refs', panelId: P[1] })).figureGuide.figures === 2, '組の2体は、1枚の下絵に2体とも入る');
  const keep = await page.evaluate(async id => {
    const r = await KomaAPI.call('setPanel', { panelId: id, figureGuide: false }), d = (await KomaAPI.call('project', { action: 'save' })).data, bad = await KomaAPI.call('setPanel', { panelId: id, figureGuide: 'x' });
    await KomaAPI.call('setPanel', { panelId: id, figureGuide: true }); const on = 'figureGuide' in state.panels[0]; await KomaAPI.call('project', { action: 'load', data: d });
    return { r: r.figureGuide, saved: state.panels[0].figureGuide, on, bad: bad.error?.code, st: (await KomaAPI.call('state')).panels.map(p => p.figureGuide) };
  }, P[0]);
  check(keep.r === false && keep.saved === false && !keep.on && keep.bad === 'BAD_FIGURE_GUIDE' && keep.st[0] === false && keep.st[1] === undefined, 'オフは保存して開き直しても残る・オンは項目を持たない', J(keep));
  const sp = await page.evaluate(async id => {
    const q = async () => (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec, s1 = await q(), a = s1.pages[0].panels[0].figureGuide, r1 = await KomaAPI.call('applySpec', s1), b = state.panels[0].figureGuide;
    delete s1.pages[0].panels[0].figureGuide; const r2 = await KomaAPI.call('applySpec', s1); return [a, r1.ok, b, r2.ok, 'figureGuide' in state.panels[0]];
  });
  check(J(sp) === '[false,true,false,true,false]', '作品の仕様（spec）で往復しても残り、項目を外すと既定に戻る', J(sp));
  const ui = async i => page.evaluate(i => { state.sel = { kind: 'panel', i }; syncInspector(); return [!$('p-guide-box').hidden, $('p-guide').classList.contains('on')]; }, i);
  await set(P[0], { figureGuide: false });
  const u0 = await ui(0), u2 = await ui(2), u1 = await ui(1); await page.evaluate(() => $('p-guide').click()); const press = await page.waitForFunction(() => state.panels[1].figureGuide === false && !$('p-guide').classList.contains('on'), null, { timeout: 5000 }).then(() => true, () => false);
  check(J([u0, u2[0], u1]) === J([[true, false], false, [true, true]]) && press, '切り替えのボタンは人形のあるコマにだけ出て、押すと変わる', J([u0, u2, u1, press]));
  check(errs.length === 0, '画面の例外と警告が0件', J(errs));
} finally { await browser.close(); }
console.log(failures ? `\nFAIL ${failures}件` : '\nすべて PASS'); process.exit(failures ? 1 : 0);
