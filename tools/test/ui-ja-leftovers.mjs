/** 英語の画面に日本語が残っていないかの試験（Komacut #88 の公開前の直し・画面全体の棚卸し）。
 * 英語の画面で、パレット・窓・メニュー・選んだ状態（コマ・絵の層・吹き出し7種・人形・トーン・ページの層・形の編集・
 * はみ出し・素材・書き出し・ヘルプ・AI設定・シナリオ・手描き・人形の編集・右クリックの一覧・旧い作品・変更の衝突・
 * アイコンの表示・スマホの各タブ）を順に開き、そのつど次を集める。
 *   - 画面に見える文字（パレットの「？」の説明も開く）
 *   - 見える要素のツールチップ（title）と入力欄の薄い字（placeholder）
 *   - 見える選択肢（option・optgroup）と、出た確認の窓（alert など）の文
 * 読み上げ名（aria-label）は公開後に回すので見ない。言語の切り替えの言語名（日本語・繁體中文・简体中文）は
 * その言語の書き方で出すものなので外す。直していないもの・公開後に回すものは、下の EXCLUDE に理由をつけて外す。
 * あわせて、画面から足した吹き出しの既定の文字と、コマンド一覧の「説明は日本語だけです」（英語などの画面だけ）、
 * 繁体字の画面で訳し直しが止まること（訳が原文と同じ字の語で毎フレーム訳し直さない）も確かめる。
 * 操作したときの案内（英語だけ訳す）は、押して出した案内を集めるのと、ソースで案内を出す関数・t() に日本語をそのまま渡す
 * 箇所に英語の訳があることで確かめる。訳の無い API のエラー文は「操作できませんでした（コード名）」になること、
 * コマ割りの欄の「空きが見つかりません」が空きができたら消えることも確かめる。
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ui-ja-leftovers.mjs
 *         KOMA_STUDIO=<別の studio.html> で別の版も調べられる
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

// 対象から外すもの（要素の範囲で外す）。直していないもの・公開後に回すものは、理由をつけてここに載せる
const EXCLUDE = [
  { sel: '#conflict-modal', why: '共同編集（koma serve）の衝突の窓は公開後に回す（2026-11-29 決定）' },
  { sel: '#cmd-list', why: 'コマンド一覧の説明は日本語だけ。上に「説明は日本語だけです」を出す（最小の扱い・2026-11-29 決定）' },
];
// ソースの確かめで外す文（案内を出す関数・t() に日本語をそのまま渡す箇所）。理由をつける
const EXCLUDE_TEXT = [
  { re: /^(画像AIが未設定です|このコマにはまだ絵がありません|接続先は HTTPS)/, why: 'AI の操作で出る文は公開後に回す（2026-11-29 決定）' },
];

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const STUDIO_PATH = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const STUDIO = pathToFileURL(STUDIO_PATH).href;

const found = new Map();   // 種類|文 → 最初に見えた状態
const excluded = EXCLUDE.map(() => new Set());   // 外したものの数（除外ごと）
const reached = {};        // 状態を作れたかの記録（試験が空回りしないように）
const stepErrors = [];
const keep = (kind, v, state) => { const k = kind + '|' + v; if (!found.has(k)) found.set(k, state); };

async function open(viewport, opt = {}) {
  const ctx = await browser.newContext({ viewport, locale: 'en-US', ...opt });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  let where = 'boot';
  page.on('dialog', d => { keep('dialog', d.message(), where); d.dismiss().catch(() => {}); });
  await page.route(/^https?:/, r => r.abort());
  await page.goto(STUDIO);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => { localStorage.clear(); setLang('en'); });
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => KomaAPI.call('applyTemplate', { templateId: 'v4' }));
  const grab = async state => {
    where = state;
    await nextFrames(page);   // DOM の見張りは次の描画で訳す
    const got = await page.evaluate(async sels => {
      while (I18N._raf) await new Promise(r => requestAnimationFrame(r));   // 予約された翻訳が済んでから、同じ処理の中で一度に集める
      const JA = /[ぁ-ゖァ-ヺ一-龠々]/, out = [];
      const ex = el => sels.findIndex(s => el && el.closest(s));
      const vis = el => !!el && el.checkVisibility({ visibilityProperty: true }) && (() => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })();
      const skip = el => !el || el.closest('script,style,textarea,noscript,template,datalist,#lang-switch,#pm-lang');
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) {
        const e = n.parentElement, v = n.nodeValue.replace(/\s+/g, ' ').trim();
        if (!v || !JA.test(v) || skip(e)) continue;
        const opt = e.closest('option,optgroup');
        if (opt ? vis(opt.closest('select')) : vis(e)) out.push([opt ? 'option' : 'text', v, ex(e)]);
      }
      for (const el of document.querySelectorAll('[title],[placeholder],optgroup[label]')) {
        if (skip(el)) continue;
        for (const a of ['title', 'placeholder', 'label']) {
          if (a === 'label' && el.tagName !== 'OPTGROUP') continue;
          const v = (el.getAttribute(a) || '').trim();
          if (v && JA.test(v) && vis(el.tagName === 'OPTGROUP' ? el.closest('select') : el)) out.push([a, v, ex(el)]);
        }
      }
      return out;
    }, EXCLUDE.map(x => x.sel));
    for (const [kind, v, x] of got) { if (x >= 0) excluded[x].add(kind + '|' + v); else keep(kind, v, state); }
  };
  const step = async (state, fn, arg) => {
    try { const r = await page.evaluate(fn, arg); if (r !== undefined) reached[state] = r; } catch (e) { stepErrors.push(state + ': ' + e.message.split('\n')[0]); }
    await grab(state);
  };
  return { ctx, page, errs, grab, step };
}
const tinyPng = (page, color = '#888') => page.evaluate(color => { const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 8, 8); return c.toDataURL(); }, color);
// パレットを全部開き、畳んだ欄と「？」の説明も開く
const openAll = () => {
  document.querySelectorAll('.palette').forEach(p => { if (p.classList.contains('folded')) setPaletteFold(p, false); });
  document.querySelectorAll('details').forEach(d => { d.open = true; });
  document.querySelectorAll('.pal-help[aria-expanded="false"]').forEach(b => b.click());
  document.querySelectorAll('.why:not(.on)').forEach(b => b.click());
};

try {
  console.log('--- A. パソコンの画面 ---');
  {
    const { ctx, page, errs, grab, step } = await open({ width: 1600, height: 1000 });
    const png = await tinyPng(page), png2 = await tinyPng(page, '#c44');
    await grab('起動');
    await step('全部開く', openAll);
    await step('ネーム列', () => KomaAPI.call('project', { action: 'ui', names: true }).then(r => r.ok));
    await step('中身を作る', async ([png, png2]) => {
      const P = () => state.panels, ok = [];
      ok.push((await KomaAPI.call('setPanel', { panelId: P()[0].id, imageDataUrl: png, intent: { kind: 'talk', size: 'full', angle: 'eye', who: ['Ann'], note: 'Note' } })).ok);
      for (const type of ['bubble', 'rect', 'think', 'flash', 'narration', 'text', 'fx']) ok.push((await KomaAPI.call('balloon', { action: 'add', panelId: P()[0].id, type, text: 'Hi' })).ok);
      ok.push((await KomaAPI.call('figure', { action: 'add', panelId: P()[1].id })).ok);
      ok.push((await KomaAPI.call('setPanel', { panelId: P()[2].id, bg: 'dotM' })).ok);
      ok.push((await KomaAPI.call('assets', { action: 'add', src: png, prompt: 'cat' })).ok, (await KomaAPI.call('assets', { action: 'add', src: png2 })).ok);   // 名前（プロンプト）の無い素材も（同じ絵は1つにまとまるので別の絵）
      ok.push((await KomaAPI.call('pages', { action: 'add' })).ok, (await KomaAPI.call('pages', { action: 'goto', index: 1 })).ok);
      return ok.every(Boolean) && state.assets.length === 2;
    }, [png, png2]);
    await step('中身を作ったあと全部開く', openAll);
    await step('コマを選ぶ', () => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
    await step('コマを選んで全部開く', openAll);
    await step('参照していた素材が消えた', () => { state.panels[0].refAssets = ['gone-1']; state.styleRef = 'gone-2'; state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); syncStyleRef(); render(); return !!document.querySelector('#p-ref-list .gone'); });
    await step('参照を戻す', () => { state.panels[0].refAssets = []; state.styleRef = ''; syncInspector(); syncStyleRef(); render(); });
    await step('絵の層を選ぶ', () => { const L = state.panels[0].layers.find(l => l.kind === 'image'); state.sel = { kind: 'panel', i: 0 }; state.selLayer = L.id; syncInspector({ keepLayerSelection: true }); render(); return !!L; });
    await step('絵の層を選んで全部開く', openAll);
    for (let i = 0; i < 7; i++) await step('吹き出しを選ぶ ' + i, i => { state.sel = { kind: 'obj', i }; syncInspector(); render(); document.querySelectorAll('#pal-text details').forEach(d => { d.open = true; }); return state.objects.length === 7; }, i);
    await step('吹き出しを選んで全部開く', openAll);
    await step('人形を選ぶ', () => { const L = state.panels[1].layers.find(l => l.kind === 'figure'); state.sel = { kind: 'panel', i: 1 }; state.selLayer = L.id; syncInspector({ keepLayerSelection: true }); render(); return !document.getElementById('pal-figure').hidden; });
    await step('人形を選んで全部開く', openAll);
    await step('トーンを選ぶ', () => { const L = state.panels[2].layers.find(l => l.kind === 'tone'); state.sel = { kind: 'panel', i: 2 }; state.selLayer = L.id; syncInspector({ keepLayerSelection: true }); render(); return !!L; });
    await step('トーンを選んで全部開く', openAll);
    await step('ページの層', async () => { const L = state.panels[0].layers.find(l => l.kind === 'image'); const r = await KomaAPI.call('pages', { action: 'liftLayer', panelId: state.panels[0].id, layerId: L.id }); render(); syncInspector(); return r.ok; });
    await step('ページの層を開く', openAll);
    await step('形の編集', () => { state.sel = { kind: 'panel', i: 0 }; enterFrameEdit(0); render(); return !!document.getElementById('frame-hud') && !document.getElementById('frame-hud').hidden; });
    await step('形の編集を全部開く', openAll);
    await step('形を変えて確定', () => { rigWhole('scale', { factor: 1.1 }); confirmFrameEdit(); render(); return FRAME.hist.length > 0; });
    await step('形の履歴', () => { enterFrameEdit(0); render(); return !!document.querySelector('#shape-hist-list button'); });
    await step('変えずに確定', () => { confirmFrameEdit(); render(); });
    await step('形の編集を取り消す', () => { enterFrameEdit(0); render(); cancelFrameEdit(); render(); });
    await step('吹き出しを画面から足す', () => { state.sel = { kind: 'panel', i: 3 }; for (const k of ['bubble', 'text', 'fx']) addObject(k); state.sel = { kind: 'panel', i: 3 }; state.selLayer = null; syncInspector(); render(); return state.objects.length === 10; });
    const added = await page.evaluate(() => state.objects.slice(7).map(o => o.text));
    check(JSON.stringify(added) === JSON.stringify(['Speech', 'Narration', 'BAM']), '画面から足した吹き出しの既定の文字が画面の言語', JSON.stringify(added));
    await step('はみ出し', async () => { const r = await KomaAPI.call('balloon', { action: 'set', balloonId: state.objects.find(o => o.clip == null || o.clip < 0).id, x: -400, y: -400 }); render(); syncInspector(); return r.ok; });
    await step('はみ出しの書き出し', () => { openExportModal(); return document.getElementById('overflow-warn').checkVisibility(); });
    await step('はみ出しの書き出しを閉じる', () => { document.getElementById('export-modal').hidden = true; });
    await step('はみ出しを戻す', async () => { await KomaAPI.call('undo', {}); render(); });
    await step('素材ストック', () => { renderStock(); });
    await step('素材の選び窓', () => { state.sel = { kind: 'panel', i: 0 }; openStockPicker(); return !document.getElementById('stock-picker').hidden; });
    await step('素材の選び窓を閉じる', () => { document.getElementById('picker-close').click(); });
    await step('素材の窓', () => { openStockWindow(); return !document.getElementById('stock-window').hidden; });
    await step('素材の窓を閉じる', () => { document.getElementById('stockwin-close').click(); });
    await step('配置のメニュー', () => { document.getElementById('win-menu-btn').click(); });
    await step('配置のメニューを閉じる', () => { document.getElementById('win-menu-btn').click(); });
    await step('書き出し', () => { openExportModal(); return !document.getElementById('export-modal').hidden; });
    await step('書き出しを全部開く', openAll);
    for (const sc of ['cur', 'all', 'range']) await step('書き出しの範囲 ' + sc, sc => { const s = document.getElementById('ex-scope'); s.value = sc; s.dispatchEvent(new Event('change', { bubbles: true })); }, sc);
    await step('書き出しを閉じる', () => { document.getElementById('export-modal').hidden = true; });
    await step('ヘルプ', () => { openHelp(); document.querySelectorAll('#help-dialog details').forEach(d => { d.open = true; }); return document.getElementById('help-dialog').open; });
    await step('ヘルプを閉じる', () => { document.getElementById('help-dialog').close(); });
    await step('AI設定', () => { openAI(); document.querySelectorAll('#ai-modal details').forEach(d => { d.open = true; }); return !document.getElementById('ai-modal').hidden; });
    await step('AI設定を閉じる', () => { document.getElementById('ai-modal').hidden = true; });
    await step('シナリオ', async () => { await KomaAPI.call('applyPlan', { action: 'scenario', story: '# Part 1\nStory text.\n## Scene\nMore.', pages: [{ summary: 'Opening', panels: 4 }, { summary: 'Middle', panels: 3 }] }); scnOpen(true); document.querySelectorAll('#scn-modal details').forEach(d => { d.open = true; }); return !document.getElementById('scn-modal').hidden; });
    await step('シナリオを閉じる', () => { scnOpen(false); });
    await step('コマの中の手描き', () => { state.sel = { kind: 'panel', i: 0 }; startPanelPaint(0); return document.body.classList.contains('paint-in'); });
    await step('コマの中の手描きを閉じる', () => { endPanelPaint(); syncInspector(); render(); });
    await step('手描きの窓', () => { state.sel = { kind: 'panel', i: 0 }; openPaint(); document.querySelectorAll('#paint-modal details').forEach(d => { d.open = true; }); return !document.getElementById('paint-modal').hidden; });
    await step('手描きの窓を閉じる', () => { document.getElementById('paint-modal').hidden = true; });
    await step('人形の編集', () => { const L = state.panels[1].layers.find(l => l.kind === 'figure'); openFigureEditor({ L, pi: 1 }); document.querySelectorAll('#figedit-modal details').forEach(d => { d.open = true; }); return !document.getElementById('figedit-modal').hidden; });
    await step('人形の編集を閉じる', () => { document.getElementById('figedit-modal').hidden = true; FIGEDIT.open = false; });
    await step('右クリックの一覧', () => { const c = document.getElementById('stage'); const r = c.getBoundingClientRect(); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width * 0.25, clientY: r.top + r.height * 0.2 })); });
    await step('右クリックの一覧を閉じる', () => { closeCtxMenu(); });
    await step('旧い作品', () => { showLegacyWork({ savedAt: Date.now(), data: JSON.stringify({ pages: [] }) }); return !document.getElementById('legacy-work-modal').hidden; });
    await step('旧い作品を閉じる', () => { document.getElementById('legacy-work-modal').hidden = true; });
    await step('変更の衝突', () => { showConflict({}); return !!document.getElementById('conflict-modal'); });
    await step('変更の衝突を閉じる', () => { document.getElementById('conflict-modal').hidden = true; });
    await step('アイコンの表示', () => { toggleIconMode(); });
    await step('アイコンの表示を戻す', () => { toggleIconMode(); });
    // 操作したときの案内（トースト・欄の文）。非同期の操作は、案内が変わるまで待つ
    const said = (state, fn) => step(state, async src => {
      const m = document.getElementById('msg'), before = m.textContent;
      await (0, eval)('(' + src + ')')();
      for (let i = 0; i < 120 && m.textContent === before; i++) await new Promise(r => requestAnimationFrame(r));
      return m.textContent !== before;
    }, fn.toString());
    await said('案内：進められる操作がない', async () => { while (await doRedo()); await document.getElementById('btn-redo').onclick(); });   // やり直せないとボタンは押せないので、処理を直接呼ぶ
    await said('案内：コマを選ばずに形を変える', () => { state.sel = null; rigWhole('scale', { factor: 1.1 }); });
    await said('案内：選ばずに動かす', () => { document.getElementById('msg').textContent = ''; state.sel = null; nudgeSelectedElement(1); });
    await said('案内：読む向き', () => { document.querySelector('#rtl-chips button:not(.on)').click(); });
    await said('案内：配置の名前なし', () => { document.getElementById('win-layout-name').value = ''; document.getElementById('win-save').click(); });
    await said('案内：ブラウザに保存', () => { document.getElementById('ex-save').click(); });
    await said('案内：背景だけ外す', () => { bgDelPanel(state.panels[2]); });
    await said('案内：API のエラー', () => { reportApiResult(KomaAPI.call('setPanel', { panelId: 'no-such-panel', name: 'x' })); });
    await step('案内：選ばずにコマを消す', () => { state.sel = null; document.getElementById('panel-del').click(); return document.getElementById('panel-msg').textContent !== ''; });
    await step('案内：素材を保存する', () => { downloadAsset(state.assets[0].id); zipStock(); return true; });
    const err = await page.evaluate(() => typeof em === 'function' ? [em({ message: '日本語だけのエラー文', code: 'SOME_CODE' }), em({ message: '範囲が空です' }), em(new Error('Failed to fetch')), roomText({ kind: 'image', limit: 4, count: 4 }), document.getElementById('msg').textContent] : [document.getElementById('msg').textContent]);
    check(err[0] === 'Couldn’t complete the operation (SOME_CODE)' && err[1] === 'Range is empty' && err[2] === 'Failed to fetch' && err[3] === 'A panel can hold up to 4 images (now 4)' && /^Couldn’t complete the operation \(\w+\)$/.test(err[4]),
      '訳の無い API のエラー文は「操作できませんでした（コード名）」、訳のある文は訳、日本語でない文はそのまま', JSON.stringify(err));
    // コマ割りの欄の「空きが見つかりません」は、空きができたら消える（日本語の文を目印にしない）
    const room = await page.evaluate(async () => {
      await KomaAPI.call('pages', { action: 'add' }); render();
      const n = document.getElementById('panel-msg'); n.textContent = '';
      const wait = async f => { for (let i = 0; i < 120 && !f(); i++) await new Promise(r => requestAnimationFrame(r)); return f(); };
      updatePanelAddState(); await wait(() => n.textContent !== ''); await wait(() => !I18N._raf); const shown = n.textContent;   // 訳が済んでから読む
      const p = state.panels.pop(); updatePanelAddState(); const cleared = await wait(() => n.textContent === '');
      state.panels.push(p); render(); return { shown, cleared };
    });
    check(/^(No empty space|The gap is too narrow)/.test(room.shown) && room.cleared, 'コマ割りの欄の「空きが見つかりません」は、空きができたら英語の画面でも消える', JSON.stringify(room));
    // ソース：案内を出す関数・t() に日本語をそのまま渡す箇所は、英語の辞書に訳がある
    const html = fs.readFileSync(STUDIO_PATH, 'utf8'), lits = new Set();
    for (const m of html.matchAll(/\b(?:msg|stockMsg|exportMsg|winMsg|showToast|t)\(\s*'((?:[^'\\\n]|\\.)*)'/g)) { const v = m[1].replace(/\\(.)/g, '$1'); if (/[ぁ-ゖァ-ヺ一-龠]/.test(v)) lits.add(v); }
    const noEn = await page.evaluate(ks => ks.filter(k => I18N.en[k] == null), [...lits]);
    const usedText = EXCLUDE_TEXT.map(x => noEn.filter(k => x.re.test(k)).length);
    const lackEn = noEn.filter(k => !EXCLUDE_TEXT.some(x => x.re.test(k)));
    check(lits.size > 200 && lackEn.length === 0, `ソース：案内を出す関数・t() に渡す日本語に英語の訳がある（${lits.size}種類）`, JSON.stringify(lackEn));
    EXCLUDE_TEXT.forEach((x, i) => console.log(`   外した：${x.re} ${usedText[i]}件（${x.why}）`));
    const note = await page.evaluate(() => {
      openHelp(); const el = document.getElementById('cmd-ja-note'); const r = { en: !!el && el.checkVisibility() && el.textContent.trim() };
      setLang('ja'); r.ja = !!el && el.checkVisibility(); document.getElementById('help-dialog').close(); return r;
    });
    check(note.en === 'Descriptions are in Japanese only.' && note.ja === false, 'コマンド一覧の上に「説明は日本語だけです」（英語などの画面だけ）', JSON.stringify(note));
    // 訳が原文と同じ字の語（繁体字の「素材」など）でも、訳し直しが毎フレーム続かない（続くと下の集め方も終わらない）
    const settle = await page.evaluate(async () => { setLang('zh-TW'); for (let i = 0; i < 60; i++) { await new Promise(r => requestAnimationFrame(r)); if (!I18N._raf) return i; } return -1; });
    check(settle >= 0, '繁体字の画面でも、訳し直しが止まる', `${settle} フレーム`);
    check(errs.length === 0, 'パソコンの画面：ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- B. スマホの画面 ---');
  {
    const { ctx, page, errs, grab, step } = await open({ width: 390, height: 844 }, { hasTouch: true, isMobile: true });
    const png = await tinyPng(page);
    reached['スマホ'] = await page.evaluate(() => isPhone());
    await grab('スマホ：起動');
    await step('スマホ：中身を作る', async png => { await KomaAPI.call('setPanel', { panelId: state.panels[0].id, imageDataUrl: png }); await KomaAPI.call('balloon', { action: 'add', panelId: state.panels[0].id, type: 'bubble', text: 'Hi' }); await KomaAPI.call('assets', { action: 'add', src: png }); }, png);
    for (const k of ['koma', 'image', 'text', 'page', 'menu']) {
      await step('スマホ：' + k, k => { openPhoneTab(k); return !document.getElementById('phone-sheet').hidden; }, k);
      await step('スマホ：' + k + '（選ぶ）', k => { state.sel = k === 'text' ? { kind: 'obj', i: 0 } : { kind: 'panel', i: 0 }; syncInspector(); render(); document.querySelectorAll('#phone-sheet details').forEach(d => { d.open = true; }); }, k);
      await page.evaluate(() => closePhoneSheet());
    }
    check(errs.length === 0, 'スマホの画面：ページエラーなし', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- C. 結果 ---');
  const notReached = Object.entries(reached).filter(([, v]) => v !== true).map(([k]) => k);
  check(!stepErrors.length && !notReached.length, '状態を全部作れた', JSON.stringify({ stepErrors, notReached }));
  const left = [...found].map(([k, state]) => { const i = k.indexOf('|'); return `[${state}] ${k.slice(0, i)}: ${k.slice(i + 1).slice(0, 80)}`; });
  check(left.length === 0, `英語の画面に日本語が残っていない（${left.length}件）`);
  for (const l of left) console.log('   ' + l);
  EXCLUDE.forEach((x, i) => console.log(`   外した：${x.sel} ${excluded[i].size}件（${x.why}）`));
} finally {
  await browser.close();
}

console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
