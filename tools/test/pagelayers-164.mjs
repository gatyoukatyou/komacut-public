/** 左の「ページのレイヤー」の見た目（#164 の 5）の試験。
 * 指摘：1行に名前とボタン3〜4個を横に並べていて、狭い列では名前が1文字ずつ縦に折れていた。
 * 右の「コマ」のレイヤー一覧と同じ形（アイコンと「名前（種類）」の1行、その下にボタンの行）にした。
 * A. 行の形：アイコン・名前は1行（長いものは「…」、全体は案内）・ボタンは名前の下で、行からはみ出さない（広い画面と 1100px 以下）
 * B. 中身と操作はそのまま：「名前（種類）」の文字・奥へ／手前へで並びが変わる・コマの中へ戻せる
 * C. 英語の画面
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/pagelayers-164.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

async function openPage(width) {
  const ctx = await browser.newContext({ viewport: { width, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  // 1コマ目の画像をページの層へ引き上げ、コマの外へ出せる長い吹き出しを足す（ページのレイヤーに出る要素）
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#7a8a99'; x.fillRect(0, 0, 300, 200);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png'), name: 'オチ' });
    const L = state.panels[0].layers.find(L => L.kind === 'image');
    await KomaAPI.call('pages', { action: 'liftLayer', panelId: st.panels[0].id, layerId: L.id });
    const bl = await KomaAPI.call('balloon', { action: 'add', panelId: st.panels[1].id, type: 'bubble', text: 'タマ鈴木青果店裏段ボールの中で昼寝' });
    await KomaAPI.call('balloon', { action: 'set', balloonId: bl.balloonId, clip: 'free' });
    state.sel = null; syncInspector(); render(); syncPageLayersUI();
    const pal = document.getElementById('pal-pagelayers'); if (pal.classList.contains('folded')) setPaletteFold(pal, false);
  });
  return { ctx, page, errs };
}
const rowsInfo = page => page.evaluate(() => [...document.querySelectorAll('#page-layers-list > div')].map(row => {
  const R = e => e.getBoundingClientRect(), r = R(row), em = row.querySelector('em'), btns = [...row.querySelectorAll('button')];
  return { text: row.textContent, name: em ? em.textContent : null, title: em ? em.title : '', icon: !!row.querySelector('.layic svg'),
    nameH: em ? Math.round(R(em).height) : 0, nowrap: em ? getComputedStyle(em).whiteSpace : '', cut: em ? em.scrollWidth > em.clientWidth + 1 : false,
    below: !!em && btns.every(b => R(b).top >= R(em).bottom - 0.5), inside: btns.every(b => R(b).right <= r.right + 0.5 && R(b).left >= r.left - 0.5),
    btns: btns.map(b => b.textContent), tg: row.dataset.tg, cursor: getComputedStyle(row).cursor };
}));

try {
  for (const width of [1600, 1000]) {   // 左の列の幅：広い画面と、1100px 以下の狭い画面
    console.log(`--- A. 行の形（${width}px） ---`);
    const { ctx, page, errs } = await openPage(width);
    const col = await page.evaluate(() => Math.round(document.getElementById('pal-pagelayers').getBoundingClientRect().width));
    const rows = await rowsInfo(page);
    check(rows.length === 6 && rows.every(r => r.icon && r.name), `${width}px（列 ${col}px）：どの行もアイコンと名前がある`, JSON.stringify(rows.map(r => r.name)));
    check(rows.every(r => r.nameH <= 20 && r.nowrap === 'nowrap'), '名前は1行（1文字ずつ縦に折れない）', JSON.stringify(rows.map(r => r.nameH)));
    const long = rows.find(r => r.name && r.name.startsWith('タマ'));
    check(long && long.cut && long.title === long.name, '長い名前は「…」で縮め、全体は案内で見せる', JSON.stringify(long));
    check(rows.every(r => r.below && r.inside), 'ボタンは名前の下の行に並び、行からはみ出さない', JSON.stringify(rows.map(r => [r.below, r.inside])));
    check(rows.every(r => r.cursor === 'default'), '行そのものは押すものではないので、指のカーソルにしない', JSON.stringify(rows.map(r => r.cursor)));
    check(JSON.stringify(rows.map(r => r.tg)) === JSON.stringify(['text', 'image', 'panel', 'panel', 'panel', 'panel']), '行の種類の色（吹き出し＝橙・画像＝緑・コマ＝青）', JSON.stringify(rows.map(r => r.tg)));
    check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
    await ctx.close();
  }

  console.log('--- B. 中身と操作はそのまま ---');
  const { ctx, page, errs } = await openPage(1600);
  const rows = await rowsInfo(page);
  check(rows.some(r => r.text.startsWith('オチ（コマ）')) && rows.some(r => r.text.startsWith('画像（ページの層）')), '行の文字は「名前（種類）」から始まる（以前と同じ）', JSON.stringify(rows.map(r => r.text)));
  check(JSON.stringify((rows.find(r => r.text.startsWith('画像（ページの層）')) || {}).btns) === JSON.stringify(['奥へ', '手前へ', 'コマの中へ', '消す', '削除']), 'ページの層の画像のボタンは5つ（以前と同じ）');
  const order = () => page.evaluate(() => ensurePageElements(P()).map(e => e.id));
  const o0 = await order();
  await page.locator('#page-layers-list > div').filter({ hasText: 'コマ 3（コマ）' }).getByRole('button', { name: '手前へ' }).click();
  await page.waitForTimeout(150);
  const o1 = await order();
  check(JSON.stringify(o0) !== JSON.stringify(o1) && o1.length === o0.length, '「手前へ」で並びが変わる', JSON.stringify({ o0, o1 }));
  await page.locator('#page-layers-list > div').filter({ hasText: '画像（ページの層）' }).getByRole('button', { name: 'コマの中へ' }).click();
  await page.waitForTimeout(150);
  const back = await page.evaluate(() => ({ page: pageLayers().filter(L => L.kind === 'image').length, panel: state.panels[0].layers.some(L => L.kind === 'image') }));
  check(back.page === 0 && back.panel, '「コマの中へ」でコマへ戻せる', JSON.stringify(back));
  check(errs.length === 0, 'ページの例外・警告なし（B）', errs.join(' / ').slice(0, 300));
  await ctx.close();

  console.log('--- C. 英語の画面 ---');
  const { ctx: c2, page: p2, errs: e2 } = await openPage(1600);
  const en = await p2.evaluate(() => { setLang('en'); syncPageLayersUI(); const r = [...document.querySelectorAll('#page-layers-list > div')].map(d => d.textContent); setLang('ja'); return r; });
  check(en.some(t => t.startsWith('Panel 2 (Panel)')) && en.some(t => t.includes('Backward')), '英語：Panel 2 (Panel)・Backward', JSON.stringify(en.slice(0, 3)));
  check(e2.length === 0, 'ページの例外・警告なし（C）', e2.join(' / ').slice(0, 300));
  await c2.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
