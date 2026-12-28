/*
 * 人形の床のグリッドと地平線の試験。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/figure-floor.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 床の写し方（core の figureFloor）：人形のカメラで足元の平面（高さ 0）を写す。正面のカメラでは地平線が注視点の高さ、
 *      足の裏が床の線に乗る。上から見ると地平線はコマより上、カメラが床より下ならグリッドは無い。平行投影では地平線が無い
 * - B. 値と保存：floor は on・screen・off（off は項目ごと消す）。知らない値は断る。棚のポーズを選び直しても残る。
 *      保存して開き直しても残り、作品の仕様（spec）でも読み書きできる。床を出さない人形の層には項目を足さない
 * - C. 書き出し（Pillow）：床の線は青で薄く、コマの中の地平線より下だけに出る（はみ出す人形でもコマの外に出ない）。
 *      人形の中には入らない。2体のコマでは、上の層の人形の床でも、下の層の人形の中に線が入らない（最初の人形の前に描く）。
 *      screen は画面だけに出て、PNG・動くコマの HTML には出ない。on は動くコマの HTML にも出る
 * - D. 人形の欄：「床と地平線」で出す・消す。出しているときだけ「書き出さない」が出る。訳は7言語
 *
 * 外部には接続しない（要求はすべて止める）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { console.log('FAIL Pillow が要る（python3 -m pip install pillow）'); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'figure-floor-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// 青い画素（床の線の色）を数える。q：panel（コマの外接矩形）・horizon（地平線の y。null なら数えない）・masks（人形の中を求めるシルエットの画像）
// in：コマの中・out：コマの外・above：地平線より 3px 以上上・inside：シルエットの暗い所を内側に縮めた範囲（人形の中）
const BLUE = `
import json, sys
from PIL import Image, ImageFilter
A = Image.open(sys.argv[1]).convert('RGB'); q = json.loads(sys.argv[2]); W, H = A.size; a = A.load()
x0, y0, x1, y1 = q['panel']; hz = q.get('horizon')
blue = lambda p: p[2] > 120 and p[2] - p[0] > 25
r = { 'in': 0, 'out': 0, 'above': 0, 'inside': [] }
for y in range(H):
    for x in range(W):
        if not blue(a[x, y]): continue
        if x0 <= x < x1 and y0 <= y < y1:
            r['in'] += 1
            if hz is not None and y < hz - 3: r['above'] += 1
        else: r['out'] += 1
for f in q.get('masks', []):
    m = Image.open(f).convert('L').point(lambda v: 255 if v < 128 else 0).filter(ImageFilter.MinFilter(5)).load(); n = k = 0
    for y in range(H):
        for x in range(W):
            if m[x, y]:
                n += 1; k += blue(a[x, y])
    r['inside'].append({ 'n': n, 'blue': k })
print(json.dumps(r))
`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await ctx.route(/^https?:/, r => r.abort());
const errs = [];
const page = await ctx.newPage(); collectPageErrors(page, errs);
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);

console.log('--- A. 床の写し方 ---');
{
  const r = await page.evaluate(() => {
    if (typeof figureFloor !== 'function') return { none: true };
    const box = { x: 0, y: 0, w: 600, h: 400 };
    const at = camera => {
      const L = normalizeFigure({ preset: 'stand', pose: { camera } }).layer, F = figureFloor(L, box), V = figurePlacement(L, box), b = figureBounds(L, box);
      // つま先の真下の床（いちばん手前の点）を写した y
      const to = poseProjector(L.pose.camera), J = poseJoints(L.pose, fig3dFigure(L.model).skeleton);
      const floor0 = Math.max(...['leftToe', 'rightToe'].map(k => V.oy + to([J.tips[k][0], 0, J.tips[k][2]]).y * V.k));
      return { n: F.lines.length, horizon: F.horizon, oy: V.oy, foot: b.y + b.h, floor0,
        finite: F.lines.every(l => l.every(Number.isFinite)) };
    };
    return { front: at({ preset: 'front' }), above: at({ preset: 'above' }), below: at({ preset: 'below' }), tq: at({ preset: 'threeQuarter' }),
      flat: at({ yaw: 0, pitch: 20, fov: 0 }) };
  });
  check(!r.none, '床を写す関数がある');
  if (!r.none) {
    const { front, above, below, tq, flat } = r;
    check(front.n > 100 && front.finite && Math.abs(front.horizon - front.oy) < 0.01, '正面のカメラ：グリッドがあり、地平線は注視点の高さ', JSON.stringify({ n: front.n, horizon: front.horizon, oy: front.oy }));
    check(Math.abs(front.floor0 - front.foot) < 2, '正面のカメラ：足の裏が床に乗る（つま先の真下の床と同じ高さ）', JSON.stringify({ floor0: front.floor0, foot: front.foot }));
    check(tq.horizon < tq.oy && tq.n > 100 && tq.finite, '少し上から見ると、地平線は注視点より上', JSON.stringify({ horizon: tq.horizon, oy: tq.oy }));
    check(above.horizon < 0 && above.n > 100 && above.finite, '上から見ると、地平線はコマより上', JSON.stringify({ horizon: above.horizon, n: above.n }));
    check(below.n === 0 && below.horizon > below.oy, 'カメラが床より下（下から）なら、グリッドは無い', JSON.stringify({ n: below.n, horizon: below.horizon }));
    check(flat.horizon === null && flat.n === 242 && flat.finite, '平行投影では地平線が無い（グリッドは全部描く）', JSON.stringify({ n: flat.n, horizon: flat.horizon }));
  }
}

console.log('--- B. 値と保存 ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    const f = await KomaAPI.call('figure', { action: 'add', panelId: pid, preset: 'stand' });
    const get = () => state.panels[0].layers.find(L => L.kind === 'figure');
    const plain = Object.keys(get());
    const on = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, floor: 'on' }), vOn = get().floor;
    const scr = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, floor: 'screen' }), vScr = get().floor;
    const bad = await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, floor: 'yes' }), vBad = get().floor;
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, floor: 'on' });
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, preset: 'walk' }); const vPreset = get().floor;
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: saved }); const vLoad = get().floor;
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const specFloor = JSON.stringify(spec).includes('"floor":"on"');
    await KomaAPI.call('figure', { action: 'set', layerId: get().id, floor: 'off' });
    const sp = await KomaAPI.call('applySpec', spec), vSpec = get() && get().floor;
    await KomaAPI.call('figure', { action: 'set', layerId: get().id, floor: 'off' });
    const off = 'floor' in get();
    const desc = await KomaAPI.call('describe', {});
    return { ok: f.ok && on.ok && scr.ok, plain, vOn, vScr, bad: { ok: bad.ok, code: bad.error && bad.error.code }, vBad, vPreset, vLoad, specFloor, sp: sp.ok, vSpec, off,
      doc: /"floor":"'on'\|'screen'\|'off'/.test(JSON.stringify(desc)) };
  });
  check(r.ok && r.vOn === 'on' && r.vScr === 'screen', 'floor は on・screen を受け付ける', JSON.stringify({ on: r.vOn, screen: r.vScr }));
  check(r.bad.ok === false && r.bad.code === 'BAD_FIGURE' && r.vBad === 'screen', '知らない値は断り、今の値を残す', JSON.stringify({ bad: r.bad, keep: r.vBad }));
  check(r.vPreset === 'on', '棚のポーズを選び直しても床は残る', String(r.vPreset));
  check(r.vLoad === 'on', '保存して開き直しても残る', String(r.vLoad));
  check(r.specFloor && r.sp && r.vSpec === 'on', '作品の仕様（spec）で読み書きできる', JSON.stringify({ spec: r.specFloor, apply: r.sp, v: r.vSpec }));
  check(!r.plain.includes('floor') && r.off === false, '床を出さない人形の層には項目を足さない（off は項目ごと消す）', JSON.stringify({ plain: r.plain.includes('floor'), off: r.off }));
  check(r.doc, '命令の説明（describe）に floor がある');
}

// 人形を置いたコマ（1コマ）を書き出す。figs：人形ごとの {x, floor, clip}。mask：シルエットで書き出す人形の番号（ほかは隠す・床は消す）
const shoot = (figs, mask = -1) => page.evaluate(async ({ figs, mask }) => {
  await KomaAPI.call('project', { action: 'clear' });
  await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
  const pid = state.panels[0].id, ids = [];
  for (const g of figs) {
    const f = await KomaAPI.call('figure', { action: 'add', panelId: pid, preset: 'stand' });
    const L = state.panels[0].layers.find(x => x.id === f.layerId);
    await KomaAPI.call('figure', { action: 'set', layerId: f.layerId, x: L.x + (g.x || 0), mode: 'line', pose: { camera: { preset: 'threeQuarter' } },
      ...(g.floor ? { floor: g.floor } : {}), ...(g.clip === false ? { clip: false } : {}) });
    ids.push(f.layerId);
  }
  const ls = state.panels[0].layers.filter(L => L.kind === 'figure');
  if (mask >= 0) ls.forEach((L, i) => { delete L.floor; if (i === mask) L.mode = 'silhouette'; else L.visible = false; });
  render();
  const png = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const b = bbox(panelShape(0)), first = ls.find(L => L.floor) || ls[0];
  const hz = typeof figureFloor === 'function' ? figureFloor(first, b).horizon : null;
  return { png, panel: [Math.round(b.x), Math.round(b.y), Math.round(b.x + b.w), Math.round(b.y + b.h)], horizon: hz };
}, { figs, mask });

console.log('--- C. 書き出し（Pillow） ---');
{
  const A = await shoot([{ floor: 'on' }]), R = await shoot([{}]), S = await shoot([{}], 0);
  const fa = save('a.png', A.png), fr = save('r.png', R.png), fs0 = save('s.png', S.png);
  const a = py(BLUE, [fa, JSON.stringify({ panel: A.panel, horizon: A.horizon, masks: [fs0] })]);
  const r0 = py(BLUE, [fr, JSON.stringify({ panel: R.panel })]);
  check(a.in > 2000 && r0.in === 0, '床を出すと、コマの中に青い線が出る（出さなければ無い）', JSON.stringify({ on: a.in, off: r0.in }));
  check(A.horizon !== null && a.above === 0, '地平線より上には出ない', JSON.stringify({ horizon: A.horizon, above: a.above }));
  check(a.out === 0, 'コマの外には出ない', String(a.out));
  check(a.inside[0].n > 3000 && a.inside[0].blue === 0, '人形の中には床の線が入らない', JSON.stringify(a.inside[0]));

  const U = await shoot([{ floor: 'on', clip: false }]);
  const u = py(BLUE, [save('u.png', U.png), JSON.stringify({ panel: U.panel })]);
  check(u.in > 2000 && u.out === 0, 'コマからはみ出す人形でも、床はコマの中だけ', JSON.stringify({ in: u.in, out: u.out }));

  // 2体：下の層の人形（左）と、床を出す上の層の人形（右）
  const T = await shoot([{ x: -160 }, { x: 160, floor: 'on' }]), M0 = await shoot([{ x: -160 }, { x: 160 }], 0), M1 = await shoot([{ x: -160 }, { x: 160 }], 1);
  const t = py(BLUE, [save('t.png', T.png), JSON.stringify({ panel: T.panel, masks: [save('m0.png', M0.png), save('m1.png', M1.png)] })]);
  check(t.in > 2000 && t.inside.every(x => x.n > 3000 && x.blue === 0), '上の層の人形の床でも、下の層の人形の中に線が入らない（最初の人形の前に描く）', JSON.stringify(t));
}

console.log('--- C. 画面だけ（screen）と動くコマの HTML ---');
{
  const stageBlue = () => page.evaluate(() => {
    state.sel = null; render();
    const c = document.getElementById('stage'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 120 && d[i + 2] - d[i] > 25) n++;
    return n;
  });
  const htmlBlue = async () => {
    const html = save('m.html', (await page.evaluate(() => KomaAPI.call('export', { what: 'html', inline: true }))).dataUrl);
    const hp = await ctx.newPage(); const herrs = []; collectPageErrors(hp, herrs);
    await hp.goto(pathToFileURL(html).href);
    await hp.waitForFunction(() => { const c = document.querySelector('canvas'); return c && c.width > 0; });
    await hp.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shot = await hp.evaluate(() => document.querySelector('canvas').toDataURL('image/png'));
    await hp.close();
    return { shot, herrs };
  };
  const Sc = await shoot([{ floor: 'screen' }]);
  const sc = py(BLUE, [save('sc.png', Sc.png), JSON.stringify({ panel: Sc.panel })]);
  const onScreen = await stageBlue(), hs = await htmlBlue();
  const hsb = py(BLUE, [save('hs.png', hs.shot), JSON.stringify({ panel: Sc.panel })]);
  await shoot([{}]); const offScreen = await stageBlue();
  check(onScreen > offScreen + 1000, '画面だけ（screen）の床は、画面に出る', JSON.stringify({ screen: onScreen, off: offScreen }));
  check(sc.in === 0 && sc.out === 0, '画面だけの床は、PNG の書き出しに出ない', JSON.stringify(sc));
  check(hsb.in === 0 && hs.herrs.length === 0, '画面だけの床は、動くコマの HTML に出ない', JSON.stringify({ in: hsb.in, herrs: hs.herrs }));

  const On = await shoot([{ floor: 'on' }]), ho = await htmlBlue();
  const png = py(BLUE, [save('on.png', On.png), JSON.stringify({ panel: On.panel })]), html = py(BLUE, [save('ho.png', ho.shot), JSON.stringify({ panel: On.panel })]);
  check(html.in > png.in * 0.9 && html.in < png.in * 1.1 && html.out === 0 && ho.herrs.length === 0, '床は、動くコマの HTML にも同じくらい出る', JSON.stringify({ png: png.in, html: html.in, out: html.out, herrs: ho.herrs }));
}

console.log('--- D. 人形の欄 ---');
{
  const ui = () => page.evaluate(() => {
    const a = document.getElementById('fig-floor'), b = document.getElementById('fig-floor-ex');
    const L = state.panels[0].layers.find(x => x.kind === 'figure');
    return { has: !!a && !!b, text: a ? a.textContent : '', on: a ? a.classList.contains('on') : null, exHidden: b ? b.hidden : null, exOn: b ? b.classList.contains('on') : null, floor: L && L.floor };
  });
  await page.evaluate(async () => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id, preset: 'stand' });
    state.sel = { kind: 'panel', i: 0 }; state.selLayer = f.layerId; syncInspector();
    if (typeof openPalette === 'function') openPalette('pal-figure');
    render(); syncFigurePalette();
  });
  const s0 = await ui();
  check(s0.has && s0.text === '床と地平線' && s0.on === false && s0.exHidden === true, '「床と地平線」があり、初めは消えている（「書き出さない」は隠れる）', JSON.stringify(s0));
  if (s0.has) {
    // 押して、人形の層の floor が変わるのを待つ（figure の命令は非同期）
    const click = async id => {
      const prev = await page.evaluate(id => { const v = (state.panels[0].layers.find(x => x.kind === 'figure') || {}).floor; document.getElementById(id).click(); return v === undefined ? null : v; }, id);
      await page.waitForFunction(prev => { const v = (state.panels[0].layers.find(x => x.kind === 'figure') || {}).floor; return (v === undefined ? null : v) !== prev; }, prev, { timeout: 5000 }).catch(() => {});
      return ui();
    };
    const s1 = await click('fig-floor');
    check(s1.floor === 'on' && s1.on && s1.exHidden === false && !s1.exOn, '押すと床が出て、「書き出さない」が出る', JSON.stringify(s1));
    const s2 = await click('fig-floor-ex');
    check(s2.floor === 'screen' && s2.exOn, '「書き出さない」を押すと画面だけになる', JSON.stringify(s2));
    await click('fig-floor-ex');
    const s3 = await click('fig-floor');
    check(s3.floor === undefined && !s3.on && s3.exHidden, 'もう一度押すと床が消える', JSON.stringify(s3));
  }
  const tr = await page.evaluate(() => {
    const langs = ['en', 'zhTW', 'zhCN', 'ko', 'fr', 'es', 'pt'];
    const ok = ['床と地平線', '書き出さない'].every(k => langs.every(l => I18N[l] && I18N[l][k] && I18N[l][k] !== k));
    setLang('en'); syncFigurePalette();
    const en = [document.getElementById('fig-floor').textContent, document.getElementById('fig-floor-ex').textContent];
    setLang('ja');
    return { ok, en };
  }).catch(e => ({ ok: false, en: String(e) }));
  check(tr.ok, '訳は7言語');
  check(Array.isArray(tr.en) && tr.en[0] === 'Floor and horizon' && tr.en[1] === "Don't export", '英語の画面に訳が出る', JSON.stringify(tr.en));
}

check(errs.length === 0, '画面の例外なし', JSON.stringify(errs.slice(0, 3)));
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} 件失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
