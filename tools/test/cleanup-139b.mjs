/** 掃除（#139 の 6 の後半）の回帰試験。見た目は変えずに、CSS とインライン style を整理した。
 * A. HTML の style 属性は、JS が出し入れする初期状態（display:none）と、JS が寸法を決める手描きキャンバスだけ。
 *    JS が組み立てる HTML も、色を動的に決める色見本と、訳文の中の色付き記号だけ
 * B. 旧部品の名残（.langsw・レールのラベル <em>・存在しない data-rail="ai"・中にボタンの無い .themesw button・
 *    常に隠れていたメニューバーの案内文）を戻さない
 * C. CSS の継ぎ足しを戻さない：同じ場面で同じセレクタの規則を2回書かない。打ち消されていた規則を戻さない。
 *    style 属性の代わりのクラスは、同じ強さの規則に負けないよう最後に置く
 * D. 実画面：クラスに移したあとも以前と同じに見える
 *    （JS が className を書き換える要素でもクラスが残る・より強いセレクタに負けない）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/cleanup-139b.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const tpl = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');
const css = tpl.slice(tpl.indexOf('<style>') + 7, tpl.indexOf('</style>'));
const bodyStart = tpl.indexOf('</style>');
const scriptStart = tpl.indexOf('<script>', tpl.indexOf('<header>'));
const html = tpl.slice(bodyStart, scriptStart);   // 本文の HTML（本体のスクリプトより前）
const js = tpl.slice(scriptStart);

// CSS を規則に分ける（@media・@container の中は場面として覚える）
function cssRules(src) {
  const out = [];
  const walk = (lo, hi, ctx) => {
    let pos = lo;
    while (pos < hi) {
      const m = /^(?:\s|\/\*[\s\S]*?\*\/)*/.exec(src.slice(pos, hi)); pos += m[0].length;
      if (pos >= hi) break;
      const ob = src.indexOf('{', pos); if (ob < 0 || ob >= hi) break;
      const sel = src.slice(pos, ob).replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/\s+/g, ' ');
      let d = 1, j = ob + 1;
      while (d && j < hi) { if (src[j] === '{') d++; else if (src[j] === '}') d--; j++; }
      if (sel.startsWith('@media') || sel.startsWith('@container')) walk(ob + 1, j - 1, ctx.concat(sel));
      else if (!sel.startsWith('@')) out.push({ ctx: ctx.join(' | '), sel, body: src.slice(ob + 1, j - 1), at: pos });
      pos = j;
    }
  };
  walk(0, src.length, []);
  return out;
}
const rules = cssRules(css);

console.log('--- A. インライン style ---');
{
  const attrs = [...html.matchAll(/<(\w+)([^>]*?)\sstyle="([^"]*)"/g)].map(m => ({ tag: m[1], attrs: m[2] + m[0], style: m[3].replace(/\s+/g, ' ').trim() }));
  const bad = attrs.filter(a => a.style !== 'display:none' && !(/id="paint-canvas"/.test(a.attrs) && a.style === 'width:100%;height:auto'));
  check(bad.length === 0, 'HTML の style 属性は display:none（JS が出し入れする初期状態）と手描きキャンバスの寸法だけ', bad.map(a => a.style).slice(0, 5).join(' / '));
  check(attrs.length <= 16, 'HTML の style 属性は 16 か所以下（以前は 215 か所）', String(attrs.length));
  const jsStyles = [...js.matchAll(/(?<![\w-])style="([^"]*)"/g)].map(m => m[1]);
  const jsBad = jsStyles.filter(s => !/^background:\$\{c\};border-color:/.test(s) && !/^color:var\(--(ac2Md|ac)\)$/.test(s));
  check(jsBad.length === 0, 'JS が組み立てる HTML の style 属性は、色見本（色を動的に決める）と訳文の色付き記号だけ', jsBad.slice(0, 5).join(' / '));
}

