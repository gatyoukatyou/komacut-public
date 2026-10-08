/**
 * 段階E-2：空き領域へのコマ追加と、幾何の仕様往復の検証。
 *
 * 見るもの
 *   - src/core.mjs の emptyRegionPolygon（Node 単体。格子・連結成分・輪郭・簡略化・吸着・rect）
 *   - 幾何の検証（自己交差・重なり）と、吸着が壊れたときの復帰
 *   - 操作層 reshapePanel の add / delete（索引の付け替え・吹き出しの移動先・不変条件）
 *   - 仕様の往復（poly / bleed。テンプレのままなら省く）
 *   - 保存・undo・読み順・rtl 両方向
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/empty-region.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { emptyRegionPolygon, polyArea, polySelfIntersects, polysOverlapInterior,
         toPage, readingPermutation, PAGES, titleBandHeight, creditBandHeight,
         validateSpec, layoutFromSpec, specToSvg } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const pageOf = (shape, top = 0, bottom = 0) => ({ W:PAGES[shape].W, H:PAGES[shape].H, margin:40, top, bottom });
const near = (a,b,t=0.03) => Math.hypot(a[0]-b[0], a[1]-b[1]) <= t;
const hasAll = (poly, exp, t=0.04) => exp.every(e => poly.some(p => near(p,e,t)));
// 見開き横で左右2分割。中央の頂点を動かして三角形の空きを作る（利用者の実例）
const trianglePanels = () => ([
  { poly:[[0,0],[0.5,0.5],[0.5,1],[0,1]], bleed:false },
  { poly:[[0.5,0.5],[1,0],[1,1],[0.5,1]], bleed:false },
]);
// L字の空き（5つの矩形で周りを埋める）
const lPanels = () => ([
  { poly:[[0,0],[1,0],[1,0.2],[0,0.2]], bleed:false },
  { poly:[[0,0.2],[0.2,0.2],[0.2,0.8],[0,0.8]], bleed:false },
  { poly:[[0.5,0.2],[1,0.2],[1,0.5],[0.5,0.5]], bleed:false },
  { poly:[[0.8,0.5],[1,0.5],[1,0.8],[0.8,0.8]], bleed:false },
  { poly:[[0,0.8],[1,0.8],[1,1],[0,1]], bleed:false },
]);

/* =========================================================================
   1. emptyRegionPolygon（Node。DOM 不要）
   ========================================================================= */
