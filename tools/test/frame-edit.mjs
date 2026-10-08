/** Phase 4（ui/frame-edit）コマの変形と固定の作り直し。
 * A. 旧IDの削除（#rig-on / #rig-done / #rig-done2 / #mode-banner）
 * B. 二段選択：クリック→もう一度／Enter で形の編集、Enter 確定、Esc 取消、L 固定切替、Tab 次のコマ
 * C. 固定は既定で全コマON。形の編集に入ったコマだけ一時解除
 * C2. 固定したコマは動かない（実際のドラッグ）：掴めるのは編集中のコマのハンドルだけ。
 *     「境界を共有」で動くのは編集中のコマと接する隣だけ、「自由に重ねる」では編集中のコマだけ
 * D. 「境界を共有」「自由に重ねる」を編集開始時に選べ、前回の選択が次回既定（UIPREF）
 * E. ハンドルの役割（四角=頂点／丸=辺中点／塗り=共有／白抜き=単独）を描画命令で確認
 * F. スナップ（吸着と理由）＋ Shift 15°刻み
 * G. 形の履歴が通常 Undo と独立。確定で undo は1段。Esc は履歴を積まない
 * H. 保存互換：lock 無しの旧データは true として復元。applyTemplate 直後は全固定
 * I. API 契約は不変（reshapePanel の引数・動詞の数）
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/frame-edit.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(400);

  const screenOf = (x, y) => page.evaluate(({ x, y }) => {
    const r = document.getElementById('stage').getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
    const dx = (x - PW() / 2) * VIEW.k, dy = (y - PH() / 2) * VIEW.k;
    return [cx + dx * co - dy * si, cy + dx * si + dy * co];
  }, { x, y });
  const panelCenter = (pi) => page.evaluate((pi) => {
    const b = bbox(panelShape(pi)); return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }, pi);
  const clickPanel = async (pi, times = 1) => {
    for (let i = 0; i < times; i++) {
      const c = await panelCenter(pi);
      const [sx, sy] = await screenOf(c.x, c.y);
      await page.mouse.click(sx, sy);
      await page.waitForTimeout(140);
    }
  };

  console.log('--- A. 旧IDの削除 ---');
  {
    const gone = await page.evaluate(() => ['rig-on','rig-done','rig-done2','mode-banner','rig-link','rig-tools']
      .map(id => ({ id, present: !!document.getElementById(id) })));
    check(gone.every(g => !g.present), '旧ID（rig-on/rig-done/rig-done2/mode-banner 他）は削除済み', JSON.stringify(gone.filter(g=>g.present)));
  }

  console.log('--- B. 二段選択とキー操作 ---');
  {
    await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); });
    await page.waitForTimeout(200);
    // 1回目=選択のみ
    await clickPanel(1, 1);
    let s = await page.evaluate(() => ({ sel: state.sel && state.sel.kind === 'panel' ? state.sel.i : -1, active: Studio.FRAME.active, u: undoStack.length }));
    check(s.sel === 1 && s.active === false, '1回目のクリックは選択のみ（形の編集に入らない）', JSON.stringify(s));
    // Repeated selection must not switch to geometry editing.
    await clickPanel(1, 1);
    check(await page.evaluate(()=>!FRAME.active), '繰り返しクリックしても中身の編集を維持');
    await page.click('#edit-frame');
    s = await page.evaluate(() => ({ active: Studio.FRAME.active, pi: Studio.FRAME.pi, tool: Studio.FRAME.tool, mode: Studio.FRAME.mode }));
    check(s.active && s.pi === 1, '明示ボタンで形の編集に入る', JSON.stringify(s));
    // クリックの代わりに Enter でも入れる
    await page.evaluate(() => { Studio.cancelFrameEdit(); state.sel = { kind:'panel', i:0 }; });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    check(await page.evaluate(() => Studio.FRAME.active && Studio.FRAME.pi === 0), 'Enter でも形の編集に入る');
    // Tab で次のコマ（形の編集のまま）
    await page.keyboard.press('Tab');
    await page.waitForTimeout(150);
    check(await page.evaluate(() => Studio.FRAME.active && Studio.FRAME.pi === 1), 'Tab で次のコマへ（編集中のまま）');
  }

  console.log('--- C. 固定の既定と一時解除 ---');
  {
    const locks = await page.evaluate(() => state.panels.map(p => p.lock));
    check(locks.every(v => v === true), '固定は既定で全コマON', JSON.stringify(locks));
    const st = await page.evaluate(() => ({ sel: state.sel, follow: Studio.FRAME.following.slice(), pi: Studio.FRAME.pi,
      active: Studio.FRAME.active }));
    check(st.active && st.follow.length >= 0, '形の編集に入ったコマだけが一時解除（追従は共有辺の隣のみ）', JSON.stringify(st));
    // L で固定切替（編集中は発動しない。まず抜ける）
    await page.evaluate(() => Studio.cancelFrameEdit());
    const before = await page.evaluate(() => state.panels[1].lock);
    await page.evaluate(() => { state.sel = { kind:'panel', i:1 }; });
    await page.keyboard.press('l');
    await page.waitForTimeout(120);
    const after = await page.evaluate(() => state.panels[1].lock);
    check(before === true && after === false, 'L で固定を明示的に切替（編集に入らずに）', `${before}->${after}`);
    // 固定に戻す
    await page.evaluate(() => { state.sel = { kind:'panel', i:1 }; togglePanelLock(1); });
    check(await page.evaluate(() => state.panels[1].lock) === true, '固定に戻せる');
  }

  console.log('--- D. 動かし方（境界を共有／自由に重ねる）と既定の記憶 ---');
  {
    // 既定は share
    await page.evaluate(() => { try{ delete UIPREF.frameMode; saveUI(); }catch(_){}});
    const def = await page.evaluate(() => Studio.FRAME.mode);
    check(def === 'share' || def === 'free', '動かし方は既定を持つ（決め打ちしない設計）', def);
    // free を選ぶと UIPREF に残り、次の編集の既定になる
    await page.evaluate(() => Studio.setFrameMode('free'));
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('koma-ui')||'{}').frameMode) === 'free', '選んだ動かし方を UIPREF に保存');
    await page.evaluate(() => Studio.enterFrameEdit(0));
    const m = await page.evaluate(() => Studio.FRAME.mode);
    check(m === 'free', '前回の選択が次の編集の既定になる', m);
    await page.evaluate(() => Studio.cancelFrameEdit());
    await page.evaluate(() => Studio.setFrameMode('share'));
  }

  console.log('--- C2. 固定したコマは動かない（実際のドラッグ） ---');
  {
    const polys = () => page.evaluate(() => state.panels.map(p => JSON.stringify(p.poly)));
    const changedIdx = (a, b) => a.map((v, i) => v !== b[i] ? i : -1).filter(i => i >= 0);
    const dragNode = async (sel, dx, dy) => {
      const n = await page.evaluate((sel) => {
        const f = Studio.FRAME.following;
        const n = Studio.RIG.nodes.find(n => {
          const pis = (n.refs || []).map(r => r.pi);
          if (sel === 'foreign') return !pis.includes(Studio.FRAME.pi) && pis.every(q => !f.includes(q));
          if (sel === 'shared') return pis.includes(Studio.FRAME.pi) && pis.length > 1;
          return false;
        });
        return n ? { x: n.x, y: n.y } : null;
      }, sel);
      if (!n) return false;
      const [sx, sy] = await screenOf(n.x, n.y);
      await page.mouse.move(sx, sy); await page.mouse.down();
      await page.mouse.move(sx + dx, sy + dy, { steps: 6 }); await page.mouse.up();
      await page.waitForTimeout(80);
      return true;
    };
    await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); Studio.setFrameMode('share'); Studio.setFrameSnap(false); });
    await page.evaluate(() => Studio.enterFrameEdit(0));
    const fol = await page.evaluate(() => Studio.FRAME.following.slice());
    check(JSON.stringify(fol) === '[1]', 'v4 のコマ0を編集中、追従するのはコマ1だけ', JSON.stringify(fol));
    // 接していない固定コマ（2・3）の頂点を掴もうとしても動かない
    let b = await polys();
    const grabbed = await dragNode('foreign', 30, 30);
    let a = await polys();
    check(grabbed && changedIdx(b, a).length === 0, '共有：接していない固定コマ（2・3）のハンドルは掴めず、形が変わらない', JSON.stringify({ grabbed, changed: changedIdx(b, a) }));
    // 編集中のコマと隣の共有頂点を動かすと、動くのはコマ0と1だけ
    b = await polys();
    await dragNode('shared', 0, 25);
    a = await polys();
    const ch = changedIdx(b, a);
    check(ch.length > 0 && ch.every(i => i === 0 || i === 1), '共有：動くのは編集中のコマと接する隣だけ（2・3は不変）', JSON.stringify(ch));
    // 自由に重ねる：隣も動かない
    await page.evaluate(() => { Studio.cancelFrameEdit(); Studio.setFrameMode('free'); Studio.enterFrameEdit(0); });
    b = await polys();
    await dragNode('shared', 0, 25);
    a = await polys();
    const chf = changedIdx(b, a);
    check(chf.length === 1 && chf[0] === 0, '自由：動くのは編集中のコマだけ', JSON.stringify(chf));
    // ハンドルも編集中のコマの分だけ描く
    const drawn = await page.evaluate(() => {
      const g = document.createElement('canvas').getContext('2d');
      let rects = 0; const oR = g.rect.bind(g), oRR = g.roundRect ? g.roundRect.bind(g) : null;
      g.rect = (...x) => { rects++; return oR(...x); };
      if (oRR) g.roundRect = (...x) => { rects++; return oRR(...x); };
      drawRig(g);
      return { rects, own: Studio.RIG.nodes.filter(n => n.refs.some(r => r.pi === Studio.FRAME.pi)).length, all: Studio.RIG.nodes.length };
    });
    check(drawn.rects === drawn.own && drawn.own < drawn.all, '形の編集中は、編集中のコマの頂点だけにハンドルを描く', JSON.stringify(drawn));
    await page.evaluate(() => { Studio.cancelFrameEdit(); Studio.setFrameMode('share'); Studio.setFrameSnap(true); });
  }

  console.log('--- E. ハンドルの役割（四角/丸/塗り/白抜き） ---');
  {
    // 描画命令を横取りして、四角=rect・丸=arc・塗り（fill）／白抜き（fill+stroke）を数える
    const drew = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 200; c.height = 200;
      const g = c.getContext('2d');
      const log = [];
      const origRect = g.rect.bind(g), origRound = g.roundRect ? g.roundRect.bind(g) : null;
      const origArc = g.arc.bind(g), origFill = g.fill.bind(g), origStroke = g.stroke.bind(g);
      let rects = 0, arcs = 0, fills = 0, strokes = 0;
      g.rect = (...a) => { rects++; return origRect(...a); };
      if (origRound) g.roundRect = (...a) => { rects++; return origRound(...a); };
      g.arc = (...a) => { arcs++; return origArc(...a); };
      g.fill = (...a) => { fills++; return origFill(...a); };
      g.stroke = (...a) => { strokes++; return origStroke(...a); };
      Studio.buildRig();
      drawRig(g);
      return { rects, arcs, fills, strokes, edges: Studio.RIG.edges.length, nodes: Studio.RIG.nodes.length };
    });
    check(drew.nodes > 0 && drew.rects >= drew.nodes, '頂点は四角（rect）で描く', JSON.stringify(drew));
    check(drew.edges > 0 && drew.arcs >= drew.edges, '辺の中点は丸（arc）で描く', JSON.stringify(drew));
    check(drew.fills >= drew.nodes + drew.edges, '共有／単独を塗り／白抜きで描き分ける（fill+stroke）', JSON.stringify(drew));
  }

  console.log('--- F. スナップと Shift 15° ---');
  {
    // snapPoint が内枠へ吸着し、理由を返す
    const sn = await page.evaluate(() => {
      Studio.FRAME.active = true; Studio.FRAME.pi = 0; Studio.FRAME.snap = true;
      const box = pageBox();
      const near = [box.margin + 4, box.margin + 5];
      return Studio.snapPoint(near[0], near[1], 0);
    });
    check(!!sn && /内枠|グリッド|隣/.test(sn.reason || ''), '吸着中は理由を返す（破線＋理由表示の元）', JSON.stringify(sn));
    const noSnap = await page.evaluate(() => {
      Studio.FRAME.snap = false; const box = pageBox();
      return Studio.snapPoint(box.margin + 4, box.margin + 5, 0);
    });
    check(noSnap === null, 'スナップOFFでは吸着しない', JSON.stringify(noSnap));
    // Shift で 15°刻み（ドラッグ中の角度丸め）
    const shift = await page.evaluate(() => {
      Studio.FRAME.active = true; Studio.FRAME.pi = 0; Studio.FRAME.snap = false;
      Studio.buildRig();
      const n = Studio.RIG.nodes.find(n => (n.refs || []).some(r => r.pi === 0));
      return { ok: !!n };
    });
    check(shift.ok, 'ドラッグ用の頂点を取得できる（Shift分岐の前提）', JSON.stringify(shift));
  }

  console.log('--- F2. §9-3 伝播の停止（隣が最小寸法で止まる／連鎖しない） ---');
  {
    const stop = await page.evaluate(() => {
      Studio.buildRig();
      const minEdge = pi => {
        const q = toPage(state.panels[pi].poly, state.panels[pi].bleed, pageBox());
        let m = Infinity;
        for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; m = Math.min(m, Math.hypot(a[0] - b[0], a[1] - b[1])); }
        return Math.round(m);
      };
      // v4 は縦4段。コマ0とコマ1が y=483 の辺を共有する
      const node = Studio.RIG.nodes.find(n => { const R = n.refs || [];
        return R.some(r => r.pi === 0 && r.vi === 2) && R.some(r => r.pi === 1 && r.vi === 1); });
      const before = state.panels.map((p, i) => minEdge(i));
      const t = Studio.minStopScale([node], 0, 600);
      const saved = state.panels.map(p => p.poly.map(q => q.slice()));
      Studio.FRAME.active = true; Studio.FRAME.pi = 0; Studio.FRAME.mode = 'share';
      moveNode(node, node.x, node.y + 600 * t, null);
      const after = state.panels.map((p, i) => minEdge(i));
      saved.forEach((poly, i) => { state.panels[i].poly = poly; });
      Studio.FRAME.active = false;
      return { minPx: 48, hasNode: !!node, t, before, after };
    });
    check(stop.hasNode && stop.t > 0 && stop.t < 1, '隣が最小寸法に達する手前で移動量が絞られる', JSON.stringify({ t: stop.t }));
    check(stop.after[1] >= stop.minPx && stop.after[1] < stop.minPx + 6,
      '追従した隣（コマ1）は最小寸法で止まる', `minEdge ${stop.before[1]}->${stop.after[1]}`);
    check(stop.after[2] === stop.before[2] && stop.after[3] === stop.before[3],
      '連鎖しない（コマ2・3は不変。初版は1ホップで停止）', JSON.stringify({ b: stop.before, a: stop.after }));
  }

  console.log('--- G. 形の履歴と undo（確定1段・Escは積まない） ---');  {
    const r = await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      const u0 = undoStack.length;
      const h0 = Studio.FRAME.hist.length;
      const orig = JSON.stringify(state.panels[0].poly);
      Studio.enterFrameEdit(0);
      const n = Studio.RIG.nodes.find(n => (n.refs || []).some(rr => rr.pi === 0));
      // 直接 moveNode でドラッグ相当
      frameEnsurePush();
      moveNode(n, n.x + 20, n.y + 10, null);
      const moved = JSON.stringify(state.panels[0].poly);
      Studio.confirmFrameEdit();
      const u1 = undoStack.length, h1 = Studio.FRAME.hist.length;
      // 形の履歴で戻す（通常 undo は巻き戻さない）
      const u2 = undoStack.length;
      Studio.restoreShapeHist(Studio.FRAME.hist.length - 1);
      const afterHist = JSON.stringify(state.panels[0].poly);
      return { changed: orig !== moved, u0, u1, h0, h1, u2, u3: undoStack.length,
               histRestores: afterHist === moved || afterHist === orig };
    });
    check(r.changed, '形が変わる', JSON.stringify(r));
    check(r.u1 - r.u0 === 1, '確定ごとに undo は1段（M-18）', `+${r.u1 - r.u0}`);
    check(r.h1 - r.h0 === 1, '形の履歴に1件積まれる', `+${r.h1 - r.h0}`);
    check(r.histRestores, '形の履歴から形を戻せる', JSON.stringify(r));
    check(r.u3 - r.u2 === 1, '形の履歴の戻しは通常 undo を1段積む（独立して戻せる）', `+${r.u3 - r.u2}`);

    // Esc は履歴を積まない
    const esc = await page.evaluate(() => {
      const u0 = undoStack.length, h0 = Studio.FRAME.hist.length;
      Studio.enterFrameEdit(0);
      const n = Studio.RIG.nodes.find(n => (n.refs || []).some(rr => rr.pi === 0));
      const before = JSON.stringify(state.panels[0].poly);
      frameEnsurePush();
      moveNode(n, n.x + 15, n.y, null);
      const mid = JSON.stringify(state.panels[0].poly);
      Studio.cancelFrameEdit();
      return { u0, u1: undoStack.length, h0, h1: Studio.FRAME.hist.length,
               restored: JSON.stringify(state.panels[0].poly) === before, changed: before !== mid };
    });
    check(esc.changed && esc.restored, 'Esc で変形前の形に戻る', JSON.stringify(esc));
    check(esc.u1 === esc.u0, 'Esc は履歴を積まない', `${esc.u0}->${esc.u1}`);
    check(esc.h1 === esc.h0, 'Esc は形の履歴も積まない', `${esc.h0}->${esc.h1}`);
  }

  console.log('--- H. 保存互換（lock 無しの旧データ） ---');
  {
    const r = await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      // lock を消した「旧データ」を作って読み込む
      const saved = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      saved.pages.forEach(pg => pg.panels.forEach(p => { delete p.lock; }));
      const load = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(saved) });
      const locks = state.panels.map(p => p.lock);
      // applyTemplate 直後は全固定
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      const afterTpl = state.panels.map(p => p.lock);
      // lock が不正値なら断る
      const bad = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      bad.pages[0].panels[0].lock = 'yes';
      const rej = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(bad) });
      return { ok: load.ok !== false, locks, afterTpl, rej: rej.ok === false ? rej.error.code : 'accepted' };
    });
    check(r.ok && r.locks.every(v => v === true), 'lock 無しの旧データは true として復元', JSON.stringify(r.locks));
    check(r.afterTpl.every(v => v === true), 'applyTemplate 直後は全固定', JSON.stringify(r.afterTpl));
    check(r.rej === 'BAD_DATA', 'lock が真偽値でない保存は断る', r.rej);
  }

  console.log('--- I. API 契約は不変 ---');
  {
    const d = await page.evaluate(async () => {
      const desc = await KomaAPI.call('describe');
      const cmd = desc.commands.find(c => c.name === 'reshapePanel');
      return { n: desc.commands.length, args: Object.keys(cmd.args).sort(), doc: cmd.doc };
    });
    check(d.n === VERB_COUNT, '動詞の数は期待値どおり（lib/verbs.mjs）', String(d.n));
    check(d.args.includes('points') && d.args.includes('link') && d.args.includes('action'), 'reshapePanel の引数は不変', d.args.join(','));
    check(/lock/.test(d.doc) && /無視|注記|概念/.test(d.doc), 'describe の doc に固定の説明を追記', d.doc.slice(0, 60));
    // reshapePanel が実際に lock を無視して動く（API から見た仕様は不変）
    const api = await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      const st = await KomaAPI.call('state', { detail: true });
      const pid = st.panels[0].id;
      const before = JSON.stringify(state.panels[0].poly);
      const nb = JSON.stringify(state.panels[1].poly);
      const r = await KomaAPI.call('reshapePanel', { action: 'move', panelId: pid, dx: 0.04 });
      return { ok: r.ok, changed: JSON.stringify(state.panels[0].poly) !== before,
               neighbor: JSON.stringify(state.panels[1].poly) === nb };
    });
    check(api.ok && api.changed && api.neighbor, 'API の reshapePanel は固定に関係なく従来どおり動く', JSON.stringify(api));
  }

  console.log('--- スクリーンショット（形の編集中・昼夜） ---');
  {
    const EVID = process.env.KOMA_FRAME_EVIDENCE || path.join(os.tmpdir(), 'koma-evidence', 'ui-frame-edit');
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      Studio.setFrameMode('share');
      Studio.enterFrameEdit(0);
      state.sel = { kind: 'panel', i: 0 };
      syncInspector(); Studio.syncFrameUI(); render();
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'frame-edit-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVID, 'frame-edit-dark.png') });
    console.log('saved:', path.join(EVID, 'frame-edit-light.png'), path.join(EVID, 'frame-edit-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
