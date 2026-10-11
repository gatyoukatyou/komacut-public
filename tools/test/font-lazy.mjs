/** Webフォント遅延ロード（Issue #86・4b′）。
 * - 起動時・作品を開き直したとき（file:// は作業ファイル、配布サイト版は起動時の復元。#258）・文字なし作品の書き出しでは Google Fonts へ接続しない
 * - 描画されるテキストに書体を割り当てたときだけ、その1書体ぶんの css を読む
 * - 既定の2書体 sans / mincho は Web フォントを読まない（OS 標準で描く）
 * - koma serve（http://）で開いたときも、起動時は0件、1書体で1件、再選択で増えない
 * 外部には接続しない（Web フォントの要求は数えるだけで遮断する）
 * KOMA_ONLINE=1 のときだけ、本物の Google Fonts に書体名を問い合わせる（偽の応答では名前の誤りが見つからない。
 *   飾り明朝が「Zen Kurenaigo」と誤って書かれ、読み込めていなかった。2026-10-02）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/font-lazy.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';
import { HOSTED_URL, routeHosted } from './lib/hosted.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const famOf = u => (decodeURIComponent((u.match(/family=([^&:]+)/) || [])[1] || '')).replace(/\+/g, ' ');
const isCss = u => /fonts\.googleapis\.com\/css2/.test(u);
const isFont = u => /fonts\.(googleapis|gstatic)\.com/.test(u);

// 実装の FONT_CSS とは独立に、期待する書体（#82 の URL と同じ組合せ）を書く
const WEBFONT = {
  maru: 'Zen Maru Gothic', pop: 'RocknRoll One', heavy: 'Dela Gothic One', hand: 'Yomogi',
  serifD: 'Zen Kurenaido', gothicB: 'M PLUS 1p', mono: 'M PLUS 1 Code',
  popB: 'Reggae One', brush: 'Yuji Syuku', slim: 'Zen Kaku Gothic New'
};
const OSFONT = ['sans', 'mincho'];   // 4b′: Web フォントを読まない

// 静的参照が残っていないこと
{
  const html = fs.readFileSync(STUDIO, 'utf8');
  const head = html.slice(0, html.indexOf('<style>'));
  check(!/fonts\.googleapis\.com|fonts\.gstatic\.com|preconnect/.test(head),
    'head に Google Fonts の静的参照が無い', `head=${head.length}chars`);
}

// 書体名が Google Fonts に実在するか（KOMA_ONLINE=1 のときだけ。ふだんの試験は外へ出ない）
if (process.env.KOMA_ONLINE) {
  const qs = [...new Set(fs.readFileSync(STUDIO, 'utf8').match(/family=[^'&"]+/g) || [])];
  check(qs.length === Object.keys(WEBFONT).length, 'Web フォントの書体は10種', String(qs.length));
  for (const q of qs) {
    const st = await fetch(`https://fonts.googleapis.com/css2?${q}&display=swap`).then(r => r.status, e => String(e));
    check(st === 200, `Google Fonts がこの書体を返す: ${q}`, String(st));
  }
} else console.log('（KOMA_ONLINE=1 を付けると、書体名を本物の Google Fonts に問い合わせる）');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
let srv = null;
try {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const newPage = async (url, opts = {}) => {
    const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'ja-JP' })).newPage();
    const reqs = [], errs = [];
    page.on('request', r => { const u = r.url(); if (isFont(u)) reqs.push(u); });
    collectPageErrors(page, errs);
    if (opts.offline) await page.context().setOffline(true);
    // 既定は http(s) をすべて遮断。koma serve で開くときは、手元のサーバー以外を遮断する
    if (opts.localOnly) await page.route(u => /^https?:$/.test(u.protocol) && !['127.0.0.1', 'localhost'].includes(u.hostname), r => r.abort());
    else if (opts.hosted) await routeHosted(page, STUDIO);   // 配布サイト版として返す（ほかは遮断）
    else await page.route(/^https?:/, r => r.abort());
    await page.goto(url);
    await page.evaluate(() => window.KOMA_READY);
    return { page, reqs, errs, take: () => { const a = reqs.slice(); reqs.length = 0; return a; } };
  };

  console.log('--- A. 起動直後（file://） ---');
  const a = await newPage(pathToFileURL(STUDIO).href);
  await wait(1500);
  check(a.reqs.length === 0, '起動直後は外部要求が0件', a.reqs.slice(0, 2).join(','));

  console.log('--- B. 開き直す経路（作業ファイルを開く・配布サイト版の起動時の復元） ---');
  // file:// は作品をブラウザに保存しない（#258）。読み込み直したあと、作業ファイル（project save の中身）を開く
  const saved = await a.page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4wedge', keepContent: false });   // 文字なし
    return (await KomaAPI.call('project', { action: 'save' })).data;
  });
  a.take();
  await a.page.reload();
  await a.page.evaluate(() => window.KOMA_READY);
  await a.page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), saved);
  await wait(3000);   // 遅延ロードの誤発火があれば出る猶予
  check(a.reqs.length === 0, '作品を開き直しても外部要求は0件（既定2書体を読まない）',
    a.take().map(famOf).join(',') || '0');
  check((await a.page.evaluate(() => state.tpl)) === 'v4wedge', '前提：開き直せている');
  // 配布サイト版（https）は、起動したときに前の作品を戻す
  {
    const h = await newPage(HOSTED_URL, { hosted: true });
    await h.page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4wedge', keepContent: false });
      await KomaAPI.call('project', { action: 'saveBrowser' });
    });
    h.take();
    await h.page.reload();
    await h.page.evaluate(() => window.KOMA_READY);
    await wait(3000);
    check(h.reqs.length === 0, '配布サイト版：起動して前の作品を戻しても外部要求は0件', h.take().map(famOf).join(',') || '0');
    check((await h.page.evaluate(() => state.tpl)) === 'v4wedge', '前提：配布サイト版で復元されている');
    check(h.errs.length === 0, '配布サイト版で画面の例外なし', h.errs.join(';'));
    await h.page.context().close();
  }

  console.log('--- C. テキストが無い作品で書き出しまで ---');
  await a.page.evaluate(async () => { await KomaAPI.call('export', { what: 'png', inline: true }); });
  await wait(1000);
  check(a.reqs.length === 0, '文字が無ければ書き出しても0件', a.take().map(famOf).join(',') || '0');

  console.log('--- D. 描画されるテキストの書体だけを、1書体ずつ読む ---');
  // 見出しを出した状態で、書体を順に選ぶ。sans/mincho は読まない
  await a.page.evaluate(() => KomaAPI.call('setPage', { title: 'あ', showTitle: true, titleFont: 'sans' }));
  await wait(1200);
  check(a.reqs.length === 0, 'sans（既定のゴシック）では読まない', a.take().map(famOf).join(',') || '0');
  await a.page.evaluate(() => KomaAPI.call('setPage', { titleFont: 'mincho' }));
  await wait(1200);
  check(a.reqs.length === 0, 'mincho（既定の明朝）では読まない', a.take().map(famOf).join(',') || '0');

  for (const [id, fam] of Object.entries(WEBFONT)) {
    await a.page.evaluate(f => KomaAPI.call('setPage', { titleFont: f }), id);
    await a.page.waitForFunction(f => [...document.querySelectorAll('link[rel="stylesheet"]')]
      .some(l => l.href.includes(f.replace(/ /g, '+'))), fam, { timeout: 15000 }).catch(() => {});
    await wait(1200);
    const got = a.take().filter(isCss).map(famOf);
    check(got.length === 1 && got[0] === fam, `${id} → ${fam} の1書体だけ`, got.join(',') || 'なし');
  }
  a.take();

  console.log('--- E. 同じ書体を2回使っても増えない ---');
  await a.page.evaluate(() => KomaAPI.call('setPage', { titleFont: 'heavy' }));
  await wait(900);
  await a.page.evaluate(() => KomaAPI.call('setPage', { titleFont: 'heavy' }));
  await wait(900);
  check(a.take().filter(isCss).length === 0, '同じ書体の再選択では要求が増えない');
  check(await a.page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
    .filter(l => /fonts\.googleapis\.com/.test(l.href)).length) === Object.keys(WEBFONT).length,
    'link は使った書体の数だけ');

  console.log('--- F. 文字を消すと読まない（判定は描画される文字に依存） ---');
  await a.page.evaluate(() => KomaAPI.call('setPage', { title: '', showTitle: false, titleFont: 'brush' }));
  await wait(800);
  check(a.take().length === 0, '見出しを消しただけでは新しい要求は出ない');

  console.log('--- G. http:// で開いた起動時 ---');
  srv = createServer({});
  const addr = await srv.listen(0);
  const b = await newPage(`http://127.0.0.1:${addr.port}/`, { localOnly: true });
  await wait(2500);
  check(b.reqs.length === 0, 'http でも起動時は0件', b.reqs.slice(0, 2).join(','));
  await b.page.evaluate(() => KomaAPI.call('setPage', { title: 'あ', showTitle: true, titleFont: 'sans' }));
  await wait(1200);
  check(b.take().length === 0, 'http: sans（既定のゴシック）では読まない');
  await b.page.evaluate(() => KomaAPI.call('setPage', { titleFont: 'brush' }));
  await b.page.waitForFunction(f => [...document.querySelectorAll('link[rel="stylesheet"]')]
    .some(l => l.href.includes(f.replace(/ /g, '+'))), WEBFONT.brush, { timeout: 15000 }).catch(() => {});
  await wait(1200);
  const gotB = b.take().filter(isCss).map(famOf);
  check(gotB.length === 1 && gotB[0] === WEBFONT.brush, `http: brush → ${WEBFONT.brush} の1書体だけ`, gotB.join(',') || 'なし');
  await b.page.evaluate(() => KomaAPI.call('setPage', { titleFont: 'brush' }));
  await wait(900);
  check(b.take().filter(isCss).length === 0, 'http: 同じ書体の再選択では要求が増えない');
  check(b.errs.length === 0, 'http で画面の例外なし', b.errs.join(';'));

  check(a.errs.length === 0, 'file:// で画面の例外なし', a.errs.join(';'));
} finally {
  if (srv) await srv.close().catch(() => {});
  await browser.close();
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
