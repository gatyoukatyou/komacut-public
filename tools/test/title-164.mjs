/** 見出しと作者の間・コマとの間・クレジットの大きさ（#164 の 1・2）の試験。
 * 決定（2026-09-27）：「ページの情報」に欄を足し、これから作るページはコマとの間を狭くする。作りかけの作品は、開いても今の見た目のまま。
 * A. core：titleBandLayout（100/100 は以前の帯とまったく同じ・詰めると帯が縮む・字の大きさは変わらない・間を広げると作者名が下がる）。
 *    layoutFromSpec（spec から作るページは既定で詰める）・validateSpec（範囲外を断る）
 * B. 新しいページ：コマとの間 35（帯が以前より低い）。作りかけの作品（値を持たない保存データ）：100・100 で以前の帯の高さ
 * C. 欄：「見出しと作者の間」「コマとの間」「クレジットの大きさ」。動かすと帯・作者名・コマ・クレジットの字が変わる
 * D. 操作層：setPage（値・null で既定・範囲外は断る）・state・spec の書き出しと applySpec（往復で残る）・保存と読み込み
 * E. 英語の画面
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/title-164.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { titleBandLayout, titleBandHeight, layoutFromSpec, validateSpec, RANGES, LEGACY_TITLE_SPACE } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const H = 1920, M = 40, pg = { title: '地元のLLM', author: '作：ガチョウ課長', titleSize: 60, authorSize: 55 };
  const legacy = titleBandLayout(H, M, { ...pg, titleGap: 100, titleSpace: LEGACY_TITLE_SPACE });
  const tight = titleBandLayout(H, M, { ...pg, titleGap: 100, titleSpace: 0 });
  const wide = titleBandLayout(H, M, { ...pg, titleGap: 150, titleSpace: LEGACY_TITLE_SPACE });
  const def = titleBandLayout(H, M, pg);
  check(legacy.band === titleBandHeight(H, 2) && titleBandLayout(H, M, { title: 'x', titleSpace: 100 }).band === titleBandHeight(H, 1),
    '100・100 なら以前の帯（ページの高さの 6% × 行数）とまったく同じ', JSON.stringify({ legacy: legacy.band, want: titleBandHeight(H, 2) }));
  check(def.band < legacy.band && tight.band < def.band && tight.tS === legacy.tS && tight.aS === legacy.aS && tight.tY === legacy.tY,
    'コマとの間を詰めると帯が縮む（既定 35 は以前より低く、0 がいちばん低い）。字の大きさと見出しの位置は変わらない', JSON.stringify({ legacy: legacy.band, def: def.band, tight: tight.band }));
  check(wide.aY > legacy.aY && wide.tY === legacy.tY && wide.band > legacy.band, '見出しと作者の間を広げると、作者名が下がり、帯も伸びる', JSON.stringify({ aY: [legacy.aY, wide.aY], band: [legacy.band, wide.band] }));
  check(RANGES.titleSpace.def === 35 && RANGES.titleGap.def === 100 && RANGES.creditSize.def === 62 && LEGACY_TITLE_SPACE === 100, '既定：コマとの間 35（これから作るページ）・見出しと作者の間 100・クレジット 62');
  const spec = sp => ({ page: { shape: 'v' }, pages: [{ template: 'v4', title: '地元のLLM', author: '作', showTitle: true, ...sp }] });
  const tDef = layoutFromSpec(spec({}), 0).page.top, tOld = layoutFromSpec(spec({ titleSpace: 100 }), 0).page.top;
  check(tDef < tOld && tOld === titleBandHeight(layoutFromSpec(spec({}), 0).H, 2), 'spec から作るページ：省略は既定（詰める）、100 なら以前の帯', JSON.stringify({ tDef, tOld }));
  const bad = validateSpec({ page: { shape: 'v', creditSize: 500 }, pages: [{ template: 'v4', titleGap: 10, titleSpace: -1 }] });
  const codes = (Array.isArray(bad) ? bad : (bad.problems || [])).map(x => x.code);
  check(['BAD_TITLE_GAP', 'BAD_TITLE_SPACE', 'BAD_CREDIT_SIZE'].every(c => codes.includes(c)), 'validateSpec：範囲外の titleGap・titleSpace・creditSize を断る', JSON.stringify(codes));
  const mcp = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'mcp.mjs'), 'utf8');
  check(['titleGap', 'titleSpace', 'creditSize'].every(k => (mcp.match(new RegExp(`${k}: num\\('${k}'\\)`, 'g')) || []).length >= 2), 'MCP の setPage と applySpec にも同じ引数がある');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. 新しいページと作りかけの作品 ---');
  const b = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { title: '地元のLLM', author: '作：ガチョウ課長', showTitle: true });
    const out = { fresh: { gap: P().titleGap, space: P().titleSpace, top: titleTop(), legacy: titleBandHeight(PH(), 2) } };
    await KomaAPI.call('pages', { action: 'add' }); out.added = { gap: P().titleGap, space: P().titleSpace };
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const d = JSON.parse(snapshot()); d.pages.forEach(pg => { delete pg.titleGap; delete pg.titleSpace; }); delete d.creditSize;
    const r = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(d) });
    out.old = { ok: r.ok, gap: P().titleGap, space: P().titleSpace, top: titleTop(), credit: state.creditSize };
    return out;
  });
  check(b.fresh.gap === 100 && b.fresh.space === 35 && b.fresh.top < b.fresh.legacy && b.added.space === 35, '新しいページはコマとの間 35（帯が以前より低い）', JSON.stringify(b));
  check(b.old.ok && b.old.gap === 100 && b.old.space === 100 && b.old.top === b.fresh.legacy && b.old.credit === 62, '作りかけの作品（値を持たない保存データ）は、以前の帯の高さのまま（100・100）', JSON.stringify(b.old));

  console.log('--- C. 欄 ---');
  const inkRows = () => page.evaluate(() => {   // 紙面の見出し帯とクレジット帯の、字の画素がある行の範囲
    renderTo(canvas.getContext('2d'), false, state.paper);
    const x = canvas.getContext('2d', { willReadFrequently: true }), W = canvas.width, H = canvas.height;
    const rows = (y0, y1, x0 = 0, x1 = W) => { const d = x.getImageData(x0, y0, x1 - x0, y1 - y0).data, w = x1 - x0; let first = -1, last = -1;
      for (let r = 0; r < y1 - y0; r++){ let dark = false; for (let c = 0; c < w; c++){ const i = (r * w + c) * 4; if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100){ dark = true; break; } } if (dark){ if (first < 0) first = r; last = r; } }
      return [first + y0, last + y0]; };
    const band = titleTop(), cb = creditBottom();
    const out = { band, top: rows(state.margin, state.margin + band, W - state.margin - 400, W - state.margin),
      title: rows(state.margin, state.margin + band, W / 2 - 120, W / 2 + 120), credit: rows(H - state.margin - cb, H - state.margin, state.margin, state.margin + 400),
      panelTop: Math.round(Math.min(...panelShape(0).map(q => q[1]))) };
    render(); return out;
  });
  const setSlider = async (id, v) => { await page.locator(`#${id}`).fill(String(v)); await page.locator(`#${id}`).dispatchEvent('input'); };
  const c = await page.evaluate(() => ({ ids: ['g-titlegap', 'g-titlespace', 'g-creditsize'].map(id => { const e = document.getElementById(id); return e && e.closest('#pal-pageinfo') ? [+e.min, +e.max, +e.value] : null; }) }));
  check(JSON.stringify(c.ids) === JSON.stringify([[50, 200, 100], [0, 200, 100], [30, 100, 62]]), '「ページの情報」に3つの欄（範囲と今の値）', JSON.stringify(c.ids));
  const r0 = await inkRows();
  await setSlider('g-titlespace', 0);
  const r1 = await inkRows();
  check(r1.band < r0.band && r1.panelTop < r0.panelTop, '「コマとの間」を詰めると、帯が縮み、コマが上がる', JSON.stringify({ band: [r0.band, r1.band], panel: [r0.panelTop, r1.panelTop] }));
  check(Math.abs((r1.title[1] - r1.title[0]) - (r0.title[1] - r0.title[0])) <= 1 && r1.title[0] === r0.title[0], '詰めても見出しの字の大きさと位置は変わらない', JSON.stringify({ before: r0.title, after: r1.title }));
  await setSlider('g-titlegap', 180);
  const r2 = await inkRows();
  check(r2.top[1] > r1.top[1], '「見出しと作者の間」を広げると、作者名が下がる', JSON.stringify({ before: r1.top, after: r2.top }));
  await setSlider('g-creditsize', 30);
  const small = await inkRows();
  await setSlider('g-creditsize', 100);
  const big = await inkRows();
  check((big.credit[1] - big.credit[0]) > (small.credit[1] - small.credit[0]), '「クレジットの大きさ」でクレジットの字が変わる', JSON.stringify({ small: small.credit, big: big.credit }));
  const cv = await page.evaluate(() => ({ gap: P().titleGap, space: P().titleSpace, credit: state.creditSize, v: ['g-titlegap-v', 'g-titlespace-v', 'g-creditsize-v'].map(id => document.getElementById(id).textContent) }));
  check(cv.gap === 180 && cv.space === 0 && cv.credit === 100 && JSON.stringify(cv.v) === JSON.stringify(['180', '0', '100']), '欄の値は作品に入り、数も出る', JSON.stringify(cv));

  console.log('--- D. 操作層・保存 ---');
  const d = await page.evaluate(async () => {
    const out = {};
    out.set = (await KomaAPI.call('setPage', { titleGap: 120, titleSpace: 60, creditSize: 50 })).ok;
    const st = await KomaAPI.call('state'); out.state = { gap: st.titleGap, space: st.titleSpace, credit: st.page && st.page.creditSize };
    out.bad = [await KomaAPI.call('setPage', { titleGap: 10 }), await KomaAPI.call('setPage', { titleSpace: 300 }), await KomaAPI.call('setPage', { creditSize: 'big' })].map(r => r.ok === false && r.error.code);
    out.unchanged = { gap: P().titleGap, space: P().titleSpace, credit: state.creditSize };
    const spec = await KomaAPI.call('state', { format: 'spec' });
    const sp = spec.spec || spec;
    out.spec = { gap: sp.pages[0].titleGap, space: sp.pages[0].titleSpace, credit: sp.page.creditSize };
    const badSpec = await KomaAPI.call('applySpec', { ...sp, pages: [{ ...sp.pages[0], titleGap: 5 }] });
    out.badSpec = badSpec.ok === false && badSpec.error.code;
    const re = await KomaAPI.call('applySpec', sp);
    out.applied = { ok: re.ok, gap: P().titleGap, space: P().titleSpace, credit: state.creditSize };
    await KomaAPI.call('setPage', { titleGap: null, titleSpace: null, creditSize: null });
    out.nulls = { gap: P().titleGap, space: P().titleSpace, credit: state.creditSize };
    const sp2 = (await KomaAPI.call('state', { format: 'spec' })); const s2 = sp2.spec || sp2;
    out.specDefault = { gap: 'titleGap' in s2.pages[0], space: 'titleSpace' in s2.pages[0], credit: 'creditSize' in s2.page };
    await KomaAPI.call('setPage', { titleSpace: 100, creditSize: 70 });
    const snap = JSON.parse(snapshot()); out.snap = { space: snap.pages[0].titleSpace, credit: snap.creditSize };
    // 作業ファイルの保存 → 別の値にしてから読み込み → 保存したときの値に戻る
    const saved = await KomaAPI.call('project', { action: 'save' });
    await KomaAPI.call('setPage', { titleSpace: 10, creditSize: 40 });
    const loaded = await KomaAPI.call('project', { action: 'load', data: saved.data });
    out.loaded = { ok: loaded.ok, space: P().titleSpace, credit: state.creditSize };
    return out;
  });
  check(d.set && JSON.stringify(d.state) === JSON.stringify({ gap: 120, space: 60, credit: 50 }), 'setPage で3つとも変えられ、state にも出る', JSON.stringify(d.state));
  check(JSON.stringify(d.bad) === JSON.stringify(['BAD_TITLE_GAP', 'BAD_TITLE_SPACE', 'BAD_CREDIT_SIZE']) && JSON.stringify(d.unchanged) === JSON.stringify({ gap: 120, space: 60, credit: 50 }),
    '範囲外・数でないものは断り、何も変えない', JSON.stringify(d));
  check(JSON.stringify(d.spec) === JSON.stringify({ gap: 120, space: 60, credit: 50 }) && d.applied.ok && JSON.stringify([d.applied.gap, d.applied.space, d.applied.credit]) === JSON.stringify([120, 60, 50]),
    'spec に書き出し、applySpec で読み戻しても残る', JSON.stringify(d));
  check(d.badSpec === 'BAD_TITLE_GAP', 'applySpec も範囲外を断る', String(d.badSpec));
  check(JSON.stringify(d.nulls) === JSON.stringify({ gap: 100, space: 35, credit: 62 }) && !d.specDefault.gap && !d.specDefault.space && !d.specDefault.credit,
    'null で既定へ戻す。既定は spec に書かない', JSON.stringify(d));
  check(d.snap.space === 100 && d.snap.credit === 70 && d.loaded.ok && d.loaded.space === 100 && d.loaded.credit === 70,
    '作業ファイルに入り、読み込むと戻る', JSON.stringify({ snap: d.snap, loaded: d.loaded }));

  console.log('--- E. 英語の画面 ---');
  const e = await page.evaluate(() => { setLang('en'); const labels = ['g-titlegap', 'g-titlespace', 'g-creditsize'].map(id => document.getElementById(id).closest('.row').querySelector('label').textContent); setLang('ja'); return labels; });
  check(JSON.stringify(e) === JSON.stringify(['Title–author gap', 'Gap to panels', 'Size']), '英語：欄の名前', JSON.stringify(e));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
