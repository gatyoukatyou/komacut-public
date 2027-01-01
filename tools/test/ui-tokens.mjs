/** Phase 1-B トークン整理の回帰試験。
 * A. ソース静的検査：色直値ゼロ・文字6段・角丸3段・余白グリッド・変数未定義なし
 * B. 実画面：ヘッダー1行・横はみ出しなし・主要ボタン操作可・代表計算値
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ui-tokens.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const tpl = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');
const style = tpl.split('<style>')[1].split('</style>')[0];

console.log('--- A. ソース静的検査 ---');
{
  // 色直値は変数宣言ブロック（:root と body[data-theme="dark"]）の中だけに許す
  const rest = style
    .replace(/:root\{[\s\S]*?\n  \}/, '')
    .replace(/body\[data-theme="dark"\]\{[\s\S]*?\n  \}/, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const hex = rest.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  const rgb = (rest.match(/rgba?\([^)]*\)/g) || []).filter(x => !x.includes('var('));
  check(hex.length === 0 && rgb.length === 0, 'style の色直値はトークン宣言のみ', [...hex, ...rgb].slice(0, 5).join(','));
  const sizes = new Set([...style.matchAll(/font-size:\s*([0-9.]+)px/g)].map(m => m[1]));
  const iconOnly = ['18', '22'];
  const badSizes = [...sizes].filter(s => !['10', '11.5', '12', '13', '14', '15', ...iconOnly].includes(s));
  check(badSizes.length === 0, '文字サイズは6段（絵文字18/22除く）', [...sizes].sort((a, b) => a - b).join(','));
  const radii = new Set([...style.matchAll(/border-radius:\s*([^;]+);/g)].map(m => m[1].trim()));
  // Phase 3-B: #mode-seg button は border-radius:0（内側は角なし・外枠7pxで丸める）。0は段に数えない
  check([...radii].every(r => ['0', '4px', '5px', '7px'].includes(r)), '角丸は3段（+セグメント内側0）', [...radii].join(','));
  const vals = new Set();
  for (const m of style.matchAll(/(?:padding|margin|gap)(?:-(?:top|right|bottom|left))?\s*:\s*([^;}]+);/g))
    m[1].trim().split(/\s+/).forEach(v => vals.add(v));
  // Phase 3-B: 6px（#win-menu label gap）・10px（#mode-seg button横）は
  // 30pxヘッダー/26px背骨に収めるための例外。基本は4px刻み（8pxグリッド）を維持
  const okSp = v => v === '0' || v === 'auto' || v === '6px' || v === '10px' || /^-?\d+px$/.test(v) && (+v.slice(0, -2) % 4 === 0);
  const badSp = [...vals].filter(v => !okSp(v));
  check(badSp.length === 0, '余白・gap は8pxグリッド', badSp.slice(0, 8).join(','));
  const defs = new Set([...style.matchAll(/--([a-zA-Z0-9-]+)\s*:/g)].map(m => '--' + m[1]));
  const used = new Set([...tpl.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map(m => m[1]));
  check([...used].every(u => defs.has(u)), '未定義変数なし', [...used].filter(u => !defs.has(u)).join(','));

  // #139 の7：<style> の外（style 属性・JS が付ける色）も見る
  const rawColor = t => /#[0-9a-fA-F]{3,8}\b|rgba?\((?![^)]*var\()/.test(t);
  const attrs = [...tpl.matchAll(/(?<![\w-])style="([^"]*)"/g)].map(m => m[1].replace(/\$\{[^}]*\}/g, ''));
  const badAttr = attrs.filter(rawColor);
  check(badAttr.length === 0, 'style 属性（HTML と JS が組み立てる HTML）に色の直書きが無い', badAttr.slice(0, 3).join(' / '));
  const jsStyle = [...tpl.matchAll(/\.style\.(?:color|background\w*|border\w*Color|outlineColor|boxShadow)\s*=\s*([^;\n]+)|\.style\.cssText\s*=\s*([^;\n]+)|\.style\.setProperty\(([^)]*)\)/g)]
    .map(m => m[1] || m[2] || m[3]).filter(rawColor);
  check(jsStyle.length === 0, 'JS が要素に付ける色も直書きしない（CSS の変数かクラスを使う）', jsStyle.slice(0, 3).join(' / '));
  // キャンバスには CSS の変数が効かない。画面の目印の色は CANVAS_UI にまとめ、直書きは作品の絵を描く関数だけに許す
  const ART = ['drawBg', 'drawPdfNomble', 'framesZipBlob', 'colorKitZip', 'drawFigurePair', 'figureGuideOf'];   // colorKitZip：彩色用のコマの形のマスク（白黒）。drawFigurePair：組の人形の、陰影どうしの薄い境目。figureGuideOf：画像AIに送る下絵の白い地
  const fnAt = pos => { let name = ''; for (const m of tpl.slice(0, pos).matchAll(/^(?:async )?function (\w+)/gm)) name = m[1]; return name; };
  const canvasRaw = [...tpl.matchAll(/(?:fillStyle|strokeStyle|shadowColor)\s*=\s*([^;\n]+)/g)]
    .filter(m => rawColor(m[1])).map(m => ({ fn: fnAt(m.index), v: m[1].trim() }));
  const badCanvas = canvasRaw.filter(x => !ART.includes(x.fn));
  check(badCanvas.length === 0 && canvasRaw.length > 0, 'キャンバスの色の直書きは作品の絵（トーン・ノンブル・枠の型抜き・彩色用のマスク・組の人形の境目・人形の下絵の地）だけ。画面の目印は CANVAS_UI',
    badCanvas.map(x => `${x.fn}: ${x.v}`).slice(0, 5).join(' / '));
}

console.log('--- B. 実画面 ---');
const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  for (const [name, w, h] of [['wide', 1440, 1000], ['narrow', 390, 844]]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h }, locale: 'ja-JP' })).newPage();
    const errs = [];
    collectPageErrors(page, errs);
    await page.goto('file://' + path.join(root, 'studio.html'));
    await page.evaluate(() => window.KOMA_READY);
    await page.waitForTimeout(600);
    const r = await page.evaluate(() => ({
      headerH: Math.round(document.querySelector('header').getBoundingClientRect().height),
      overflowX: document.scrollingElement.scrollWidth - document.documentElement.clientWidth,
      bg: getComputedStyle(document.body).backgroundColor,
    }));
    if (name === 'wide') check(r.headerH >= 42 && r.headerH < 76, '縮小した正式ロゴを含むヘッダー' , `h=${r.headerH}`);
    check(r.overflowX <= 1, `${name} で横はみ出しなし`, `over=${r.overflowX}`);
    const click = await page.evaluate(() => {
      const out = {};
      for (const id of ['hd-export', 'btn-undo', 'btn-icons']) {
        const el = document.getElementById(id);
        if (!el) { out[id] = 'missing'; continue; }
        el.scrollIntoView({ block: 'nearest' });
        const b = el.getBoundingClientRect();
        const t = document.elementFromPoint(b.x + b.width / 2, Math.min(Math.max(b.y + b.height / 2, 0), innerHeight - 1));
        out[id] = (t && (t.id === id || t.closest('#' + id))) ? 'ok' : 'blocked';
      }
      return out;
    });
    check(Object.values(click).every(v => v === 'ok'), `${name} 主要ボタン操作可`, JSON.stringify(click));
    check(errs.length === 0, `${name} 例外なし`, errs.join(';'));
    await page.close();
  }
  // 代表計算値（トークン解決の spot check。値は置換前の直値が正本）
  const p2 = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await p2.goto('file://' + path.join(root, 'studio.html'));
  await p2.evaluate(() => window.KOMA_READY);
  const css = await p2.evaluate(() => {
    const g = (sel, prop) => { const el = document.querySelector(sel); return el ? getComputedStyle(el)[prop] : 'missing'; };
    return {
      bodyBg: g('body', 'backgroundColor'),
      modalBg: g('.modalbox', 'backgroundColor'),
      modalR: g('.modalbox', 'borderRadius'),
      hintFs: g('.hint', 'fontSize'),
      // The first .b2 now belongs to the contextual toolbar and may be selected.
      b2Bg: g('#win-menu-btn', 'backgroundColor'),
      chipC: g('.chip:not(.on)', 'color'),
      h3C: g('h3', 'color'),
      // #158：#mode-seg を廃止し「ネーム」ボタン（#btn-names・.b2）に。閉じているときの枠線は --line（夜）
      namesBorder: g('#btn-names', 'borderColor'),
      toneBorder: g('.tone', 'borderColor'),
      fxsBg: g('.fxs', 'backgroundColor'),
      pgBorder: g('.pg.on', 'borderColor'),
      tplBg: g('.tpl', 'backgroundColor'),
      b1Start: g('.b1', 'backgroundImage'),
      warnC: g('.warn', 'color'),
      swuC: g('.stockwin-use', 'color'),
    };
  });
  const eq = (v, e, name) => check(v === e, `${name}`, `${v}`);
  eq(css.bodyBg, 'rgb(60, 64, 72)', 'body 背景は --canvas（夜）');
  eq(css.modalBg, 'rgb(47, 51, 58)', 'modal 背景は --pal（夜）');
  eq(css.modalR, '7px', 'modal 角丸は7px');
  eq(css.hintFs, '10px', 'hint 文字は10px');
  eq(css.b2Bg, 'rgb(56, 61, 69)', 'ボタン背景は --palh（夜）');
  eq(css.chipC, 'rgb(140, 147, 157)', 'chip 文字は --tx2（夜）');
  eq(css.h3C, 'rgb(183, 189, 198)', 'h3 は --tx3（夜）');
  eq(css.namesBorder, 'rgb(69, 74, 83)', '「ネーム」ボタンの枠は --line（夜）');
  eq(css.toneBorder, 'rgb(69, 74, 83)', 'tone 枠は --line（夜）');
  eq(css.fxsBg, 'rgb(248, 250, 252)', 'fxs 背景は --lite');
  eq(css.pgBorder, 'rgb(236, 72, 153)', 'pg 選択枠は --ac2');
  eq(css.tplBg, 'rgb(47, 51, 58)', 'tpl thumb は --pal（夜）');
  check(/236,\s*72,\s*153/.test(css.b1Start), 'b1 グラデは --ac2 起点', css.b1Start.slice(0, 80));
  eq(css.warnC, 'rgb(252, 211, 77)', 'warn 文字は --warnLt');
  eq(css.swuC, 'rgb(140, 147, 157)', 'stockwin-use は --tx2（夜）');
  await p2.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
