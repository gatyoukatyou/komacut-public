// 実機フィードバック第2弾 PR-A: 右クリックのコンテキストメニュー＋アイコンモードの見つけやすさ。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.env.KOMA_CTX_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-ctx-'));
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };
const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
async function open({ width = 1440, height = 1000, touch = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: !!touch, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  return { ctx, page, errs };
}
const call = (page, v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
const ctxClick = (page, act) => page.evaluate(a => { const b = document.querySelector(`#ctx-menu [data-act="${a}"]`); if (b) b.click(); }, act);
const menuState = page => page.evaluate(() => {
  const m = document.getElementById('ctx-menu');
  const r = m.getBoundingClientRect();
  return { open: m && !m.hidden, left: Math.round(r.left), top: Math.round(r.top),
           acts: [...m.querySelectorAll('button')].map(b => b.dataset.act) };
});
// パネル中心のクライアント座標
const panelClient = page => page.evaluate(() => {
  const q = panelShape(0); let x = 0, y = 0; for (const p of q) { x += p[0]; y += p[1]; } x /= q.length; y /= q.length;
  const r = document.getElementById('stage').getBoundingClientRect();
  const k = VIEW.k || 1, t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
  const dx = x - PW() / 2, dy = y - PH() / 2;
  return [r.left + r.width / 2 + (dx * co - dy * si) * k, r.top + r.height / 2 + (dx * si + dy * co) * k];
});
async function setup(page) {
  await page.evaluate(async (IMG) => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, layers: [
      { id: 'a', kind: 'image', src: IMG, sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, visible: true, clip: true },
      { id: 'b', kind: 'image', src: IMG, sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, visible: true, clip: true },
      { id: 't1', kind: 'tone', tone: 'white', opacity: 100, visible: true },
    ] });
  }, IMG);
}
const layerIds = page => page.evaluate(() => state.panels[0].layers.map(l => l.id));

console.log('\n--- 1. 右クリックでメニューが開く（一発削除の廃止） ---');
{
  const { ctx, page, errs } = await open();
  await setup(page);
  const [x, y] = await panelClient(page);
  const u0 = await page.evaluate(() => undoStack.length);
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(120);
  const m = await menuState(page);
  check(m.open && m.acts.join(',') === 'delete,erase,front,back,vis,bgdel,select', 'メニューが開き、項目が揃う', JSON.stringify(m.acts));
  check((await layerIds(page)).join(',') === 'a,b,t1', '右クリックしただけでは何も消えない（一発削除を廃止）', (await layerIds(page)).join(','));
  check(await page.evaluate(() => undoStack.length) === u0, '開いただけではundoを積まない');
  check(await page.evaluate(() => state.sel && state.sel.kind === 'panel' && state.selLayer === 'b'), '右クリックでコマと画像層が選択される');
  // 枠外クリックで閉じる
  await page.mouse.click(x + 300, y + 300);
  await page.waitForTimeout(80);
  check(!(await menuState(page)).open, '枠外クリックで閉じる');
  await ctx.close();
  check(errs.length === 0, 'JS例外0', errs.join(';'));
}

console.log('\n--- 2. メニュー項目の動作（前面/背面/非表示/外す/選択） ---');
{
  const { ctx, page } = await open();
  await setup(page);
  const [x, y] = await panelClient(page);
  const openMenu = async () => { await page.mouse.click(x, y, { button: 'right' }); await page.waitForTimeout(80); return page.evaluate(() => state.selLayer); };
  // 背面へ（メニューが対象にした層が最背面へ）
  let target = await openMenu();
  await ctxClick(page, 'back');
  await page.waitForTimeout(200);
  check((await layerIds(page))[0] === target, '「背面へ」で最背面へ移動', `${target} → ${(await layerIds(page)).join(',')}`);
  // 前面へ（対象層が最前面＝末尾へ）
  target = await openMenu();
  await ctxClick(page, 'front');
  await page.waitForTimeout(200);
  check((await layerIds(page)).slice(-1)[0] === target, '「前面へ」で最前面へ移動', `${target} → ${(await layerIds(page)).join(',')}`);
  // 非表示へ（対象層の visible を反転。ラベルも状態に合う）
  target = await openMenu();
  const before1 = await page.evaluate(id => state.panels[0].layers.find(l => l.id === id).visible, target);
  const lab1 = await page.evaluate(() => document.querySelector('#ctx-menu [data-act="vis"]').textContent);
  await ctxClick(page, 'vis');
  await page.waitForTimeout(200);
  const after1 = await page.evaluate(id => state.panels[0].layers.find(l => l.id === id).visible, target);
  check(lab1 === (before1 ? '非表示にする' : '表示する') && after1 === !before1,
        '表示/非表示の切替とラベル', `${target} ${before1}→${after1} label=${lab1}`);
  // 外す
  target = await openMenu();
  await ctxClick(page, 'delete');
  await page.waitForTimeout(200);
  check(!(await layerIds(page)).includes(target), '「この画像を外す」で消える', `${target} → ${(await layerIds(page)).join(',')}`);
  // 選択中にする（メニューが閉じ、選択が残る）
  await openMenu();
  await ctxClick(page, 'select');
  await page.waitForTimeout(120);
  check(!(await menuState(page)).open && await page.evaluate(() => !!state.selLayer), '「選択中にする」で閉じて選択が残る');
  await ctx.close();
}

