/**
 * 編集導線の回帰試験（Issue #20 の画面改善）。
 *
 *   S7 レイヤー欄が「選択中」タブの最上部（選択見出しの直下）にあり、層ごとに不透明度を変えられる
 *   S8 素材タブに切り替えず、その場でストックから選択コマへ追加できる（対象コマは開いた時に固定）
 *   S5 コマの形の調整モードに、現在モード表示と「調整を完了して内容を編集」がある
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/inspector-ux.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { openHosted } from './lib/hosted.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ locale:'ja-JP', viewportSize: { width: 1440, height: 900 } });
page.on('pageerror', e => console.log('  PAGEERROR', e.message));

// 自動保存に乗ることも見るので、配布サイト版（https）として開く（HTML を直接開いた版は作品をブラウザに保存しない。#258）
await openHosted(page, STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

const red = await page.evaluate(() => {
  const cv=document.createElement('canvas'); cv.width=cv.height=16;
  const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16);
  return cv.toDataURL('image/png');
});

// 素材を1件用意し、2コマのテンプレに画像層を2つ入れる
await page.evaluate(async (red) => {
  const add = await KomaAPI.call('assets', { action:'add', src:red, prompt:'red' });
  await KomaAPI.call('applyTemplate', { templateId:'tb', keepContent:false });
  const st = await KomaAPI.call('state');
  await KomaAPI.call('setPanel', { panelId:st.panels[0].id, imageDataUrl:red });
  await KomaAPI.call('setPanel', { panelId:st.panels[0].id, imageDataUrl:red });
  window.Studio.state.sel = { kind:'panel', i:0 };
  syncInspector();
}, red);

console.log('\n--- S7. レイヤー欄は選択見出しの直下にある ---');
{
  const pos = await page.evaluate(() => ({
    next: document.getElementById('sel-bar').nextElementSibling && document.getElementById('sel-bar').nextElementSibling.id,
    visible: getComputedStyle(document.getElementById('layers-box')).display !== 'none',
    rows: document.querySelectorAll('#layers .lay').length,
    ops: document.querySelectorAll('#layers .layop').length,
    forLabel: document.getElementById('layers-for').textContent.trim() }));
  check(pos.next === 'layers-box', '選択見出しの直後にレイヤー欄がある', JSON.stringify(pos.next));
  check(pos.visible, 'レイヤー欄が見えている（畳み設定に埋もれない）');
  check(pos.rows >= 2 && pos.ops >= 2, '画像層が並び、層ごとに不透明度スライダーがある', JSON.stringify(pos));
  check(pos.forLabel === 'コマ 1', '選択中のコマ番号を表示する', pos.forLabel);
}

console.log('\n--- S7. 不透明度を変えても一覧が消えない／コマ切替で一致する ---');
{
  const r = await page.evaluate(() => {
    const sl = document.querySelector('#layers .layop');
    const before = document.querySelectorAll('#layers .lay').length;
    const lid = sl.dataset.op;
    sl.value = 30;
    sl.dispatchEvent(new Event('input', { bubbles:true }));
    sl.dispatchEvent(new Event('change', { bubbles:true }));
    const L = window.Studio.state.panels[0].layers.find(x => x.id === lid);
    return { opacity: L && L.opacity, before, after: document.querySelectorAll('#layers .lay').length };
  });
  check(r.opacity === 30, 'スライダーで選択層の不透明度が変わる', JSON.stringify(r));
  check(r.before === r.after, '不透明度の変更でレイヤー一覧が消えない（ドラッグが途切れない）', JSON.stringify(r));

  const sw = await page.evaluate(() => {
    window.Studio.state.sel = { kind:'panel', i:1 };
    syncInspector();
    return document.getElementById('layers-for').textContent.trim();
  });
  check(sw === 'コマ 2', 'コマを切り替えると一覧の対象も切り替わる', sw);
}

console.log('\n--- S7. 不透明度が undo と自動保存に乗る ---');
{
  const r = await page.evaluate(async () => {
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();   // 対象をコマ1に戻す
    const sl = document.querySelector('#layers .layop');
    const lid = sl.dataset.op;
    const prev = window.Studio.state.panels[0].layers.find(x => x.id === lid).opacity;
    sl.value = 37;
    sl.dispatchEvent(new Event('input', { bubbles:true }));
    sl.dispatchEvent(new Event('change', { bubbles:true }));
    await new Promise(r => setTimeout(r, 1900));            // 自動保存の待ち
    let saved = null; try { saved = JSON.parse(localStorage.getItem('koma-studio') || 'null'); } catch (_){}
    const readOp = doc => {
      const pages = (doc && doc.pages) || [{ panels: doc && doc.panels }];
      for (const pg of pages) for (const pp of ((pg && pg.panels) || [])) {
        const L = ((pp.layers) || []).find(x => x.id === lid); if (L) return L.opacity;
      }
      return undefined;
    };
    const savedOp = saved ? readOp(saved) : undefined;
    document.getElementById('btn-undo').click();
    await new Promise(r => setTimeout(r, 400));
    const afterUndo = window.Studio.state.panels[0].layers.find(x => x.id === lid).opacity;
    return { lid, prev, savedOp, afterUndo };
  });
  check(r.savedOp === 37, '不透明度の変更が自動保存に乗る', JSON.stringify(r));
  check(r.afterUndo === r.prev, '不透明度の変更を undo で戻せる', JSON.stringify(r));
}

console.log('\n--- S8. 素材タブへ行かず、その場でストックからコマへ追加 ---');
{
  const open = await page.evaluate(() => {
    window.Studio.state.sel = { kind:'panel', i:0 };
    syncInspector();
    document.getElementById('p-stock').click();
    return { hidden: document.getElementById('stock-picker').hidden,
             thumbs: document.querySelectorAll('#picker-grid .stock').length,
             info: document.getElementById('picker-info').textContent };
  });
  check(!open.hidden, '「ストックから追加」でピッカーが開く', JSON.stringify(open));
  check(open.thumbs >= 1, 'サムネイルが並ぶ', JSON.stringify(open));

  const add = await page.evaluate(async () => {
    const before = window.Studio.state.panels[0].layers.filter(L=>L.kind==='image').length;
    document.querySelector('#picker-grid button[data-id]').click();
    await new Promise(r => setTimeout(r, 500));
    return { before, after: window.Studio.state.panels[0].layers.filter(L=>L.kind==='image').length,
             hidden: document.getElementById('stock-picker').hidden,
             msg: document.getElementById('picker-msg').textContent };
  });
  check(add.after === add.before + 1, '選んだ素材がコマに1層追加される', JSON.stringify(add));
  check(/✅/.test(add.msg), '追加できたことを表示する', add.msg);
}

console.log('\n--- S8. 表示中に別のコマを選んでも、開いた時のコマへ入る ---');
{
  const r = await page.evaluate(async () => {
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    document.getElementById('p-stock').click();
    // ピッカー表示中に別のコマへ切り替える
    window.Studio.state.sel = { kind:'panel', i:1 }; syncInspector();
    const before0 = window.Studio.state.panels[0].layers.filter(L=>L.kind==='image').length;
    const before1 = window.Studio.state.panels[1].layers.filter(L=>L.kind==='image').length;
    document.querySelector('#picker-grid button[data-id]').click();
    await new Promise(r => setTimeout(r, 500));
    return { before0, before1,
             after0: window.Studio.state.panels[0].layers.filter(L=>L.kind==='image').length,
             after1: window.Studio.state.panels[1].layers.filter(L=>L.kind==='image').length };
  });
  check(r.after0 === r.before0 + 1 && r.after1 === r.before1,
        '開いた時のコマへ入り、切替後のコマへは入らない', JSON.stringify(r));
}

console.log('\n--- S8. 空のストックと Esc で閉じる ---');
{
  const empty = await page.evaluate(() => {
    window.Studio.state.assets = []; renderStock();
    window.Studio.state.sel = { kind:'panel', i:0 }; syncInspector();
    document.getElementById('p-stock').click();
    const info = document.getElementById('picker-info').textContent;
    document.dispatchEvent(new KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
    return { info, hidden: document.getElementById('stock-picker').hidden };
  });
  check(/空/.test(empty.info), '空のときは理由を出す', empty.info);
  check(empty.hidden, 'Escで閉じる', JSON.stringify(empty));
}

console.log('\n--- S5. 形の編集（Phase 4 二段選択。旧 #rig-on/#mode-banner/#rig-done は廃止） ---');
{
  const before = await page.evaluate(() => ({
    active: !!(window.Studio.FRAME && window.Studio.FRAME.active),
    gone: ['rig-on','rig-done','rig-done2','mode-banner'].map(id => !!document.getElementById(id)),
    hudHidden: document.getElementById('frame-hud').hidden }));
  check(before.active === false && before.gone.every(v => v === false) && before.hudHidden,
    '通常時は形の編集ではない／旧IDは削除済み／HUDは隠れている', JSON.stringify(before));

  const on = await page.evaluate(() => {
    // 二段選択：同じコマを2回叩く（1回目=選択、2回目=形の編集へ）は座標依存なのでAPIで入る
    const ok = window.Studio.enterFrameEdit(0);
    return { ok, active: window.Studio.FRAME.active, hudHidden: document.getElementById('frame-hud').hidden,
             how: getComputedStyle(document.getElementById('pal-how')).display,
             shape: getComputedStyle(document.getElementById('pal-shape')).display,
             fix: getComputedStyle(document.getElementById('pal-fix')).display,
             hist: getComputedStyle(document.getElementById('pal-hist')).display,
             status: document.getElementById('sb-left').textContent };
  });
  check(on.ok === true && on.active === true && !on.hudHidden, '形の編集に入るとHUDが出る', JSON.stringify(on));
  check(on.how === 'flex' && on.shape === 'flex' && on.fix === 'flex' && on.hist === 'flex',
    '形の編集中は4パレット（動かし方/コマの形/固定/形の履歴）が出る',
    JSON.stringify({ how:on.how, shape:on.shape, fix:on.fix, hist:on.hist }));
  check(/形の編集中/.test(on.status), '状態バーが操作の手引きに差し替わる', on.status);

  const off = await page.evaluate(() => {
    window.Studio.cancelFrameEdit();
    return { active: window.Studio.FRAME.active, hudHidden: document.getElementById('frame-hud').hidden,
             how: getComputedStyle(document.getElementById('pal-how')).display };
  });
  check(off.active === false && off.hudHidden && off.how === 'none', '取り消しで形の編集を抜け、HUD・パレットも隠れる', JSON.stringify(off));

  const selectable = await page.evaluate(() => {
    const row = document.querySelector('#layers .lay');
    if (row) row.click();
    return window.Studio.state.sel;
  });
  check(selectable && selectable.kind === 'panel', '取り消し後にレイヤー選択ができる（内容編集に戻れる）', JSON.stringify(selectable));
}

await browser.close();
console.log(`\n${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
