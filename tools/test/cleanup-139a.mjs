/** 掃除（#139 の 6 の前半）の回帰試験。
 * A. index.html を消した（決定①）。現役の文書からリンクしていない
 * B. 画面の組み立て：仮置きの入れ物（tabpane）が無く、パレットはドックの直下。起動時の移し替えもしない
 * C. 閉じタグの誤りで「コマの調整」の中身の外に出ていた描き文字・文字の欄が、中身に入った：
 *    パレットを畳むと一緒に隠れる。「文字を足す」の節は自分のカードだけを含む
 * D. 文書名は作品の題（1ページ目の見出し）。無ければ「無題」（英語では Untitled）
 * E. 画面に出る古い文言：設計書の節番号・存在しない「素材」タブ・古いボタン名を出さない
 * F. core：人形の SVG は同じ入力なら同じ出力。SVG の書き出しは core の svgFromShapes と同じ形
 * G. 同じ処理の複写を戻さない（ソースを見る）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/cleanup-139a.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import * as core from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const tpl = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');
const coreSrc = fs.readFileSync(path.join(root, 'src/core.mjs'), 'utf8');
const count = (src, re) => (src.match(re) || []).length;

console.log('--- A. index.html ---');
{
  check(!fs.existsSync(path.join(root, 'index.html')), 'index.html は無い');
  // 公開リポジトリには templates/ などが無いので、ある文書だけを見る
  const docs = ['AGENTS.md', 'templates/README.md', ...fs.readdirSync(path.join(root, 'docs')).filter(f => f.endsWith('.md')).map(f => 'docs/' + f)].filter(f => fs.existsSync(path.join(root, f)));
  const linking = docs.filter(f => /\]\((\.\.\/)?index\.html\)/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  check(linking.length === 0, '文書から index.html へリンクしていない', linking.join(','));
}

console.log('--- F. core ---');
{
  const F = core.normalizeFigure({ preset:'slash', marks:['blush'], props:['sword', 'book'] }).layer, box = { x:0, y:0, w:300, h:400 };
  check(JSON.stringify(core.figureExtras(F, box)) === JSON.stringify(core.figureExtras(F, box)) && !/Math\.random\(/.test(coreSrc), '人形の持ち物・漫符の部品は同じ入力なら同じ出力（乱数を使わない）');
  check(typeof core.hasAlpha === 'undefined' && typeof core.assetPromptParts === 'undefined', '使われていない export（hasAlpha・assetPromptParts）は消した');
  check(core.svgFromShapes([[[0, 0], [10, 0], [10, 10]]], 20, 20, 'a -- b').includes('<!-- a - - b'), 'SVG の説明に -- があってもコメントを閉じない');
  const L = { scale: 150, sx: 3, sy: -2, rot: 10 };
  const r = core.layerDrawRect(10, 20, 300, 200, L, 600, 300), s = core.layerScale(300, 200, L, 600, 300);
  check(r.w === 600 * s && r.h === 300 * s && r.cx === 10 + 150 + 3 && r.cy === 20 + 100 - 2, '画像層の倍率と矩形は同じ式（layerScale）');
}

console.log('--- G. 複写を戻さない ---');
{
  check(!/moveSectionsIntoPalettes|class="tabpane/.test(tpl), '仮置きの入れ物と、起動時の移し替えが無い');
  check(count(tpl, /^function closeExportModal/gm) === 1, 'closeExportModal の定義は1つ');
  check(count(tpl, /bindCanvasStrokes\(/g) === 4, '紙面に重ねた面のポインタ処理は bindCanvasStrokes（定義1＋呼び出し3）', String(count(tpl, /bindCanvasStrokes\(/g)));
  check(count(tpl, /\$\('paint-in-(undo|cancel|ok)'\)\)? *\.onclick *=/g) === 3, '手描きの帯のボタンは1回ずつだけ結び付ける');
  check(!/Math\.max\(b\.w\/iw|Math\.max\(b\.w\/ERASE_UI/.test(tpl) && count(coreSrc, /Math\.max\(bw\/iw, bh\/ih\)/g) === 1, '画像層の倍率の式は core の layerScale だけ');
  check(count(coreSrc, /redraw it applying ONLY/g) === 1 && count(coreSrc, /CHARREF_KEEP/g) === 5, '描き直しの英文は1か所（3つの組み立てと人形の下絵は REDRAW_KEEP・CHARREF_KEEP を使う）', String(count(coreSrc, /CHARREF_KEEP/g)));
  check(count(coreSrc, /requestId は1〜\$\{PAINT_REQUEST_ID_MAX\}文字/g) === 1 && count(coreSrc, /points に不正な座標があります/g) === 1, '手描きと消しゴムの共通の検査は1か所');
  check(count(tpl, /同じrequestIdで内容が異なります/g) === 1, '再送の扱いは1か所（replayRecord）');
  check(count(tpl, /if \(bl\.fxStyle && FXSTYLES\[bl\.fxStyle\]\) o\.fx = bl\.fxStyle;/g) === 1, 'applySpec の吹き出しの属性の取り込みは1か所');
  check(!/#entry\{|const oldEntry/.test(tpl), '旧 #entry の名残が無い');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));

  console.log('--- B. 画面の組み立て ---');
  const b = await page.evaluate(() => ({
    tabpanes: document.querySelectorAll('.tabpane').length,
    notInDock: [...document.querySelectorAll('.palette')].filter(p => !['dock-left', 'dock-right'].includes(p.parentElement.id)).map(p => p.id),
    mainKids: [...document.querySelector('main').children].map(c => c.id || c.className),
    exportHas: !!document.querySelector('#export-modal-body h3') && [...document.querySelectorAll('#export-modal-body h3')].some(h => h.textContent.includes('書き出し')),
    pageinfo: [...document.querySelectorAll('#pal-pageinfo-body h3')].map(h => h.textContent.trim().replace(/\?$/, '')),   // 見出しの後ろの「?」（説明のボタン）は外す
  }));
  check(b.tabpanes === 0, '仮置きの入れ物は無い');
  check(b.notInDock.length === 0, 'パレットはどれもドックの直下', b.notInDock.join(','));
  check(!b.mainKids.includes('tabpane') && b.mainKids.includes('dock-right'), 'main の直下にパレットや入れ物がこぼれていない', JSON.stringify(b.mainKids));
  check(b.exportHas && JSON.stringify(b.pageinfo) === JSON.stringify(['このページの見出し', 'このページの地', 'クレジット（作品ぜんぶ）', 'ページ設定']),
    '書き出しはモーダル、見出し・ページの地・クレジット・ページ設定はページの情報に入っている', JSON.stringify(b.pageinfo));

  console.log('--- C. 画像・文字のパレットの中身 ---');
  const c = await page.evaluate(async () => {
    const st = await KomaAPI.call('state', {});
    const r = await KomaAPI.call('balloon', { action: 'add', panelId: st.panels[0].id, type: 'bubble', text: 'A' });
    state.sel = { kind: 'obj', i: state.objects.findIndex(o => o.id === r.balloonId) }; syncInspector(); render();
    const vis = id => { const e = document.getElementById(id); const q = e.getBoundingClientRect(); return getComputedStyle(e).display !== 'none' && q.width > 0 && q.height > 0; };
    // #158 の 2 で「コマの調整」を分けた：コマの画像は「画像」（pal-adjust）、描き文字・文字は「文字」（pal-text）
    const home = { 'ins-panel': 'pal-adjust', 'ins-fx': 'pal-text', 'ins-obj': 'pal-text' };
    const inBody = Object.entries(home).map(([id, pal]) => document.getElementById(id).parentElement.classList.contains('pal-body') && document.getElementById(id).closest('.palette').id === pal);
    const before = vis('ins-obj');
    document.querySelector('#pal-text .pal-fold').click();
    await new Promise(res => setTimeout(res, 100));
    const afterFold = vis('ins-obj');
    document.querySelector('#pal-text .pal-fold').click();
    const addSec = [...document.querySelectorAll('h3.sec')].find(h => h.dataset.sec === '4. 文字を足す');
    const secBody = addSec && addSec.nextElementSibling;
    return { inBody, before, afterFold, secHasObj: !!(secBody && secBody.querySelector('#ins-obj, #ins-fx')), secCards: secBody ? secBody.children.length : -1 };
  });
  check(c.inBody.every(Boolean), 'コマの画像の欄は「画像」、描き文字・文字の欄は「文字」のパレットの中身（pal-body）の中', JSON.stringify(c.inBody));
  check(c.before && !c.afterFold, '文字のパレットを畳むと、文字の欄も隠れる（以前は残った）', JSON.stringify(c));
  check(!c.secHasObj && c.secCards === 1, '「文字を足す」の節は自分のカードだけ（文字の欄を巻き込まない）', JSON.stringify(c));

  console.log('--- D. 文書名 ---');
  const d = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('setPage', { title: '' }); render(); out.empty = document.getElementById('doc-info').textContent;
    await KomaAPI.call('setPage', { title: '海辺の話' }); render(); out.titled = document.getElementById('doc-info').textContent;
    await KomaAPI.call('pages', { action: 'add' }); render(); out.page2 = document.getElementById('doc-info').textContent;
    await KomaAPI.call('pages', { action: 'goto', index: 1 }); await KomaAPI.call('setPage', { title: '' });
    setLang('en'); render(); out.en = document.getElementById('doc-info').textContent; setLang('ja');
    return out;
  });
  // #158 で文書情報は題だけにした（今のページは現在地、ページ数と表示倍率は状態バー）
  check(d.empty === '無題', '題が無ければ「無題」（以前はいつも Komacut）', d.empty);
  check(d.titled === '海辺の話' && d.page2 === '海辺の話', '1ページ目の見出しを作品の題として出す（2ページ目を開いても同じ）', JSON.stringify(d));
  check(d.en === 'Untitled', '英語の画面では Untitled', d.en);

  console.log('--- E. 画面に出る古い文言 ---');
  const e = await page.evaluate(() => {
    const txt = document.body.innerText + ' ' + [...document.querySelectorAll('[title],[placeholder]')].map(x => x.title + x.placeholder).join(' ');
    const out = { sec: /§\d/.test(txt) };
    renderPicker && (state.assets = [], renderPicker());
    out.picker = document.getElementById('picker-info').textContent;
    const langs = {};
    for (const l of ['ja', 'en', 'ko', 'fr']) {
      setLang(l);
      const btn = t('このコマの絵を作る');
      const m = t('✅ 構成を入れました。{short}各コマのプロンプトをコピーして絵を用意するか、画像AIを設定して「このコマの絵を作る」を押してください。');
      langs[l] = { btn, ok: m.includes(btn) };
    }
    setLang('ja');
    return { ...out, langs };
  });
  check(!e.sec, '設計書の節番号（§4-5 など）を画面に出さない');
  check(!/「素材」タブ/.test(e.picker) && /素材だけ作る/.test(e.picker), '存在しない「素材」タブを案内しない', e.picker);
  check(Object.values(e.langs).every(x => x.ok), '構成の結果の案内は、今のボタンの名前（各言語の訳）で案内する', JSON.stringify(e.langs));

  console.log('--- F. SVG の書き出し ---');
  const svg = await page.evaluate(async () => {
    const r = await KomaAPI.call('export', { what: 'svg', inline: true });
    return new TextDecoder().decode(Uint8Array.from(atob(r.dataUrl.split(',')[1]), ch => ch.charCodeAt(0)));
  });
  check(svg.startsWith('<?xml') && /<polygon id="koma-1"/.test(svg) && /ページ目/.test(svg), 'SVG は core の svgFromShapes と同じ形（CLI の spec --svg と揃う）', svg.slice(0, 60));
  check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
  await ctx.close();
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
