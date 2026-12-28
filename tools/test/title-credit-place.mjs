/*
 * 見出しの置き方（横の揃え）と、コマに隠れる見出し・作者名・クレジットの試験（D-2）。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/title-credit-place.mjs
 *   KOMA_STUDIO で別の studio.html（直す前の版など）を渡せる。
 *
 * - A. 値の検査（core）：titleAlign は left / center / right。ほかは BAD_TITLE_ALIGN で断る。center は値を持たない
 * - B. 値と保存：setPage・作品の仕様（spec）・state・保存・Undo で往復する。center と、項目の無い作品は保存に項目を持たない。
 *      まちがった値は、何も変えずに断る
 * - C. 書き出し（Pillow）：見出しは揃えのとおりに置く。作者名は左なら左、ほかは右。
 *      斜めの大ゴマ・断ち切りのコマに隠れるクレジット・見出しは、縁取ってコマの上に描く（黒い地のページは縁が黒・字が白）。
 *      隠れないときは、直す前と同じ（上に描き直さない）。動くコマの HTML でも隠れる文字だけを上に足す
 * - D. ページの情報の欄：「横の揃え」で左・中央・右を選ぶ。Undo は1段。訳は吹き出しの「横の揃え」と同じ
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
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'title-credit-'));
const py = (src, args) => JSON.parse(execFileSync('python3', ['-I', '-c', src, ...args], { encoding: 'utf8' }));
const save = (name, url) => { const f = path.join(tmp, name); fs.writeFileSync(f, Buffer.from(String(url).split(',')[1], 'base64')); return f; };

// 箱 [x0,y0,x1,y1] の中で、暗い画素（<100）・明るい画素（>200）の数と、暗い画素の外接矩形
const INK = `
import json, sys
from PIL import Image
A = Image.open(sys.argv[1]).convert('L'); a = A.load(); out = []
for x0, y0, x1, y1 in json.loads(sys.argv[2]):
    dark = light = 0; bx = [10**9, 10**9, -1, -1]
    for y in range(y0, y1):
        for x in range(x0, x1):
            v = a[x, y]
            if v < 100:
                dark += 1; bx = [min(bx[0], x), min(bx[1], y), max(bx[2], x), max(bx[3], y)]
            elif v > 200: light += 1
    out.append({'dark': dark, 'light': light, 'box': bx if dark else None})
print(json.dumps(out))
`;
// 2枚の画像の、箱の中で違う画素の数（箱が無ければ全体）
const DIFF = `
import json, sys
from PIL import Image, ImageChops
a = Image.open(sys.argv[1]).convert('RGB'); b = Image.open(sys.argv[2]).convert('RGB')
box = json.loads(sys.argv[3]) if len(sys.argv) > 3 else None
d = ImageChops.difference(a, b)
if box: d = d.crop(tuple(box))
print(json.dumps(sum(1 for p in d.getdata() if p != (0, 0, 0))))
`;

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || undefined });
const ctx = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
await ctx.route(/^https?:/, r => r.abort());
const errs = [];
const page = await ctx.newPage(); collectPageErrors(page, errs);
await page.goto(pathToFileURL(STUDIO).href);
await page.evaluate(() => window.KOMA_READY);
const png = async (name, setup) => save(name, await page.evaluate(async setup => {
  if (setup) for (const [verb, args] of setup) { const r = await KomaAPI.call(verb, args); if (r && r.ok === false) throw new Error(verb + ' ' + JSON.stringify(r.error)); }
  return (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
}, setup));
const reset = (tpl, extra = {}) => [['project', { action: 'clear' }], ['applyTemplate', { templateId: tpl, keepContent: false }],
  ['setPage', { title: '', author: '', showTitle: false, titleAlign: null, titleFont: null, titleSize: null, background: null, credit: null, showCredit: true, ...extra }]];

console.log('--- A. 値の検査（core） ---');
{
  const core = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
  check(typeof core.titleAlignOf === 'function' && core.titleAlignOf('left') === 'left' && core.titleAlignOf('right') === 'right' &&
    core.titleAlignOf('center') === undefined && core.titleAlignOf('middle') === undefined && core.titleAlignOf(null) === undefined,
    'titleAlignOf：left・right はそのまま、center・知らない値・null は値なし（center）');
  const codes = sp => core.validateSpec(sp).map(p => p.code);
  const base = a => ({ page: { shape: 'v' }, pages: [{ template: 'v4', titleAlign: a }] });
  check(['left', 'center', 'right', null].every(a => !codes(base(a)).includes('BAD_TITLE_ALIGN')), 'validateSpec：left・center・right・null は通す');
  check(['middle', 'start', 3, true].every(a => codes(base(a)).includes('BAD_TITLE_ALIGN')), 'validateSpec：知らない値は BAD_TITLE_ALIGN で断る', JSON.stringify(codes(base('middle'))));
}

console.log('--- B. 値と保存 ---');
{
  const r = await page.evaluate(async reset => {
    for (const [verb, args] of reset) await KomaAPI.call(verb, args);
    const o = {};
    const pageJSON = () => JSON.parse(snapshot()).pages[state.cur];
    o.fresh = { state: (await KomaAPI.call('state')).titleAlign, has: 'titleAlign' in pageJSON() };
    const u0 = undoStack.length;
    o.set = (await KomaAPI.call('setPage', { titleAlign: 'right' })).ok;
    o.after = { p: P().titleAlign, state: (await KomaAPI.call('state')).titleAlign, saved: pageJSON().titleAlign, undo: undoStack.length - u0 };
    const sp = (await KomaAPI.call('state', { format: 'spec' })).spec;
    o.spec = sp.pages[0].titleAlign;
    const u1 = undoStack.length;
    const bad = await KomaAPI.call('setPage', { titleAlign: 'middle', title: '変わらない' });
    o.bad = { code: bad.ok === false && bad.error.code, p: P().titleAlign, title: P().title, undo: undoStack.length - u1 };
    // 保存して開き直す（開き直す前に center にしておく）
    const text = snapshot();
    await KomaAPI.call('setPage', { titleAlign: null });
    o.cleared = P().titleAlign ?? null;
    const lr = await KomaAPI.call('project', { action: 'load', data: text });
    o.reload = { ok: lr.ok !== false, p: P().titleAlign };
    // Undo で戻る
    await KomaAPI.call('setPage', { titleAlign: 'left' });
    await KomaAPI.call('undo');
    o.undo = P().titleAlign;
    // null・center で既定へ（値を持たない）
    await KomaAPI.call('setPage', { titleAlign: 'center' });
    o.center = { p: P().titleAlign ?? null, has: 'titleAlign' in pageJSON(), spec: 'titleAlign' in (await KomaAPI.call('state', { format: 'spec' })).spec.pages[0] };
    await KomaAPI.call('setPage', { titleAlign: 'left' }); await KomaAPI.call('setPage', { titleAlign: null });
    o.nul = P().titleAlign ?? null;
    // 作品の仕様：あれば当て、無ければ center へ。まちがった値は断る（作品は変わらない）
    const a1 = await KomaAPI.call('applySpec', { ...sp, pages: [{ ...sp.pages[0], titleAlign: 'left' }] });
    o.apply = { ok: a1.ok, p: P().titleAlign };
    const { titleAlign, ...rest } = sp.pages[0];
    const a2 = await KomaAPI.call('applySpec', { ...sp, pages: [rest] });
    o.applyNone = { ok: a2.ok, p: P().titleAlign ?? null };
    await KomaAPI.call('setPage', { titleAlign: 'right' });
    const a3 = await KomaAPI.call('applySpec', { ...sp, pages: [{ ...sp.pages[0], titleAlign: 'top' }] });
    o.applyBad = { code: a3.ok === false && a3.error.code, p: P().titleAlign };
    // 項目の無い作品（今の作品）を開くと center で、保存し直しても項目を足さない
    const old = JSON.parse(text); old.pages.forEach(pg => delete pg.titleAlign);
    await KomaAPI.call('project', { action: 'load', data: JSON.stringify(old) });
    o.old = { p: P().titleAlign ?? null, has: JSON.parse(snapshot()).pages.some(pg => 'titleAlign' in pg) };
    // 知らない値の作品は開けて center（読み込みは断らない）
    old.pages[0].titleAlign = 'diagonal';
    const lb = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(old) });
    o.oddLoad = { ok: lb.ok !== false, p: P().titleAlign ?? null };
    o.describe = JSON.stringify((await KomaAPI.call('describe')).verbs?.setPage || (await KomaAPI.call('describe'))).includes('titleAlign');
    return o;
  }, reset('v4')).catch(e => ({ error: String(e) }));
  check(r.fresh && r.fresh.state === 'center' && r.fresh.has === false, '初めは center で、保存に項目を持たない', JSON.stringify(r.fresh || r));
  check(r.set && r.after && r.after.p === 'right' && r.after.state === 'right' && r.after.saved === 'right' && r.after.undo === 1, 'setPage で決めて state と保存に入る（Undo は1段）', JSON.stringify(r.after));
  check(r.spec === 'right', '作品の仕様（spec）に出る', JSON.stringify(r.spec));
  check(r.bad && r.bad.code === 'BAD_TITLE_ALIGN' && r.bad.p === 'right' && r.bad.title !== '変わらない' && r.bad.undo === 0, 'まちがった値は BAD_TITLE_ALIGN で断り、ほかの項目も変えず Undo も積まない', JSON.stringify(r.bad));
  check(r.cleared === null && r.reload && r.reload.ok && r.reload.p === 'right', '保存して開き直すと戻る', JSON.stringify([r.cleared, r.reload]));
  check(r.undo === 'right', 'Undo で前の揃えに戻る', JSON.stringify(r.undo));
  check(r.center && r.center.p === null && !r.center.has && !r.center.spec && r.nul === null, 'center・null は値を持たない（保存にも仕様にも出ない）', JSON.stringify([r.center, r.nul]));
  check(r.apply && r.apply.ok && r.apply.p === 'left' && r.applyNone && r.applyNone.ok && r.applyNone.p === null, '仕様にあれば当て、無ければ center に戻す', JSON.stringify([r.apply, r.applyNone]));
  check(r.applyBad && r.applyBad.code === 'BAD_TITLE_ALIGN' && r.applyBad.p === 'right', '仕様のまちがった値は断り、作品は変わらない', JSON.stringify(r.applyBad));
  check(r.old && r.old.p === null && r.old.has === false, '項目の無い作品は center で開き、保存し直しても項目を足さない', JSON.stringify(r.old));
  check(r.oddLoad && r.oddLoad.ok && r.oddLoad.p === null, '知らない値の作品も開けて、center になる', JSON.stringify(r.oddLoad));
  check(r.describe === true, 'describe の setPage に titleAlign の説明がある');
}

console.log('--- C. 書き出し ---');
{
  const geo = await page.evaluate(async reset => {
    for (const [verb, args] of reset) await KomaAPI.call(verb, args);
    await KomaAPI.call('setPage', { title: '渡すだけなのに', author: '作：KOMA', showTitle: true });
    return { W: PW(), H: PH(), m: state.margin, band: titleTop(), cband: creditBottom() };
  }, reset('v4'));
  const { W, H, m } = geo;
  const titleRow = [0, m, W, m + Math.round(geo.band / 2)], authorRow = [0, m + Math.round(geo.band / 2), W, m + geo.band];
  const shots = {};
  for (const a of ['center', 'left', 'right']) {
    const f = await png(`t-${a}.png`, [['setPage', { titleAlign: a }]]);
    shots[a] = py(INK, [f, JSON.stringify([titleRow, authorRow])]);
  }
  const tb = a => shots[a][0].box, ab = a => shots[a][1].box;
  const ok = !!(tb('center') && tb('left') && tb('right') && ab('center') && ab('left') && ab('right'));
  check(ok && Math.abs((tb('center')[0] + tb('center')[2]) / 2 - W / 2) <= 6, 'center：見出しは紙面の真ん中（今と同じ）', JSON.stringify(tb('center')));
  check(ok && Math.abs(tb('left')[0] - m) <= 16 && tb('left')[2] < W / 2 + 120, 'left：見出しは左の余白に寄せる', JSON.stringify(tb('left')));
  check(ok && Math.abs(tb('right')[2] - (W - m)) <= 16 && tb('right')[0] > W / 2 - 120, 'right：見出しは右の余白に寄せる', JSON.stringify(tb('right')));
  check(ok && Math.abs(ab('left')[0] - m) <= 8 && Math.abs(ab('center')[2] - (W - m)) <= 8 && Math.abs(ab('right')[2] - (W - m)) <= 8,
    '作者名は、見出しが左なら左、中央・右なら右（今と同じ）', JSON.stringify([ab('left'), ab('center'), ab('right')]));

  // 斜めの大ゴマ（3段 斜め断ち切り）のコマにベタを敷くと、クレジットはベタの上に紙の色の縁取りで描く
  const cb = [m, H - m - geo.cband, Math.round(W / 2), H - m];
  // 一番下まで届くコマ（斜めの大ゴマ）の id。テンプレートを当て直すと id が変わるので、当てたあとに取る
  const bottom = extra => page.evaluate(async reset => {
    for (const [verb, args] of reset) await KomaAPI.call(verb, args);
    const sh = state.panels.map((_, i) => panelShape(i)); let k = 0;
    sh.forEach((s, i) => { if (Math.max(...s.map(q => q[1])) > Math.max(...sh[k].map(q => q[1]))) k = i; });
    return state.panels[k].id;
  }, reset('tier3b', extra));
  const fCov = await png('tier-credit.png', [['setPanel', { panelId: await bottom(), bg: 'black' }]]);
  const fOff = await png('tier-nocredit.png', [['setPage', { showCredit: false }]]);
  const cov = py(INK, [fCov, JSON.stringify([cb])])[0], off = py(INK, [fOff, JSON.stringify([cb])])[0];
  check(off.dark > cov.dark && cov.light - off.light > 300, '斜めの大ゴマ（ベタ）に隠れていたクレジットを、紙の色の縁取りで上に描く', JSON.stringify({ cov: [cov.dark, cov.light], off: [off.dark, off.light] }));

  // 断ち切りのコマ（上断ち切り）に隠れる見出し・作者名も同じ
  const topId = await page.evaluate(async reset => {
    for (const [verb, args] of reset) await KomaAPI.call(verb, args);
    const sh = state.panels.map((_, i) => panelShape(i)); let k = 0; sh.forEach((s, i) => { if (Math.min(...s.map(q => q[1])) < Math.min(...sh[k].map(q => q[1]))) k = i; });
    return { id: state.panels[k].id, top: Math.min(...sh[k].map(q => q[1])), bleed: !!state.panels[k].bleed };
  }, reset('tachiT', { title: '渡すだけなのに', showTitle: true }));
  const fT = await png('top-title.png', [['setPanel', { panelId: topId.id, bg: 'black' }]]);
  const fT0 = await png('top-notitle.png', [['setPage', { showTitle: false }]]);
  const tbox = [0, 0, W, m + 80];
  const tc = py(INK, [fT, JSON.stringify([tbox])])[0], t0 = py(INK, [fT0, JSON.stringify([tbox])])[0];
  check(topId.bleed && topId.top <= 0 && tc.light - t0.light > 300, '上断ち切りのコマに隠れる見出しも、縁取って上に描く', JSON.stringify({ top: topId, on: tc.light, off: t0.light }));

  // 黒い地のページ：縁は黒・字は白（ベタの上なので白い字だけが明るい）
  const fB = await png('tier-black.png', [['setPanel', { panelId: await bottom({ background: 'black' }), bg: 'black' }]]);
  const fB0 = await png('tier-black-off.png', [['setPage', { showCredit: false }]]);
  const bk = py(INK, [fB, JSON.stringify([cb])])[0], bk0 = py(INK, [fB0, JSON.stringify([cb])])[0];
  check(bk.light - bk0.light > 100 && bk.light < cov.light, '黒い地のページでは、白い字を黒の縁取りで描く', JSON.stringify({ on: bk.light, off: bk0.light, white: cov.light }));

  // 隠れないとき（今のテンプレート）は、上に描き直さない：描き直しの関数を空にしても同じ絵
  const same = await page.evaluate(async reset => {
    for (const [verb, args] of reset) await KomaAPI.call(verb, args);
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, bg: 'dotM' });
    const a = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const keep = CanvasRenderingContext2D.prototype.strokeText; let strokes = 0;
    CanvasRenderingContext2D.prototype.strokeText = function (...x) { strokes++; return keep.apply(this, x); };
    try { await KomaAPI.call('export', { what: 'png', inline: true }); } finally { CanvasRenderingContext2D.prototype.strokeText = keep; }
    return { a, strokes };
  }, reset('v4', { title: '渡すだけなのに', author: '作：KOMA', showTitle: true }));
  check(same.strokes === 0, '隠れない作品（今のテンプレート）では、文字を上に描き直さない（縁取りなし）', JSON.stringify(same.strokes));

  // 動くコマの HTML：隠れる文字だけを、上に描く画像として足す
  const mv = await page.evaluate(async reset => {
    const n = async () => movingPageData().items.filter(it => it.k === 'img' && it.clip === -1 && it.follow === -1 && it.y > PH() - 200).length;
    for (const [verb, args] of reset[0]) await KomaAPI.call(verb, args);
    const cov = await n();
    for (const [verb, args] of reset[1]) await KomaAPI.call(verb, args);
    return { cov, open: await n() };
  }, [reset('tier3b'), reset('v4')]);
  check(mv.cov === 1 && mv.open === 0, '動くコマの HTML：斜めの大ゴマに隠れるクレジットだけを上に足す（隠れない作品は足さない）', JSON.stringify(mv));
}

console.log('--- D. ページの情報の欄 ---');
{
  const ui = () => page.evaluate(() => {
    const g = document.getElementById('g-titlealign');
    return g ? { has: true, n: g.querySelectorAll('button[data-v]').length, on: [...g.querySelectorAll('button.on')].map(b => b.dataset.v),
      pressed: [...g.querySelectorAll('button[aria-pressed="true"]')].map(b => b.dataset.v), p: P().titleAlign ?? null, undo: undoStack.length } : { has: false };
  });
  // 履歴は上限で頭打ちになるので、空にしてから数える
  await page.evaluate(async reset => { for (const [verb, args] of reset) await KomaAPI.call(verb, args); syncInspector(); undoStack.length = 0; }, reset('v4'));
  const s0 = await ui();
  check(s0.has && s0.n === 3 && s0.on.join() === 'center' && s0.pressed.join() === 'center', '「横の揃え」に左・中央・右があり、初めは中央', JSON.stringify(s0));
  if (s0.has) {
    const click = v => page.evaluate(v => { document.querySelector(`#g-titlealign button[data-v="${v}"]`).click(); }, v);
    await click('right');
    await page.waitForFunction(() => P().titleAlign === 'right', null, { timeout: 5000 }).catch(() => {});
    const s1 = await ui();
    const back = await page.evaluate(async () => { const n = undoStack.length; await KomaAPI.call('undo'); const r = [n, P().titleAlign ?? null]; const re = await KomaAPI.call('undo', { redo: true }); return [...r, re.ok, P().titleAlign]; });
    check(s1.p === 'right' && s1.on.join() === 'right' && s1.pressed.join() === 'right' && s1.undo - s0.undo === 1 && back[1] === null && back[2] === true && back[3] === 'right', '右を押すと右寄せになり、Undo 1回で中央に戻る（やり直しで右）', JSON.stringify([s1, back]));
    await click('right');
    const s2 = await ui();
    check(s2.undo === s1.undo, '同じ揃えをもう一度押しても Undo を積まない', JSON.stringify([s1.undo, s2.undo]));
    const s3 = await page.evaluate(async () => {
      await KomaAPI.call('pages', { action: 'add' }); syncInspector();
      const a = [...document.querySelectorAll('#g-titlealign button.on')].map(b => b.dataset.v).join();
      await KomaAPI.call('pages', { action: 'goto', index: 1 }); syncInspector();
      return [a, [...document.querySelectorAll('#g-titlealign button.on')].map(b => b.dataset.v).join()];
    });
    check(s3[0] === 'center' && s3[1] === 'right', '見出しと同じくページごと（新しいページは中央・戻ると右）', JSON.stringify(s3));
  }
  const tr = await page.evaluate(() => {
    setLang('en'); syncInspector();
    const g = document.getElementById('g-titlealign');
    // aria-label は吹き出しの「横の揃え」と同じ扱い（画面の文字だけを訳す作り）
    const en = g ? [g.closest('.row').querySelector('label').textContent, g.getAttribute('aria-label') === document.getElementById('o-alignh').getAttribute('aria-label'), ...[...g.querySelectorAll('button')].map(b => b.textContent)] : null;
    setLang('ja');
    return en;
  }).catch(e => String(e));
  check(Array.isArray(tr) && tr[0] === 'Horizontal align' && tr[1] === true && !tr.slice(2).some(s => /[\u3040-\u30ff\u4e00-\u9fff]/.test(s)), '英語の画面に訳が出る（吹き出しの「横の揃え」と同じ訳）', JSON.stringify(tr));
}

check(errs.length === 0, '画面の例外なし', JSON.stringify(errs.slice(0, 3)));
await browser.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} 件失敗` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
