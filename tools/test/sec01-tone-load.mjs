/** SEC-01（監査 PR #171）：作品のトーン名から任意コードが動かないこと。
 * 細工した作品（トーン名に <img onerror> を入れたもの）を、どの入口から読んでも
 *  - 断る（BAD_DATA）。元の作品・元に戻す履歴は変えない
 *  - コマを選んでもコードは動かず、APIキー（ダミー）を読めない
 * さらに、検査をすり抜けた値が画面の状態に入っても、レイヤー一覧はテキストとして出す（表示側の守り）。
 * C（ブラウザに保存した作業の起動の復元）は、配布サイト版（https）として開く（HTML を直接開いた版は作品をブラウザに保存しない。#258。
 *   file:// で前の版が残した作品を開く経路は file-work-save-258.mjs が見る）
 * 使い方: KOMA_CHROMIUM=<chrome> node tools/test/sec01-tone-load.mjs
 */
import { chromium } from 'playwright';
import path from 'node:path';
import url from 'node:url';
import { collectPageErrors } from './lib/page-errors.mjs';
import { openHosted } from './lib/hosted.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const KEY = 'SEC01-DUMMY-NOT-A-REAL-KEY';
// 発火したら window.__sec01 に「ダミーキーを読めたか」を書く
const PAYLOAD = `<img src=x onerror="window.__sec01=(JSON.parse(localStorage.getItem('koma-ai')||'{}').text||{}).key==='${KEY}'">`;

async function open(ctx, { hosted = false } = {}){
  const p = await ctx.newPage();
  const errs = [];
  collectPageErrors(p, errs);
  if (hosted){ await openHosted(p, STUDIO); return { p, errs }; }
  await p.route(/^https?:/, r => r.abort());
  await p.goto('file://' + STUDIO);
  await p.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await p.evaluate(() => window.KOMA_READY);
  return { p, errs };
}
// 最初のコマの真ん中を、ふつうのマウス操作で押す（監査の再現と同じ）
async function clickPanel(p){
  const at = await p.evaluate(() => {
    const pts = toPage(state.panels[0].poly, state.panels[0].bleed, pageBox());
    return pageToScreen(pts.reduce((n, q) => n + q[0], 0) / pts.length, pts.reduce((n, q) => n + q[1], 0) / pts.length);
  });
  await p.mouse.click(at[0], at[1]);
  await p.waitForTimeout(300);
}
const fired = p => p.evaluate(() => window.__sec01);

