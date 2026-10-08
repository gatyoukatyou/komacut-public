/** 画面の正式なアイコン（#137）の試験。自作の SVG（UI_ICONS）に差し替えた。
 * A. ソース：レールのボタン・上部のボタンに絵文字や記号を書かない。すべてのパレットにアイコンがある。
 *    アイコンに色を直書きしない（文字色で描く）。記号付きのボタン名の訳は、記号の無い訳にそろえた
 * B. 実画面：レール・夜昼・ヘルプ・文字付きのボタン・再生／停止がアイコンで出る（畳んだパレットの背骨は #158 で無くした）。
 *    隠れているボタンは隠れたまま。名前（aria-label）がある
 * C. 大きさと線：レール 24px（指 28px）・上部 18px（1750px 以下は 16px。#158 で境目を動かした）・線の太さ 2。
 *    色は文字色に従う（選んだレールのボタンは強調色）
 * D. レイヤー一覧の人形も、同じピクトグラム
 * E. 英語の画面：上部のボタンの文字が訳される
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/icons-137.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const tpl = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');
const html = tpl.slice(tpl.indexOf('</style>'), tpl.indexOf('<script>', tpl.indexOf('<header>')));

console.log('--- A. ソース ---');
{
  const rails = [...html.matchAll(/<button[^>]*class="railbtn"[^>]*>([\s\S]*?)<\/button>/g)].map(m => m[1]);
  // レールは左4・右5（#158 で右のレールの AI モード用の5つをなくした）
  check(rails.length >= 9 && rails.every(r => /^<span data-ico="pal-[\w-]+"><\/span>$/.test(r.trim())), 'レールのボタンはアイコンだけ（絵文字を書かない）', `${rails.length} 個`);
  const hdr = html.slice(html.indexOf('<header>'), html.indexOf('</header>'));
  const glyphs = hdr.match(/[↶↷⇄⇱⚙💾⬇⏸▶☾☀◎？]/gu) || [];
  check(glyphs.length === 0, '上部のボタンに記号を書かない（アイコンにした）', glyphs.join(''));
  const pals = [...html.matchAll(/<section class="palette" id="(pal-[\w-]+)"/g)].map(m => m[1]);
  const icons = tpl.slice(tpl.indexOf('const UI_ICONS'), tpl.indexOf('})();', tpl.indexOf('const UI_ICONS')));
  const missing = pals.filter(id => !new RegExp(`'${id}':`).test(icons));
  check(pals.length >= 14 && missing.length === 0, 'すべてのパレットにアイコンがある（レール）', missing.join(','));
  check(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|\bfill="|\bstroke="/.test(icons), 'アイコンに色を直書きしない（線・塗りは CSS で文字色）');
  const oldKeys = ['↶ 元に戻す', '↷ 進める', '⇄ 左右', '⇱ 小さく', '⚙ AI設定', '💾 保存', '⬇ 書き出し', '⏸ 停止'].filter(k => tpl.includes(`'${k}':`) || tpl.includes(`"${k}":`));
  check(oldKeys.length === 0, '記号付きのボタン名の訳は残さない（記号の無い訳にそろえた）', oldKeys.join(','));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
async function open(opts = {}) {
  // 通常の幅は 1920px（1750px 以下はメニューバーを詰めて上部のアイコンが 16px になる。#158）
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1000 }, locale: 'ja-JP', ...opts });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  if (opts.hasTouch) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }); }
  return { ctx, page, errs };
}
// 同じ形か（ブラウザが整えた形どうしで比べる）
const sameSvg = () => (el, name) => { const e = document.createElement('span'); e.innerHTML = UI_ICONS[name]; return !!el && el.innerHTML === e.innerHTML; };

try {
  const { ctx, page, errs } = await open();

  console.log('--- B. 実画面 ---');
  const b = await page.evaluate(async () => {
    const same = (el, name) => { const e = document.createElement('span'); e.innerHTML = UI_ICONS[name]; return !!el && el.innerHTML === e.innerHTML; };
    const out = {};
    const rails = [...document.querySelectorAll('.railbtn')];
    out.rails = rails.map(b => ({ id: b.dataset.rail, svg: same(b.querySelector('.ico'), b.dataset.rail), text: b.textContent.trim(), label: b.getAttribute('aria-label') }));
    const th = document.getElementById('theme-switch');
    out.theme = [same(th.querySelector('.ico'), document.body.dataset.theme === 'light' ? 'sun' : 'moon'), th.getAttribute('aria-label')];
    th.click(); out.theme2 = same(th.querySelector('.ico'), document.body.dataset.theme === 'light' ? 'sun' : 'moon') && th.textContent.trim() === '';
    th.click();
    const help = document.getElementById('help-open');
    out.help = [same(help.querySelector('.ico'), 'help'), help.getAttribute('aria-label'), help.textContent.trim()];
    out.lang = same(document.querySelector('.language-picker .ico'), 'globe');
    out.buttons = Object.fromEntries([['btn-names','names','ネーム'],['btn-undo','undo','元に戻す'],['btn-redo','redo','進める'],['btn-swap','swap','左右'],['btn-icons','compact','小さく'],['btn-ai-cfg','gear','AI設定'],['hd-save','save','保存'],['hd-export','export','書き出し']]
      .map(([id, ico, txt]) => { const el = document.getElementById(id); return [id, same(el.querySelector('.ico'), ico) && el.textContent.trim() === txt]; }));
    out.playHidden = getComputedStyle(document.getElementById('btn-play')).display;
    return out;
  });
  check(b.rails.length >= 9 && b.rails.every(r => r.svg && r.text === '' && r.label), 'レールのボタンは、そのパレットのアイコンと名前（文字は出さない）', JSON.stringify(b.rails.filter(r => !(r.svg && r.text === '' && r.label))));
  check(b.theme[0] && b.theme[1] && b.theme2, '夜は月・昼は太陽のアイコン（切り替えても文字は出さない）', JSON.stringify(b.theme));
  check(b.help[0] && b.help[1] && b.help[2] === '' && b.lang, 'ヘルプと言語の目印もアイコン', JSON.stringify(b.help));
  check(Object.values(b.buttons).every(Boolean), '上部の文字付きのボタンは、アイコン＋文字', JSON.stringify(b.buttons));
  check(b.playHidden === 'none', '動く素材が無いときの再生ボタンは隠れたまま（横並びの指定で出てこない）', b.playHidden);

  // 動く素材を入れると再生ボタンが出て、停止／再生のアイコンと文字が切り替わる
  const play = await page.evaluate(async () => {
    const same = (el, name) => { const e = document.createElement('span'); e.innerHTML = UI_ICONS[name]; return !!el && el.innerHTML === e.innerHTML; };
    const W = 8, H = 8, mk = v => ({ data: new Uint8ClampedArray(W * H * 4).map((_, i) => i % 4 === 3 ? 255 : v) });
    const blob = window.Studio.encodeGIF([mk(0), mk(255)], W, H, 20);
    const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, imageDataUrl: url });
    for (let i = 0; i < 50 && document.getElementById('btn-play').hidden; i++) await new Promise(r => setTimeout(r, 50));
    const bp = document.getElementById('btn-play');
    const a = { shown: getComputedStyle(bp).display !== 'none', ico: same(bp.querySelector('.ico'), 'pause'), text: bp.textContent.trim() };
    bp.click(); await new Promise(r => setTimeout(r, 30));
    const c = { ico: same(bp.querySelector('.ico'), 'play'), text: bp.textContent.trim() };
    bp.click();
    return { a, c };
  });
  check(play.a.shown && play.a.ico && play.a.text === '停止' && play.c.ico && play.c.text === '再生', '動く素材があると再生ボタンが出て、停止／再生のアイコンと文字が切り替わる', JSON.stringify(play));

  console.log('--- C. 大きさ・線・色 ---');
  const c = await page.evaluate(async () => {
    const size = el => { const s = el && el.querySelector('svg'); if (!s) return null; const r = s.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
    const rail = document.querySelector('.railbtn .ico');
    const out = { header: size(document.querySelector('#btn-undo .ico')), help: size(document.querySelector('#help-open .ico')) };
    setIconMode(true);
    out.rail = size(document.querySelector('.railbtn .ico'));
    const svg = document.querySelector('.railbtn .ico svg');
    out.stroke = getComputedStyle(svg).strokeWidth;
    out.color = getComputedStyle(svg).color === getComputedStyle(svg.closest('.railbtn')).color;
    const on = document.querySelector('.railbtn'); on.click();
    await new Promise(r => setTimeout(r, 300));   // ボタンの色の変化は 0.12 秒のアニメーション
    out.onColor = getComputedStyle(on.querySelector('svg')).color === getComputedStyle(on).color && getComputedStyle(on).color !== getComputedStyle(document.querySelectorAll('.railbtn')[1]).color;
    closeRail(); setIconMode(false);
    return out;
  });
  check(JSON.stringify(c.rail) === '[24,24]' && JSON.stringify(c.header) === '[18,18]' && JSON.stringify(c.help) === '[18,18]', '大きさ：レール 24px・上部 18px', JSON.stringify(c));
  check(c.stroke === '2px' && c.color && c.onColor, '線の太さは 2。色は文字色に従い、開いたパネルのボタンは強調色', JSON.stringify({ stroke: c.stroke, color: c.color, on: c.onColor }));
  await ctx.close();

  for (const [name, opts, want] of [['1280px', { viewport: { width: 1280, height: 870 } }, { header: 16, rail: 24 }], ['指（タッチ）', { hasTouch: true }, { header: 18, rail: 28 }]]) {
    const o = await open(opts);
    const r = await o.page.evaluate(() => {
      const size = el => { const s = el && el.querySelector('svg'); return s ? Math.round(s.getBoundingClientRect().width) : null; };
      const header = size(document.querySelector('#btn-undo .ico'));
      setIconMode(true); const rail = size(document.querySelector('.railbtn .ico')); setIconMode(false);
      return { header, rail, coarse: matchMedia('(pointer:coarse)').matches };
    });
    check(r.header === want.header && r.rail === want.rail, `${name}：上部 ${want.header}px・レール ${want.rail}px`, JSON.stringify(r));
    await o.ctx.close();
  }

  console.log('--- D. レイヤー一覧の人形 ---');
  {
    const o = await open();
    const d = await o.page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      const f = await KomaAPI.call('figure', { action: 'add', panelId: state.panels[0].id });
      state.sel = { kind: 'panel', i: 0 }; state.selLayer = f.layerId; syncInspector({ keepLayerSelection: true }); render();
      const ic = document.querySelector(`#layers .lay[data-layer="${f.layerId}"] .layic`);
      const e = document.createElement('span'); e.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${FIG_PICTO('dot')}</svg>`;
      const rail = document.createElement('span'); rail.innerHTML = UI_ICONS['pal-figure'];
      return { same: !!ic && ic.innerHTML === e.innerHTML, filled: !!ic && ic.querySelectorAll('.dot').length === 2, railFilled: rail.querySelectorAll('.fill').length === 2 };
    });
    check(d.same && d.filled && d.railFilled, 'レイヤー一覧の人形とレールの人形は、同じ塗りのピクトグラム', JSON.stringify(d));
    await o.ctx.close();
  }

  console.log('--- E. 英語の画面 ---');
  {
    const o = await open();
    await o.page.evaluate(() => setLang('en'));
    await nextFrames(o.page);
    const e = await o.page.evaluate(() => Object.fromEntries(['btn-undo', 'btn-redo', 'btn-swap', 'btn-icons', 'hd-save', 'hd-export'].map(id => [id, document.getElementById(id).textContent.trim()])));
    check(JSON.stringify(e) === JSON.stringify({ 'btn-undo': 'Undo', 'btn-redo': 'Redo', 'btn-swap': 'Swap', 'btn-icons': 'Compact', 'hd-save': 'Save', 'hd-export': 'Export' }), '上部のボタンの文字が訳される（記号の無い訳）', JSON.stringify(e));
    check(o.errs.length === 0, '英語の画面：例外・警告なし', o.errs.join(' / '));
    await o.ctx.close();
  }
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