console.log('--- B. 旧部品の名残 ---');
{
  check(!/\.langsw|class="langsw/.test(tpl), '.langsw（旧言語切替）が無い');
  check(!/\.railbtn em/.test(css) && ![...html.matchAll(/<button[^>]*class="railbtn"[^>]*>[\s\S]*?<\/button>/g)].some(m => /<em>/.test(m[0])), 'レールのボタンに隠れたままのラベル <em> が無い');
  check(!/data-rail="ai"/.test(tpl), '存在しない data-rail="ai" の規則が無い');
  check(!/\.themesw button/.test(css) && /class="b2 themesw"/.test(html), 'テーマ切替はボタンそのもの（中のボタン向けの規則が無い）');
  check(!/header \.hint/.test(css) && !/テンプレを選ぶ → コマをクリック/.test(tpl), '常に隠れていたメニューバーの案内文と、その規則・訳が無い');
  check(!/#entry は廃止|#entry 廃止/.test(tpl), '廃止した #entry の経緯だけの注釈が無い');
}

console.log('--- C. CSS の継ぎ足し ---');
{
  const seen = new Map(), dup = [];
  for (const r of rules) {
    if (r.sel.includes(',')) continue;
    const k = r.ctx + ' || ' + r.sel;
    if (seen.has(k)) dup.push(r.sel + (r.ctx ? ` (${r.ctx})` : '')); else seen.set(k, r);
  }
  check(dup.length === 0, '同じ場面で、同じセレクタの規則を2回書かない（後ろの上書きは元の規則へまとめる）', dup.join(' / '));
  const header = rules.filter(r => r.sel === 'header');
  check(header.length === 2 && header[0].ctx === '' && /max-width:1750px/.test(header[1].ctx), 'メニューバー（header）の規則は、元の1つと 1750px 以下の1つだけ', header.map(r => r.ctx || '-').join(' / '));
  check(!/height:30px/.test(header[0].body) && /min-height:42px/.test(header[0].body) && /position:relative/.test(header[0].body), 'メニューバーの高さ・位置は元の規則に書く（打ち消されていた高さ30px を戻さない）');
  check(!rules.some(r => /min-width:900px/.test(r.ctx) && /paint-full/.test(r.sel)), '手描きの全画面に、grid に打ち消されていた幅900px 以上の flex の規則が無い');
  const utils = ['.note', '.note.loose', '.subhead', '.field-label', '.warn-text', '.ok-text', '.vicard', '.accard', '.okbox', '.row .inline-check',
    '.vstack', '.hstack', '.flexwrap', '.grow', '.no-grow', '.wide', '.span-all', '.nowrap', '.mt4', '.mt8', '.mt12', '.mb4', '.mb8', '.mb12'];
  const idx = utils.map(u => rules.findIndex(r => r.sel === u));
  check(idx.every(i => i >= 0) && utils.every(u => rules.filter(r => r.sel === u).length === 1), 'style 属性の代わりのクラスは、それぞれ1回だけ定義する', utils.filter((u, i) => idx[i] < 0).join(','));
  const firstUtil = Math.min(...idx);
  check(firstUtil >= 0 && rules.slice(firstUtil).every(r => utils.includes(r.sel) || /^#/.test(r.sel)) && rules[rules.length - 1].sel === '.mb12',
    'style 属性の代わりのクラスは、同じ強さの規則に負けないよう最後に置く');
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

  console.log('--- D. 実画面 ---');
  const d = await page.evaluate(async () => {
    const cs = (el, ...ps) => { const s = getComputedStyle(el); return ps.map(p => s.getPropertyValue(p)).join(' '); };
    const probe = v => { const e = document.createElement('span'); e.style.color = v; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
    const out = {};
    const ss = document.getElementById('save-status');
    setSaveStatus(); out.saveDefault = cs(ss, 'font-size', 'line-height', 'margin-top');
    setSaveStatus('テスト', 'warn'); out.saveWarn = cs(ss, 'font-size', 'line-height', 'margin-top'); out.saveWarnCls = ss.classList.contains('warn');
    const note = document.getElementById('g-styleref-note');
    const ref0 = state.styleRef; state.styleRef = 'missing-asset'; syncStyleRef(); out.refWarn = cs(note, 'font-size', 'line-height', 'margin-top'); out.refWarnCls = note.classList.contains('warn');
    state.styleRef = ref0; syncStyleRef();
    out.win = ['win-save', 'win-load', 'win-del', 'win-reset'].map(id => cs(document.getElementById(id), 'flex-grow'));
    const box = document.getElementById('ai-box');
    out.aiBox = { inSlot: !!box.closest('#ai-theme-slot'), bg: cs(box, 'background-color'), border: cs(box, 'border-top-color'), pad: cs(box, 'padding-top') };
    out.check = { got: cs(document.querySelector('#ex-nomble-row .inline-check'), 'color'), want: probe('var(--tx)'), flex: cs(document.querySelector('#ex-nomble-row .inline-check'), 'flex-grow', 'flex-basis') };
    out.hint = cs(document.getElementById('paint-entry-hint'), 'font-size', 'line-height', 'margin-bottom');
    out.loose = cs(document.getElementById('batch-list'), 'font-size', 'line-height', 'margin-bottom');
    // 手描き：寸法は JS が決める。全画面を出入りしても元の幅に戻り、枠線とカーソルは CSS のまま
    openPaint(); setPaintFull(true); const c = document.getElementById('paint-canvas'); out.fullW = c.style.width;
    setPaintFull(false); out.exitW = c.style.width + ' ' + c.style.height; out.canvas = cs(c, 'border-top-width', 'border-top-style', 'cursor', 'display', 'touch-action');
    closePaint();
    return out;
  });
  check(d.saveDefault === '10px 16px 4px' && d.saveWarn === '10px 16px 4px' && d.saveWarnCls, '保存の状態を書き換えても、文字の大きさ・行の高さ・余白は同じ（className を書き換えてもクラスを保つ）', JSON.stringify([d.saveDefault, d.saveWarn]));
  check(d.refWarn === '10px 16px 4px' && d.refWarnCls, '見本の注意に切り替えても、文字の大きさ・余白は同じ', d.refWarn);
  check(JSON.stringify(d.win) === JSON.stringify(['0', '0', '0', '1']), '配置の保存・呼び出し・削除のボタンは伸びない（ほかのボタンは伸びる）', JSON.stringify(d.win));
  check(d.aiBox.inSlot && /, 0\.07\)$/.test(d.aiBox.bg) && /, 0\.45\)$/.test(d.aiBox.border) && d.aiBox.pad === '8px', 'テーマの入力欄は紫の枠（より強いセレクタで灰色に戻らない）', JSON.stringify(d.aiBox));
  check(d.check.got === d.check.want && d.check.flex === '0 auto', 'ノンブルの「番号を付ける」は本文の色で、伸びない（.row label に負けない）', JSON.stringify(d.check));
  check(d.hint === '10px 16px 8px' && d.loose === '10px 17px 8px', '説明文のクラス（note・loose）は以前の style 属性と同じ大きさ', JSON.stringify([d.hint, d.loose]));
  check(/px$/.test(d.fullW) && d.exitW === '100% auto' && d.canvas === '1px solid crosshair block none', '手描きキャンバス：全画面を出ると幅 100% に戻り、枠線・カーソルは CSS のまま', JSON.stringify(d));
  check(errs.length === 0, 'ページのエラーなし', errs.join(' / '));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