const browser = await chromium.launch(process.env.KOMA_CHROMIUM ? { executablePath: process.env.KOMA_CHROMIUM } : {});
try {
  // ── A. 作品ファイルを開く（project load）
  { const ctx = await browser.newContext(); const { p, errs } = await open(ctx);
    const r = await p.evaluate(async ({ KEY, PAYLOAD }) => {
      await KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:KEY });
      const set = await KomaAPI.call('setPanel', { panelId:state.panels[0].id, bg:'dotM' });   // 元に戻す履歴を1段つくる
      if (!set.ok || !undoStack.length) throw new Error('前提：元に戻す履歴を作れない ' + JSON.stringify(set));
      const before = snapshot(), undoN = undoStack.length;
      const d = JSON.parse((await KomaAPI.call('project', { action:'save' })).data);
      d.pages[0].panels[0].layers.push({ id:'sec01-tone', kind:'tone', tone:PAYLOAD });
      const res = await KomaAPI.call('project', { action:'load', data:JSON.stringify(d) });
      return { ok:res.ok, code:res.error && res.error.code, msg:res.error && res.error.message,
        same: snapshot() === before, undoSame: undoStack.length === undoN,
        hasPayload: JSON.stringify(state).includes('onerror') };
    }, { KEY, PAYLOAD });
    check(r.ok === false && r.code === 'BAD_DATA', 'A1 細工したトーン名の作品は断る（BAD_DATA）', JSON.stringify(r));
    check(/不明なトーン/.test(r.msg || ''), 'A2 理由は「不明なトーン」', r.msg);
    check(r.same && r.undoSame && !r.hasPayload, 'A3 元の作品と元に戻す履歴は変わらない', JSON.stringify(r));
    await clickPanel(p);
    check(await fired(p) === undefined, 'A4 コマを選んでもコードは動かない（ダミーキーを読めない）', String(await fired(p)));
    const u = await p.evaluate(async () => { const ok = await doUndo(); const L = state.panels[0].layers.find(x => x.kind === 'tone'); return { ok, tone: L ? L.tone : null }; });
    check(u.ok && u.tone === null, 'A5 断ったあとも、元に戻すは元の作品の1段前へ戻る', JSON.stringify(u));
    check(errs.length === 0, 'A6 画面の例外なし', errs.join(';'));
    await ctx.close(); }

  // ── B. 入口ごとの形（ページの層・旧形式の bg・古い形式 panels）も同じ検査で断る
  { const ctx = await browser.newContext(); const { p, errs } = await open(ctx);
    const r = await p.evaluate(async (PAYLOAD) => {
      const base = () => JSON.parse(snapshot());
      const out = {};
      const try1 = async (name, mut) => { const d = base(); mut(d); const res = await KomaAPI.call('project', { action:'load', data:JSON.stringify(d) }); out[name] = res.ok ? 'ok' : res.error.code; };
      await try1('pageLayer', d => { d.pages[0].pageLayers = [{ id:'pl1', kind:'tone', tone:PAYLOAD }]; });
      await try1('legacyBg', d => { delete d.pages[0].panels[0].layers; d.pages[0].panels[0].bg = PAYLOAD; });
      await try1('toneNotString', d => { d.pages[0].panels[0].layers.push({ id:'t2', kind:'tone', tone:{ toString(){ return 'x'; } } }); });
      await try1('toneArray', d => { d.pages[0].panels[0].layers.push({ id:'t5', kind:'tone', tone:['dotM'] }); });   // == なら 'dotM' と等しくなる形
      await try1('toneMissing', d => { d.pages[0].panels[0].layers.push({ id:'t3', kind:'tone' }); });
      // 古い1ページ形式（pages が無い）
      { const d = base(); const old = { v:1, page:d.page, panels:d.pages[0].panels.map(q => ({ poly:q.poly, bg:PAYLOAD })), objects:[] };
        const res = await KomaAPI.call('project', { action:'load', data:JSON.stringify(old) }); out.oldFormat = res.ok ? 'ok' : res.error.code; }
      // 同期の取り込み・起動の復元・元に戻すが通る共通の入口（候補づくり）でも断る
      { const d = base(); d.pages[0].panels[0].layers.push({ id:'t4', kind:'tone', tone:PAYLOAD });
        const b = await buildRestoreCandidate(JSON.stringify(d)); out.candidate = b.ok ? 'ok' : b.error.code; }
      return out;
    }, PAYLOAD);
    for (const [k, v] of Object.entries(r)) check(v === 'BAD_DATA', `B ${k} も断る`, v);
    check(await fired(p) === undefined && errs.length === 0, 'B 断っても何も動かず、例外もない', errs.join(';'));
    await ctx.close(); }

  // ── C. ブラウザに保存した作業（起動の復元・ブラウザから開く）。配布サイト版として開く
  { const ctx = await browser.newContext(); let { p } = await open(ctx, { hosted:true });
    await p.evaluate(async ({ KEY, PAYLOAD }) => {
      await KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:KEY });
      // 検査を通さずに保存データへ入れる（細工したデータがブラウザの保存に残っている状態）
      state.panels[0].layers = [{ id:'sec01-tone', kind:'tone', tone:PAYLOAD, opacity:100, visible:true }];
      await KomaAPI.call('project', { action:'saveBrowser' });
    }, { KEY, PAYLOAD });
    await p.close();
    const o = await open(ctx, { hosted:true }); p = o.p;
    const r = await p.evaluate(() => ({ failed: KOMA_RESTORE_FAILED, hasPayload: JSON.stringify(state).includes('onerror') }));
    check(r.failed === true && !r.hasPayload, 'C1 起動の復元は断る（保存データは消さない）', JSON.stringify(r));
    await clickPanel(p);
    check(await fired(p) === undefined, 'C2 起動後にコマを選んでもコードは動かない', String(await fired(p)));
    const lb = await p.evaluate(async () => { const res = await KomaAPI.call('project', { action:'loadBrowser' }); return res.ok ? 'ok' : res.error.code; });
    check(lb === 'BAD_DATA', 'C3 「ブラウザから開く」も断る', lb);
    check(o.errs.length === 0, 'C4 画面の例外なし', o.errs.join(';'));
    await ctx.close(); }

  // ── D. 表示側の守り：画面の状態に入ってしまっても、レイヤー一覧・層の札はテキストとして出す
  { const ctx = await browser.newContext(); const { p, errs } = await open(ctx);
    await p.evaluate(async ({ KEY, PAYLOAD }) => {
      await KomaAPI.call('aiStatus', { action:'set', which:'text', provider:'openai', apiKey:KEY });
      state.panels[0].layers = [{ id:'sec01-tone', kind:'tone', tone:PAYLOAD, opacity:100, visible:true }];
    }, { KEY, PAYLOAD });
    await clickPanel(p);
    const r = await p.evaluate(() => {
      const box = document.getElementById('layers'), chips = document.getElementById('layer-chips');
      return { imgs: box.querySelectorAll('img').length + (chips ? chips.querySelectorAll('img').length : 0),
        text: box.textContent.includes('onerror') };
    });
    check(await fired(p) === undefined && r.imgs === 0, 'D1 レイヤー一覧に img 要素は生まれず、コードは動かない', JSON.stringify(r));
    check(r.text, 'D2 名前はテキストとして見える（消さない）', JSON.stringify(r));
    check(errs.length === 0, 'D3 画面の例外なし', errs.join(';'));
    await ctx.close(); }

  // ── E. ふつうの作品は今までどおり開ける（全部のトーン・旧形式の bg）
  { const ctx = await browser.newContext(); const { p, errs } = await open(ctx);
    const r = await p.evaluate(async () => {
      const d = JSON.parse(snapshot());
      d.pages[0].panels[0].layers = TONES.map(([k], i) => ({ id:'e' + i, kind:'tone', tone:k, opacity:100, visible:true }));
      d.pages[0].pageLayers = [{ id:'pe', kind:'tone', tone:'dotS' }];
      const a = await KomaAPI.call('project', { action:'load', data:JSON.stringify(d) });
      const tones = state.panels[0].layers.map(L => L.tone).join(',');
      const d2 = JSON.parse(snapshot()); delete d2.pages[0].panels[1].layers; d2.pages[0].panels[1].bg = 'hatch'; d2.pages[0].panels[2].bg = null;
      delete d2.pages[0].panels[2].layers;
      const b = await KomaAPI.call('project', { action:'load', data:JSON.stringify(d2) });
      const p1 = ensurePanelLayers(state.panels[1], 1).filter(L => L.kind === 'tone').map(L => L.tone).join(',');
      return { a:a.ok, tones, b:b.ok, p1 };
    });
    const all = await p.evaluate(() => TONES.map(t => t[0]).join(','));
    check(r.a && r.tones === all, 'E1 全部のトーン（ページの層も）は今までどおり開ける', JSON.stringify(r));
    check(r.b && r.p1 === 'hatch', 'E2 旧形式の bg（既知のトーン・null）も開けて、層に移る', JSON.stringify(r));
    check(errs.length === 0, 'E3 画面の例外なし', errs.join(';'));
    await ctx.close(); }
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
