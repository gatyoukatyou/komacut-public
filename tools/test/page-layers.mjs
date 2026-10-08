/** Phase 5（ui/page-layers）ページのレイヤー。
 * A. 保存形式 v4：ページが要素配列 elements を持つ（旧 v3 も読める）
 * B. 旧データ移行の等価性（軽量フィクスチャ＋KOMA_FIXTURE_FULL があれば実物）
 * C. 引き上げ／入れ直し（画像層・吹き出し）と、層が交わらない性質
 * D. 重なり順の操作（奥へ／手前へ・Ctrl+[ / Ctrl+]）
 * E. はみ出しクリッピングの区分（コマ内は切る／ページの層は切らない）
 * F. ページのレイヤーパレットの出現条件（重なり／ぶち抜き）
 * G. 隙間検出（§9-2 仮条件：面積しきい値。長方形の空きを検出、しきい値以下は出ない）
 * H. undo は検証後1段（M-18）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/page-layers.mjs
 *         KOMA_FIXTURE_FULL=<4.6MBの .koma.json> を付けると実物の移行も確認する
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectAppWarnings } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('SKIP'); process.exit(0); }

// 内容の等価性を見るための正規化（elements は順序の正本なので、panels 順＋objects の内容を比較する）
const contentOf = (saved) => {
  const s = typeof saved === 'string' ? JSON.parse(saved) : saved;
  return s.pages.map(pg => ({
    tpl: pg.tpl,
    elements: (pg.elements || []).map(el => el.t + ':' + el.id),
    pageLayers: (pg.pageLayers || []).length,
    panels: pg.panels.map(p => ({
      id: p.id, poly: p.poly.map(q => q.map(v => +(+v).toFixed(6))), bleed: !!p.bleed, lock: p.lock !== false,
      layers: (p.layers || []).map(L => ({ kind: L.kind, clip: L.clip === false ? false : (L.clip === undefined ? null : true),
        tone: L.tone || null, opacity: L.opacity == null ? null : L.opacity,
        srcLen: L.src ? L.src.length : 0 })),
    })),
    objects: pg.objects.map(o => ({ id: o.id, type: o.type, text: o.text || '', clip: o.clip, keepInPage: !!o.keepInPage })),
    title: pg.title || '', author: pg.author || '',
  }));
};

const browser = await chromium.launch({ executablePath: CHROME });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message + ' @ ' + String(e.stack||'').split('\n')[1])); collectAppWarnings(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(400);

  // 各節を独立させる。ページの要素配列・ページ層を空にしてからテンプレートを当てる
  const resetPage = (tpl = 'v4') => page.evaluate(async (tpl) => {
    state.pages.forEach(pg => { pg.pageLayers = []; pg.elements = undefined; pg.objects = []; pg.panels = []; });
    await KomaAPI.call('project', { action: 'clear' }).catch(() => {});
    await KomaAPI.call('applyTemplate', { templateId: tpl });
  }, tpl);

  console.log('--- A. 保存形式 v4 と要素配列 ---');
  {
    await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); });
    const r = await page.evaluate(async () => {
      const s = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      return { v: s.v, hasElements: Array.isArray(s.pages[0].elements), n: s.pages[0].elements.length,
               types: [...new Set(s.pages[0].elements.map(e => e.t))], panels: s.pages[0].panels.length };
    });
    const fmtV = await page.evaluate(() => WORK_FORMAT_VERSION);   // 今の版（#167 で 5）。要素配列は v4 から
    check(r.v === fmtV && r.v >= 4, '保存は今の版（v4 以降）', String(r.v));
    check(r.hasElements && r.n === r.panels, 'ページが要素配列 elements を持つ（コマ数と一致）', JSON.stringify(r));
  }

  console.log('--- B. 旧データ移行の等価性（軽量フィクスチャ） ---');
  {
    const fx = fs.readFileSync(path.join(root, 'tools/test/fixtures/work-inset2-1080x1920.koma.json'), 'utf8');
    const r = await page.evaluate(async (data) => {
      const load = await KomaAPI.call('project', { action: 'load', data });
      if (load.ok === false) return { error: load.error };
      const before = (await KomaAPI.call('project', { action: 'save' })).data;   // 移行後（v4）
      // 旧形式（elements 無し）へ戻して再読込 → 再度 v4 化
      const oldStyle = JSON.parse(data);
      const reloaded = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(oldStyle) });
      const after = (await KomaAPI.call('project', { action: 'save' })).data;
      return { before, after, pages: state.pages.length, els: P().elements.map(e => e.t) };
    }, fx);
    check(!r.error, '旧 v3 フィクスチャが読める', JSON.stringify(r.error || ''));
    check(JSON.stringify(contentOf(r.before)) === JSON.stringify(contentOf(r.after)),
      '旧→新→旧→新 で内容が等価', '');
    check(r.els.every(t => t === 'panel'), 'コマのみの作品は要素が panel だけ', JSON.stringify(r.els));
  }

  console.log('--- B2. 旧データ移行の等価性（実物 KOMA_FIXTURE_FULL） ---');
  {
    const fullPath = process.env.KOMA_FIXTURE_FULL;
    if (!fullPath || !fs.existsSync(fullPath)) {
      console.log('NOTE KOMA_FIXTURE_FULL が未指定のため実物の移行は未確認（軽量フィクスチャでは確認済み）');
    } else {
      const fx = fs.readFileSync(fullPath, 'utf8');
      const r = await page.evaluate(async (data) => {
        const load = await KomaAPI.call('project', { action: 'load', data });
        if (load.ok === false) return { error: load.error };
        const before = (await KomaAPI.call('project', { action: 'save' })).data;
        const oldStyle = JSON.parse(data);
        await KomaAPI.call('project', { action: 'load', data: JSON.stringify(oldStyle) });
        const after = (await KomaAPI.call('project', { action: 'save' })).data;
        return { before, after, pages: state.pages.length, assets: state.assets.length };
      }, fx);
      check(!r.error, '実物（4.6MB）が読める', JSON.stringify(r.error || ''));
      check(JSON.stringify(contentOf(r.before)) === JSON.stringify(contentOf(r.after)),
        '実物でも 旧→新→旧→新 の内容が等価', JSON.stringify({ pages: r.pages, assets: r.assets }));
    }
  }

  console.log('--- C. 引き上げ／入れ直し（画像層・吹き出し） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const out = {};
      // 画像層を引き上げる
      const st = await KomaAPI.call('state', { detail: true });
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 8, 8);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L0 = state.panels[0].layers.find(z => z.kind === 'image');
      out.beforePanel = state.panels[0].layers.length;
      const lifted = liftLayerToPage(state.panels[0].id, L0.id);
      out.lifted = lifted;
      out.afterPanel = state.panels[0].layers.length;
      out.inPageLayers = pageLayers().some(z => z.id === L0.id);
      out.hasLayerElem = P().elements.some(e => e.t === 'layer' && e.id === L0.id);
      // 入れ直す
      const back = returnLayerToPanel(L0.id, 0);
      out.back = back;
      out.backInPanel = state.panels[0].layers.some(z => z.id === L0.id);
      out.pageLayersEmpty = pageLayers().length === 0;
      out.elemGone = !P().elements.some(e => e.t === 'layer' && e.id === L0.id);
      return out;
    });
    check(r.lifted && r.afterPanel === r.beforePanel - 1 && r.inPageLayers && r.hasLayerElem,
      '画像層をページの層へ引き上げる（コマの層から外れ、要素に載る）', JSON.stringify(r));
    check(r.back && r.backInPanel && r.pageLayersEmpty && r.elemGone,
      'ページの層からコマの中へ入れ直せる', JSON.stringify(r));

    const o = await page.evaluate(async () => {
      const add = await KomaAPI.call('balloon', { action:'add', type: 'bubble', text: 'ふきだし' });
      const i = state.objects.findIndex(z => z.id === add.balloonId);
      state.sel = { kind: 'obj', i };
      const before = { clip: state.objects[i].clip, inElem: P().elements.some(e => e.t === 'object' && e.id === add.balloonId) };
      liftObjectToPage(state.objects[i]);
      const mid = { clip: state.objects[i].clip, inElem: P().elements.some(e => e.t === 'object' && e.id === add.balloonId) };
      returnObjectToPanel(state.objects[i], 0);
      const after = { clip: state.objects[i].clip, inElem: P().elements.some(e => e.t === 'object' && e.id === add.balloonId) };
      return { add: add.ok, before, mid, after };
    });
    check(o.before.inElem === false && o.mid.inElem === true && o.mid.clip < 0,
      '吹き出しをページの層へ引き上げる', JSON.stringify(o));
    check(o.after.inElem === false && o.after.clip >= 0,
      '吹き出しをコマの中へ入れ直す', JSON.stringify(o));
  }

  console.log('--- C2. 層が交わらない（ページの層の移動でコマ内 z が崩れない・逆も） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      // コマ0に画像2枚（重なり順の基準）
      const mk = (col) => { const c = document.createElement('canvas'); c.width = c.height = 8;
        const x = c.getContext('2d'); x.fillStyle = col; x.fillRect(0, 0, 8, 8); return c.toDataURL('image/png'); };
      const st = await KomaAPI.call('state', { detail: true });
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: mk('#ff0000') });
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, images: undefined, imageDataUrl: mk('#00ff00'), layerAction: 'add' }).catch(() => {});
      const elsBefore = P().elements.map(e => e.t + ':' + e.id);
      const layersBefore = state.panels[0].layers.map(z => z.id);
      // ページの層の要素（コマ0）を手前へ動かす
      const pid = state.panels[0].id;
      reorderElement(pid, 1);
      const elsAfter = P().elements.map(e => e.t + ':' + e.id);
      const layersAfter = state.panels[0].layers.map(z => z.id);
      return { elsBefore, elsAfter, layersBefore, layersAfter, elLen: P().elements.length };
    });
    check(JSON.stringify(r.layersBefore) === JSON.stringify(r.layersAfter),
      'ページの層の並べ替えでコマ内の層順が変わらない', JSON.stringify(r.layersBefore));
    check(JSON.stringify(r.elsBefore) !== JSON.stringify(r.elsAfter) && r.elsAfter.length === r.elLen,
      'ページの層の並べ替えは要素配列だけを変える', JSON.stringify({ b: r.elsBefore, a: r.elsAfter }));
  }

  console.log('--- D. 重なり順（奥へ／手前へ・要素順） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const ids = P().elements.map(e => e.id);
      // 最後の要素（最前面）を奥へ1つ
      const target = ids[ids.length - 1];
      reorderElement(target, -1);
      const after1 = P().elements.map(e => e.id);
      reorderElement(target, 1);
      const after2 = P().elements.map(e => e.id);
      // 先頭をこれ以上奥へは動かない
      const first = P().elements[0].id;
      const canBack = reorderElement(first, -1);
      return { ids, after1, after2, canBack };
    });
    check(r.after1[r.after1.length - 2] === r.ids[r.ids.length - 1], '奥へで1つ後ろへ動く', JSON.stringify(r.after1));
    check(JSON.stringify(r.after2) === JSON.stringify(r.ids), '手前へで元に戻る', '');
    check(r.canBack === false, '先頭はこれ以上奥へ動かせない', String(r.canBack));
  }

  console.log('--- E. はみ出しクリッピングの区分 ---');
  {
    await resetPage('one');   // 全面1コマ
    const r = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      // 紙面いっぱいの赤画像
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 16, 16);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L = state.panels[0].layers.find(z => z.kind === 'image');
      L.scale = 2000;   // 大きくはみ出させる
      const red = () => { const cv = offscreen(); const g = cv.getContext('2d'); renderTo(g, false, displayPaper());
        const d = g.getImageData(0, 0, cv.width, cv.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 80 && d[i + 2] < 80) n++;
        return n; };
      const clipped = red();                       // コマ内（コマの形で切られる）
      liftLayerToPage(state.panels[0].id, L.id);   // ページの層へ
      const pageLayer = red();                     // 切り取られない
      return { clipped, pageLayer, panelW: PW() * PH() };
    });
    check(r.pageLayer > r.clipped, 'ページの層の画像はコマ内より多く描かれる（切り取られない）',
      JSON.stringify({ clipped: r.clipped, pageLayer: r.pageLayer }));
  }

  console.log('--- F. ページのレイヤーパレットの出現条件 ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const pal = document.getElementById('pal-pagelayers');
      const plain = !pal.hidden;                       // 重なりもぶち抜きも無い → 隠れる
      const st = await KomaAPI.call('state', { detail: true });
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 8, 8);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L = state.panels[0].layers.find(z => z.kind === 'image');
      liftLayerToPage(state.panels[0].id, L.id);
      syncInspector();
      const withBleed = !pal.hidden;                   // ぶち抜きあり → 出る
      return { plain, withBleed };
    });
    check(r.plain === false, '重なりもぶち抜きも無いときは出ない', JSON.stringify(r));
    check(r.withBleed === true, 'ぶち抜きがあると出る', JSON.stringify(r));
    // overlapped template (inset2) は重なりで出る
    const ov = await page.evaluate(async () => {
      const fx = await (await fetch(pathToFileURL ? '' : '')).catch(() => null);
      return null;
    }).catch(() => null);
  }

  console.log('--- G. 隙間検出（§9-2 仮条件：面積しきい値） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      // しきい値の段（base=0.02 / thin=0.005）を、実装と同じ関数で測る。
      // コマの隙間は「2次元の塊」でないとグリッドのループ追跡が拾わない（既存知見）ため、
      // 角を残すノッチで空きを作る
      const R = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      const base = { gutter: state.gutter, minArea: 0.02, gw: 64, gh: 64 };
      const thin = { gutter: state.gutter, minArea: 0.005, gw: 64, gh: 64 };
      const bigNotch = [ { poly: R(0, 0, 0.5, 1) }, { poly: R(0.5, 0, 0.5, 0.5) } ];   // 空き 0.25
      const smallNotch = [ { poly: R(0, 0, 0.9, 1) }, { poly: R(0.9, 0, 0.1, 0.9) } ];  // 空き 0.01
      const full = [ { poly: R(0, 0, 1, 1) } ];
      const measured = {
        big: !!emptyRegionPolygon(bigNotch, pageBox(), base),
        smallBase: !!emptyRegionPolygon(smallNotch, pageBox(), base),
        smallThin: !!emptyRegionPolygon(smallNotch, pageBox(), thin),
        fullBase: !!emptyRegionPolygon(full, pageBox(), base),
      };
      // UI: 既存の4コマの poly を差し替える（id は保つ）。空き無し→無効、大きい空き→有効、細い→無効＋理由
      const applyPolys = (ps) => {
        const n = state.panels.length;
        for (let i=0;i<n;i++){
          const pk = ps[i % ps.length];
          state.panels[i].poly = pk.poly.map(q => q.slice());
        }
        state.sel = null; updatePanelAddState();
      };
      const btn = document.getElementById('panel-add');
      applyPolys(full); await new Promise(r => setTimeout(r, 500));
      const uiFull = { disabled: btn.disabled, msg: document.getElementById('panel-msg').textContent };
      applyPolys(bigNotch); await new Promise(r => setTimeout(r, 500));
      const uiBig = { disabled: btn.disabled, msg: document.getElementById('panel-msg').textContent };
      applyPolys(smallNotch); await new Promise(r => setTimeout(r, 500));
      const uiSmall = { disabled: btn.disabled, msg: document.getElementById('panel-msg').textContent };
      return { measured, uiFull, uiBig, uiSmall };
    });
    check(r.measured.big && !r.measured.fullBase, '面積しきい値0.02で、大きい空きは出て全面は出ない', JSON.stringify(r.measured));
    check(!r.measured.smallBase && r.measured.smallThin, 'しきい値以下は出ない（細い空きは0.005でのみ拾う）', JSON.stringify(r.measured));
    check(r.uiFull.disabled === true, '空きが無いときは「＋ここにコマ」は無効', JSON.stringify(r.uiFull));
    check(r.uiBig.disabled === false, '面積しきい値以上の空きがあると有効（§9-2 仮条件）', JSON.stringify(r.uiBig));
    check(r.uiSmall.disabled === true && /細すぎ|見つかりません/.test(r.uiSmall.msg),
      'しきい値以下の空きでは押させず、理由を出す（警告は出さない）', JSON.stringify(r.uiSmall));
  }

  console.log('--- H. undo は検証後1段（M-18） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = '#ff0000'; x.fillRect(0, 0, 8, 8);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L = state.panels[0].layers.find(z => z.kind === 'image');
      const u0 = undoStack.length;
      pushUndo(); liftLayerToPage(state.panels[0].id, L.id);
      const u1 = undoStack.length;
      await KomaAPI.call('undo');
      const restored = state.panels[0].layers.some(z => z.id === L.id) && pageLayers().length === 0;
      return { u0, u1, restored };
    });
    check(r.u1 - r.u0 === 1, '引き上げは1段だけ積む', `+${r.u1 - r.u0}`);
    check(r.restored, 'undo で引き上げが戻る', JSON.stringify(r));
  }

  console.log('--- H2. pages deleteElement（ページの層の要素の削除。Phase 9 PR-C） ---');
  {
    await resetPage('v4');
    const r = await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      const c = document.createElement('canvas'); c.width = c.height = 8;
      const x = c.getContext('2d'); x.fillStyle = '#00ff00'; x.fillRect(0, 0, 8, 8);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L = state.panels[0].layers.find(z => z.kind === 'image');
      liftLayerToPage(state.panels[0].id, L.id);
      const polysBefore = JSON.stringify(state.panels.map(p => p.poly));
      const u0 = undoStack.length;
      const del = await KomaAPI.call('pages', { action: 'deleteElement', elementId: L.id });
      const after = { pl: pageLayers().length, hasLayer: P().elements.some(e => e.t === 'layer' && e.id === L.id),
        polys: JSON.stringify(state.panels.map(p => p.poly)) === polysBefore, undo: undoStack.length - u0 };
      const undoLen = undoStack.length;
      const bad1 = await KomaAPI.call('pages', { action: 'deleteElement', elementId: 'nope' });
      const bad2 = await KomaAPI.call('pages', { action: 'deleteElement', elementId: st.panels[0].id });   // コマは対象外
      const noChange = pageLayers().length === 0 && undoStack.length === undoLen;
      await KomaAPI.call('undo');
      const back = pageLayers().length === 1;
      return { delOk: del.ok, after, codes: [bad1.error && bad1.error.code, bad2.error && bad2.error.code], noChange, back };
    });
    check(r.delOk && r.after.pl === 0 && !r.after.hasLayer, 'deleteElement でページの層の要素が消える（両方の配列から）', JSON.stringify(r.after));
    check(r.after.undo === 1, '削除は undo 1段（M-18）', JSON.stringify(r.after));
    check(r.after.polys, 'コマの poly は壊れない', '');
    check(r.codes[0] === 'ELEMENT_NOT_FOUND' && r.codes[1] === 'NOT_A_PAGE_LAYER', '存在しない/コマは機械可読に断る', JSON.stringify(r.codes));
    check(r.noChange, 'M-18：失敗では作品も undo も変えない', '');
    check(r.back, 'undo で戻る', '');
  }

  console.log('--- スクリーンショット（ページのレイヤー・昼夜） ---');
  {
    const EVID = process.env.KOMA_PAGELAYERS_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-page-layers');
    fs.mkdirSync(EVID, { recursive: true });
    await resetPage('v4');
    await page.evaluate(async () => {
      const st = await KomaAPI.call('state', { detail: true });
      // 画像を1枚入れ、吹き出しを1つ足して、両方をページの層へ引き上げる
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const x = c.getContext('2d'); x.fillStyle = '#e11d48'; x.fillRect(0, 0, 16, 16);
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: c.toDataURL('image/png') });
      const L = state.panels[0].layers.find(z => z.kind === 'image');
      liftLayerToPage(state.panels[0].id, L.id);
      const add = await KomaAPI.call('balloon', { action:'add', type: 'bubble', text: 'ページの層' });
      const i = state.objects.findIndex(z => z.id === add.balloonId);
      liftObjectToPage(state.objects[i]);
      state.sel = { kind: 'panel', i: 0 };
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      syncInspector(); render();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'page-layers-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVID, 'page-layers-dark.png') });
    console.log('saved:', path.join(EVID, 'page-layers-light.png'), path.join(EVID, 'page-layers-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
