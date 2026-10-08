/** 吹き出しの文字の大きさ（#159・#164 の 3）の試験。
 * 要望：「吹き出しの大きさを変えたら、文字の大きさも自動で合わせてほしい」「AI が入れる台詞の吹き出しと文字が大きすぎる」
 *        「もう少し文字を小さくしたい」
 * A. core：足すときの文字の大きさ（手で足す＝最大 32・AI の構成と spec＝最大 26。コマの幅と高さに合わせる）。以前（44・38）より小さい
 * B. 手で足す・AI の構成で入れる吹き出しが、以前より小さい（AI の台詞はコマの幅の半分に収まる）
 * C. 紙面の角のつまみ：文字ごと拡大・縮小（1行の文字数・行間は保つ・左上は動かない・自動の大きさは保つ・元に戻すは1段）。
 *    Alt を押しながらなら、以前どおり枠だけ。描き文字は今までどおり文字ごと
 * D. 文字サイズの上限は今までどおり（スライダー 10〜400。#20 の指摘で 90 から引き上げたもの）。操作層も狭めない
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/balloon-size-159.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { addBalloonSize, planBalloonSize, BALLOON_SIZE_ADD_MAX, BALLOON_SIZE_PLAN_MAX, RANGES } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. core ---');
{
  const oldAdd = w => Math.round(Math.min(44, w / 7)), oldPlan = bw => Math.round(Math.min(38, bw / 11));
  check(BALLOON_SIZE_ADD_MAX === 32 && BALLOON_SIZE_PLAN_MAX === 26, '上限：手で足す 32（以前 44）・AI の構成と spec 26（以前 38）');
  check([420, 300, 200].every(w => addBalloonSize(w) <= 32 && addBalloonSize(w) < oldAdd(w)), '手で足す大きさは以前より小さい', JSON.stringify([420, 300, 200].map(w => [addBalloonSize(w), oldAdd(w)])));
  const cases = [[1000, 420], [330, 300], [1000, 200], [500, 900], [1000, 140]];   // 最後は背の低いコマ（高さで決まる）
  check(cases.every(([w, h]) => planBalloonSize(w, h) <= 26 && planBalloonSize(w, h) < oldPlan(w) && planBalloonSize(w, h) <= h / 7 + 0.5),
    'AI の構成の大きさは以前より小さく、コマの高さにも合わせる', JSON.stringify(cases.map(([w, h]) => [planBalloonSize(w, h), oldPlan(w)])));
  check(planBalloonSize(1000, 140) === 20, '背の低いコマでは、コマの高さ（1/7）で小さくなる', String(planBalloonSize(1000, 140)));
  check(addBalloonSize(10) === RANGES.balloonSize.min && planBalloonSize(10, 10) === RANGES.balloonSize.min, '小さすぎるときは範囲の下限');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;

try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);

  console.log('--- B. 足すときの大きさ ---');
  const b = await page.evaluate(() => {
    state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const hand = addObject('bubble');
    const pb = bbox(panelShape(0));
    const ai = addObjectSilent('bubble', 'じゃあ…田中さんちの猫今どこにいる？', pb, 0, 1, 0);
    render();
    return { hand: hand.size, ai: ai.size, aiW: Math.round(ai.w), panelW: Math.round(pb.w), cols: ai.cols };
  });
  check(b.hand <= 32 && b.ai <= 26, '手で足す文字は 32 以下、AI の構成で入れる台詞は 26 以下', JSON.stringify(b));
  check(b.aiW < b.panelW * 0.6, 'AI の台詞の吹き出しは、コマの幅の 6 割に収まる（以前は半分を超えていた）', JSON.stringify(b));

  console.log('--- C. 角のつまみ ---');
  // 手で足した吹き出し（いちばん手前）を選ぶ
  const toScreen = async (x, y) => { const box = await page.locator('#stage').boundingBox(); const k = await page.evaluate(() => ({ W: PW(), H: PH() })); return [box.x + x / k.W * box.width, box.y + y / k.H * box.height]; };
  const pick = () => page.evaluate(() => { const i = state.objects.findIndex(o => o.type === 'bubble'); state.sel = { kind: 'obj', i }; syncInspector(); render(); const o = state.objects[i]; return { x: o.x, y: o.y, w: o.w, h: o.h, size: o.size, cols: o.cols, lh: o.lh, autoFit: o.autoFit }; });
  const cur = () => page.evaluate(() => { const o = state.objects[state.sel.i]; return { x: o.x, y: o.y, w: o.w, h: o.h, size: o.size, cols: o.cols, lh: o.lh, autoFit: o.autoFit, field: document.getElementById('o-size-v').textContent, undo: undoStack.length }; });
  const dragHandle = async (o, dx, dy, alt = false) => {
    const [sx, sy] = await toScreen(o.x + o.w, o.y + o.h), [ex, ey] = await toScreen(o.x + o.w + dx, o.y + o.h + dy);
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(ex, ey, { steps: 10 }); await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
    await page.waitForTimeout(100);
  };
  const o0 = await pick();
  const u0 = (await cur()).undo;
  await dragHandle(o0, o0.w * 0.5, o0.h * 0.5);
  const o1 = await cur();
  const k = o1.size / o0.size;
  check(o1.size > o0.size && Math.abs(o1.w / o0.w - k) < 0.03 && Math.abs(o1.h / o0.h - k) < 0.03, '角のつまみを外へ引くと、文字ごと大きくなる（枠と文字が同じ割合）', JSON.stringify({ o0, o1 }));
  check(Math.abs(o1.x - o0.x) < 0.5 && Math.abs(o1.y - o0.y) < 0.5 && o1.cols === o0.cols && o1.lh === o0.lh && o1.autoFit === o0.autoFit,
    '左上は動かず、1行の文字数・行間・自動の大きさは保つ', JSON.stringify({ o0, o1 }));
  check(o1.field === String(o1.size) && o1.undo === u0 + 1, '文字サイズの欄も同じ数になり、元に戻すは1段', JSON.stringify(o1));
  await dragHandle(o1, -o1.w * 0.4, -o1.h * 0.4);
  const o2 = await cur();
  check(o2.size < o1.size, '内へ押すと、文字ごと小さくなる', JSON.stringify({ o1: o1.size, o2: o2.size }));
  await dragHandle(o2, 80, 40, true);
  const o3 = await cur();
  check(o3.size === o2.size && o3.w > o2.w && o3.autoFit === false, 'Alt を押しながらなら、以前どおり枠だけが変わる（文字の大きさはそのまま）', JSON.stringify({ o2, o3 }));
  const f0 = await page.evaluate(() => { const o = addObject('fx'); render(); return { x: o.x, y: o.y, w: o.w, h: o.h, size: o.size }; });
  await dragHandle(f0, f0.w * 0.5, f0.h * 0.5);
  const f1 = await cur();
  check(f1.size > f0.size, '描き文字は今までどおり、つまみで文字ごと大きくなる', JSON.stringify({ f0: f0.size, f1: f1.size }));

  console.log('--- D. 範囲 ---');
  const d = await page.evaluate(async () => {
    const el = document.getElementById('o-size').closest('.row').querySelector('.ninp');   // 目盛りは対数（#164 の 3）。範囲は数字の欄で見る
    const i = state.objects.findIndex(o => o.type === 'bubble');
    const r = await KomaAPI.call('balloon', { action: 'set', balloonId: state.objects[i].id, size: 200 });
    return { min: el.min, max: el.max, api: r.ok, size: state.objects[i].size };
  });
  check(d.min === '10' && d.max === '400', '文字サイズのスライダーの範囲は今までどおり 10〜400（#20 で引き上げた上限を下げない）', JSON.stringify(d));
  check(d.api && d.size === 200, '操作層は狭めない（スライダーの範囲より大きい 200 も今までどおり受け付ける）', JSON.stringify(d));
  const hint = await page.evaluate(() => { setLang('en'); const t = document.querySelector('#ins-obj .card p.hint').textContent.trim(); setLang('ja'); return t; });
  check(/corner handle/.test(hint), '案内（角のつまみ・Alt）は英語の画面でも出る', hint);
  check(errs.length === 0, 'ページの例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