console.log('\n--- 1. emptyRegionPolygon（Node） ---');
{
  // 1) 利用者の実例：見開き横の三角形。3頂点が既存のコマの頂点に一致する
  const r1 = emptyRegionPolygon(trianglePanels(), pageOf('wide'), { gutter:18 });
  check(!!r1 && r1.length === 3 && hasAll(r1, [[0,0],[1,0],[0.5,0.5]]),
        '見開き横の三角形：3頂点が既存の頂点と一致', JSON.stringify(r1));

  // 2) 空きが無い（全部埋まっている）
  const r2 = emptyRegionPolygon([{ poly:[[0,0],[1,0],[1,1],[0,1]], bleed:false }], pageOf('v'), { gutter:0 });
  check(r2 === null, '全部埋まっていれば null', JSON.stringify(r2));

  // 3) ミゾだけが空いている → 空きと判定しない
  const gapOnly = [
    { poly:[[0,0],[0.499,0],[0.499,1],[0,1]], bleed:false },
    { poly:[[0.501,0],[1,0],[1,1],[0.501,1]], bleed:false },
  ];
  check(emptyRegionPolygon(gapOnly, pageOf('v'), { gutter:18 }) === null,
        'ミゾだけの隙間は空きにしない', 'gutter-only');

  // 4) 細長い空き（minArea 未満で null）
  const thin = [
    { poly:[[0,0],[1,0],[1,0.004],[0,0.004]], bleed:false },
    { poly:[[0,0.006],[1,0.006],[1,1],[0,1]], bleed:false },
  ];
  check(emptyRegionPolygon(thin, pageOf('v'), { gutter:0, minArea:0.02 }) === null,
        'minArea 未満の細長い空きは null', 'thin');

  // 5) L字の空き（頂点6個）
  const r5 = emptyRegionPolygon(lPanels(), pageOf('v'), { gutter:0 });
  check(!!r5 && r5.length === 6 && hasAll(r5, [[0.2,0.2],[0.5,0.2],[0.5,0.5],[0.8,0.5],[0.8,0.8],[0.2,0.8]]),
        'L字の空きは6頂点', JSON.stringify(r5));

  // 6) コマ0個：紙面いっぱいが空き
  const r6 = emptyRegionPolygon([], pageOf('v'), { gutter:18 });
  check(!!r6 && r6.length >= 4 && polyArea(r6) > 0.9, 'コマ0個なら紙面いっぱいを返す', JSON.stringify(r6));

  // 7) shape:'rect' は長方形
  const r7 = emptyRegionPolygon(lPanels(), pageOf('v'), { gutter:0, shape:'rect' });
  const rectLike = r7 && r7.length === 4;
  check(rectLike, 'shape:rect は長方形を返す', JSON.stringify(r7));

  // 8) 複数の空きは大きいほうを選ぶ
  const two = [
    { poly:[[0,0],[0.8,0],[0.8,0.5],[0,0.5]], bleed:false },
    { poly:[[0,0.5],[0.3,0.5],[0.3,1],[0,1]], bleed:false },
  ];
  const r8 = emptyRegionPolygon(two, pageOf('v'), { gutter:0 });
  check(!!r8 && polyArea(r8) > 0.15, '複数の空きから大きいほうを選ぶ', JSON.stringify(r8));

  // 9) page.top / page.bottom が 0 でないとき、toPage で紙面の正しい位置に来る
  const H = PAGES.wide.H;
  const pageTB = pageOf('wide', titleBandHeight(H), creditBandHeight(H));
  const r9 = emptyRegionPolygon(trianglePanels(), pageTB, { gutter:18 });
  const pg9 = r9.map(q => toPage([q], false, pageTB)[0]);
  const innerTop = 40 + pageTB.top, innerBot = H - 40 - pageTB.bottom;
  const ys = pg9.map(p => p[1]);
  check(!!r9 && r9.length === 3 && Math.min(...ys) >= innerTop - 1 && Math.max(...ys) <= innerBot + 1,
        'top/bottom 併用でも帯の内側に収まる', JSON.stringify(pg9.map(p=>p.map(v=>Math.round(v)))));

  // 10) bleed のコマは紙面全面を占める（空き無し）
  check(emptyRegionPolygon([{ poly:[[0,0],[1,0],[1,1],[0,1]], bleed:true }], pageOf('v'), { gutter:0 }) === null,
        'bleed のコマは紙面全面として扱う');

  // 11) 吸着が壊れる配置 → 吸着前へ戻る（snapCells を大きくし、中央へ寄せる吸着先を注入）
  const r11 = emptyRegionPolygon([], pageOf('v'), { gutter:0, minArea:0, snapCells:1000, snapTargets:[[0.5,0.5]] });
  check(!!r11 && r11.length >= 4 && polyArea(r11) > 0.9 && !r11.some(p => near(p, [0.5,0.5], 0.05)),
        '吸着で壊れるときは吸着前へ戻す', JSON.stringify(r11));

  // 12) 自己交差・重なり・辺共有・点接触の判定（面積を持つ重なりだけを拾う）
  const sq = (x0,y0,x1,y1) => [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  check(polySelfIntersects([[0,0],[1,1],[1,0],[0,1]]) === true, '自己交差（ブーメラン）を検出');
  check(polySelfIntersects([[0,0],[1,0],[1,1],[0,1]]) === false, '単純な四角は自己交差なし');
  check(polysOverlapInterior(sq(0,0,1,1), sq(0,0,1,1)) === true, '同一形状の重なりを検出');
  check(polysOverlapInterior(sq(0,0,0.7,1), sq(0.3,0,1,1)) === true, '上下端が揃った部分重複（共線）を検出');
  check(polysOverlapInterior(sq(0,0,1,0.7), sq(0,0.3,1,1)) === true, '左右端が揃った部分重複（共線）を検出');
  check(polysOverlapInterior(sq(0.2,0.2,0.8,0.8), sq(0,0,1,1)) === true, '包含（内側にすっぽり）を検出');
  check(polysOverlapInterior(sq(0,0,1,1), sq(1,0,2,1)) === false, '辺を共有するだけは重なりにしない');
  check(polysOverlapInterior(sq(0,0,1,1), sq(1,1,2,2)) === false, '点で接するだけは重なりにしない');
  check(polysOverlapInterior(sq(0,0,1,1), sq(2,2,3,3)) === false, '離れたコマは重ならない');

  // 13) 幾何の仕様解釈（validateSpec / layoutFromSpec / SVG）が揃っている
  const vspec = { page:{ shape:'v' }, pages:[{ template:'v4', panels:[{ poly:[[0,0],[1,0],[1,0.5],[0,0.5]] }] }] };
  check(validateSpec(vspec).length === 0, 'validateSpec: poly 付きならコマ数がテンプレと違っても通る', JSON.stringify(validateSpec(vspec)));
  const L = layoutFromSpec(vspec, 0);
  check(L.panels.length === 1 && polyArea(L.panels[0].poly) > 0, 'layoutFromSpec: poly の形を使う', JSON.stringify(L.panels));
  check(/polygon/.test(specToSvg(vspec, 0)), 'specToSvg: poly から枠を作る');
  check(validateSpec({ page:{ shape:'v' }, pages:[{ template:'v4', panels:[{ poly:[[0,0],[1,0]] }] }] })
          .some(p => p.code === 'BAD_POLY'), 'validateSpec: 頂点2個の poly は BAD_POLY');
}

/* =========================================================================
   2. 画面つき：追加・削除・頂点編集・仕様往復
   ========================================================================= */
const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ locale:'ja-JP', viewportSize: { width: 1440, height: 900 } });
const errs = [];
collectPageErrors(page, errs);
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