console.log('\n--- 3. 背景だけ外す（メニュー経由・既存挙動） ---');
{
  const { ctx, page } = await open();
  await setup(page);
  const [x, y] = await panelClient(page);
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(80);
  await ctxClick(page, 'bgdel');
  await page.waitForTimeout(300);
  const st = await page.evaluate(() => {
    const L = state.panels[0].layers;
    return { tones: L.filter(l => l.kind === 'tone').length, imgs: L.filter(l => l.kind === 'image').length };
  });
  check(st.tones === 0 && st.imgs === 1, 'トーン全層＋最下画像だけ外れる（現行どおり）', JSON.stringify(st));
  await ctx.close();
}

console.log('\n--- 4. Esc / スクロール / 吹き出し・コマ外 ---');
{
  const { ctx, page } = await open();
  await setup(page);
  const [x, y] = await panelClient(page);
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(80);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  check(!(await menuState(page)).open, 'Escで閉じる');
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  await page.waitForTimeout(80);
  check(!(await menuState(page)).open, 'スクロールで閉じる');
  // 吹き出しの上は既定メニュー（自前メニューを出さない）
  await page.evaluate(async () => { const r = await KomaAPI.call('balloon', { action:'add', panelId: state.panels[0].id, type: 'bubble', text: 'X', clip: 'free' }); });
  const bo = await page.evaluate(() => { const o = state.objects[0]; return [o.x + o.w / 2, o.y + o.h / 2]; });
  const bc = await page.evaluate(([px, py]) => { const r = document.getElementById('stage').getBoundingClientRect(); const k = VIEW.k; const dx = px - PW() / 2, dy = py - PH() / 2; return [r.left + r.width / 2 + dx * k, r.top + r.height / 2 + dy * k]; }, bo);
  await page.mouse.click(bc[0], bc[1], { button: 'right' });
  await page.waitForTimeout(150);
  check(!(await menuState(page)).open, '吹き出し上ではメニューを出さない（既定メニュー）');
  await ctx.close();
}

console.log('\n--- 5. アイコンモードの見つけやすさ（ヘッダー＋初回ヒント） ---');
{
  const { ctx, page, errs } = await open();
  const has = await page.evaluate(() => !!document.getElementById('btn-icons'));
  check(has, 'ヘッダーに常設ボタン #btn-icons がある');
  // 初回ヒント（読み込み約400ms後に1回出る）
  await page.waitForTimeout(700);
  const hint = await page.evaluate(() => ({ flag: UIPREF.iconModeHinted === true, msg: document.getElementById('msg').textContent }));
  check(hint.flag && /⇱|キー/.test(hint.msg), '初回ヒントが1回表示され、フラグが保存される', JSON.stringify(hint));
  await page.click('#btn-icons');
  check(await page.evaluate(() => document.body.classList.contains('icon-mode')), 'ヘッダーボタンでアイコンモードに入る');
  check(await page.evaluate(() => document.getElementById('btn-icons').classList.contains('on')), 'ヘッダーボタンがon表示');
  await page.click('#btn-icons');
  check(!(await page.evaluate(() => document.body.classList.contains('icon-mode'))), 'もう一度で戻る');
  await page.reload(); await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(700);
  const again = await page.evaluate(() => document.getElementById('msg').textContent);
  check(!/⇱/.test(again), '2回目はヒントを出さない', again.slice(0, 30));
  check(errs.length === 0, 'JS例外0', errs.join(';'));
  await ctx.close();
}

console.log('\n--- 6. coarse（タッチ）でもメニューが開く・タップで選べる ---');
{
  const { ctx, page } = await open({ width: 1024, height: 900, touch: true });
  await setup(page);
  const [x, y] = await panelClient(page);
  await page.mouse.click(x, y, { button: 'right' });
  await page.waitForTimeout(120);
  const m = await menuState(page);
  check(m.open, 'coarseでも右クリックで開く', JSON.stringify(m.acts));
  await ctx.close();
}

await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
