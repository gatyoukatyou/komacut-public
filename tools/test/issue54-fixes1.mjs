/**
 * Issue #54 第1弾（F1 Redo / F2 見出しと作者の行間 / F3 スライダー幅 / F4 文言）の回帰試験。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/issue54-fixes1.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const SESSION = '/tmp/koma-issue54-sync-session.json';

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }
const pause = ms => new Promise(r => setTimeout(r, ms));

const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 1440, height = 900, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = [];
  collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto('file://' + STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  // #194：幅 760px 以下の指の端末はスマホの画面になる。ここでは「PC の画面」（縦に積む組み方）を確かめる
  if (touch && width <= 760) await page.evaluate(() => KomaAPI.call('project', { action: 'ui', layout: 'pc' }));
  return { ctx, page, errs };
}
const call = (page, v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
const promptOf = page => page.evaluate(() => state.panels[0].prompt || '');
const stacks = page => page.evaluate(() => ({ undo: undoStack.length, redo: redoStack.length,
  undoBtn: document.getElementById('btn-undo').disabled, redoBtn: document.getElementById('btn-redo').disabled }));

console.log('\n--- F1. Redo（作品全体）: GUI操作 ---');
{
  const { ctx, page, errs } = await open();
  await call(page, 'applyTemplate', { templateId: 'v4', keepContent: false });
  await call(page, 'setPanel', { panelId: (await call(page, 'state')).panels[0].id, prompt: 'aaa' });
  await call(page, 'setPanel', { panelId: (await call(page, 'state')).panels[0].id, prompt: 'bbb' });
  const s0 = await stacks(page);
  check(s0.redoBtn, '最初は「進める」ボタンが無効', JSON.stringify(s0));

  await page.click('#btn-undo'); await pause(80);
  check(await promptOf(page) === 'aaa', '元に戻すで1つ前の状態へ', await promptOf(page));
  const s1 = await stacks(page);
  check(!s1.redoBtn && s1.redo === 1, '戻した後は「進める」が有効・redo 1件', JSON.stringify(s1));

  await page.click('#btn-redo'); await pause(80);
  check(await promptOf(page) === 'bbb', '進めるで戻す前の状態へ復帰', await promptOf(page));
  const s2 = await stacks(page);
  check(s2.redo === 0 && s2.redoBtn, '進めた後は「進める」が無効に戻る', JSON.stringify(s2));
  check(errs.length === 0, 'GUI操作でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- F1. Redo（作品全体）: API・新操作クリア・doc切替クリア ---');
{
  const { ctx, page } = await open();
  await call(page, 'applyTemplate', { templateId: 'v4', keepContent: false });
  const pid = (await call(page, 'state')).panels[0].id;
  await call(page, 'setPanel', { panelId: pid, prompt: 'one' });
  await call(page, 'setPanel', { panelId: pid, prompt: 'two' });

  const u = await call(page, 'undo');
  check(u.ok && u.direction === 'undo' && u.redo === 1, 'undo 動詞が戻す（redo件数を返す）', JSON.stringify(u));
  const r = await call(page, 'undo', { redo: true });
  check(r.ok && r.direction === 'redo' && r.redo === 0 && await promptOf(page) === 'two',
        'undo{redo:true} が進める', JSON.stringify(r));

  const empty = await call(page, 'undo', { redo: true });
  check(!empty.ok && empty.error.code === 'NOTHING_TO_REDO', '進める対象が無ければ NOTHING_TO_REDO', JSON.stringify(empty));
  await call(page, 'undo');
  await call(page, 'setPanel', { panelId: pid, prompt: 'three' });   // 新しい操作
  const s = await stacks(page);
  check(s.redo === 0 && (await call(page, 'undo', { redo: true })).error.code === 'NOTHING_TO_REDO',
        '新しい操作で進める履歴が消える', JSON.stringify(s));

  // applySpec（作品全体の置換）でクリア
  await call(page, 'undo');
  check((await stacks(page)).redo === 1, '前提：applySpec前に進める履歴がある');
  const spec = (await call(page, 'state', { format: 'spec' })).spec;
  await call(page, 'applySpec', spec);
  check((await stacks(page)).redo === 0, 'applySpec で進める履歴が消える');

  // project load でクリア
  await call(page, 'setPanel', { panelId: pid, prompt: 'four' });
  await call(page, 'undo');
  check((await stacks(page)).redo === 1, '前提：load前に進める履歴がある');
  const saved = (await call(page, 'project', { action: 'save' })).data;
  await call(page, 'project', { action: 'load', data: saved });
  check((await stacks(page)).redo === 0, '作品読込で進める履歴が消える');

  // 30件リング
  for (let i = 0; i < 32; i++) await call(page, 'setPanel', { panelId: pid, prompt: 'n' + i });
  const ring = await page.evaluate(() => undoStack.length);
  check(ring === 30, 'undo の30件リングを超えない', String(ring));
  const can = await page.evaluate(async () => (await KomaAPI.call('state')).undo);
  check(can && can.can === true && can.redo === false, 'state に戻す／進めるの可否が出る', JSON.stringify(can));
  await ctx.close();
}

console.log('\n--- F1. Redo（作品全体）: 同期取込でクリア（ローカル同期サーバー） ---');
{
  fs.rmSync(SESSION, { force: true });
  const srv = createServer({ sessionFile: SESSION });
  const addr = await srv.listen(0);
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = [];
  collectPageErrors(page, errs);
  try {
    await page.goto(`http://127.0.0.1:${addr.port}/?as=human&token=${srv.token}`);
    await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
    await pause(900);
    const pid = (await call(page, 'state')).panels[0].id;
    await call(page, 'setPanel', { panelId: pid, prompt: 'x1' });
    await call(page, 'setPanel', { panelId: pid, prompt: 'x2' });
    const other = await call(page, 'project', { action: 'save' });   // x2 の文書
    await call(page, 'undo');                                        // 画面は x1・redo 1件
    check((await stacks(page)).redo === 1, '前提：同期取込前に進める履歴がある');
    // 別の文書をサーバーへ置き、取り込む（同期の自動pushが落ち着くのを待つ）
    await page.waitForFunction(() => !SYNC.applying, null, { timeout: 5000 }).catch(() => {});
    const cur = await (await fetch(`http://127.0.0.1:${addr.port}/api/rev`)).json();
    await fetch(`http://127.0.0.1:${addr.port}/api/doc?token=${srv.token}`, { method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ rev: cur.rev, by: 'other', doc: other.data }) });
    await pause(150);
    await page.evaluate(() => syncPull(true));
    // SSE経由の自動取込と競合しうるので、進める履歴が消えるまで待つ
    await page.waitForFunction(() => redoStack.length === 0, null, { timeout: 5000 }).catch(() => {});
    check((await stacks(page)).redo === 0, '同期取込で進める履歴が消える');
    check(errs.length === 0, '同期経路でJS例外0', errs.join(';'));
  } finally {
    await ctx.close();
    await srv.close();
  }
}

console.log('\n--- F1. 手描きの1ストローク進める ---');
{
  const { ctx, page, errs } = await open();
  await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; document.getElementById('paint-open').click(); });
  await pause(60);
  const box = await page.locator('#paint-canvas').boundingBox();
  const at = (x, y) => [box.x + (x / 1024) * box.width, box.y + (y / 1024) * box.height];
  const stroke = async ([x0, y0], [x1, y1]) => {
    const a = at(x0, y0), b = at(x1, y1);
    await page.mouse.move(a[0], a[1]); await page.mouse.down();
    await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    await page.mouse.move(b[0], b[1]); await page.mouse.up();
    await pause(30);
  };
  await stroke([100, 100], [300, 300]);
  await stroke([700, 100], [900, 300]);
  const n0 = await page.evaluate(() => PAINT_UI.ops.length);
  const png0 = await page.evaluate(() => document.getElementById('paint-canvas').toDataURL());
  check(n0 === 2, '前提：ストローク2本', String(n0));

  await page.click('#paint-back');
  const n1 = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, redo: PAINT_UI.redo.length,
    redoBtn: document.getElementById('paint-redo').disabled }));
  check(n1.ops === 1 && n1.redo === 1 && !n1.redoBtn, '1ストローク戻すでredoへ退避', JSON.stringify(n1));

  await page.click('#paint-redo');
  const n2 = await page.evaluate(() => PAINT_UI.ops.length);
  const png2 = await page.evaluate(() => document.getElementById('paint-canvas').toDataURL());
  check(n2 === 2 && png2 === png0, '1ストローク進めるで同じ絵に復帰', `ops=${n2}`);
  const n3 = await page.evaluate(() => document.getElementById('paint-redo').disabled);
  check(n3, '進めた後は「進める」が無効');

  await stroke([100, 700], [300, 900]);            // 新しいストローク
  check(await page.evaluate(() => PAINT_UI.redo.length) === 0, '新しいストロークで進める履歴が消える');
  await page.evaluate(() => { document.getElementById('paint-cancel').click(); document.getElementById('paint-open').click(); });
  await pause(40);
  const reopen = await page.evaluate(() => ({ ops: PAINT_UI.ops.length, redo: PAINT_UI.redo.length,
    back: document.getElementById('paint-back').disabled, redoBtn: document.getElementById('paint-redo').disabled }));
  check(reopen.ops === 0 && reopen.redo === 0 && reopen.back && reopen.redoBtn, 'モーダル再オープンで下書きと履歴が消える', JSON.stringify(reopen));
  await page.evaluate(() => document.getElementById('paint-cancel').click());
  check(errs.length === 0, '手描きredoでJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- F2. 見出しと作者の行間を半分に（画素で確認） ---');
{
  const { ctx, page, errs } = await open();
  const scan = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { showTitle: true, title: 'コマ割りテンプレートのお知らせ', author: '作：ガチョウ課長' });
    await new Promise(r => setTimeout(r, 120));
    const c = document.getElementById('stage'), ctx2 = c.getContext('2d');
    const W = c.width, margin = state.margin, band = titleTop();
    const y0 = Math.max(0, Math.floor(margin)), y1 = Math.min(c.height, Math.ceil(margin + band));
    const d = ctx2.getImageData(0, y0, W, y1 - y0).data;
    const ink = [];
    for (let ry = 0; ry < y1 - y0; ry++) { let n = 0;
      for (let x = 0; x < W; x++) { const i = (ry * W + x) * 4; if (d[i] < 128 && d[i + 1] < 128 && d[i + 2] < 128) n++; }
      ink.push(n); }
    const runs = []; let s = -1;
    for (let ry = 0; ry < ink.length; ry++) { if (ink[ry] > 0) { if (s < 0) s = ry; } else if (s >= 0) { runs.push([s, ry - 1]); s = -1; } }
    if (s >= 0) runs.push([s, ink.length - 1]);
    return { runs, band };
  });
  const runs = scan.runs.filter(r => r[1] - r[0] >= 2);
  check(runs.length >= 2, '見出し行と作者行の2つが帯の中にある', JSON.stringify(scan));
  if (runs.length >= 2) {
    const gap = runs[1][0] - runs[0][1];
    check(gap < scan.band * 0.35, '2行の間隔が帯の半分程度に詰まっている', `gap=${gap} band=${scan.band}`);
  }
  // 長い見出しでもはみ出さない（fitText の保証）
  const longOk = await page.evaluate(async () => {
    await KomaAPI.call('setPage', { showTitle: true, title: 'あ'.repeat(120), author: '作：'.repeat(30) });
    await new Promise(r => setTimeout(r, 120));
    const c = document.getElementById('stage'), ctx2 = c.getContext('2d');
    const W = c.width, margin = state.margin, band = titleTop();
    const y0 = Math.floor(margin), y1 = Math.min(c.height, Math.ceil(margin + band));
    const d = ctx2.getImageData(0, y0, W, y1 - y0).data;
    let minX = W, maxX = 0;
    for (let ry = 0; ry < y1 - y0; ry++) for (let x = 0; x < W; x++) { const i = (ry * W + x) * 4;
      if (d[i] < 128 && d[i + 1] < 128 && d[i + 2] < 128) { if (x < minX) minX = x; if (x > maxX) maxX = x; } }
    return { minX, maxX, margin, W };
  });
  check(longOk.minX >= longOk.margin - 1 && longOk.maxX <= longOk.W - longOk.margin + 1,
        '長い見出し・作者も紙面の内側に収まる（fitText維持）', JSON.stringify(longOk));
  check(errs.length === 0, 'F2でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- F3. ±付きスライダーの幅 ---');
{
  const { ctx, page, errs } = await open();
  const r = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
    const info = id => { const el = document.getElementById(id); const row = el.closest('.row');
      return { w: Math.round(el.getBoundingClientRect().width), cls: row.className }; };
    return { scale: info('p-scale'), rot: info('p-rot'), bgop: info('p-bgop') };
  });
  check(r.scale.w > 150 && r.rot.w > 150 && r.bgop.w > 150, '絵を調整のスライダーが広い（>150px）', JSON.stringify(r));
  check(/has-numctl/.test(r.scale.cls), '±付きの行が2段レイアウトになる', r.scale.cls);
  const g = await page.evaluate(() => {
    showTab('page');
    const el = document.getElementById('g-gutter');
    return { w: Math.round(el.getBoundingClientRect().width), cls: el.closest('.row').className };
  });
  check(g.w > 150 && /has-numctl/.test(g.cls), 'ページ設定のスライダーも広い', JSON.stringify(g));
  // S9の±1契約は不変
  const plus = await page.evaluate(async () => {
    showTab('sel'); state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const el = document.getElementById('p-scale'); const before = +el.value;
    el.closest('.row').querySelectorAll('.nbtn')[1].click();
    return { before, after: +el.value };
  });
  check(plus.after === plus.before + 1, '±ボタンは1刻みのまま（S9契約）', JSON.stringify(plus));
  check(errs.length === 0, 'F3でJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- F3. coarse（タッチ）・狭幅との共存 ---');
{
  const { ctx, page, errs } = await open({ width: 360, height: 780, touch: true });
  const r = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; showTab('sel'); syncInspector();
    const el = document.getElementById('p-scale');
    return { w: Math.round(el.getBoundingClientRect().width), cls: el.closest('.row').className,
             sw: document.documentElement.scrollWidth, iw: window.innerWidth,
             coarse: window.matchMedia('(pointer:coarse)').matches };
  });
  check(r.coarse && /has-numctl/.test(r.cls) && r.w > 150 && r.sw <= r.iw,
        '360px+coarse でも広いスライダー・横スクロール無し', JSON.stringify(r));
  check(errs.length === 0, 'coarse+narrowでJS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- F4. 文言「画風（作品全体の雰囲気）」 ---');
{
  const { ctx, page } = await open();
  const ja = await page.evaluate(() => {
    showTab('page');
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('画風'));
    const old = [...document.querySelectorAll('h3')].some(x => x.textContent.includes('画風（作品ぜんぶ）'));
    return { text: h ? h.textContent.replace('?', '') : null, old };
  });
  check(ja.text === '画風（作品全体の雰囲気）' && !ja.old, 'JA見出しが新しい文言', JSON.stringify(ja));
  const en = await page.evaluate(async () => {
    (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})();
    await new Promise(r => setTimeout(r, 300));
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('Art style'));
    return { text: h ? h.textContent.replace('?', '') : null };
  });
  check(en.text === 'Art style (whole-work look)', 'EN見出しが対応訳', JSON.stringify(en));
  await ctx.close();
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