// 全ページの実体と層の対応（脱落・孤児・重複・所属違い）
const audit = () => page.evaluate(() => {
  const dropped=[], orphans=[], dup=[], wrong=[];
  state.pages.forEach((pg,pi)=>{
    const objects=(pg.objects||[]), byId=new Map(objects.map(o=>[o.id,o])), counts=new Map();
    (pg.panels||[]).forEach((p,k)=>((p.layers)||[]).forEach(L=>{
      if(L.kind!=='object') return;
      const o=byId.get(L.objectId);
      if(!o){ orphans.push({page:pi,panel:k,layer:L.id}); return; }
      if(o.clip!==k) wrong.push({page:pi,panel:k,objectId:o.id,clip:o.clip});
      counts.set(o.id,(counts.get(o.id)||0)+1);
    }));
    objects.forEach(o=>{ const n=counts.get(o.id)||0;
      if(o.clip>=0 && n!==1) dropped.push({page:pi,id:o.id,n});
      if(o.clip<0 && n!==0) dropped.push({page:pi,id:o.id,n,loose:true}); });
    for(const [id,n] of counts) if(n>1) dup.push({page:pi,id,n});
  });
  return { dropped, orphans, dup, wrong };
});
const clean = a => a.dropped.length===0 && a.orphans.length===0 && a.dup.length===0 && a.wrong.length===0;
const snapshot = () => page.evaluate(async () => (await KomaAPI.call('project',{action:'save'})).data);

// 見開き横の左右2分割に頂点調整を入れ、三角形の空きを作る
const makeTriangle = () => page.evaluate(async () => {
  await KomaAPI.call('project',{action:'clear'});
  const okShape = await KomaAPI.call('setPage',{ shape:'wide', rtl:true });
  if (okShape.ok === false) return { fail: okShape.error };
  // 2コマのテンプレ（square? wide では square が使えるものを探す）
  const tl = (await KomaAPI.call('templates')).templates;
  const t = tl.find(x=>x.panels===2) || tl[0];
  await KomaAPI.call('applyTemplate',{ templateId:t.id, keepContent:false });
  const st = await KomaAPI.call('state',{detail:true});
  if (st.panels.length !== 2) return { fail:'2コマのテンプレが無い: '+t.id };
  // 左右2分割の頂点を動かして、上の中央に三角形の空きを作る
  const left  = [[0,0],[0.5,0.5],[0.5,1],[0,1]];
  const right = [[0.5,0.5],[1,0],[1,1],[0.5,1]];
  await KomaAPI.call('reshapePanel',{ panelId:st.panels[0].id, points:left,  link:false });
  await KomaAPI.call('reshapePanel',{ panelId:st.panels[1].id, points:right, link:false });
  return { template:t.id, panels:2 };
});

