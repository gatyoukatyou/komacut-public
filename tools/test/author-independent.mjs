// #54 第3弾 PR-B: 見出し・作者の完全独立（authorSize の意味再定義と旧データ移行）の回帰試験。
// - 移行式の単体（clamp端点含む）
// - titleSize を変えても作者の大きさが変わらない（画素実測）
// - 旧保存(v2)の読込で見た目が保たれる（画素照合）／新保存(v3)は変換しない
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const core = await import(pathToFileURL(process.env.KOMA_CORE || path.join(root, 'src/core.mjs')).href);
const { migrateAuthorSize, clampAuthorSize, DEFAULT_AUTHOR_SIZE, DEFAULT_TITLE_SIZE } = core;
const out = process.env.KOMA_AUTHOR_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-author-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };

console.log('\n--- 1. 移行式の単体（core） ---');
{
  check(migrateAuthorSize(55, 60) === 33, 'title60×旧55 → 33', String(migrateAuthorSize(55, 60)));
  check(migrateAuthorSize(55, 100) === 55, 'title100×旧55 → 55（一致点）', String(migrateAuthorSize(55, 100)));
  check(migrateAuthorSize(100, 60) === 60, 'title60×旧100 → 60', String(migrateAuthorSize(100, 60)));
  check(migrateAuthorSize('70', 60) === 42, '数値文字列も扱える', String(migrateAuthorSize('70', 60)));
  check(migrateAuthorSize(undefined, 60) === 33, '未指定の旧値は既定55として33', String(migrateAuthorSize(undefined, 60)));
  check(migrateAuthorSize(55, 200) === 55, 'titleSize は clamp してから使う', String(migrateAuthorSize(55, 200)));
  // clamp端点：titleSize=30×旧55=16.5→17→clamp30（旧より大きくなる端点）
  check(migrateAuthorSize(55, 30) === 30, '端点：title30×旧55 は30に丸まる（旧より大きい）', String(migrateAuthorSize(55, 30)));
  check(migrateAuthorSize(30, 30) === 30, '端点：最小側も30', String(migrateAuthorSize(30, 30)));
  check(DEFAULT_AUTHOR_SIZE === 55 && DEFAULT_TITLE_SIZE === 60, '既定値は据え置き（55/60）');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
await page.evaluate(() => window.KOMA_READY);
const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
// 帯の中の文字クラスタの高さ。xfrac 以降の x だけを見ると作者（右寄せ）だけを測れる
const bandRuns = (xfrac = 0) => page.evaluate((xfrac) => {
  const c = offscreen(); renderTo(c.getContext('2d'), false);
  const W = PW(), margin = state.margin, band = titleTop();
  const y0 = Math.floor(margin), y1 = Math.min(c.height, Math.ceil(margin + band));
  const d = c.getContext('2d').getImageData(0, y0, W, y1 - y0).data;
  const x0 = Math.floor(W * xfrac);
  const ink = [];
  for (let ry = 0; ry < y1 - y0; ry++) { let n = 0;
    for (let x = x0; x < W; x++) { const i = (ry * W + x) * 4; if (d[i] < 128 && d[i + 1] < 128 && d[i + 2] < 128) n++; }
    ink.push(n); }
  const runs = []; let s = -1;
  for (let ry = 0; ry < ink.length; ry++) { if (ink[ry] > 0) { if (s < 0) s = ry; } else if (s >= 0) { runs.push([s, ry - 1]); s = -1; } }
  if (s >= 0) runs.push([s, ink.length - 1]);
  return runs.filter(r => r[1] - r[0] >= 2).map(r => r[1] - r[0] + 1);
}, xfrac);
const authorSizeNow = async () => (await call('state', { detail: true })).authorSize;
const setTitleAuthor = (ts, as) => page.evaluate(async ([ts, as]) => {
  await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
  await KomaAPI.call('setPage', { showTitle: true, title: 'あ', author: '作：テスト', titleSize: ts, authorSize: as });
}, [ts, as]);

console.log('\n--- 2. titleSize を変えても作者の大きさが変わらない（画素実測・右寄せ作者だけを測る） ---');
{
  await setTitleAuthor(60, 33);
  const authorH60 = (await bandRuns(0.62)).slice(-1)[0];
  await setTitleAuthor(100, 33);
  const authorH100 = (await bandRuns(0.62)).slice(-1)[0];
  // 参考：見出しの高さは変わる（タイトルは中央なので全体走査の最初のクラスタ）
  await setTitleAuthor(60, 33); const t60 = (await bandRuns(0)).slice(0, 1)[0];
  await setTitleAuthor(100, 33); const t100 = (await bandRuns(0)).slice(0, 1)[0];
  check(authorH60 > 0 && authorH100 > 0, '作者クラスタを検出', `60=${authorH60} 100=${authorH100}`);
  check(authorH60 === authorH100, '作者の高さは titleSize 60↔100 で不変（独立）', `60=${authorH60} 100=${authorH100}`);
  check(t100 > t60, '見出しの高さは titleSize で変わる', `60=${t60} 100=${t100}`);
}

console.log('\n--- 3. 旧保存(v2)の読込で見た目が保たれる／新保存(v3)は変換しない ---');
{
  await setTitleAuthor(60, 33);
  const control33 = (await bandRuns(0.62)).slice(-1)[0];
  await setTitleAuthor(60, 55);
  const control55 = (await bandRuns(0.62)).slice(-1)[0];

  await setTitleAuthor(60, 33);
  const saved = await call('project', { action: 'save' });
  const d = JSON.parse(saved.data);
  d.v = 2; d.pages[0].titleSize = 60; d.pages[0].authorSize = 55;
  d.pages[0].showTitle = true; d.pages[0].title = 'あ'; d.pages[0].author = '作：テスト';
  const loaded = await call('project', { action: 'load', data: JSON.stringify(d) });
  const migratedSize = await authorSizeNow();
  const migratedH = (await bandRuns(0.62)).slice(-1)[0];
  check(loaded.ok && migratedSize === 33, 'v2 の authorSize55 は 33 に移行される', JSON.stringify({ ok: loaded.ok, size: migratedSize }));
  check(migratedH === control33 && control33 < control55, '移行後の作者の高さが見た目維持（33相当）', `migrated=${migratedH} c33=${control33} c55=${control55}`);

  await setTitleAuthor(60, 55);
  const saved3 = await call('project', { action: 'save' });
  const d3 = JSON.parse(saved3.data); d3.v = 3;
  const loaded3 = await call('project', { action: 'load', data: JSON.stringify(d3) });
  const size3 = await authorSizeNow();
  const h3 = (await bandRuns(0.62)).slice(-1)[0];
  check(loaded3.ok && size3 === 55 && h3 === control55, 'v3 の authorSize55 は変換されない', JSON.stringify({ ok: loaded3.ok, size: size3, h: h3 }));
  // Phase 5 で保存形式は v4（ページの要素配列 elements を追加）。v3 以前も読める。今の版は WORK_FORMAT_VERSION（#167 で 5）
  const fmtV = await page.evaluate(() => WORK_FORMAT_VERSION);
  check(JSON.parse(saved3.data).v === fmtV && fmtV >= 4, '保存は今の版（v4 以降）で書き出される', String(JSON.parse(saved3.data).v));
  check(Array.isArray(JSON.parse(saved3.data).pages[0].elements), 'v4 はページの要素配列 elements を持つ',
    JSON.stringify(Object.keys(JSON.parse(saved3.data).pages[0])));
}

console.log('\n--- 4. API: setPage でも titleSize と独立 ---');
{
  await page.evaluate(async () => { await KomaAPI.call('setPage', { titleSize: 100, authorSize: 40 }); });
  const a1 = await authorSizeNow();
  await page.evaluate(async () => { await KomaAPI.call('setPage', { titleSize: 30 }); });
  const a2 = await authorSizeNow();
  check(a1 === 40 && a2 === 40, 'titleSize を変えても authorSize は不変', `100→${a1} 30→${a2}`);
}

console.log('\n--- 5. describe の説明文が新しい意味 ---');
{
  const d = await call('describe');
  const j = JSON.stringify(d);
  check(!/見出し適用後の大きさ/.test(j), 'describe に旧説明「見出し適用後の大きさ」が残っていない');
  const setPage = d.commands.find(c => c.name === 'setPage');
  check(/作者行の高さに対する百分率/.test(JSON.stringify(setPage && setPage.args)), 'describe: 作者行の高さに対する百分率');
}

console.log('\n--- 6. EN 表示（ページパレット） ---');
{
  await page.evaluate(() => { openPalette('pal-pageinfo'); (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})(); });
  await nextFrames(page);
  const en = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('#pal-pageinfo label')].map(x => x.textContent);
    return { author: labels.find(x => /Author size/i.test(x)) || null };
  });
  check(!!en.author, 'EN: Author size ラベルが出る', JSON.stringify(en));
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
}

check(errs.length === 0, 'JS例外0', errs.join(';'));
await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
