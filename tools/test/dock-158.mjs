/** 左右の列の役割（#158 の 2）の試験。決定：足すボタンは右の直す場所に残す／「コマの調整」は コマ・画像・文字 の3つに分ける。
 * A. 左の列：「ページ」（コマ割り・動かし方・ページの情報・ページのレイヤー）→「素材」（素材ストック・手描き）の組。アイコンモードのレールも同じ順
 * B. 右の列：コマ（名前・レイヤー一覧）・画像・文字・トーン・人形。中身の置き場所と、見出しの色（コマ青・画像緑・文字橙）。レールに「文字」
 * C. 自動の開け閉め：選んだものの種類に合うものだけ開く。同じ種類で選び直しても利用者の開け閉めはそのまま。
 *    合わないのに自分で開いたものは勝手に閉じない（自分で畳むまで）
 * D. 動かさない場面：枠の形の間・アイコンモード・自由移動で外に出したもの。ネーム列を開いていても（#158 で画面は1つ）右の列は選んだものに合わせる
 * E. 操作はそのまま使える：文字を足す（何も選ばずに）・画像の拡大・コマの名前。配置の初期化で並びが戻る（ネーム列を開いていても同じ）
 * F. 英語の画面
 * G. 設定でオフにできる（決定 2026-09-27）：既定はオン。オフの間は選び直しても開け閉めしない（開きっぱなし・並べたままにできる）。
 *    再読み込みしても残る。オンに戻すと今の選択に合わせ直す。操作層（project ui の paletteAutoFold）・配置の初期化・名前付きの配置
 * H. アイコンモードで、畳まれたパレットをアイコンから開くと中身が出る（画像の拡大・回転、レイヤーの並べ替えに触れる）。
 *    #163 の後、何も選ばずに畳まれたパレットが、アイコンから開いても見出しだけになっていた（指摘）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/dock-158.mjs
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

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

const HELPERS = () => {
  // 左右の列の並び。組の見出しは「#名前」、パレットは id（畳んでいれば ▸）
  window.__dock = side => [...document.getElementById(side).children].filter(e => !e.classList.contains('rail'))
    .map(e => e.classList.contains('dock-group') ? '#' + e.dataset.group : e.id);
  window.__open = () => ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tone', 'pal-figure'].filter(id => !document.getElementById(id).classList.contains('folded'));
  window.__sel = (s, layer) => { state.sel = s; state.selLayer = layer || null; syncInspector({ keepLayerSelection: !!layer }); render(); };
  window.__tok = name => { const el = document.createElement('i'); el.style.color = `var(${name})`; document.body.appendChild(el); const c = getComputedStyle(el).color; el.remove(); return c; };
};
async function openPage(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP', ...ctxOpts });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(HELPERS);
  // 1コマ目に画像、2コマ目に人形
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; const x = c.getContext('2d'); x.fillStyle = '#7a8a99'; x.fillRect(0, 0, 300, 200);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
    await KomaAPI.call('setPanel', { panelId: st.panels[1].id, layerAction: 'add', layer: { kind: 'figure' } });
    __sel(null);
  });
  return { ctx, page, errs };
}
const LEFT = ['#page', 'pal-koma', 'pal-how', 'pal-pageinfo', 'pal-pagelayers', '#asset', 'pal-stock', 'pal-tool'];
const RIGHT = ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tone', 'pal-figure'];

try {
  const { ctx, page, errs } = await openPage();

  console.log('--- A. 左の列 ---');
  const a = await page.evaluate(() => ({
    left: __dock('dock-left'), groups: [...document.querySelectorAll('#dock-left .dock-group')].map(g => [g.dataset.group, g.textContent, g.tagName]),
    tool: document.querySelector('#pal-tool .pal-title').textContent, toolLabel: document.getElementById('pal-tool').getAttribute('aria-label'),
    rail: [...document.querySelectorAll('.rail-left .railbtn')].map(b => b.dataset.rail), railTool: document.querySelector('.rail-left [data-rail="pal-tool"]').title }));
  check(JSON.stringify(a.left) === JSON.stringify(LEFT), '左の列：「ページ」の組（コマ割り・動かし方・ページの情報・ページのレイヤー）→「素材」の組（素材ストック・手描き）', JSON.stringify(a.left));
  check(JSON.stringify(a.groups) === JSON.stringify([['page', 'ページ', 'H2'], ['asset', '素材', 'H2']]), '組の見出しは「ページ」「素材」（見出しの要素）', JSON.stringify(a.groups));
  check(a.tool === '手描き' && a.toolLabel === '手描き' && a.railTool === '手描き', '「ツール」は「手描き」に（素材を作る道具）', JSON.stringify([a.tool, a.toolLabel, a.railTool]));
  check(JSON.stringify(a.rail) === JSON.stringify(['pal-koma', 'pal-pageinfo', 'pal-stock', 'pal-tool']), 'アイコンモードの左のレールも同じ順', JSON.stringify(a.rail));

  console.log('--- B. 右の列 ---');
  const b = await page.evaluate(() => {
    const where = id => { const e = document.getElementById(id); const p = e && e.closest('.palette'); return p ? p.id : null; };
    const title = id => document.querySelector(`#${id} .pal-title`).textContent;
    return { right: __dock('dock-right').filter(x => x.startsWith('pal-')),
      titles: ['pal-layer', 'pal-adjust', 'pal-text'].map(title), tg: ['pal-layer', 'pal-adjust', 'pal-text'].map(id => document.getElementById(id).dataset.tg),
      homes: { name: where('panel-name'), layers: where('layers'), img: where('btn-img'), scale: where('p-scale'), anim: where('anim-panel'), add: where('text-add-box'), obj: where('ins-obj'), fx: where('ins-fx'), fig: where('fig-none') },
      rail: [...document.querySelectorAll('.rail-right .railbtn')].map(x => [x.dataset.rail, x.title]),
      textIcon: !!document.querySelector('.rail-right [data-rail="pal-text"] svg'),
      stripe: getComputedStyle(document.querySelector('#pal-text .pal-head')).boxShadow, tokText: __tok('--tgText'),
      adjStripe: getComputedStyle(document.querySelector('#pal-adjust .pal-head')).boxShadow, tokImage: __tok('--tgImage') };
  });
  check(JSON.stringify(b.right.slice(0, 5)) === JSON.stringify(RIGHT), '右の列：コマ・画像・文字・トーン・人形の順', JSON.stringify(b.right));
  check(JSON.stringify(b.titles) === JSON.stringify(['コマ', '画像', '文字']) && JSON.stringify(b.tg) === JSON.stringify(['panel', 'image', 'text']),
    '「レイヤー」は「コマ」（青）、「コマの調整」は「画像」（緑）と「文字」（橙）に分かれた', JSON.stringify([b.titles, b.tg]));
  check(b.homes.name === 'pal-layer' && b.homes.layers === 'pal-layer', 'コマのパレット：コマの名前とレイヤー一覧', JSON.stringify(b.homes));
  check(b.homes.img === 'pal-adjust' && b.homes.scale === 'pal-adjust' && b.homes.anim === 'pal-adjust', '画像のパレット：画像を入れる・拡大・動く素材（足すボタンも右に残す）', JSON.stringify(b.homes));
  check(b.homes.add === 'pal-text' && b.homes.obj === 'pal-text' && b.homes.fx === 'pal-text', '文字のパレット：文字を足す・吹き出し・描き文字', JSON.stringify(b.homes));
  check(b.homes.fig === 'pal-figure', '人形のパレットは今のまま');
  check(JSON.stringify(b.rail.slice(0, 4)) === JSON.stringify([['pal-layer', 'コマ'], ['pal-adjust', '画像'], ['pal-text', '文字'], ['pal-tone', 'トーン']]) && b.textIcon,
    'アイコンモードの右のレールに「文字」（アイコン付き）', JSON.stringify(b.rail));
  check(b.stripe.includes(b.tokText) && b.adjStripe.includes(b.tokImage), '見出しの左端の線：画像＝緑・文字＝橙', JSON.stringify([b.stripe, b.adjStripe]));

  console.log('--- C. 自動の開け閉め ---');
  const c = await page.evaluate(() => {
    const out = {};
    __sel(null); out.none = __open();
    out.imgHint = getComputedStyle(document.getElementById('img-none')).display !== 'none' && getComputedStyle(document.getElementById('panel-name-row')).display === 'none';
    __sel({ kind: 'panel', i: 0 }); out.image = __open();
    out.imgHintHidden = getComputedStyle(document.getElementById('img-none')).display === 'none' && getComputedStyle(document.getElementById('panel-name-row')).display !== 'none';
    __sel({ kind: 'panel', i: 3 }); out.empty = __open();
    const fig = state.panels[1].layers.find(L => L.kind === 'figure'); __sel({ kind: 'panel', i: 1 }, fig.id); out.figure = __open();
    __sel({ kind: 'panel', i: 0 }); addObject('bubble'); out.obj = __open();
    out.aria = ['pal-layer', 'pal-text'].map(id => document.querySelector(`#${id} .pal-fold`).getAttribute('aria-expanded'));
    return out;
  });
  check(c.none.length === 0 && c.imgHint, '何も選ばない：右の列は見出しだけ（画像のパレットは案内だけ）', JSON.stringify(c.none));
  check(JSON.stringify(c.image) === JSON.stringify(['pal-layer', 'pal-adjust', 'pal-tone']) && c.imgHintHidden, 'コマ（画像）を選ぶ：コマ・画像・トーンが開く', JSON.stringify(c.image));
  check(JSON.stringify(c.empty) === JSON.stringify(['pal-layer', 'pal-adjust', 'pal-tone']), '空のコマも同じ（画像を入れるため）', JSON.stringify(c.empty));
  check(JSON.stringify(c.figure) === JSON.stringify(['pal-layer', 'pal-figure']), '人形を選ぶ：コマ・人形が開く', JSON.stringify(c.figure));
  check(JSON.stringify(c.obj) === JSON.stringify(['pal-text']) && JSON.stringify(c.aria) === JSON.stringify(['false', 'true']), '吹き出しを選ぶ：文字だけ開く（読み上げの開閉も合わせる）', JSON.stringify(c));
  // 利用者の開け閉め
  await page.evaluate(() => __sel({ kind: 'panel', i: 0 }));
  await page.click('#pal-tone .pal-title');   // 合うものを自分で畳む
  await page.evaluate(() => __sel({ kind: 'panel', i: 2 }));   // 同じ種類で選び直す
  const c2 = await page.evaluate(() => __open());
  check(JSON.stringify(c2) === JSON.stringify(['pal-layer', 'pal-adjust']), '同じ種類の中で選び直しても、自分で畳んだものは畳んだまま', JSON.stringify(c2));
  await page.click('#pal-figure .pal-title');   // 合わないのに自分で開く
  const pinned = await page.evaluate(() => { const P = UIPREF.pal || {}; return !!(P['pal-figure'] && P['pal-figure'].pin); });
  await page.evaluate(() => { const i = state.objects.findIndex(o => o.type === 'bubble'); __sel({ kind: 'obj', i }); });
  const c3 = await page.evaluate(() => __open());
  await page.evaluate(() => __sel(null));
  const c4 = await page.evaluate(() => __open());
  check(pinned && c3.includes('pal-figure') && c3.includes('pal-text') && JSON.stringify(c4) === JSON.stringify(['pal-figure']),
    '合わないのに自分で開いた人形は、選ぶものが変わっても開いたまま', JSON.stringify({ pinned, c3, c4 }));
  await page.click('#pal-figure .pal-title');   // 自分で畳むと、次からは自動に戻る
  await page.evaluate(() => { __sel({ kind: 'panel', i: 0 }); __sel(null); });
  const c5 = await page.evaluate(() => ({ open: __open(), pin: !!((UIPREF.pal || {})['pal-figure'] || {}).pin }));
  check(c5.open.length === 0 && !c5.pin, '自分で畳めば、次からはまた自動で開け閉めする', JSON.stringify(c5));
  await page.evaluate(() => __sel({ kind: 'panel', i: 0 }));   // 種類が変わったので、トーンは自動で開く
  await page.click('#pal-tone .pal-title'); await page.click('#pal-tone .pal-title');   // 自分で畳んでから、開き直す
  const c6 = await page.evaluate(() => ({ open: __open(), pin: !!((UIPREF.pal || {})['pal-tone'] || {}).pin }));
  check(c6.open.includes('pal-tone') && !c6.pin, '合うものを自分で開き直しても、固定の印は付けない', JSON.stringify(c6));

  console.log('--- D. 動かさない場面 ---');
  const d = await page.evaluate(async () => {
    const out = {};
    __sel({ kind: 'panel', i: 0 });
    setNamesOpen(true);
    const fig = state.panels[1].layers.find(L => L.kind === 'figure');
    __sel(null); __sel({ kind: 'panel', i: 1 }, fig.id);   // 人形を選ぶ（自動なら人形が開く）
    out.names = __open();
    out.namesShown = ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tone'].map(id => getComputedStyle(document.getElementById(id)).display);
    setNamesOpen(false);
    __sel(null);
    __sel({ kind: 'panel', i: 0 }); enterFrameEdit(0); render(); const before = __open();
    out.frameHidden = ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tone'].map(id => getComputedStyle(document.getElementById(id)).display);
    __sel({ kind: 'panel', i: 0 }); out.frame = { before, after: __open() }; confirmFrameEdit(true);
    out.afterFrame = __open();
    return out;
  });
  check(JSON.stringify(d.names) === JSON.stringify(['pal-layer', 'pal-figure']), 'ネーム列を開いていても、右の列は選んだもの（人形）に合わせて開け閉めする', JSON.stringify(d.names));
  check(d.namesShown.every(x => x !== 'none'), 'ネーム列を開いても、コマ・画像・文字・トーンは出たまま（#158 で画面は1つ）', JSON.stringify(d.namesShown));
  check(d.frameHidden.every(x => x === 'none'), '枠の形の間は、コマ・画像・文字・トーンを出さない', JSON.stringify(d.frameHidden));
  check(JSON.stringify(d.afterFrame) === JSON.stringify(['pal-layer', 'pal-adjust', 'pal-tone']), '枠の形を抜けたあとも、選んだコマに合わせる', JSON.stringify(d));
  const d2 = await page.evaluate(() => {
    __sel(null); setIconMode(true); __sel({ kind: 'panel', i: 0 });
    const inIcon = __open(); setIconMode(false); const after = __open();
    return { inIcon, after };
  });
  check(d2.inIcon.length === 0 && JSON.stringify(d2.after) === JSON.stringify(['pal-layer', 'pal-adjust', 'pal-tone']), 'アイコンモードの間は触らず、戻ったら今の選択に合わせる', JSON.stringify(d2));
  // 自由移動で外に出したものは畳まない
  await page.locator('#win-menu-btn').click(); await page.locator('#win-free').check(); await page.keyboard.press('Escape');
  await page.evaluate(() => __sel({ kind: 'panel', i: 0 }));
  await page.locator('#pal-tone .pal-title').scrollIntoViewIfNeeded();
  const tb = await page.locator('#pal-tone .pal-title').boundingBox();
  await page.mouse.move(tb.x + 10, tb.y + tb.height / 2); await page.mouse.down(); await page.mouse.move(tb.x - 400, tb.y + 60, { steps: 8 }); await page.mouse.up();
  const d3 = await page.evaluate(() => { const free = document.getElementById('pal-tone').classList.contains('free'); __sel(null); return { free, open: __open() }; });
  check(d3.free && d3.open.includes('pal-tone'), '自由移動で外に出したパレットは、自動で畳まない', JSON.stringify(d3));
  await page.evaluate(() => KomaAPI.call('project', { action: 'ui', paletteId: 'pal-tone', dock: true }));
  await page.locator('#win-menu-btn').click(); await page.locator('#win-free').uncheck(); await page.keyboard.press('Escape');

  console.log('--- E. 操作はそのまま使える ---');
  const e = await page.evaluate(() => {
    __sel(null);
    const n0 = state.objects.length;
    document.getElementById('pal-text').classList.contains('folded') && setPaletteFold(document.getElementById('pal-text'), false);
    document.querySelector('#text-add-box [data-add="narration"]').click();
    return { added: state.objects.length === n0 + 1, kind: state.sel && state.sel.kind, open: __open() };
  });
  check(e.added && e.kind === 'obj' && JSON.stringify(e.open) === JSON.stringify(['pal-text']), '文字を足す：何も選ばずに押せて、足した文字を選ぶ', JSON.stringify(e));
  await page.evaluate(() => __sel({ kind: 'panel', i: 0 }));
  await page.fill('#panel-name', '導入'); await page.press('#panel-name', 'Enter'); await nextFrames(page);
  const e2 = await page.evaluate(() => ({ name: state.panels[0].name, crumb: [...document.querySelectorAll('#where-list .crumb')].map(x => x.textContent)[1] }));
  check(e2.name === '導入' && e2.crumb === 'コマ 1（導入）', 'コマのパレットでコマの名前を付けられる', JSON.stringify(e2));
  await page.locator('#p-scale').fill('150'); await page.locator('#p-scale').dispatchEvent('input'); await nextFrames(page);
  const e3 = await page.evaluate(() => state.panels[0].layers.find(L => L.kind === 'image').scale);
  check(e3 === 150, '画像のパレットで拡大できる', String(e3));
  const e4 = await page.evaluate(() => {
    // 並びを崩してから初期化する
    const dl = document.getElementById('dock-left'), dr = document.getElementById('dock-right');
    dl.insertBefore(document.getElementById('pal-tool'), dl.querySelector('.palette')); dr.appendChild(document.getElementById('pal-layer'));
    document.getElementById('win-reset').click();
    const hand = { left: __dock('dock-left'), right: __dock('dock-right').filter(x => RIGHT_AUTO.includes(x)), open: __open() };
    setNamesOpen(true); document.getElementById('win-reset').click();
    const names = { left: __dock('dock-left'), right: __dock('dock-right').filter(x => RIGHT_AUTO.includes(x)), open: namesOpen() };
    setNamesOpen(false);
    return { hand, names };
  });
  check(JSON.stringify(e4.hand.left) === JSON.stringify(LEFT) && JSON.stringify(e4.hand.right) === JSON.stringify(RIGHT), '配置を初期化すると、左右の並びが元に戻る', JSON.stringify(e4.hand));
  check(JSON.stringify(e4.hand.open) === JSON.stringify(['pal-layer', 'pal-adjust', 'pal-tone']), '初期化したあとも、右の開け閉めは今の選択（コマ）に合う', JSON.stringify(e4.hand.open));
  check(JSON.stringify(e4.names.left) === JSON.stringify(LEFT) && JSON.stringify(e4.names.right) === JSON.stringify(RIGHT) && e4.names.open === true,
    'ネーム列を開いたまま初期化しても、左右の並びは同じ（ネーム列は開いたまま）', JSON.stringify(e4.names));
  check(errs.length === 0, 'ページの例外・警告なし（A〜E）', errs.join(' / ').slice(0, 300));
  await ctx.close();

  console.log('--- F. 英語の画面 ---');
  const { ctx: c2x, page: p2, errs: e5 } = await openPage();
  const f = await p2.evaluate(() => {
    setLang('en');
    const out = { groups: [...document.querySelectorAll('#dock-left .dock-group')].map(g => g.textContent),
      titles: ['pal-layer', 'pal-adjust', 'pal-text', 'pal-tool'].map(id => document.querySelector(`#${id} .pal-title`).textContent),
      hint: document.getElementById('img-none').textContent };
    setLang('ja');
    return out;
  });
  check(JSON.stringify(f.groups) === JSON.stringify(['Page', 'Assets']) && JSON.stringify(f.titles) === JSON.stringify(['Panel', 'Image', 'Text', 'Hand-drawn']) && /^Select a panel/.test(f.hint),
    '英語：組の見出し・パレットの題・案内', JSON.stringify(f));
  check(e5.length === 0, 'ページの例外・警告なし（F）', e5.join(' / ').slice(0, 300));
  await c2x.close();

  console.log('--- G. 設定でオフにできる ---');
  const { ctx: c3x, page: p3, errs: e6 } = await openPage();
  const g0 = await p3.evaluate(async () => ({ box: document.getElementById('win-autofold').checked, api: (await KomaAPI.call('project', { action: 'ui' })).paletteAutoFold,
    label: document.getElementById('win-autofold').closest('#win-menu') !== null }));
  check(g0.box === true && g0.api === true && g0.label, '既定はオン（メニュー配置の中の欄・操作層とも）', JSON.stringify(g0));
  const mcpSrc = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
  check(/paletteAutoFold: z\.boolean\(\)\.optional\(\)/.test(mcpSrc), 'MCP の project にも同じ引数（paletteAutoFold）がある');
  await p3.click('#pal-figure .pal-title');   // オンの間に、合わない人形を自分で開く（「開いた」印が付く）
  const pinBefore = await p3.evaluate(() => !!((UIPREF.pal || {})['pal-figure'] || {}).pin);
  await p3.locator('#win-menu-btn').click(); await p3.locator('#win-autofold').uncheck(); await p3.keyboard.press('Escape');
  for (const id of RIGHT) {   // 畳んでいるものの見出しを押して、全部開く
    if (!(await p3.evaluate(id => document.getElementById(id).classList.contains('folded'), id))) continue;
    await p3.locator(`#${id} .pal-title`).scrollIntoViewIfNeeded(); await p3.click(`#${id} .pal-title`);
  }
  const g1 = await p3.evaluate(async () => {
    const api = (await KomaAPI.call('project', { action: 'ui' })).paletteAutoFold;
    const fig = state.panels[1].layers.find(L => L.kind === 'figure');
    __sel({ kind: 'panel', i: 0 }); const a = __open(); __sel({ kind: 'panel', i: 1 }, fig.id); const b = __open();
    addObject('bubble'); const c = __open(); __sel(null); const d = __open();
    const pins = RIGHT_AUTO.filter(id => id !== 'pal-figure' && ((UIPREF.pal || {})[id] || {}).pin);
    return { api, pref: UIPREF.autoFold, a, b, c, d, pins };
  });
  check(g1.api === false && g1.pref === false, '欄を外すとオフになる（操作層も false）', JSON.stringify(g1));
  check([g1.a, g1.b, g1.c, g1.d].every(x => JSON.stringify(x) === JSON.stringify(RIGHT)) && g1.pins.length === 0,
    'オフの間は、何を選んでも開いたまま（自分で開いても「開いた」印は付けない）', JSON.stringify(g1));
  await p3.reload(); await p3.evaluate(() => window.KOMA_READY); await p3.evaluate(HELPERS);
  const g2 = await p3.evaluate(() => { __sel({ kind: 'panel', i: 0 }); __sel(null); return { box: document.getElementById('win-autofold').checked, open: __open() }; });
  check(g2.box === false && JSON.stringify(g2.open) === JSON.stringify(RIGHT), '再読み込みしてもオフのまま、開いたまま', JSON.stringify(g2));
  const g3 = await p3.evaluate(async () => {
    const bad = await KomaAPI.call('project', { action: 'ui', paletteAutoFold: 'no' });
    const on = await KomaAPI.call('project', { action: 'ui', paletteAutoFold: true });
    return { bad: bad.ok === false && bad.error.code, on: on.ok && on.paletteAutoFold, box: document.getElementById('win-autofold').checked, open: __open() };
  });
  check(g3.bad === 'BAD_UI_OPTION' && g3.on === true && g3.box === true && g3.open.length === 0 && pinBefore,
    '操作層でオンに戻すと、欄も戻り、今の選択（無し）に合わせて畳む（オフにする前の「開いた」印も消す）。true/false 以外は断る', JSON.stringify({ ...g3, pinBefore }));
  const g4 = await p3.evaluate(async () => {
    await KomaAPI.call('project', { action: 'ui', paletteAutoFold: false });
    saveLayout('ひらいたまま');
    await KomaAPI.call('project', { action: 'ui', paletteAutoFold: true });
    applyLayout('ひらいたまま'); const loaded = paletteAutoFold();
    // 以前に保存した配置（autoFold を持たない）は、今の設定を変えない
    UIPREF.layouts['むかし'] = { pal: {}, palFree: false }; saveUI();
    await KomaAPI.call('project', { action: 'ui', paletteAutoFold: true }); applyLayout('むかし'); const old = paletteAutoFold();
    await KomaAPI.call('project', { action: 'ui', paletteAutoFold: false });
    document.getElementById('win-reset').click();
    return { loaded, old, reset: paletteAutoFold(), box: document.getElementById('win-autofold').checked };
  });
  check(g4.loaded === false && g4.old === true, '名前付きの配置に設定も入る（以前の配置は今の設定のまま）', JSON.stringify(g4));
  check(g4.reset === true && g4.box === true, '配置を初期化すると既定（オン）に戻る', JSON.stringify(g4));
  const g5 = await p3.evaluate(() => { setLang('en'); const t = document.getElementById('win-autofold').parentElement.textContent.trim(); setLang('ja'); return t; });
  check(/^Open and fold right palettes/.test(g5), '英語の画面でも欄の名前が出る', g5);
  check(e6.length === 0, 'ページの例外・警告なし（G）', e6.join(' / ').slice(0, 300));
  await c3x.close();

  console.log('--- H. アイコンモードで畳まれたパレットを開く ---');
  const { ctx: c4x, page: p4, errs: e7 } = await openPage();
  // 1コマ目に画像をもう1枚足す（並べ替えを確かめるため2枚にする）。何も選ばずに（右の列が畳まれた状態で）アイコンモードにする
  await p4.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 200; c.getContext('2d').fillRect(0, 0, 300, 200);
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layerAction: 'add', layer: { kind: 'image', src: c.toDataURL('image/png') } });
    __sel(null); setIconMode(true); __sel({ kind: 'panel', i: 0 });
  });
  const h0 = await p4.evaluate(() => ({ icon: document.body.classList.contains('icon-mode'), folded: ['pal-adjust', 'pal-layer'].map(id => document.getElementById(id).classList.contains('folded')) }));
  check(h0.icon && h0.folded.every(Boolean), '（準備）アイコンモードで、画像とコマのパレットは畳まれている', JSON.stringify(h0));
  await p4.click('.rail-right .railbtn[data-rail="pal-adjust"]');
  const h1 = await p4.evaluate(() => { const pal = document.getElementById('pal-adjust'); return { open: pal.classList.contains('rail-open'), folded: pal.classList.contains('folded'), body: getComputedStyle(pal.querySelector('.pal-body')).display }; });
  check(h1.open && !h1.folded && h1.body !== 'none', 'アイコンから「画像」を開くと、中身が出る（以前は見出しだけ）', JSON.stringify(h1));
  const sc0 = await p4.evaluate(() => selectedLayer().scale ?? 100);
  const sb = await p4.locator('#p-scale').boundingBox();
  await p4.mouse.click(sb.x + sb.width * 0.7, sb.y + sb.height / 2); await p4.waitForTimeout(150);
  const rb = await p4.locator('#p-rot').boundingBox();
  await p4.mouse.click(rb.x + rb.width * 0.8, rb.y + rb.height / 2); await p4.waitForTimeout(150);
  const h2 = await p4.evaluate(() => ({ scale: selectedLayer().scale, rot: selectedLayer().rot }));
  check(h2.scale !== sc0 && h2.rot !== 0, 'そのまま画像の拡大・回転を変えられる', JSON.stringify({ sc0, ...h2 }));
  await p4.click('.rail-right .railbtn[data-rail="pal-layer"]');
  const l0 = await p4.evaluate(() => state.panels[0].layers.map(L => L.id));
  await p4.locator('#layers .laybtn[data-act="down"]:not([disabled])').first().click(); await p4.waitForTimeout(150);
  const l1 = await p4.evaluate(() => state.panels[0].layers.map(L => L.id));
  check(JSON.stringify(l0) !== JSON.stringify(l1) && l1.length === l0.length, 'アイコンから「コマ」を開き、レイヤーの ▼ で並べ替えられる', JSON.stringify({ l0, l1 }));
  await p4.evaluate(() => closeRail());
  await p4.click('.rail-left .railbtn[data-rail="pal-tool"]');
  const h3 = await p4.evaluate(() => { const pal = document.getElementById('pal-tool'); return { folded: pal.classList.contains('folded'), body: getComputedStyle(pal.querySelector('.pal-body')).display }; });
  check(!h3.folded && h3.body !== 'none', '左の列も同じ（既定で畳んである「手描き」をアイコンから開くと中身が出る）', JSON.stringify(h3));
  check(e7.length === 0, 'ページの例外・警告なし（H）', e7.join(' / ').slice(0, 300));
  await c4x.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