console.log('\n--- 2. 追加：空きにコマが増え、読み順で振り直される ---');
let triangleTemplate = null;
{
  const std = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'tb',keepContent:false});
    const spec = (await KomaAPI.call('state',{format:'spec'})).spec;
    return spec.pages[0].panels.some(p=>p.poly!==undefined);
  });
  check(std === false, 'テンプレートのままなら仕様に poly を書かない', String(std));
  const prep = await makeTriangle();
  triangleTemplate = prep && prep.template;
  check(!prep.fail, '三角形の空きを作る', prep.fail || '');
  const before = (await page.evaluate(async()=>(await KomaAPI.call('state')).panels.length));
  const add = await page.evaluate(async () =>
    KomaAPI.call('reshapePanel',{ action:'add', minArea:0.02 }));
  check(add.ok !== false && add.panels === before + 1, '空きにコマが1つ増える', JSON.stringify(add).slice(0,160));
  const added = await page.evaluate(async (id) => {
    const s = await KomaAPI.call('state',{detail:true});
    const p = s.panels.find(x=>x.id===id);
    return { no:p && p.no, poly:p && p.poly, count:s.panels.length };
  }, add.added);
  check(added.poly && added.poly.length===3, '増えたコマは三角形（3頂点）', JSON.stringify(added.poly));
  const perm = () => page.evaluate(async () => {
    const st = await KomaAPI.call('state',{detail:true});
    // 読み順の置換が恒等なら、配列が読み順に並んでいる
    return readingPermutation(state.panels, pageBox(), state.rtl!==false);
  });
  check((await perm()).every((v,i)=>v===i), 'rtl:true で配列が読み順に並ぶ', JSON.stringify(await perm()));
  await page.evaluate(async () => { await KomaAPI.call('setPage',{ rtl:false }); });
  check((await perm()).every((v,i)=>v===i), 'rtl:false でも読み順に並ぶ', JSON.stringify(await perm()));
  check(clean(await audit()), '追加直後の実体と層の対応が保たれる', JSON.stringify(await audit()));
}

