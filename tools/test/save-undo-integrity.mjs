/** 保存と「元に戻す」の不具合（#139 の 1）の回帰試験。
 * A. repairObjectLayers（コア）: 壊れた吹き出しの層参照を直す。正しいページには触れない
 * B. 画面で吹き出しを消す（ボタン・Delete キー）と、コマの層に参照が残らない。保存して開き直せる
 * C. すでに壊れて保存された作品も、起動時・読み込みで直して開ける（直した件数を知らせる）
 * D. 前面へ: 画面のボタンで描く順（層の順）が変わる
 * E. 何も変わらない・断られた操作では undo を積まない
 *    （ページ設定の不正な形、背景の同じ選択・上限、画像の落とし込み・上限、層▲▼の端、素材の重複追加、読めない画像のページ層）
 * F. 履歴に載っていなかった操作が1段ずつ積まれ、戻せる
 *    （書体・縦書き・太字・白フチ・はみ出し・効果音の文字・画風のひな型・AI カードの打ち込み）
 * G. コマに収めた吹き出しは、ページの要素の並びに入らない（二重に描かれない）
 * B・C のブラウザへの保存と起動時の復元は、配布サイト版（https）の決まりなので、配布サイト版として開く
 * （HTML を直接開いた版は作品をブラウザに保存しない。#258）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/save-undo-integrity.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { repairObjectLayers, validateSpecPages, MAX_LAYERS_PER_PANEL } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';
import { HOSTED_URL, routeHosted } from './lib/hosted.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

console.log('--- A. repairObjectLayers ---');
{
  const mk = () => ({
    panels: [
      { id: 'p1', layers: [{ id: 'l1', kind: 'object', objectId: 'o1' }, { id: 'l2', kind: 'object', objectId: 'gone' }] },
      { id: 'p2', layers: [{ id: 'l3', kind: 'object', objectId: 'o1' }, { id: 'l4', kind: 'object', objectId: 'o2' }] },
    ],
    objects: [
      { id: 'o1', clip: 0 },          // 正しい（l1）。p2 の l3 は重複
      { id: 'o2', clip: 0 },          // p2 に載っているが clip は 0（食い違い）→ 外して p1 に付け直す
      { id: 'o3', clip: 1 },          // どの層にも無い → p2 に付ける
      { id: 'o4', clip: 5 },          // 無いコマ → ページ直置きにする
    ],
  });
  const pg = mk();
  const r = repairObjectLayers(pg);
  check(r.orphan === 1 && r.duplicate === 1 && r.mismatch === 1, '孤児・重複・食い違いを1件ずつ外す', JSON.stringify(r));
  check(r.attached === 2 && r.detached === 1 && r.total === 6, '層の無い吹き出しは付け直し、付けられなければページへ', JSON.stringify(r));
  check(validateSpecPages([pg]).ok, '直したページは検証を通る', JSON.stringify(validateSpecPages([pg])));
  check(pg.objects[3].clip === -1 && pg.objects[3].keepInPage === true, '無いコマを指す吹き出しはページ直置きになる');
  check(repairObjectLayers(pg).total === 0, '2回目は何も直さない（冪等）');
  const good = { panels: [{ id: 'p1', layers: [{ id: 'l1', kind: 'object', objectId: 'o1' }] }], objects: [{ id: 'o1', clip: 0 }] };
  const before = JSON.stringify(good);
  check(repairObjectLayers(good).total === 0 && JSON.stringify(good) === before, '正しいページには触れない');
  const full = { panels: [{ id: 'p1', layers: Array.from({ length: MAX_LAYERS_PER_PANEL }, (_, i) => ({ id: 't' + i, kind: 'tone', tone: 'dots' })) }],
    objects: [{ id: 'o1', clip: 0 }] };
  const rf = repairObjectLayers(full);
  check(rf.detached === 1 && full.objects[0].clip === -1 && full.panels[0].layers.length === MAX_LAYERS_PER_PANEL,
    '層が満杯のコマには付けず、ページへ出す', JSON.stringify(rf));
  check(repairObjectLayers(null).total === 0 && repairObjectLayers({}).total === 0, '空・不正な入力でも落ちない');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const STUDIO_PATH = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const STUDIO = pathToFileURL(STUDIO_PATH).href;
// hosted：配布サイト版として開く（ブラウザへの保存と起動時の復元を確かめる B・C）
async function open({ hosted = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  if (hosted) await routeHosted(page, STUDIO_PATH);
  else await page.route(/^https?:/, r => r.abort());
  await page.goto(hosted ? HOSTED_URL : STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => new Promise(res => { const q = indexedDB.deleteDatabase('koma-work'); q.onsuccess = q.onerror = q.onblocked = () => res(); }));
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));
  return { ctx, page, errs };
}
async function reopen(page) {
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
}
const U = page => page.evaluate(() => undoStack.length);
// ページのどこかに、無い吹き出しを指す層・食い違う層が無いか
const brokenRefs = page => page.evaluate(() => state.pages.map((pg, pi) => {
  const ids = new Set((pg.objects || []).map(o => o.id));
  return (pg.panels || []).flatMap((p, k) => (p.layers || []).filter(L => L.kind === 'object')
    .filter(L => !ids.has(L.objectId) || (pg.objects.find(o => o.id === L.objectId).clip !== k))
    .map(L => `${pi}:${k}:${L.objectId}`));
}).flat());
const addBalloon = (page, panel, extra = {}) => page.evaluate(async ([panel, extra]) => {
  const st = await KomaAPI.call('state', {});
  const r = await KomaAPI.call('balloon', { action: 'add', panelId: st.panels[panel].id, type: 'bubble', text: 'テスト', ...extra });
  return r.balloonId;
}, [panel, extra]);
const selectObj = (page, id) => page.evaluate(id => {
  const i = state.objects.findIndex(o => o.id === id);
  state.sel = { kind: 'obj', i }; syncInspector(); render(); return i;
}, id);
const selectPanel = (page, i) => page.evaluate(i => { state.sel = { kind: 'panel', i }; syncInspector(); render(); }, i);
const tiny = page => page.evaluate(color => {
  const c = document.createElement('canvas'); c.width = 6; c.height = 6;
  const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 6, 6); return c.toDataURL('image/png');
}, '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0'));

try {
  console.log('--- B. 画面で吹き出しを消しても、層に参照が残らない ---');
  {
    const { ctx, page, errs } = await open({ hosted: true });
    const a = await addBalloon(page, 0), b = await addBalloon(page, 1);
    await selectObj(page, a);
    const u0 = await U(page);
    await page.click('#o-del');
    await page.waitForTimeout(150);
    let r = await page.evaluate(id => ({ has: state.objects.some(o => o.id === id), sel: state.sel }), a);
    check(!r.has, 'ボタンで消える');
    check((await brokenRefs(page)).length === 0, 'ボタンで消したあと、層に参照が残らない', JSON.stringify(await brokenRefs(page)));
    check(await U(page) === u0 + 1, '消すのは undo 1段', `${u0}→${await U(page)}`);
    check(r.sel && r.sel.kind === 'panel' && r.sel.i === 0, '消したあとは元のコマを選ぶ', JSON.stringify(r.sel));
    await page.click('#btn-undo'); await page.waitForTimeout(150);
    r = await page.evaluate(id => state.objects.some(o => o.id === id) && state.panels[0].layers.some(L => L.kind === 'object' && L.objectId === id), a);
    check(r, '元に戻すと吹き出しも層も戻る');

    await selectObj(page, b);
    await page.locator('#stage, canvas').first().focus().catch(() => {});
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    await page.keyboard.press('Delete');
    await page.waitForTimeout(150);
    r = await page.evaluate(id => state.objects.some(o => o.id === id), b);
    check(!r, 'Delete キーで消える');
    check((await brokenRefs(page)).length === 0, 'Delete キーで消したあとも、層に参照が残らない', JSON.stringify(await brokenRefs(page)));
    const pages = await page.evaluate(() => JSON.parse(snapshot()).pages);
    check(validateSpecPages(pages).ok, '消したあとの保存データは検証を通る', JSON.stringify(validateSpecPages(pages)));

    const sv = await page.evaluate(() => KomaAPI.call('project', { action: 'saveBrowser' }));
    check(sv.ok, 'ブラウザに保存できる');
    await reopen(page);
    r = await page.evaluate(() => ({ failed: KOMA_RESTORE_FAILED, objs: state.objects.length, status: document.getElementById('save-status')?.textContent || '' }));
    check(!r.failed && r.objs === 1, '開き直しても作品が開ける（以前は「復元できませんでした」）', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- C. 壊れて保存された作品も、直して開ける ---');
  {
    const { ctx, page, errs } = await open({ hosted: true });
    const a = await addBalloon(page, 0);
    // 以前の不具合で残った「無い吹き出しを指す層」を再現して保存する
    const saved = await page.evaluate(async () => {
      const d = JSON.parse(snapshot());
      d.pages[0].panels[0].layers.push({ id: 'l-ghost', kind: 'object', objectId: 'o-ghost', visible: true });
      const json = JSON.stringify(d);
      const r = await WorkStore.saveLast(json);
      return { ok: r.ok, json };
    });
    check(saved.ok, '壊れた作品を保存できる（再現の準備）');
    // 無いコマを指す吹き出し（直すとページ直置きになる）も混ぜた作品
    const saved2 = await page.evaluate(() => {
      const d = JSON.parse(snapshot());
      const o = { ...d.pages[0].objects[0], id: 'o-stray', clip: 9, panel: 9, text: '迷子' };
      d.pages[0].objects.push(o);
      return JSON.stringify(d);
    });
    await reopen(page);
    let r = await page.evaluate(() => ({ failed: KOMA_RESTORE_FAILED, objs: state.objects.length,
      ghost: state.panels[0].layers.some(L => L.objectId === 'o-ghost'),
      status: document.getElementById('save-status')?.textContent || '' }));
    check(!r.failed && r.objs === 1 && !r.ghost, '起動時の復元で直して開く', JSON.stringify(r));
    check(/1件直しました/.test(r.status), '直した件数を知らせる', r.status);
    r = await page.evaluate(json => KomaAPI.call('project', { action: 'load', data: json }), saved.json);
    check(r.ok && r.repairedLayers === 1, '作業ファイルの読み込みでも直し、件数を返す', JSON.stringify(r));
    check((await brokenRefs(page)).length === 0, '読み込んだあと、層に壊れた参照が無い');
    r = await page.evaluate(() => KomaAPI.call('project', { action: 'loadBrowser' }));
    check(r.ok && r.repairedLayers === 1, 'ブラウザ保存の読み込みでも直す', JSON.stringify(r));
    r = await page.evaluate(json => KomaAPI.call('project', { action: 'load', data: json }), saved2);
    const stray = await page.evaluate(() => {
      const o = state.objects.find(x => x.id === 'o-stray');
      return { ok: !!o, clip: o && o.clip, inEls: P().elements.some(el => el.t === 'object' && el.id === 'o-stray') };
    });
    check(r.ok && r.repairedLayers === 1 && stray.ok && stray.clip === -1 && stray.inEls,
      '無いコマを指す吹き出しはページ直置きにして、描く順の並びにも入れる', JSON.stringify({ r, stray }));
    r = await page.evaluate(() => KomaAPI.call('project', { action: 'load', data: snapshot() }));
    check(r.ok && r.repairedLayers === undefined, '壊れていない作品では repairedLayers を返さない', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- D. 前面へ ---');
  {
    const { ctx, page, errs } = await open();
    const a = await addBalloon(page, 0), b = await addBalloon(page, 0);
    await selectObj(page, a);
    const u0 = await U(page);
    await page.click('#o-front'); await page.waitForTimeout(150);
    const r = await page.evaluate(id => {
      const objs = state.panels[0].layers.filter(L => L.kind === 'object');
      return { last: objs[objs.length - 1].objectId === id, sel: state.sel && state.objects[state.sel.i]?.id === id };
    }, a);
    check(r.last, '前面へで、コマの層でもいちばん上になる（見た目が変わる）');
    check(r.sel, '前面へのあとも同じ吹き出しを選んだまま');
    check(await U(page) === u0 + 1, '前面へは undo 1段');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- E. 何も変わらない・断られた操作では undo を積まない ---');
  {
    const { ctx, page, errs } = await open();
    let u0 = await U(page);
    let r = await page.evaluate(() => KomaAPI.call('setPage', { shape: 'bogus' }));
    check(!r.ok && await U(page) === u0, 'ページ設定で不正な形を断るとき、undo を積まない', `${u0}→${await U(page)}`);
    r = await page.evaluate(() => KomaAPI.call('setPage', { title: '題' }));
    check(r.ok && await U(page) === u0 + 1, 'ページ設定が通れば1段');

    // 背景
    await selectPanel(page, 0);
    const bg = await page.evaluate(() => document.querySelector('#bg-chips .tone[data-bg]:not([data-bg="none"])').dataset.bg);
    u0 = await U(page);
    await page.click(`#bg-chips .tone[data-bg="${bg}"]`);
    check(await U(page) === u0 + 1, '背景を選ぶと1段');
    await page.click(`#bg-chips .tone[data-bg="${bg}"]`);
    check(await U(page) === u0 + 1, '同じ背景をもう一度選んでも積まない', `${u0}→${await U(page)}`);
    // 層を上限まで埋めたコマ
    await page.evaluate(n => {
      const p = state.panels[1]; ensurePanelLayers(p, 1);
      while (p.layers.length < n) p.layers.push({ id: uid('l'), kind: 'tone', tone: 'speed', opacity: 100, visible: true });
    }, MAX_LAYERS_PER_PANEL);
    await selectPanel(page, 1);
    u0 = await U(page);
    const fullBg = await page.evaluate(() => {
      const p = state.panels[1];
      const k = [...document.querySelectorAll('#bg-chips .tone[data-bg]')].map(d => d.dataset.bg)
        .find(k => k !== 'none' && !p.layers.some(L => L.kind === 'tone' && toneGroupOf(L.tone) === (toneGroupOf(k) || '地色')));
      return k;
    });
    await page.click(`#bg-chips .tone[data-bg="${fullBg}"]`);
    r = await page.evaluate(() => ({ n: state.panels[1].layers.length, msg: document.getElementById('msg').textContent }));
    check(await U(page) === u0 && r.n === MAX_LAYERS_PER_PANEL, '層が満杯のコマで背景を断るとき、undo を積まない', JSON.stringify(r));
    check(/層までです/.test(r.msg), '断った理由を出す', r.msg);

    // 画像の落とし込み（満杯のコマ）
    u0 = await U(page);
    const png = await tiny(page);
    await page.evaluate(async src => {
      const blob = await (await fetch(src)).blob();
      loadImageInto(1, new File([blob], 'x.png', { type: 'image/png' }));
    }, png);
    await page.waitForTimeout(500);
    check(await U(page) === u0, '満杯のコマへ画像を落とすのを断るとき、undo を積まない', `${u0}→${await U(page)}`);
    // 画像の落とし込み（空きのあるコマ）は1段
    u0 = await U(page);
    await page.evaluate(async src => {
      const blob = await (await fetch(src)).blob();
      loadImageInto(2, new File([blob], 'y.png', { type: 'image/png' }));
    }, await tiny(page));
    await page.waitForTimeout(500);
    check(await U(page) === u0 + 1, '空きのあるコマへ画像を落とすと1段', `${u0}→${await U(page)}`);

    // 層の▲▼
    r = await page.evaluate(() => {
      const p = state.panels[1], top = p.layers[p.layers.length - 1].id, bottom = p.layers[0].id, mid = p.layers[1].id;
      const u = () => undoStack.length, u0 = u();
      layerAction('up', top, 1); const a = u();
      layerAction('down', bottom, 1); const b = u();
      layerAction('up', mid, 1); const c = u();
      return { u0, a, b, c, moved: p.layers[2].id === mid };
    });
    check(r.a === r.u0 && r.b === r.u0, '層がすでに端のとき、▲▼で undo を積まない', JSON.stringify(r));
    check(r.c === r.u0 + 1 && r.moved, '端でなければ▲で動き、1段', JSON.stringify(r));

    // 素材の重複追加
    const src = await tiny(page);
    u0 = await U(page);
    const r1 = await page.evaluate(src => KomaAPI.call('assets', { action: 'add', src }), src);
    const u1 = await U(page);
    const r2 = await page.evaluate(src => KomaAPI.call('assets', { action: 'add', src }), src);
    check(r1.ok && !r1.deduped && u1 === u0 + 1, '素材を足すと1段', JSON.stringify({ u0, u1, deduped: r1.deduped }));
    check(r2.ok && r2.deduped && await U(page) === u1, '同じ素材をもう一度足しても積まない', JSON.stringify({ u1, now: await U(page), deduped: r2.deduped }));

    // ページ層の画像（読めない画像）
    u0 = await U(page);
    r = await page.evaluate(() => addPageLayerImage('data:image/png;base64,AAAA'));
    check(r === false && await U(page) === u0, '読めない画像をページ層に足さず、undo も積まない', JSON.stringify({ r, u0, now: await U(page) }));
    r = await page.evaluate(src => addPageLayerImage(src), await tiny(page));
    check(r === true && await U(page) === u0 + 1, '読める画像は1段で足す');
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- F. 履歴に載っていなかった操作 ---');
  {
    const { ctx, page, errs } = await open();
    const a = await addBalloon(page, 0);
    await selectObj(page, a);
    const obj = () => page.evaluate(id => JSON.parse(JSON.stringify(state.objects.find(o => o.id === id))), a);
    const undo = async () => { await page.click('#btn-undo'); await page.waitForTimeout(150); await selectObj(page, a); };

    // 書体
    let u0 = await U(page);
    const before = await obj();
    const font = await page.evaluate(cur => [...document.querySelectorAll('#o-font option')].map(o => o.value).find(v => v !== (cur || 'sans')), before.font);
    await page.selectOption('#o-font', font);
    check(await U(page) === u0 + 1 && (await obj()).font === font, '書体を変えると1段', `${u0}→${await U(page)}`);
    await undo();
    check(((await obj()).font || 'sans') === (before.font || 'sans'), '元に戻すと書体が戻る');

    for (const [id, key] of [['#o-vertical', 'vertical'], ['#o-bold', 'bold'], ['#o-edge', 'edge']]) {
      u0 = await U(page);
      const v0 = !!(await obj())[key];
      await page.click(id);
      check(await U(page) === u0 + 1 && !!(await obj())[key] === !v0, `${key} を切り替えると1段`, `${u0}→${await U(page)}`);
      await undo();
      check(!!(await obj())[key] === v0, `元に戻すと ${key} が戻る`);
    }

    // はみ出し（コマの中 → ページの中 → 同じ値）
    u0 = await U(page);
    await page.selectOption('#o-clip', 'page');
    let c = await obj();
    check(await U(page) === u0 + 1 && c.clip === -1 && c.keepInPage === true, 'はみ出しを変えると1段', `${u0}→${await U(page)}`);
    await page.evaluate(() => { $('o-clip').value = 'page'; $('o-clip').onchange(); });
    check(await U(page) === u0 + 1, '同じはみ出しを選び直しても積まない');
    await undo();
    c = await obj();
    check(c.clip === 0, '元に戻すとコマの中へ戻る', JSON.stringify({ clip: c.clip }));

    // 効果音の文字（描き文字を選んで）
    const fx = await addBalloon(page, 1, { type: 'fx', text: 'ドン' });
    await page.evaluate(() => {
      const d = document.querySelector('#fx-words'); const pal = d && d.closest('.palette, details, .tabpane');
      if (pal && pal.tagName === 'DETAILS') pal.open = true;
    });
    await selectObj(page, fx);
    const w = await page.evaluate(() => [...document.querySelectorAll('#fx-words button')].map(b => b.dataset.w).find(w => w !== 'ドン'));
    u0 = await U(page);
    await page.evaluate(w => document.querySelector(`#fx-words button[data-w="${w}"]`).click(), w);
    let t = await page.evaluate(id => state.objects.find(o => o.id === id).text, fx);
    check(await U(page) === u0 + 1 && t === w, '効果音の文字を選ぶと1段', `${u0}→${await U(page)} ${t}`);
    await page.evaluate(w => document.querySelector(`#fx-words button[data-w="${w}"]`).click(), w);
    check(await U(page) === u0 + 1, '同じ文字をもう一度選んでも積まない');
    await page.click('#btn-undo'); await page.waitForTimeout(150);
    t = await page.evaluate(id => state.objects.find(o => o.id === id).text, fx);
    check(t === 'ドン', '元に戻すと効果音の文字が戻る', t);

    // 画風のひな型
    await page.evaluate(() => { state.style = '自分で書いた画風'; $('g-style').value = state.style; syncStyleChips(); });
    const preset = await page.evaluate(() => [...document.querySelectorAll('#style-chips [data-style]')].map(b => b.dataset.style).find(s => s));
    u0 = await U(page);
    await page.evaluate(s => [...document.querySelectorAll('#style-chips [data-style]')].find(b => b.dataset.style === s).click(), preset);
    check(await U(page) === u0 + 1 && await page.evaluate(() => state.style) === preset, '画風のひな型を選ぶと1段');
    await page.evaluate(s => [...document.querySelectorAll('#style-chips [data-style]')].find(b => b.dataset.style === s).click(), preset);
    check(await U(page) === u0 + 1, '同じひな型をもう一度選んでも積まない');
    await page.click('#btn-undo'); await page.waitForTimeout(150);
    check(await page.evaluate(() => state.style) === '自分で書いた画風', '元に戻すと書いてあった画風の文が戻る');

    // AI カードの打ち込み: 欄ごとに編集の開始で1回
    await page.evaluate(() => KomaAPI.call('project', { action: 'ui', mode: 'ai' }));
    await page.waitForTimeout(300);
    const ta = page.locator('#ai-cards textarea[data-field="prompt"]').first();
    u0 = await U(page);
    await ta.click();
    await page.keyboard.type('走る', { delay: 10 });
    const u1 = await U(page);
    check(u1 === u0 + 1, 'AI カードに打ち込むと1段（1文字ごとには積まない）', `${u0}→${u1}`);
    await page.evaluate(() => document.activeElement.blur());
    await page.locator('#ai-cards textarea[data-field="prompt"]').first().click();
    await page.keyboard.type('犬', { delay: 10 });
    check(await U(page) === u1 + 1, '欄を離れてまた打てば、別の1段', `${u1}→${await U(page)}`);
    await page.click('#btn-undo'); await page.waitForTimeout(200);
    const pr = await page.evaluate(() => state.panels[0].prompt || '');
    check(!pr.includes('犬') && pr.includes('走る'), '元に戻すと、2回目の打ち込みだけ戻る', pr);
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- G. コマに収めた吹き出しは二重に描かない ---');
  {
    const { ctx, page, errs } = await open();
    const a = await addBalloon(page, 0);
    const draws = () => page.evaluate(id => {
      let n = 0; const orig = drawObject;
      drawObject = function (c, o) { if (o.id === id) n++; return orig.apply(this, arguments); };
      try { render(); } finally { drawObject = orig; }
      return { n, inEls: P().elements.some(el => el.t === 'object' && el.id === id) };
    }, a);
    await page.evaluate(id => KomaAPI.call('balloon', { action: 'set', balloonId: id, clip: 'free' }), a);
    let r = await draws();
    check(r.n === 1 && r.inEls, '自由配置の吹き出しはページの並びで1回描く', JSON.stringify(r));
    await page.evaluate(id => KomaAPI.call('balloon', { action: 'set', balloonId: id, clip: 'panel' }), a);
    r = await draws();
    check(r.n === 1 && !r.inEls, 'コマへ収め直すと並びから外れ、1回だけ描く（以前は2回）', JSON.stringify(r));
    // 画面の「はみ出し」でも同じ
    await selectObj(page, a);
    await page.selectOption('#o-clip', '-1');
    await page.selectOption('#o-clip', '0');
    r = await draws();
    check(r.n === 1 && !r.inEls, '画面で自由配置→コマへ戻しても1回だけ描く', JSON.stringify(r));
    // 以前の不具合で並びに残ったまま保存された作品も、開くと直る
    const json = await page.evaluate(id => {
      const d = JSON.parse(snapshot());
      d.pages[0].elements.push({ t: 'object', id });
      return JSON.stringify(d);
    }, a);
    await page.evaluate(json => KomaAPI.call('project', { action: 'load', data: json }), json);
    r = await draws();
    check(r.n === 1 && !r.inEls, '並びに残ったまま保存された作品も、開くと1回だけ描く', JSON.stringify(r));
    check(errs.length === 0, 'ページエラーなし', errs.join(' / '));
    await ctx.close();
  }
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
