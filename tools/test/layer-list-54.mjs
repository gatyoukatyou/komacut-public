/** レイヤー一覧の見やすさ（#54・第2回フィードバックの PR-B の R2）の試験。
 * A. 行：種類のアイコン（画像・トーン・人形・吹き出し）と種類の名前。行の高さは 40px 以上
 * B. 不透明度の欄は選んだ層だけ開く。閉じた行は補足に値を出す（100% のときは出さない）。行を押すと開く
 * C. 並べ替え：一番手前の ▲・一番奥の ▼ は押せない
 * D. 新しく足した層を強調する（続けて描き直しても保つ・しばらくで消える）。コマを替えた・作品を開いたときは強調しない
 * E. 畳んだレイヤーのパレットは、層が増えたら開く。アイコンモードのレールに収めているときは勝手に開かない
 * F. 一覧は重ねるほど下へ伸びる（一覧の中で送らない）。新しい層はパレットの見える位置へ送る
 * G. 狭いパレット（通常・タッチ）でも、操作ボタンは1行、不透明度のラベルと数字は切れない
 * H. 英語の画面：種類の名前と補足も訳す（語をつないだ文字列でも）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/layer-list-54.mjs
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
const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

// コマ1に 画像・網（60%）・人形・吹き出し を重ねた状態を作る
async function open(ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP', ...ctxOpts });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(async px => {
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    const id = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: id, imageDataUrl: px });
    await KomaAPI.call('setPanel', { panelId: id, bg: 'dotM', bgOpacity: 60 });
    await KomaAPI.call('figure', { action: 'add', panelId: id });
    await KomaAPI.call('balloon', { action: 'add', panelId: id, type: 'bubble', text: 'やあ' });
    state.sel = { kind: 'panel', i: 0 }; state.selLayer = state.panels[0].layers.find(L => L.kind === 'image').id;
    syncInspector(); render();
  }, PX);
  return { ctx, page, errs };
}
const rowsOf = page => page.evaluate(() => [...document.querySelectorAll('#layers .lay[data-layer]')].map(r => {
  const L = state.panels[+r.dataset.panel].layers.find(x => x.id === r.dataset.layer);
  const num = r.querySelector('.laynum');
  return {
    id: r.dataset.layer, kind: L.kind, cls: r.className, h: r.getBoundingClientRect().height,
    icon: (() => { const e = document.createElement('span'); e.innerHTML = LAYER_ICONS[L.kind]; return !!LAYER_ICONS[L.kind] && (r.querySelector('.layic') || {}).innerHTML === e.innerHTML; })(),   // ブラウザが整えた形どうしで比べる
    label: (r.querySelector('em') || {}).textContent, sub: (r.querySelector('.laysub') || {}).textContent,
    open: !!num && getComputedStyle(num).display !== 'none',
    up: (r.querySelector('.laybtn[data-act="up"]') || {}).disabled, down: (r.querySelector('.laybtn[data-act="down"]') || {}).disabled,
  };
}));

try {
  const { ctx, page, errs } = await open();

  console.log('--- A. 行 ---');
  const a = await rowsOf(page);
  check(a.length === 4 && JSON.stringify(a.map(r => r.kind)) === JSON.stringify(['object', 'figure', 'image', 'tone']), '手前の層が上（吹き出し・人形・画像・網）', JSON.stringify(a.map(r => r.kind)));
  check(a.every(r => r.icon), '各行に層の種類のアイコンがある', JSON.stringify(a.map(r => [r.kind, r.icon])));
  check(a.every(r => r.h >= 40), '行の高さは 40px 以上', JSON.stringify(a.map(r => Math.round(r.h))));
  check(a.find(r => r.kind === 'image').label === '画像' && /網・柄・ドット中/.test(a.find(r => r.kind === 'tone').label), '種類の名前（画像・網・柄・ドット中）', JSON.stringify(a.map(r => r.label)));

  console.log('--- B. 不透明度の欄 ---');
  const img = a.find(r => r.kind === 'image'), tone = a.find(r => r.kind === 'tone'), fig = a.find(r => r.kind === 'figure');
  check(img.open && !tone.open && !fig.open, '選んだ層（画像）だけ不透明度の欄が開く', JSON.stringify(a.map(r => [r.kind, r.open])));
  check(/不透明度 60%/.test(tone.sub) && !/不透明度/.test(fig.sub) && !/不透明度/.test(img.sub), '閉じた行は補足に値を出す（100% と選んだ層は出さない）', JSON.stringify([tone.sub, fig.sub, img.sub]));
  await page.click(`#layers .lay[data-layer="${tone.id}"] em`);
  const b = await rowsOf(page);
  check(b.find(r => r.kind === 'tone').open && !b.find(r => r.kind === 'image').open, '行を押すと、その層の不透明度の欄が開く', JSON.stringify(b.map(r => [r.kind, r.open])));

  console.log('--- C. 並べ替え ---');
  check(a[0].up && !a[0].down && a[3].down && !a[3].up && !a[1].up && !a[1].down, '一番手前の ▲・一番奥の ▼ は押せない（ほかは押せる）', JSON.stringify(a.map(r => [r.kind, r.up, r.down])));

  console.log('--- D. 新しい層の強調 ---');
  const d = await page.evaluate(async () => {
    const out = {};
    const id = state.panels[0].id;
    const cls = () => Object.fromEntries([...document.querySelectorAll('#layers .lay[data-layer]')].map(r => [r.dataset.layer, r.classList.contains('lay-new')]));
    const before = new Set(state.panels[0].layers.map(L => L.id));
    await KomaAPI.call('setPanel', { panelId: id, layerAction: 'add', layer: { kind: 'tone', tone: 'focus' } });
    const nid = state.panels[0].layers.find(L => !before.has(L.id)).id;
    out.first = cls();
    render(); syncInspector();                       // 続けて描き直しても保つ
    out.again = cls()[nid];
    out.nid = nid;
    await new Promise(r => setTimeout(r, 1800));      // しばらくで消える
    render();
    out.later = cls()[nid];
    // コマを替えて戻っても強調しない
    state.sel = { kind: 'panel', i: 1 }; syncInspector(); render();
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    out.switched = Object.values(cls()).some(Boolean);
    // 作品を開き直しても強調しない
    // 別の作品を開いたとき（同じコマの id に、見たことの無い層の id がある）も強調しない
    const doc = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
    const tl = doc.pages[0].panels[0].layers.find(L => L.kind === 'tone'); tl.id = 'l-other-work';
    out.loadOk = (await KomaAPI.call('project', { action: 'load', data: JSON.stringify(doc) })).ok;
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    out.loaded = Object.values(cls()).some(Boolean);
    return out;
  });
  check(d.first[d.nid] && Object.entries(d.first).filter(([k, v]) => v).length === 1, '足した層だけ強調する', JSON.stringify(d.first));
  check(d.again === true && d.later === false, '続けて描き直しても強調を保ち、しばらくで消える', JSON.stringify([d.again, d.later]));
  check(d.loadOk && !d.switched && !d.loaded, 'コマを替えた・別の作品を開いたときは強調しない', JSON.stringify([d.loadOk, d.switched, d.loaded]));

  console.log('--- E. パレットを開く ---');
  const e = await page.evaluate(async () => {
    const out = {};
    const pal = document.getElementById('pal-layer');
    pal.querySelector('.pal-fold').click();
    out.folded = pal.classList.contains('folded');
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: 'speedH' } });
    out.opened = !pal.classList.contains('folded');
    // アイコンモード：レールに収めたパレットは勝手に開かない
    setIconMode(true);
    const closed = !pal.classList.contains('rail-open');
    await KomaAPI.call('setPanel', { panelId: state.panels[1].id, imageDataUrl: document.querySelector('canvas').toDataURL('image/png') });
    state.sel = { kind: 'panel', i: 1 }; syncInspector(); render();
    await KomaAPI.call('setPanel', { panelId: state.panels[1].id, bg: 'dotS' });
    out.icon = { closed, still: !pal.classList.contains('rail-open') };
    setIconMode(false);
    return out;
  });
  check(e.folded && e.opened, '畳んだレイヤーのパレットは、層が増えたら開く', JSON.stringify(e));
  check(e.icon.closed && e.icon.still, 'アイコンモードでは勝手に開かない', JSON.stringify(e.icon));

  console.log('--- F. 伸びる一覧 ---');
  const f = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    const box = document.getElementById('layers');
    return { max: getComputedStyle(box).maxHeight, inner: box.scrollHeight - box.clientHeight, rows: box.querySelectorAll('.lay[data-layer]').length };
  });
  check(f.max === 'none' && f.inner <= 1 && f.rows >= 6, '一覧は重ねるほど下へ伸びる（一覧の中で送らない）', JSON.stringify(f));
  await ctx.close();

  // 背の低い画面：新しい層がパレットの見える位置に来る
  {
    const { ctx, page } = await open({ viewport: { width: 1600, height: 560 } });
    const g = await page.evaluate(async () => {
      const body = document.querySelector('#pal-layer .pal-body');
      const pal = document.getElementById('pal-layer');
      for (const t of ['focus', 'speedH']) await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: t } });
      await new Promise(r => setTimeout(r, 50));
      const scroller = [body, pal].find(x => x.scrollHeight > x.clientHeight + 1) || body;
      scroller.scrollTop = scroller.scrollHeight;   // 一番下まで送っておく
      const before = scroller.scrollTop;
      await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: 'gradT' } });
      const row = document.querySelector('#layers .lay.lay-new');
      const r = row.getBoundingClientRect(), v = scroller.getBoundingClientRect();
      return { scrollable: before > 0, visible: r.top >= v.top - 1 && r.bottom <= v.bottom + 1 };
    });
    check(g.scrollable && g.visible, '新しい層の行は、パレットの見える位置へ送る', JSON.stringify(g));
    await ctx.close();
  }

  console.log('--- G. 狭いパレット ---');
  for (const [name, opts] of [['通常', {}], ['タッチ', { hasTouch: true, isMobile: false }]]) {
    const { ctx, page } = await open(opts);
    if (opts.hasTouch) { const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' }); }
    const r = await page.evaluate(() => {
      const pal = document.getElementById('pal-layer').getBoundingClientRect().width;
      const rows = [...document.querySelectorAll('#layers .lay[data-layer]')];
      const oneLine = rows.every(row => new Set([...row.querySelectorAll('.layctl .laybtn')].map(b => Math.round(b.getBoundingClientRect().top))).size === 1);
      const num = document.querySelector('#layers .lay.on .layninp'), lab = document.querySelector('#layers .lay.on .layopname');
      const inside = rows.every(row => { const rr = row.getBoundingClientRect(); return [...row.querySelectorAll('button,input')].filter(x => x.getBoundingClientRect().width > 0).every(x => { const q = x.getBoundingClientRect(); return q.right <= rr.right + 0.5 && q.left >= rr.left - 0.5; }); });   // 閉じた欄（大きさ0）は除く
      return { pal: Math.round(pal), coarse: matchMedia('(pointer:coarse)').matches, oneLine, inside,
        lab: lab.scrollWidth <= lab.clientWidth, num: num.scrollWidth <= num.clientWidth };
    });
    check(r.oneLine && r.inside && r.lab && r.num, `${name}（幅${r.pal}px${r.coarse ? '・指' : ''}）：操作ボタンは1行、行からはみ出さず、不透明度のラベルと数字が切れない`, JSON.stringify(r));
    await ctx.close();
  }

  console.log('--- H. 英語の画面 ---');
  {
    const { ctx, page, errs: errs2 } = await open();
    await page.evaluate(() => setLang('en'));
    await nextFrames(page);
    const h = await rowsOf(page);
    const jp = /[぀-ヿ一-鿿]/;
    const bad = h.filter(r => r.kind !== 'object' && (jp.test(r.label) || jp.test(r.sub)));
    check(bad.length === 0 && h.find(r => r.kind === 'image').label === 'Image' && /Zoom 100%/.test(h.find(r => r.kind === 'image').sub) && /Opacity 60%/.test(h.find(r => r.kind === 'tone').sub),
      '種類の名前と補足も英語になる（語をつないだ文字列でも）', JSON.stringify(h.map(r => [r.label, r.sub])));
    check(errs2.length === 0, '英語の画面：例外・警告なし', errs2.join(' / '));
    await ctx.close();
  }
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