console.log('\n--- 3. 追加→画像/吹き出し→頂点編集→削除→undo→保存読込→仕様往復 ---');
{
  const prep = await makeTriangle();
  // 追加
  const add = await page.evaluate(async () => KomaAPI.call('reshapePanel',{ action:'add' }));
  const newId = add.added;
  // 画像と吹き出しを入れる
  await page.evaluate(async (id) => {
    const red = (()=>{ const cv=document.createElement('canvas'); cv.width=cv.height=16; const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16); return cv.toDataURL('image/png'); })();
    await KomaAPI.call('setPanel',{ panelId:id, imageDataUrl:red, prompt:'p' });
    await KomaAPI.call('balloon',{ action:'add', panelId:id, type:'bubble', text:'新しいコマ' });
    await KomaAPI.call('balloon',{ action:'add', panelId:id, type:'text', text:'ナレーション' });
  }, newId);
  check(clean(await audit()), '追加コマに画像・吹き出しを入れた直後の対応', JSON.stringify(await audit()));
  // 点数を変えずに頂点編集
  const edit = await page.evaluate(async (id) => {
    const st = await KomaAPI.call('state',{detail:true});
    const p = st.panels.find(x=>x.id===id);
    const poly = p.poly.map(q=>q.slice()); poly[1]=[+ (poly[1][0]+0.02).toFixed(4), + (poly[1][1]+0.01).toFixed(4)];
    const r = await KomaAPI.call('reshapePanel',{ panelId:id, points:poly, link:false });
    return { ok:r.ok!==false, poly };
  }, newId);
  check(edit.ok, '頂点編集（コマ数は変えない）が通る');
  check(clean(await audit()), '頂点編集直後の対応', JSON.stringify(await audit()));
  // 仕様往復
  const spec = await page.evaluate(async () => (await KomaAPI.call('state',{format:'spec',withImages:true})).spec);
  const rt = await page.evaluate(async (s) => {
    const before = (await KomaAPI.call('state',{detail:true})).panels.map(p=>p.poly.map(q=>q.map(v=>+v)));
    await KomaAPI.call('applySpec', s);
    const after = (await KomaAPI.call('state',{detail:true})).panels.map(p=>p.poly.map(q=>q.map(v=>+v)));
    return { same: JSON.stringify(before)===JSON.stringify(after), n: after.length,
             hasImage: (await KomaAPI.call('state',{detail:true})).panels.some(p=>p.hasImage) };
  }, spec);
  check(rt.same && rt.n === spec.pages[0].panels.length, '仕様の往復でコマの形と数が一致', JSON.stringify(rt));
  check(clean(await audit()), '仕様往復直後の対応', JSON.stringify(await audit()));
  // applySpec はコマを作り直すので id が変わる。3頂点のコマ（追加した三角形）を探し直す
  const workId = await page.evaluate(async () => {
    const st = await KomaAPI.call('state',{detail:true});
    const p = st.panels.find(x => x.poly.length === 3);
    return p ? p.id : null;
  });
  check(!!workId, '仕様往復後も追加コマ（三角形）を見つけられる', String(workId));
  // 保存 → 読み込み
  const saved = await snapshot();
  await page.evaluate(async (d) => KomaAPI.call('project',{action:'load', data:d}), saved);
  const kept = await page.evaluate(async (id) => {
    const s = await KomaAPI.call('state',{detail:true});
    const p = s.panels.find(x=>x.id===id);
    return { hasImage: !!(p && p.hasImage), texts: s.balloons.map(b=>b.text) };
  }, workId);
  check(kept.hasImage && kept.texts.includes('新しいコマ') && kept.texts.includes('ナレーション'),
        '保存→読み込みで追加コマの絵と吹き出しが残る', JSON.stringify(kept));
  check(clean(await audit()), '保存→読み込み直後の対応', JSON.stringify(await audit()));
  // undo（頂点編集を戻す）
  const beforeUndo = await page.evaluate(async ()=> (await KomaAPI.call('state',{detail:true})).panels.map(p=>p.poly.map(q=>q.map(v=>+v))));
  await page.evaluate(async (id) => {
    const st = await KomaAPI.call('state',{detail:true});
    const p = st.panels.find(x=>x.id===id); const poly=p.poly.map(q=>q.slice()); poly[2]=[+(poly[2][0]+0.05).toFixed(4), poly[2][1]];
    await KomaAPI.call('reshapePanel',{ panelId:id, points:poly, link:false });
  }, workId);
  await page.evaluate(async ()=> KomaAPI.call('undo'));
  const afterUndo = await page.evaluate(async ()=> (await KomaAPI.call('state',{detail:true})).panels.map(p=>p.poly.map(q=>q.map(v=>+v))));
  check(JSON.stringify(beforeUndo)===JSON.stringify(afterUndo), 'undo で頂点編集が戻る', 'undo');
  check(clean(await audit()), 'undo 直後の対応', JSON.stringify(await audit()));
  // 削除：吹き出しはページ直置きへ
  const del = await page.evaluate(async (id) => {
    const r = await KomaAPI.call('reshapePanel',{ action:'delete', panelId:id });
    const s = await KomaAPI.call('state',{detail:true});
    return { ok:r.ok!==false, moved:(r.movedToPage||[]).length, panels:s.panels.length,
             movedClip:(s.balloons.filter(b=>r.movedToPage&&r.movedToPage.includes(b.id))||[]).map(b=>({clip:b.clip,panelId:b.panelId})) };
  }, workId);
  check(del.ok && del.panels === spec.pages[0].panels.length - 1, 'コマを消せる', JSON.stringify(del));
  check(del.moved >= 1 && del.movedClip.every(b=>b.panelId===null), '削除コマの吹き出しはページ直置きへ移る', JSON.stringify(del.movedClip));
  check(clean(await audit()), '削除直後の対応', JSON.stringify(await audit()));
}

