/** Phase 8（ui/state）選択の引き継ぎ・配置の保存・moveContent（設計書 §5/§8）。
 * A. 選択状態の引き継ぎ（§5-1）: モード切替で選択中のコマが失われない（両方向）。無ければ解除
 * B. パレット配置の保存（§5-2/§8）: 名前付きで保存・呼び出し・削除。localStorage（UIPREF）に置き、作品ファイルに含めない
 * C. 旧データ互換: 配置情報が無い localStorage / 保存データでも起動・保存できる
 * D. pages {action:'moveContent'}（§4-2・承認済み設計）: 通し位置・ページ跨ぎ・undo・M-18
 * E. GUI のドラッグ並べ替えも同じ action を通る（GUI=API 同一経路）
 * F. describe / mcp.mjs に moveContent が載っている
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/state.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(400);

  // #158：制作モードの切り替えはなくなり、ネーム列の開け閉め（names）になった。'ai'＝開く・'hand'＝閉じる
  const mode = m => page.evaluate(m => KomaAPI.call('project', { action: 'ui', names: m === 'ai' }), m);
  const twoPages = () => page.evaluate(async () => {
    state.pages.splice(1); state.cur = 0; state.sel = null; state.selLayer = null;
    await KomaAPI.call('project', { action: 'clear' }).catch(() => {});
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    state.cur = 0;
    await KomaAPI.call('pages', { action: 'add' });
    state.cur = 0; state.sel = null; syncInspector(); render(); buildPageStrip();
    return state.pages.map(p => p.panels.length);
  });

  console.log('--- A. 選択状態の引き継ぎ（§5-1） ---');
  {
    await twoPages();
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 1 }; state.selLayer = null; syncInspector(); render(); });
    await mode('ai');
    const a = await page.evaluate(() => ({
      sel: state.sel && { kind: state.sel.kind, i: state.sel.i },
      cardOn: !!document.querySelector('#ai-cards .aicard.on'),
      cardPanel: document.querySelector('#ai-cards .aicard.on')?.dataset.panel }));
    check(a.sel && a.sel.kind === 'panel' && a.sel.i === 1, 'ネーム列を開いても選択中のコマが残る', JSON.stringify(a.sel));
    check(a.cardOn && a.cardPanel === '1', 'ネーム列では該当カードが選択中になる', JSON.stringify({ on: a.cardOn, panel: a.cardPanel }));

    await mode('hand');
    const b = await page.evaluate(() => ({ sel: state.sel && state.sel.i, info: document.getElementById('sel-info').textContent }));
    check(b.sel === 1 && /コマ\s*2/.test(b.info), 'ネーム列を閉じても選択中のコマが残る', JSON.stringify(b));

    // 移設先に存在しない（範囲外）なら解除する
    // 範囲外の選択（消えたコマを指す状態）を作る。syncInspector は範囲外で落ちるので呼ばない
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 99 }; });
    await mode('ai');
    const c = await page.evaluate(() => state.sel);
    check(c === null, '存在しないコマを指す選択は解除される', JSON.stringify(c));
    await mode('hand');
    check((await page.evaluate(() => state.sel)) === null, '閉じても解除のまま', '');
  }

  console.log('--- B. パレット配置の保存（§5-2/§8。localStorage） ---');
  {
    const r = await page.evaluate(() => {
      // 配置を1つ動かして保存する（解除して動かしたものだけが位置を持つ）
      UIPREF.palFree = true;
      UIPREF.pal = { 'pal-layer': { free: true, x: 123, y: 45, fold: true } };
      saveUI();
      const okSave = saveLayout('作業用');
      saveLayout('別案');
      const names = layoutNames();
      // 呼び出しで UIPREF が入れ替わる
      UIPREF.pal = {}; UIPREF.palFree = false; saveUI(); applyPalPrefs();
      const okApply = applyLayout('作業用');
      const restored = JSON.parse(JSON.stringify({ pal: UIPREF.pal, palFree: UIPREF.palFree }));
      // 削除
      const okDel = deleteLayout('別案');
      const names2 = layoutNames();
      // 保存先は localStorage のみ（作品ファイルに含まれない）
      const saved = JSON.parse(snapshot());
      const inSave = JSON.stringify(saved).includes('layouts') || 'layouts' in saved;
      return { okSave, names, okApply, restored, okDel, names2, inSave,
               inLS: !!JSON.parse(localStorage.getItem('koma-ui') || '{}').layouts };
    });
    check(r.okSave && r.names.join(',') === '作業用,別案', '名前付きで保存できる', JSON.stringify(r.names));
    check(r.okApply && r.restored.palFree === true && r.restored.pal['pal-layer'].x === 123 && r.restored.pal['pal-layer'].fold === true,
      '呼び出しで位置・畳み・解除が戻る', JSON.stringify(r.restored));
    check(r.okDel && r.names2.join(',') === '作業用', '削除できる', JSON.stringify(r.names2));
    check(r.inLS && !r.inSave, '配置は localStorage（UIPREF）にあり、作品データには入らない', JSON.stringify({ ls: r.inLS, save: r.inSave }));
    // ウィンドウメニューから呼べる（GUI）
    await page.evaluate(() => { document.getElementById('win-menu-btn').click(); });
    const menu = await page.evaluate(() => {
      const m=document.getElementById('win-menu'), r=m.getBoundingClientRect();
      const hit=document.elementFromPoint(r.left+10, r.top+10);
      return {
        visible: !m.hidden && r.height>0 && r.top >= document.querySelector('header').getBoundingClientRect().bottom,
        hitTestable: !!hit && !!hit.closest('#win-menu'),
        nameInput: !!document.getElementById('win-layout-name'),
        save: !!document.getElementById('win-save'), load: !!document.getElementById('win-load'), del: !!document.getElementById('win-del'),
        options: [...document.querySelectorAll('#win-layout-list option')].map(o => o.textContent) };
    });
    check(menu.visible && menu.hitTestable && menu.nameInput && menu.save && menu.load && menu.del, 'ウィンドウメニューが切れずに開き、保存・呼び出し・削除がある', JSON.stringify(menu));
    check(menu.options.includes('作業用'), '保存した配置が一覧に出る', JSON.stringify(menu.options));
    await page.evaluate(() => { document.getElementById('win-menu-btn').click(); });
  }

  console.log('--- C. 旧データ互換（配置情報なし） ---');
  {
    // localStorage を「配置情報なし」にして再読込しても壊れない
    await page.evaluate(() => { localStorage.setItem('koma-ui', JSON.stringify({ theme: 'dark', entry: 'hand' })); });
    await page.reload(); await page.evaluate(() => window.KOMA_READY);
    await page.waitForTimeout(300);
    const r = await page.evaluate(async () => {
      const names = layoutNames();
      const ok = saveLayout('新規');
      const palOk = !!palPrefs() && typeof palPrefs() === 'object';
      // 旧形式（readingOrder/elements 無し）の保存データも読める
      const legacy = JSON.stringify({ v: 4, pages: [{ id: 'pg0', tpl: 'v4', panels: state.pages[0].panels.map(p => ({ id: p.id, poly: p.poly })), objects: [] }], cur: 0 });
      const load = await KomaAPI.call('project', { action: 'load', data: legacy });
      return { names, ok, palOk, loadOk: load.ok, pages: state.pages.length, panels: state.panels.length };
    });
    check(Array.isArray(r.names) && r.names.length === 0, '配置情報が無ければ一覧は空', JSON.stringify(r.names));
    check(r.ok && r.palOk, '配置情報が無くても保存できる', JSON.stringify({ ok: r.ok, pal: r.palOk }));
    check(r.loadOk && r.pages === 1 && r.panels === 4, '旧形式（readingOrder/elements 無し）の保存データを読める', JSON.stringify(r));
  }

  console.log('--- D. pages moveContent（通し位置・ページ跨ぎ・undo・M-18） ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      const st1 = await KomaAPI.call('state', { detail: true });
      for (let i = 0; i < st1.panels.length; i++) await KomaAPI.call('setPanel', { panelId: st1.panels[i].id, prompt: 'P' + (i + 1) });
      state.cur = 1; render();
      const st2 = await KomaAPI.call('state', { detail: true });
      for (let i = 0; i < st2.panels.length; i++) await KomaAPI.call('setPanel', { panelId: st2.panels[i].id, prompt: 'Q' + (i + 1) });
      state.cur = 0; render();
      // 形・番号（位置）は不変であることを見る
      const shapes = () => state.pages.map(pg => pg.panels.map(p => JSON.stringify(p.poly)));
      const beforeShapes = shapes();
      const beforePrompts = state.pages.map(pg => pg.panels.map(p => p.prompt));
      // 通し位置1（ページ1の1枚目）の話を、通し位置6（ページ2の2枚目）へ
      const mv = await KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 6 });
      const afterPrompts = state.pages.map(pg => pg.panels.map(p => p.prompt));
      const afterShapes = shapes();
      // undo
      await KomaAPI.call('undo');
      const undone = state.pages.map(pg => pg.panels.map(p => p.prompt));
      return { mv, beforePrompts, afterPrompts, beforeShapes, afterShapes, undone,
               panelCounts: state.pages.map(pg => pg.panels.length) };
    });
    check(r.mv.ok !== false, 'moveContent は成功する', JSON.stringify(r.mv && r.mv.error));
    // to は「移動後の位置」。通し位置1の話が通し位置6に来て、間（位置2〜6）の話が1つずつ後ろへ送られる
    check(JSON.stringify(r.afterPrompts) === JSON.stringify([['P2', 'P3', 'P4', 'Q1'], ['Q2', 'P1', 'Q3', 'Q4']]),
      'ページを跨いで話が1つずつ後ろへ送られる', JSON.stringify(r.afterPrompts));
    check(JSON.stringify(r.beforeShapes) === JSON.stringify(r.afterShapes), 'コマの形（poly）は不変', '');
    check(JSON.stringify(r.panelCounts) === JSON.stringify([4, 4]), 'コマの数は不変', JSON.stringify(r.panelCounts));
    check(JSON.stringify(r.undone) === JSON.stringify(r.beforePrompts), 'undo で戻る（1操作1段）', JSON.stringify(r.undone));

    const m = await page.evaluate(async () => {
      const before = state.pages.map(pg => pg.panels.map(p => p.prompt));
      const undoLen = undoStack.length;
      const bad1 = await KomaAPI.call('pages', { action: 'moveContent', from: 0, to: 3 });     // 0 は範囲外
      const bad2 = await KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 99 });    // 上限超え
      const bad3 = await KomaAPI.call('pages', { action: 'moveContent', from: 1.5, to: 3 });   // 非整数
      const noop = await KomaAPI.call('pages', { action: 'moveContent', from: 2, to: 2 });     // 同じ位置
      const after = state.pages.map(pg => pg.panels.map(p => p.prompt));
      return { codes: [bad1.error && bad1.error.code, bad2.error && bad2.error.code, bad3.error && bad3.error.code],
               noopOk: noop.ok, noopFlag: !!(noop.moved && noop.moved.from === noop.moved.to),
               same: JSON.stringify(before) === JSON.stringify(after), undoGrew: undoStack.length !== undoLen };
    });
    check(m.codes.every(c => c === 'BAD_INDEX'), '範囲外・非整数は BAD_INDEX で断る', JSON.stringify(m.codes));
    check(m.noopOk && m.noopFlag, 'from===to は何もしない（noop）', JSON.stringify(m));
    check(m.same && !m.undoGrew, 'M-18：失敗・noop では作品も undo も変えない', JSON.stringify(m));
  }

  console.log('--- E. GUI のドラッグも同じ action を通る ---');
  {
    await twoPages();
    await mode('ai');
    const r = await page.evaluate(async () => {
      const cards = [...document.querySelectorAll('#ai-cards .aicard')];
      const log = []; const orig = KomaAPI.call;
      KomaAPI.call = (v, a, o) => { log.push({ v, a }); return orig(v, a, o); };
      const dt = new DataTransfer();
      cards[0].querySelector('.ai-grip').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const target = cards[2], rect = target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, clientY: rect.bottom - 2, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 200));
      KomaAPI.call = orig;
      return { mv: log.filter(x => x.v === 'pages' && x.a && x.a.action === 'moveContent').map(x => x.a) };
    });
    check(r.mv.length === 1 && r.mv[0].from === 1 && r.mv[0].to === 3, 'ドロップは pages moveContent（通し位置）を通る', JSON.stringify(r.mv));
    await mode('hand');
  }

  console.log('--- F. describe / mcp.mjs に moveContent が載っている ---');
  {
    const d = await page.evaluate(async () => {
      const desc = (await KomaAPI.call('describe')).commands.find(c => c.name === 'pages');
      return { doc: desc.doc, args: desc.args };
    });
    check(/moveContent/.test(d.doc) && /from/.test(JSON.stringify(d.args)) && /to/.test(JSON.stringify(d.args)),
      'describe の pages に moveContent と from/to がある', JSON.stringify(d.args).slice(0, 160));
    const mcp = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
    check(/'moveContent'/.test(mcp) && /from:\s*z\.number/.test(mcp), 'mcp.mjs の pages スキーマに moveContent/from がある', '');
  }

  console.log('--- スクリーンショット（配置メニュー・昼夜） ---');
  {
    const EVID = process.env.KOMA_STATE_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-state');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(() => {
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      UIPREF.pal = { 'pal-layer': { free: true, x: 300, y: 60 } };
      UIPREF.palFree = true; saveUI(); applyPalPrefs();
      saveLayout('夜の作業');
      document.getElementById('win-menu-btn').click();    // メニューを開く（fixed 配置）
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'state-light.png') });
    await page.evaluate(() => {
      document.getElementById('theme-switch').click();
      document.getElementById('win-menu').hidden=true;      // テーマ切替のクリックで閉じるので開き直す
      document.getElementById('win-menu-btn').click();
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVID, 'state-dark.png') });
    console.log('saved:', path.join(EVID, 'state-light.png'), path.join(EVID, 'state-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
