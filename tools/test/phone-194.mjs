/** スマホの画面（#194 案C）。幅 760px 以下で指の端末なら、スマホの組み方（上1段・紙面いっぱい・下のタブ）にする。
 * A. iPhone 相当（390×844・指）で開くとスマホの画面。上は1段、紙面が大きく、左右の列・ページ帯・状態バーは出さない。横にはみ出さない。
 *    新しい作品の始め方の帯（#158）は「素材で作る」だけを出し、押すと下の「絵」の欄を開く
 * B. タブを押すと、今のパレットを下の欄に移して出す（コマ割り／絵＝画像と素材ストック／文字／ページ／メニュー）。閉じると元の列へ戻す。
 *    開け閉めだけでは作品と undo は変わらない。欄の中でテンプレートを選べ、画像を入れられ、素材を指で紙面のコマへ運べる。AI の道具は出さない
 * C. 上のバー：戻す・進める・保存・書き出しと、コマを選んだら「画像・文字／枠の形」。選んだ小さな吹き出しも指で動かせ、右下の角で大きさを変えられる。
 *    ヘルプは「指での操作」の表を出し、キーボードの表と AI 用の一覧は出さない
 * D. メニュー：言語（タブも訳す）・「PC の画面にする」。操作層の project ui の layout（auto／phone／pc）と、保存される好み
 * E. 指でない狭い画面・iPad は今までどおり（スマホの画面にしない）。PC でも layout:'phone' でスマホの画面にできる
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/phone-194.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const studio = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQEAMUvD/F8lp1bAAAAAElFTkSuQmCC', 'base64');

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
const open = async (opts) => {
  const ctx = await browser.newContext({ locale: 'ja-JP', ...opts });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + studio); await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  return { ctx, page, errs };
};
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
try {
  const { ctx, page, errs } = await open(PHONE);
  const lay = () => page.evaluate(() => {
    const r = s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), w: Math.round(b.width) }; };
    const shown = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none'; };
    return { phone: document.body.classList.contains('phone'), header: r('header'), stage: r('#stage'), tabs: r('#phone-tabs'), vh: innerHeight,
      docks: [shown('#dock-left'), shown('#dock-right'), shown('#pagestrip-wrap'), shown('#statusbar')], overflow: document.documentElement.scrollWidth > innerWidth,
      tabsN: document.querySelectorAll('#phone-tabs [data-ptab]').length };
  });

  console.log('--- A. スマホの画面 ---');
  const a = await lay();
  check(a.phone, 'iPhone 相当（390×844・指）で開くと、スマホの画面になる');
  check(a.header.h <= 48, '上のバーは1段（48px 以下）', JSON.stringify(a.header));
  check(a.stage.h >= a.vh * 0.6, '紙面が画面の6割以上を使う', JSON.stringify({ stage: a.stage, vh: a.vh }));
  check(a.docks.every(x => !x) && a.tabsN === 5 && !a.overflow, '左右の列・ページ帯・状態バーは出さず、下に5つのタブ。横にはみ出さない', JSON.stringify(a));
  // #158 の始め方の帯（新しい作品のとき）。スマホにはネーム列と AI が無いので「素材で作る」だけ
  const sg = await page.evaluate(() => ({ shown: !document.getElementById('start-guide').hidden,
    opts: [...document.querySelectorAll('#start-guide .sg-opt')].filter(b => b.getClientRects().length).map(b => b.dataset.start) }));
  check(sg.shown && sg.opts.join(',') === 'stock', '新しい作品では始め方の帯を出し、スマホでは「素材で作る」だけ', JSON.stringify(sg));
  await page.tap('#start-guide [data-start="stock"]');
  const sg2 = await page.evaluate(() => ({ guide: !document.getElementById('start-guide').hidden, tab: document.querySelector('#phone-tabs .on')?.dataset.ptab || null,
    stock: document.getElementById('pal-stock').parentElement.id }));
  check(!sg2.guide && sg2.tab === 'image' && sg2.stock === 'phone-sheet-body', '「素材で作る」で下の「絵」の欄（素材ストック）を開き、帯は消える', JSON.stringify(sg2));
  await page.tap('#phone-sheet-close');

  console.log('--- B. タブと下の欄 ---');
  const s0 = await page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length }));
  const sheet = () => page.evaluate(() => ({ open: !document.getElementById('phone-sheet').hidden, title: document.getElementById('phone-sheet-title').textContent,
    inside: [...document.getElementById('phone-sheet-body').children].map(e => e.id), tab: document.querySelector('#phone-tabs .on')?.dataset.ptab || null }));
  await page.tap('#phone-tabs [data-ptab="koma"]');
  let sh = await sheet();
  check(sh.open && sh.tab === 'koma' && sh.inside.includes('pal-koma') && sh.title === 'コマ割り', '「コマ割り」→ 下の欄にコマ割りのパレット', JSON.stringify(sh));
  const st = await lay();
  check(st.stage.h > 120 && st.stage.top >= st.header.h, '欄を開いても、紙面は見えたまま', JSON.stringify(st.stage));
  for (const [k, ids] of [['image', ['pal-adjust', 'pal-stock']], ['text', ['pal-text']], ['page', ['pagestrip-wrap', 'pal-pageinfo']], ['menu', ['phone-menu']]]) {
    await page.tap(`#phone-tabs [data-ptab="${k}"]`);
    sh = await sheet();
    check(sh.open && sh.tab === k && ids.every(id => sh.inside.includes(id)), `「${k}」→ ${ids.join('・')} を出す（前のタブの中身は元へ戻す）`, JSON.stringify(sh));
  }
  await page.tap('#phone-tabs [data-ptab="menu"]');
  const back = await page.evaluate(() => ({ open: !document.getElementById('phone-sheet').hidden, koma: document.getElementById('pal-koma').parentElement.id,
    adjust: document.getElementById('pal-adjust').parentElement.id, strip: document.getElementById('pagestrip-wrap').parentElement.tagName }));
  check(!back.open && back.koma === 'dock-left' && back.adjust === 'dock-right' && back.strip === 'BODY', '同じタブをもう一度押すと閉じ、パレットとページ帯は元の場所へ戻る', JSON.stringify(back));
  const s1 = await page.evaluate(() => ({ doc: snapshot(), undo: undoStack.length }));
  check(s1.doc === s0.doc && s1.undo === s0.undo, 'タブの開け閉めだけでは、作品と undo は変わらない');
  await page.tap('#phone-tabs [data-ptab="koma"]');
  const tpl0 = await page.evaluate(() => state.tpl);
  await page.locator('#phone-sheet-body #pal-koma').getByText('大オチ型', { exact: true }).first().tap();
  const tpl1 = await page.evaluate(() => ({ tpl: state.tpl, undo: undoStack.length }));
  check(tpl1.tpl !== tpl0 && tpl1.undo === s0.undo + 1, '欄の中でテンプレートを選べる（undo は1段）', JSON.stringify({ tpl0, ...tpl1 }));
  await page.tap('#phone-sheet-close');
  // コマを指で選び、「絵」の欄から画像を入れる
  const pt = await page.evaluate(() => { const c = document.getElementById('stage').getBoundingClientRect(); const b = bbox(panelShape(0)); return [c.left + (b.x + b.w / 2) * c.width / PW(), c.top + (b.y + b.h / 2) * c.height / PH()]; });
  await page.touchscreen.tap(pt[0], pt[1]);
  await page.waitForFunction(() => state.sel && state.sel.kind === 'panel');
  await page.tap('#phone-tabs [data-ptab="image"]');
  const n0 = await page.evaluate(() => state.panels[state.sel.i].layers.filter(L => L.kind === 'image').length);
  await page.setInputFiles('#file-input', { name: 'a.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForFunction(n => state.panels[state.sel.i].layers.filter(L => L.kind === 'image').length > n, n0, { timeout: 5000 }).catch(() => {});
  const n1 = await page.evaluate(() => state.panels[state.sel.i].layers.filter(L => L.kind === 'image').length);
  check(n1 === n0 + 1, '指でコマを選び、「絵」の欄から画像を入れられる', JSON.stringify({ n0, n1 }));
  const ai = await page.evaluate(() => [...document.querySelectorAll('#phone-sheet-body [data-ai-only]')].filter(e => e.getClientRects().length).map(e => e.id || e.tagName));
  check(ai.length === 0, '欄の中に AI の道具（素材ストックの生成欄など）は出さない（AI は PC の画面で使う）', JSON.stringify(ai.slice(0, 5)));
  // 素材ストックの絵を、指で紙面のコマへ運んで置く
  await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = c.height = 10; c.getContext('2d').fillRect(0, 0, 10, 10);
    await KomaAPI.call('assets', { action: 'add', src: c.toDataURL('image/png'), prompt: 'drag' }); });
  await page.waitForFunction(() => document.querySelectorAll('#phone-sheet-body #stock-grid .stock img').length >= 1);
  await page.locator('#stock-grid .stock img').first().scrollIntoViewIfNeeded();
  const sb = await page.locator('#stock-grid .stock img').first().boundingBox();
  const dst = await page.evaluate(() => { for (let i = state.panels.length - 1; i >= 0; i--) { const b = bbox(panelShape(i)), [x, y] = pageToScreen(b.x + b.w / 2, b.y + b.h / 2);
    if (document.elementFromPoint(x, y) === canvas) return { x, y, i, n: (state.panels[i].layers || []).length }; } return null; });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 41 }] });
  const sx = sb.x + sb.width / 2, sy = sb.y + sb.height / 2;
  await touch('touchStart', sx, sy); await touch('touchMove', sx + 8, sy - 8);
  for (let k = 1; k <= 8 && dst; k++) { await touch('touchMove', sx + (dst.x - sx) * k / 8, sy + (dst.y - sy) * k / 8); await page.waitForTimeout(30); }
  await touch('touchEnd');
  await page.waitForFunction(d => (state.panels[d.i].layers || []).length > d.n, dst, { timeout: 5000 }).catch(() => {});
  const dn = dst && await page.evaluate(i => (state.panels[i].layers || []).length, dst.i);
  check(!!dst && dn === dst.n + 1, '素材ストックの絵を、指で欄から紙面のコマへ運んで置ける', JSON.stringify({ dst, dn }));

  console.log('--- C. 上のバー ---');
  const c = await page.evaluate(() => {
    const vis = id => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none'; };
    return { undo: vis('btn-undo'), redo: vis('btn-redo'), save: vis('hd-save'), exp: vis('hd-export'), frame: vis('edit-frame'), names: vis('btn-names'), lang: vis('lang-switch') };
  });
  check(c.undo && c.redo && c.save && c.exp && c.frame && !c.names && !c.lang, '上のバーは 戻す・進める・保存・書き出しと「枠の形」だけ（ほかはメニューへ）', JSON.stringify(c));
  await page.tap('#edit-frame');
  check(await page.evaluate(() => FRAME.active), '「枠の形」で、指で枠を直せる状態に入る');
  await page.tap('#edit-content');
  await page.tap('#hd-export');
  check(await page.evaluate(() => !document.getElementById('export-modal').hidden), '「書き出し」で書き出しの画面が開く');
  await page.evaluate(() => closeExportModal());

  console.log('--- C2. 吹き出しを指で動かす・大きさを変える ---');
  {
    const cdp2 = await ctx.newCDPSession(page);
    const t1 = (type, pts) => cdp2.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, i) => ({ x: q[0], y: q[1], id: 50 + i })) });
    const drag1 = async (a, b) => { await t1('touchStart', [a]); for (let k = 1; k <= 8; k++) { await t1('touchMove', [[a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8]]); await page.waitForTimeout(20); } await t1('touchEnd', []); await page.waitForTimeout(100); };
    const at = id => page.evaluate(id => { const o = state.objects.find(x => x.id === id); const [cx, cy] = pageToScreen(o.x + o.w / 2, o.y + o.h / 2), [ex, ey] = pageToScreen(o.x + o.w, o.y + o.h);
      return { x: o.x, y: o.y, w: o.w, h: o.h, cx, cy, ex, ey, scr: Math.round(o.w * VIEW.k) }; }, id);
    const bid = await page.evaluate(async () => { const pid = state.panels[0].id; return (await KomaAPI.call('balloon', { action: 'add', panelId: pid, type: 'bubble', text: 'ゆび' })).balloonId; });
    const p0 = await at(bid);
    await page.touchscreen.tap(p0.cx, p0.cy); await page.waitForTimeout(300);
    await drag1([p0.cx, p0.cy], [p0.cx + 30, p0.cy + 40]);
    const p1 = await at(bid);
    check(p0.scr < 60 && (p1.x !== p0.x || p1.y !== p0.y) && p1.w === p0.w && p1.h === p0.h, '選んだ小さな吹き出しも、真ん中を指でドラッグすると動く（大きさは変わらない）', JSON.stringify({ scr: p0.scr, before: [p0.x, p0.y, p0.w], after: [p1.x, p1.y, p1.w] }));
    await drag1([p1.ex + 6, p1.ey + 6], [p1.ex + 36, p1.ey + 30]);
    const p2 = await at(bid);
    check(p2.w > p1.w && p2.x === p1.x && p2.y === p1.y, '右下の角（のすぐ外）をドラッグすると大きさが変わる', JSON.stringify({ before: [p1.x, p1.y, p1.w], after: [p2.x, p2.y, p2.w] }));
  }

  console.log('--- C3. ヘルプ：指での操作の表 ---');
  {
    await page.evaluate(() => document.getElementById('help-dialog').showModal());
    const hv = await page.evaluate(() => { const v = id => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0; }; return { touch: v('help-touch'), keys: v('help-keys'), cmd: v('cmd-section'), about: v('about-section'),
      rows: [...document.querySelectorAll('#help-touch td:first-child')].map(td => td.textContent) }; });
    check(hv.touch && !hv.keys && !hv.cmd && hv.about && hv.rows.length === 6, 'スマホのヘルプは「指での操作」の表を出し、キーボードの表と AI 用の一覧は出さない（このアプリについては出す）', JSON.stringify(hv));
    await page.evaluate(() => document.getElementById('help-dialog').close());
  }

  console.log('--- D. メニュー ---');
  await page.tap('#phone-tabs [data-ptab="menu"]');
  await page.selectOption('#pm-lang', 'en');
  const en = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('#phone-tabs .pt-l')].map(e => e.textContent), title: document.getElementById('phone-sheet-title').textContent, pc: document.getElementById('pm-pc').textContent }));
  check(en.tabs.join(',') === 'Layout,Art,Text,Page,Menu' && en.pc === 'Switch to the desktop layout', '言語を変えると、タブとメニューも英語', JSON.stringify(en));
  await page.selectOption('#pm-lang', 'ja');
  await page.tap('#pm-pc');
  const pc = await page.evaluate(() => ({ phone: document.body.classList.contains('phone'), pref: UIPREF.layout, sheet: !document.getElementById('phone-sheet').hidden, koma: document.getElementById('pal-koma').parentElement.id }));
  check(!pc.phone && pc.pref === 'pc' && !pc.sheet && pc.koma === 'dock-left', '「PC の画面にする」で、今までの画面に戻る（欄は閉じ、パレットは元の列）', JSON.stringify(pc));
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  check(!(await page.evaluate(() => document.body.classList.contains('phone'))), '開き直しても PC の画面のまま（好みとして保存）');
  const api = await page.evaluate(async () => [await KomaAPI.call('project', { action: 'ui', layout: 'auto' }), await KomaAPI.call('project', { action: 'ui', layout: 'tablet' }), await KomaAPI.call('project', { action: 'ui' })]);
  check(api[0].ok && api[0].layout === 'auto' && api[0].phone === true && api[1].error?.code === 'BAD_UI_OPTION' && api[2].phone === true,
    '操作層の layout：auto に戻すとスマホの画面。知らない値は BAD_UI_OPTION', JSON.stringify(api.map(r => r.ok ? { layout: r.layout, phone: r.phone } : r.error.code)));
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();

  console.log('--- E. スマホの画面にしない場合・する場合 ---');
  for (const [name, opts, want] of [['指でない狭い画面（390）', { viewport: { width: 390, height: 844 } }, false], ['iPad（1024×1366・指）', { viewport: { width: 1024, height: 1366 }, hasTouch: true }, false], ['PC（1440）', { viewport: { width: 1440, height: 900 } }, false]]) {
    const o = await open(opts);
    const ph = await o.page.evaluate(() => document.body.classList.contains('phone'));
    check(ph === want, `${name} は今までどおり（スマホの画面にしない）`);
    const hv = await o.page.evaluate(() => { const d = document.getElementById('help-dialog'); d.showModal(); const v = id => document.getElementById(id).getClientRects().length > 0; const r = { touch: v('help-touch'), keys: v('help-keys') }; d.close(); return r; });
    const wantTouch = name.startsWith('iPad');
    check(hv.keys && hv.touch === wantTouch, `${name}：ヘルプはキーボードの表を出し、指での操作の表は${wantTouch ? '指の端末なので出す' : '出さない'}`, JSON.stringify(hv));
    if (name.startsWith('PC')) {
      const f = await o.page.evaluate(async () => { const r = await KomaAPI.call('project', { action: 'ui', layout: 'phone' }); return { r: r.phone, cls: document.body.classList.contains('phone'), icon: iconAllowed() }; });
      check(f.r && f.cls && !f.icon, 'PC でも layout:phone でスマホの画面にでき、そのときアイコン表示は使わない', JSON.stringify(f));
    }
    check(o.errs.length === 0, `${name}：ページの例外・警告なし`, o.errs.join(' / ').slice(0, 200));
    await o.ctx.close();
  }
} finally { await browser.close(); }
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