console.log('\n--- 3b. 明示幾何：形と内容の組を保って読み順へ（rtl 両方向） ---');
{
  for (const rtl of [true, false]) {
    const res = await page.evaluate(async (rtl) => {
      await KomaAPI.call('project',{action:'clear'});
      await KomaAPI.call('setPage',{ shape:'v', rtl });
      const spec = { page:{ shape:'v', rtl }, pages:[{ template:'one', panels:[
        { poly:[[0,0],[0.45,0],[0.45,1],[0,1]], prompt:'LEFT', bg:'focus',
          balloons:[{ type:'text', text:'L', clip:'panel' }] },
        { poly:[[0.55,0],[1,0],[1,1],[0.55,1]], prompt:'RIGHT', bg:'black',
          balloons:[{ type:'text', text:'R', clip:'panel' }] },
      ]}] };
      const r = await KomaAPI.call('applySpec', spec);
      const st = await KomaAPI.call('state',{detail:true});
      const byPrompt = pr => st.panels.find(x=>x.prompt===pr);
      const L = byPrompt('LEFT'), R = byPrompt('RIGHT');
      const balloonPanel = t => { const b = st.balloons.find(x=>x.text===t); return b ? b.panelId : null; };
      return { ok:r.ok!==false,
        Lx: L && Math.min(...L.poly.map(q=>q[0])),
        Rx: R && Math.min(...R.poly.map(q=>q[0])),
        Ltone: !!(L && L.layers.some(l=>l.kind==='tone'&&l.tone==='focus')),
        Rtone: !!(R && R.layers.some(l=>l.kind==='tone'&&l.tone==='black')),
        Lballoon: !!L && balloonPanel('L')===L.id,
        Rballoon: !!R && balloonPanel('R')===R.id };
    }, rtl);
    check(res.ok && res.Lx===0 && Math.abs(res.Rx-0.55)<1e-6,
          `rtl=${rtl}: 左の形には左の prompt が付く（形と内容の組を保持）`, JSON.stringify(res));
    check(res.Ltone && res.Rtone, `rtl=${rtl}: 層も形と一緒に動く`, JSON.stringify(res));
    check(res.Lballoon && res.Rballoon, `rtl=${rtl}: 吹き出しの panelId も形と一致`, JSON.stringify(res));
  }
}

