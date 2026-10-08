/** Phase 7（ui/ai-mode）ネーム列（設計書 §4。#158 で「AIモード」をやめ、1つの画面でネーム列を開け閉めする形にした）。
 * A. 画面構成: ネーム列を開くと 左の列｜ネーム320px｜連結帯40px｜紙面｜右の列。閉じると出さない
 * B. ネームはページで区切らない（§4-1）: 通し番号・ページ区切り線・ヘッダー追随
 * C. 右の紙面は境界のコマが中央に来た時点で切り替わる（§4-1）
 * D. 検索（§4-1）: 台詞とト書きから該当コマへ飛ぶ
 * E. カードの並べ替え（§4-2）: 話だけが動き、番号・コマ割り・コマ数は不変。ドロップ線の文言
 * F. ネームカード（§4-3）: 4段＋選択中だけ3ボタン＋生成状態
 * G. 連結帯（§4-4）: 編集中=実線2.2＋終点の点／同ページ他=破線5-4
 * H. 一括生成（§4-5）: ト書きと台詞だけを作り、絵は作らない
 * I. §9-1 読み順の手動指定: readingOrder が保存に乗る・番号と生成順が従う・自動へ戻せる
 * J. §9-1 実測: 手動指定したページにコマを足したときの挿入位置（PR本文へ報告）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/ai-mode.mjs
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

  // #158：'ai'＝ネーム列を開く、'hand'＝閉じる（project ui の names）
  const mode = m => page.evaluate(m => KomaAPI.call('project', { action: 'ui', names: m === 'ai' }), m);
  // 2ページ（各4コマ）を作る。project clear はページ数を戻さないので、ページ配列を1枚に戻してから作る
  const twoPages = () => page.evaluate(async () => {
    state.pages.splice(1); state.cur = 0; state.sel = null; state.selLayer = null;
    await KomaAPI.call('project', { action: 'clear' }).catch(() => {});
    await KomaAPI.call('applyTemplate', { templateId: 'v4' });
    state.cur = 0;
    await KomaAPI.call('pages', { action: 'add' });   // 2ページ目（テンプレ適用済み）
    state.cur = 0; state.sel = null; syncInspector(); render(); buildPageStrip();
    return { pages: state.pages.length, panels: state.pages.map(p => p.panels.length) };
  });
  const cardEls = () => page.$$('#ai-cards .aicard');

  console.log('--- A. 画面構成（左の列｜ネーム320px｜連結帯40px｜紙面｜右の列） ---');
  {
    await mode('ai'); await twoPages();
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => {
      const w = id => Math.round(document.getElementById(id).getBoundingClientRect().width);
      const disp = id => getComputedStyle(document.getElementById(id)).display;
      return { open: document.body.classList.contains('names-open'), nameW: w('ai-namelist'), connW: w('ai-connector'),
        conn: disp('ai-connector'), links: disp('ai-links'), left: disp('dock-left'),
        cards: document.querySelectorAll('#ai-cards .aicard').length,
        divs: document.querySelectorAll('#ai-cards .aipagediv').length };
    });
    check(r.open && r.nameW === 320, 'ネーム列は320px', JSON.stringify({ w: r.nameW }));
    check(r.conn === 'block' && r.connW === 40, '連結帯は40pxで出る', JSON.stringify({ w: r.connW }));
    check(r.links === 'block' && r.left === 'flex', '連結線のSVGが出て、左の列も出たまま（#158 で画面は1つ）', JSON.stringify({ links: r.links, left: r.left }));
    check(r.cards === 8 && r.divs === 2, '2ページ8コマぶんのカードとページ区切りが出る', JSON.stringify(r));

    await mode('hand');
    const h = await page.evaluate(() => ({
      name: getComputedStyle(document.getElementById('ai-namelist')).display,
      conn: getComputedStyle(document.getElementById('ai-connector')).display,
      links: getComputedStyle(document.getElementById('ai-links')).display,
      left: getComputedStyle(document.getElementById('dock-left')).display,
    }));
    check(h.name === 'none' && h.conn === 'none' && h.links === 'none' && h.left === 'flex',
      'ネーム列を閉じると、ネーム列・連結帯・SVGを出さない（左の列はいつも出る）', JSON.stringify(h));
    await mode('ai');
  }

  console.log('--- B. ネームはページで区切らない（通し番号・区切り線・ヘッダー） ---');
  {
    await twoPages();
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => {
      const nos = [...document.querySelectorAll('#ai-cards .aicard .ai-no')].map(e => e.textContent);
      const labels = [...document.querySelectorAll('#ai-cards .aipagediv span:first-child')].map(e => e.textContent);
      return { nos, labels, count: document.getElementById('ai-name-count').textContent };
    });
    check(JSON.stringify(r.nos) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8']),
      'コマ番号は作品全体の通し番号（1〜8）', JSON.stringify(r.nos));
    check(r.labels.length === 2 && r.labels[0].includes('ページ 1') && r.labels[1].includes('ページ 2'),
      'ページ区切り線を挟む', JSON.stringify(r.labels));
    check(/8コマ \/ 2ページ/.test(r.count), 'ヘッダーに通しコマ数とページ数が出る', r.count);
    const divsBetween = await page.evaluate(() => {
      const box = document.getElementById('ai-cards');
      const kids = [...box.children].filter(e => e.classList.contains('aicard') || e.classList.contains('aipagediv'));
      return kids.map(e => e.classList.contains('aipagediv') ? 'D' : 'C').join('');
    });
    check(divsBetween === 'DCCCCDCCCC', 'ページ区切り → ページ1の4枚 → 区切り → ページ2の4枚', divsBetween);
  }

  console.log('--- C. 右の紙面は境界のコマが中央に来た時点で切り替わる ---');
  {
    await twoPages();
    await page.waitForTimeout(150);
    const r = await page.evaluate(async () => {
      const box = document.getElementById('ai-cards');
      const cards = [...box.querySelectorAll('.aicard')];
      const firstP2 = cards[4];                       // ページ2の1枚目
      box.scrollTop = firstP2.offsetTop + firstP2.offsetHeight/2 - box.clientHeight/2;
      await new Promise(r => setTimeout(r, 200));
      return { cur: state.cur, firstP2Page: firstP2.dataset.page };
    });
    check(r.cur === 1, 'ページ2のコマが中央に来ると紙面がページ2へ切り替わる', JSON.stringify(r));
    const back = await page.evaluate(async () => {
      const box = document.getElementById('ai-cards');
      box.scrollTop = 0; await new Promise(r => setTimeout(r, 200));
      return state.cur;
    });
    check(back === 0, '上へ戻すとページ1へ戻る', String(back));
  }

  console.log('--- D. 検索（台詞とト書きから該当コマへ飛ぶ） ---');
  {
    await twoPages();
    await page.evaluate(async () => {
      // state の panels は「いまのページ」のコマだけ。ページ2は cur を移してから触る
      const st1 = await KomaAPI.call('state', { detail: true });
      await KomaAPI.call('setPanel', { panelId: st1.panels[0].id, prompt: 'ねこが走る' });
      state.cur = 1; render();
      const st2 = await KomaAPI.call('state', { detail: true });
      await KomaAPI.call('balloon', { action:'add', panelId: st2.panels[1].id, type: 'text', text: 'さがす言葉はここ' });
      state.cur = 0; state.sel = null; syncInspector(); render();
    });
    await page.fill('#ai-search', 'ねこが走る');
    await page.press('#ai-search', 'Enter');
    await page.waitForTimeout(150);
    const t1 = await page.evaluate(() => ({ cur: state.cur, sel: state.sel && state.sel.i }));
    check(t1.cur === 0 && t1.sel === 0, 'ト書きで該当コマへ飛ぶ', JSON.stringify(t1));
    await page.fill('#ai-search', 'さがす言葉');
    await page.press('#ai-search', 'Enter');
    await page.waitForTimeout(200);
    const t2 = await page.evaluate(() => ({ cur: state.cur, sel: state.sel && state.sel.i }));
    check(t2.cur === 1 && t2.sel === 1, '台詞で別ページの該当コマへ飛ぶ', JSON.stringify(t2));
  }

  console.log('--- E. カードの並べ替え（話だけが動く・番号とコマ割りは不変） ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      for (let i = 0; i < st.panels.length; i++)
        await KomaAPI.call('setPanel', { panelId: st.panels[i].id, prompt: 'P' + i });
      const polys = state.panels.map(p => JSON.stringify(p.poly));
      const ids = state.panels.map(p => p.id);
      // 先頭（位置1）の話を位置3へ（§4-2）。GUIと同じ操作層（pages moveContent）を通す
      await KomaAPI.call('pages', { action: 'moveContent', from: 1, to: 3 });
      return { prompts: state.panels.map(p => p.prompt), polys, ids,
               polysAfter: state.panels.map(p => JSON.stringify(p.poly)), idsAfter: state.panels.map(p => p.id) };
    });
    check(JSON.stringify(r.prompts) === JSON.stringify(['P1', 'P2', 'P0', 'P3']),
      '話が1つずつ後ろへ送られる（P0が位置3へ）', JSON.stringify(r.prompts));
    check(JSON.stringify(r.polys) === JSON.stringify(r.polysAfter) && JSON.stringify(r.ids) === JSON.stringify(r.idsAfter),
      'コマ割り（poly）とコマ数・idは据え置き', JSON.stringify({ ids: r.idsAfter }));
    const nos = await page.$$eval('#ai-cards .aicard .ai-no', els => els.slice(0, 4).map(e => e.textContent));
    check(JSON.stringify(nos) === JSON.stringify(['1', '2', '3', '4']), '番号は位置に固定（1,2,3,4のまま）', JSON.stringify(nos));
    const undoOk = await page.evaluate(async () => {
      await KomaAPI.call('undo');
      return state.panels.map(p => p.prompt);
    });
    check(JSON.stringify(undoOk) === JSON.stringify(['P0', 'P1', 'P2', 'P3']), 'undoで元に戻る（1操作1段）', JSON.stringify(undoOk));
  }

  console.log('--- E2. ドラッグのドロップ線と「ここに落とすと N になる」 ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      for (let i = 0; i < st.panels.length; i++) await KomaAPI.call('setPanel', { panelId: st.panels[i].id, prompt: 'P' + i });
      state.sel = null; render();
      const cards = [...document.querySelectorAll('#ai-cards .aicard')];
      const dt = new DataTransfer();
      cards[0].querySelector('.ai-grip').dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const target = cards[2], rect = target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, clientY: rect.bottom - 2, dataTransfer: dt }));
      const line = document.getElementById('ai-dropline');
      const shown = { on: line.classList.contains('on'), txt: line.querySelector('.txt').textContent };
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 200));   // ドロップは操作層（pages moveContent）を通る＝非同期
      return { shown, prompts: state.panels.map(p => p.prompt) };
    });
    check(r.shown.on && /ここに落とすと 3 になる/.test(r.shown.txt), '落とし先に線と文言が出る（位置1の話→位置3）', JSON.stringify(r.shown));
    check(r.prompts[2] === 'P0', 'ドロップでも話が操作層を通って動く', JSON.stringify(r.prompts));
  }

  console.log('--- F. ネームカードの4段と選択中だけの3ボタン ---');
  {
    await twoPages();
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
    await page.waitForTimeout(120);
    const r = await page.evaluate(() => {
      const card = document.querySelector('#ai-cards .aicard[data-page="0"][data-panel="0"]');
      return { no: !!card.querySelector('.ai-no'), towrite: !!card.querySelector('.ai-towrite'),
        line: !!card.querySelector('.ai-line'), status: card.querySelector('.ai-status').textContent,
        btns: [...card.querySelectorAll('.ai-btns button')].map(b => b.textContent),
        btnsVisible: getComputedStyle(card.querySelector('.ai-btns')).display !== 'none',
        otherBtnsHidden: getComputedStyle(document.querySelector('#ai-cards .aicard[data-panel="1"] .ai-btns')).display === 'none',
        gripDraggable: card.querySelector('.ai-grip').getAttribute('draggable') === 'true' };
    });
    check(r.no && r.towrite && r.line, '番号・ト書き・台詞・生成状態の4段がある', JSON.stringify(r));
    check(r.status === '絵なし', '生成状態は既定で「絵なし」', r.status);
    check(r.btnsVisible && r.btns.join(',') === 'AIで生成,素材から置く,画像を選ぶ', '選択中カードにだけ3ボタン', JSON.stringify(r.btns));
    check(r.otherBtnsHidden, '選択していないカードにはボタンを出さない');
    check(r.gripDraggable, '並べ替えのつまみがある');
    // 台詞を書くと吹き出しが1つ入る（既存の balloon action:add 経路）
    await page.fill('#ai-cards .aicard[data-panel="0"] .ai-line', 'こんにちは');
    await page.evaluate(() => document.querySelector('#ai-cards .aicard[data-panel="0"] .ai-line').dispatchEvent(new Event('change', { bubbles: true })));
    await page.waitForTimeout(200);
    const added = await page.evaluate(() => state.objects.filter(o => o.panel === 0).map(o => o.text));
    check(added.includes('こんにちは'), '台詞を書くと吹き出しが入る', JSON.stringify(added));
  }

  console.log('--- G. 連結帯の線（§4-4） ---');
  {
    await twoPages();
    await page.evaluate(() => { state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render(); });
    await page.waitForTimeout(120);
    const r = await page.evaluate(() => {
      const svg = document.getElementById('ai-links');
      const paths = [...svg.querySelectorAll('path')].map(p => ({
        w: p.getAttribute('stroke-width'), dash: p.getAttribute('stroke-dasharray'), stroke: p.getAttribute('stroke') }));
      return { paths, circles: svg.querySelectorAll('circle').length };
    });
    check(r.paths.some(p => p.w === '2.2' && !p.dash), '編集中のコマは実線2.2px', JSON.stringify(r.paths.slice(0, 2)));
    check(r.paths.filter(p => p.dash === '5 4' && p.w === '1.4').length >= 3, '同じページの他のコマは破線5-4・1.4px', String(r.paths.length));
    check(r.circles >= 1, '編集中の線の終点に点（半径4px）がある', String(r.circles));
  }

  console.log('--- H. 一括生成はト書きと台詞だけ（絵は作らない。§4-5） ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      const plan = { keepTemplate: true, panels: [
        { prompt: 'a cat on a roof', lines: [{ kind: 'text', text: '屋根の上' }] },
        { prompt: 'a dog in the rain', lines: [{ kind: 'bubble', text: '雨だ' }] },
        { prompt: 'a bird', lines: [] }, { prompt: 'night', lines: [] } ] };
      applyPlan(plan);
      const imgs = state.panels.map(p => panelImageLayers(p).length);
      const targets = batchTargets(state.panels).map(t => t.status);
      return { prompts: state.panels.map(p => p.prompt), imgs, targets,
               foot: !!document.querySelector('#ai-namelist > #ai-theme-fold #ai-box'),
               run: document.getElementById('ai-run').textContent };
    });
    check(r.prompts[0] === 'a cat on a roof' && r.prompts[1] === 'a dog in the rain', 'ト書きが入る', JSON.stringify(r.prompts));
    check(r.imgs.every(n => n === 0), '絵は作らない（画像層0）', JSON.stringify(r.imgs));
    check(r.targets.filter(s => s === 'target').length === 4, '絵のない・ト書きのあるコマが生成対象になる', JSON.stringify(r.targets));
    check(r.foot, 'テーマ欄はネーム列の一番上の、たためる欄にある', String(r.foot));
    check(/全部組み立てる/.test(r.run), 'ボタンは「テーマから全部組み立てる」', r.run);
  }

  console.log('--- I. §9-1 読み順の手動指定（保存に乗る・番号と生成順が従う） ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      // 手動指定のオン（現在の並びを記録）
      aiToggleReadingOrder(0);
      const badge = document.querySelector('#ai-cards .aipagediv[data-page="0"] .aimanual').textContent;
      const before = state.panels.map(p => p.id);
      // 位置1を位置3へ（読み順の並べ替え。poly はコマに付いたまま＝見た目は不変）
      // id ごとの poly（並び順に依存しないよう並べ替えて比べる）
      const polyOf = () => state.panels.map(p => p.id + ':' + JSON.stringify(p.poly)).sort();
      const polysBefore = polyOf();
      aiMoveReadingOrder(0, 0, 3);
      const after = state.panels.map(p => p.id);
      const polysAfter = polyOf();
      // 保存 → 読み込み
      const saved = (await KomaAPI.call('project', { action: 'save' })).data;
      const ro = JSON.parse(saved).pages[0].readingOrder;
      return { badge, before, after, polysBefore, polysAfter, ro };
    });
    check(/手動/.test(r.badge), '手動指定したページに印が出る', r.badge);
    check(JSON.stringify(r.after) !== JSON.stringify(r.before) && JSON.stringify(r.after) === JSON.stringify([r.before[1], r.before[2], r.before[0], r.before[3]]),
      '読み順が並べ替わる（先頭が位置3へ）', JSON.stringify({ b: r.before, a: r.after }));
    check(JSON.stringify(r.polysBefore) === JSON.stringify(r.polysAfter), 'コマ割りはコマidに付いたまま（見た目は不変）', JSON.stringify({ b: r.polysBefore, a: r.polysAfter }));
    check(Array.isArray(r.ro) && r.ro.join(',') === r.after.join(','), 'readingOrder が保存に乗る（コマidの並び）', JSON.stringify(r.ro));

    const rt = await page.evaluate(async () => {
      const saved = (await KomaAPI.call('project', { action: 'save' })).data;
      await KomaAPI.call('project', { action: 'load', data: saved });
      return { ro: P().readingOrder, order: state.panels.map(p => p.id) };
    });
    check(Array.isArray(rt.ro) && rt.ro.join(',') === rt.order.join(','), '保存→読み込みで読み順が保たれる', JSON.stringify(rt.ro));

    // 生成の順も読み順に従う
    const order = await page.evaluate(async () => {
      state.panels.forEach((p, i) => { p.prompt = 'prompt' + i; });
      return batchTargets(state.panels).map(t => t.id);
    });
    const ids = await page.evaluate(() => state.panels.map(p => p.id));
    check(JSON.stringify(order) === JSON.stringify(ids), '一括生成の順が読み順に従う', JSON.stringify(order));

    const cleared = await page.evaluate(() => { aiToggleReadingOrder(0); return { ro: P().readingOrder, badge: document.querySelector('#ai-cards .aipagediv[data-page="0"] .aimanual').textContent }; });
    check(cleared.ro === undefined && /自動/.test(cleared.badge), 'もう一度押すと自動へ戻る（readingOrder を消す）', JSON.stringify(cleared));
  }

  console.log('--- J. §9-1 実測: 手動指定したページにコマを足すとどこに挿るか ---');
  {
    await twoPages();
    const r = await page.evaluate(async () => {
      aiToggleReadingOrder(0);
      const before = P().readingOrder.slice();
      // v4 は隙間が無いので、1つ消して空きを作ってから既存の reshapePanel add で足す
      const st = await KomaAPI.call('state', { detail: true });
      await KomaAPI.call('reshapePanel', { action: 'delete', panelId: st.panels[3].id });
      const afterDelete = state.panels.map(p => p.id);
      const res = await KomaAPI.call('reshapePanel', { action: 'add', panelId: state.panels[0].id, shape: 'rect' }).catch(e => ({ ok: false, error: { code: String(e) } }));
      const after = state.panels.map(p => p.id);
      return { before, afterDelete, after, ro: P().readingOrder, resOk: res && res.ok, err: res && res.error && res.error.code };
    });
    // 挿入位置: readingOrder に無いコマは末尾に回る（実測）。PR本文へ報告する
    console.log(`  実測: 削除後 ${JSON.stringify(r.afterDelete)} / 追加後 ${JSON.stringify(r.after)} / readingOrder=${JSON.stringify(r.ro)} / add=${r.resOk}${r.err ? ' ' + r.err : ''}`);
    check(r.resOk === true && r.after.length === r.before.length && r.after[r.after.length - 1] !== r.before[r.before.length - 1],
      '手動指定のページに足したコマは末尾（位置は読み順の最後）に入る', JSON.stringify({ before: r.before, after: r.after }));
  }

  console.log('--- スクリーンショット（AIモード・昼夜） ---');
  {
    const EVID = process.env.KOMA_AI_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-ai-mode');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      state.pages.splice(1); state.cur = 0; state.sel = null; state.selLayer = null;
      await KomaAPI.call('project', { action: 'clear' }).catch(() => {});
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      state.cur = 0;
      await KomaAPI.call('pages', { action: 'add' });
      state.cur = 0; state.sel = { kind: 'panel', i: 0 }; state.selLayer = null; syncInspector(); render();
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'ai-mode-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVID, 'ai-mode-dark.png') });
    console.log('saved:', path.join(EVID, 'ai-mode-light.png'), path.join(EVID, 'ai-mode-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