console.log('\n--- 4. 拒否は作品全体不変（空きなし・重なり・最後の1コマ） ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
  });
  const r = await page.evaluate(async () => {
    const out = {};
    const snap = async () => JSON.stringify({ p: await KomaAPI.call('state'), save:(await KomaAPI.call('project',{action:'save'})).data });
    // 空きなし
    let before = await snap();
    out.noRoom = await KomaAPI.call('reshapePanel',{ action:'add' });
    out.noRoomSame = (await snap()) === before;
    // 既存のコマの内側に重なる形（full の内側へ少し小さく入れる）
    before = await snap();
    out.overlap = await KomaAPI.call('reshapePanel',{ action:'add', points:[[0.1,0.1],[0.9,0.1],[0.9,0.9],[0.1,0.9]] });
    out.overlapSame = (await snap()) === before;
    // 最後の1コマは削除不可
    const pid = (await KomaAPI.call('state')).panels[0].id;
    before = await snap();
    out.last = await KomaAPI.call('reshapePanel',{ action:'delete', panelId:pid });
    out.lastSame = (await snap()) === before;
    return out;
  });
  check(r.noRoom.ok===false && r.noRoom.error.code==='NO_EMPTY_REGION' && r.noRoomSame,
        '空きが無ければ NO_EMPTY_REGION で拒否し、作品は不変', JSON.stringify(r.noRoom).slice(0,140));
  check(r.overlap.ok===false && r.overlap.error.code==='PANEL_OVERLAP' && r.overlapSame,
        '重なる形は PANEL_OVERLAP で拒否し、作品は不変', JSON.stringify(r.overlap).slice(0,140));
  check(r.last.ok===false && r.last.error.code==='LAST_PANEL' && r.lastSame,
        '最後の1コマは LAST_PANEL で拒否し、作品は不変', JSON.stringify(r.last).slice(0,140));

  // 同一形状・部分重複・非数値 points も拒否し、正常な明示 points は通る（対照）
  const r2 = await page.evaluate(async () => {
    const snap = async () => JSON.stringify({ p: await KomaAPI.call('state'), save:(await KomaAPI.call('project',{action:'save'})).data });
    const reseed = async () => {
      await KomaAPI.call('project',{action:'clear'});
      await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
      const s = await KomaAPI.call('state',{detail:true});
      const p = s.panels[0]; const poly = p.poly.map(q=>q.slice());
      poly[1]=[0.5,0]; poly[2]=[0.5,0.5];   // 左上の1/4だけ残し、右と下を空ける
      await KomaAPI.call('reshapePanel',{ panelId:p.id, points:poly, link:false });
    };
    const out = {};
    // 同一形状（既存コマと同じ）
    await reseed(); let before = await snap();
    out.identical = await KomaAPI.call('reshapePanel',{ action:'add', points:[[0,0],[1,0],[1,1],[0,1]] });
    out.identicalSame = (await snap()) === before;
    // 上下端が揃った部分重複
    await reseed(); before = await snap();
    out.partial = await KomaAPI.call('reshapePanel',{ action:'add', points:[[0.25,0],[0.75,0],[0.75,0.5],[0.25,0.5]] });
    out.partialSame = (await snap()) === before;
    // 非数値の points
    before = await snap();
    out.bad = await KomaAPI.call('reshapePanel',{ action:'add', points:[['bad',0],['bad',0.3],['bad',0.6]] });
    out.badSame = (await snap()) === before;
    // 一部だけ不正
    out.mixed = await KomaAPI.call('reshapePanel',{ action:'add', points:[[0,0],[1,0],['x','y']] });
    out.mixedSame = (await snap()) === before;
    // 正常な明示 points（空きに、既存と辺を共有する形）
    before = await snap();
    out.good = await KomaAPI.call('reshapePanel',{ action:'add', points:[[0.5,0],[1,0],[1,1],[0.5,1]] });
    out.goodChanged = (await snap()) !== before;
    return out;
  });
  check(r2.identical.ok===false && r2.identical.error.code==='PANEL_OVERLAP' && r2.identicalSame,
        '同一形状の追加は PANEL_OVERLAP で拒否し、作品は不変', JSON.stringify(r2.identical).slice(0,120));
  check(r2.partial.ok===false && r2.partial.error.code==='PANEL_OVERLAP' && r2.partialSame,
        '部分重複の追加は PANEL_OVERLAP で拒否し、作品は不変', JSON.stringify(r2.partial).slice(0,120));
  check(r2.bad.ok===false && r2.bad.error.code==='BAD_POINTS' && r2.badSame,
        '非数値の points は BAD_POINTS で拒否し、作品は不変', JSON.stringify(r2.bad).slice(0,120));
  check(r2.mixed.ok===false && r2.mixed.error.code==='BAD_POINTS' && r2.mixedSame,
        '一部が不正な points も拒否し、作品は不変', JSON.stringify(r2.mixed).slice(0,120));
  check(r2.good.ok!==false && r2.goodChanged, '正常な明示 points は通り、作品が変わる（対照）', JSON.stringify(r2.good).slice(0,120));
}

console.log('\n--- 5. GUI：ボタンの有効/無効と理由 ---');
{
  await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    syncInspector();
  });
  await page.waitForTimeout(400);
  const noRoom = await page.evaluate(() => ({ disabled: document.getElementById('panel-add').disabled,
    msg: document.getElementById('panel-msg').textContent }));
  check(noRoom.disabled === true && /空きが見つかりません/.test(noRoom.msg),
        '空きが無いときはボタンが無効で理由が出る', JSON.stringify(noRoom));
  // 空きを作ると有効になる
  await page.evaluate(async () => {
    const st = await KomaAPI.call('state',{detail:true});
    const p = st.panels[0]; const poly = p.poly.map(q=>q.slice());
    poly[1]=[0.6,0.05]; poly[2]=[0.6,0.5];
    await KomaAPI.call('reshapePanel',{ panelId:p.id, points:poly, link:false });
    syncInspector();
  });
  await page.waitForTimeout(400);
  const room = await page.evaluate(() => ({ disabled: document.getElementById('panel-add').disabled }));
  check(room.disabled === false, '空きを作るとボタンが有効になる', JSON.stringify(room));
  // GUI の削除ボタン：吹き出しの行き先が画面に出る
  await page.evaluate(async () => {
    const add = await KomaAPI.call('reshapePanel',{ action:'add' });
    await KomaAPI.call('balloon',{ action:'add', panelId:add.added, type:'bubble', text:'移される' });
    const idx = state.panels.findIndex(p=>p.id===add.added);
    state.sel = { kind:'panel', i:idx }; syncInspector();
    document.getElementById('panel-del').click();
  });
  await page.waitForTimeout(200);
  const delMsg = await page.evaluate(() => document.getElementById('panel-msg').textContent);
  check(/ページ直置き/.test(delMsg), '削除時に吹き出しの行き先が画面に出る', delMsg);
}

console.log('\n--- 6. 書き出し（Chromium）で形と文字が保たれる ---');
{
  const prep = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    const st = await KomaAPI.call('state',{detail:true});
    const p = st.panels[0]; const poly = p.poly.map(q=>q.slice());
    poly[1]=[0.6,0.05]; poly[2]=[0.6,0.5];
    await KomaAPI.call('reshapePanel',{ panelId:p.id, points:poly, link:false });
    const add = await KomaAPI.call('reshapePanel',{ action:'add' });
    // 追加コマに文字（吹き出し）を入れる
    await KomaAPI.call('balloon',{ action:'add', panelId:add.added, type:'text', text:'追加コマ' });
    return { before:null, added:add.added };
  });
  const png = async (name) => {
    const d = await page.evaluate(async () => (await KomaAPI.call('export',{what:'png',inline:true})).dataUrl);
    fs.writeFileSync(path.join(evDir, name), Buffer.from(d.split(',')[1],'base64'));
  };
  const evDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-e2-'));
  await png('after.png');
  const present = await page.evaluate(async () => {
    const st = await KomaAPI.call('state',{detail:true});
    return { panels: st.panels.length, hasText: st.balloons.some(b=>b.text==='追加コマ') };
  });
  check(present.panels===2 && present.hasText, '追加後に2コマと文字がstateに残る', JSON.stringify(present));
  let havePillow = true; try { execFileSync('python3',['-c','import PIL'],{stdio:'ignore'}); } catch(_){ havePillow=false; }
  if (!havePillow) console.log('… python3/Pillow が無いので画素比較は飛ばします');
  else {
    // 追加前のPNGと比べて、書き出しが変わっている（新しいコマが描かれている）
    const r = await page.evaluate(async (id) => {
      await KomaAPI.call('reshapePanel',{ action:'delete', panelId:id });
      return true;
    }, prep.added);
    await png('before.png');
    const py = `from PIL import Image, ImageChops; import sys
a=Image.open(sys.argv[1]).convert('RGB'); b=Image.open(sys.argv[2]).convert('RGB')
print('DIFF' if ImageChops.difference(a,b).getbbox() else 'SAME')`;
    const out = execFileSync('python3',['-c',py, path.join(evDir,'after.png'), path.join(evDir,'before.png')],{encoding:'utf8'}).trim();
    check(out==='DIFF', '追加の有無で書き出しPNGが変わる（コマが描かれている）', out);
  }
  fs.rmSync(evDir, { recursive:true, force:true });
}

console.log('\n--- 7. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const d = await page.evaluate(async () => KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
}

await browser.close();
console.log(failures ? `\n${failures} 件 失敗` : '\nALL PASS');
process.exit(failures ? 1 : 0);
