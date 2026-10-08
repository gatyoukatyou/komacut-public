/**
 * コマのレイヤー（段階D）の検証。
 *
 * 見るもの
 *   - src/core.mjs の migratePanelLayers を Node で単体（古い保存データの移行）
 *   - 操作層 setPanel の layers / layerAction（add / update / delete / move）
 *   - 描画順（重ね替え・表示/非表示・不透明度・レイヤーごとのはみ出し）
 *   - 仕様の往復（layers / clipImage 互換 / ページ直置き = §11-6）
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/layers.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { migratePanelLayers } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

/* =========================================================================
   1. migratePanelLayers（Node。DOM に触れない）
   ========================================================================= */
console.log('\n--- 1. 古いデータの移行（Node） ---');
{
  const img = 'data:image/png;base64,AAAA';
  check(migratePanelLayers({}).length === 0, '画像もトーンも無ければ空', JSON.stringify(migratePanelLayers({})));
  check(migratePanelLayers({ bg:'none', bgFront:true }).length === 0, 'bg:"none" は層にしない');

  const a = migratePanelLayers({ img });
  check(a.length === 1 && a[0].kind === 'image' && a[0].src === img && a[0].clip === true,
        '画像1枚は clip:true の image 層になる', JSON.stringify(a));

  const b = migratePanelLayers({ img, bg:'focus', bgOp:40 });
  check(b.map(L=>L.kind).join(',') === 'tone,image', 'トーン（絵の下）→ 画像 の順', JSON.stringify(b.map(L=>L.kind)));
  check(b[0].tone === 'focus' && b[0].opacity === 40, 'トーンの名前と濃さを引き継ぐ', JSON.stringify(b[0]));

  const c = migratePanelLayers({ img, bg:'focus', bgFront:true });
  check(c.map(L=>L.kind).join(',') === 'image,tone', 'bgFront:true は 画像 → トーン（絵の上）', JSON.stringify(c.map(L=>L.kind)));

  const d = migratePanelLayers({ img, clip:false });
  check(d[0].clip === false, 'clip:false は画像層のはみ出しへ', JSON.stringify(d[0]));

  const e = migratePanelLayers({ img, sx:5, sy:-7, scale:150, rot:12, speed:2, offset:300 });
  check(e[0].sx === 5 && e[0].sy === -7 && e[0].scale === 150 && e[0].rot === 12 && e[0].speed === 2 && e[0].offset === 300,
        '位置・拡大・回転・速度・ずらしを引き継ぐ', JSON.stringify(e[0]));

  const objs = [
    { id:'o1', panel:0, clip:0 },     // このコマに収める
    { id:'o2', panel:0, clip:-1 },    // ページ直置き
    { id:'o3', panel:1, clip:1 }      // 別のコマ
  ];
  const f = migratePanelLayers({ img }, objs, 0);
  check(f.map(L=>L.kind).join(',') === 'image,object' && f[1].objectId === 'o1',
        'そのコマに収める吹き出しだけを object 層として最前面に積む', JSON.stringify(f));
  const g = migratePanelLayers({ img }, objs);   // panelIndex 省略
  check(g.every(L=>L.kind !== 'object'), 'objects を渡さないときは object 層を作らない（後方互換）', JSON.stringify(g.map(L=>L.kind)));
  const ids = f.map(L=>L.id);
  check(ids.every(Boolean) && new Set(ids).size === ids.length, '層の id が付き、重複しない', JSON.stringify(ids));
}

/* =========================================================================
   2. 画面つきの検証
   ========================================================================= */
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewportSize: { width: 1440, height: 900 } });
const errs = [];
collectPageErrors(page, errs);
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

// テスト用の単色PNGを作る（アプリの機能ではなく、入力データ）
const solid = (hex) => page.evaluate((c) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 16;
  const x = cv.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 16, 16);
  return cv.toDataURL('image/png');
}, hex);

// 書き出したPNGを読み直して画素を1点見る
const pixel = (px, py) => page.evaluate(async ({ px, py }) => {
  const url = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
  const im = new Image();
  await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = url; });
  const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
  const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
  const d = cx.getImageData(px, py, 1, 1).data;
  return [d[0], d[1], d[2]];
}, { px, py });

const resetPanel = (idx) => page.evaluate(async (k) => {
  state.objects = [];
  state.panels.forEach(p => { p.layers = []; });
  const st = await KomaAPI.call('state', { detail: true });
  state.sel = { kind: 'panel', i: k };
  return st.panels[k].id;
}, idx);

const layersOf = async (idx) => page.evaluate(async (k) =>
  (await KomaAPI.call('state', { detail: true })).panels[k].layers, idx);

// コマの中心（ページ座標）
const centerOf = (idx) => page.evaluate((k) => {
  const pts = window.Studio.panelShape(k);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return [Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.round((Math.min(...ys) + Math.max(...ys)) / 2)];
}, idx);

/* 実体と層の対応の不変条件を、全ページについて調べる。
   some() の存在確認ではなく、「clip>=0 はちょうど1つ」「clip<0 は0個」
   「層の所属先が合っている」「重複が無い」まで見る。 */
const audit = () => page.evaluate(() => {
  const dropped = [], orphans = [], dup = [], wrong = [];
  state.pages.forEach((pg, pi) => {
    const objects = (pg.objects || []);
    const byId = new Map(objects.map(o => [o.id, o]));
    const counts = new Map();
    (pg.panels || []).forEach((p, k) => {
      ((p.layers) || []).forEach(L => {
        if (L.kind !== 'object') return;
        const o = byId.get(L.objectId);
        if (!o) { orphans.push({ page: pi, panel: k, layer: L.id, objectId: L.objectId }); return; }
        if (o.clip !== k) wrong.push({ page: pi, panel: k, objectId: o.id, clip: o.clip });
        counts.set(o.id, (counts.get(o.id) || 0) + 1);
      });
    });
    objects.forEach(o => {
      const n = counts.get(o.id) || 0;
      if (o.clip >= 0 && n !== 1) dropped.push({ page: pi, objectId: o.id, layers: n });
      if (o.clip < 0 && n !== 0) dropped.push({ page: pi, objectId: o.id, layers: n, loose: true });
    });
    for (const [id, n] of counts) if (n > 1) dup.push({ page: pi, objectId: id, layers: n });
  });
  return { dropped, orphans, dup, wrong };
});
const auditClean = (a) => a.dropped.length === 0 && a.orphans.length === 0 && a.dup.length === 0 && a.wrong.length === 0;

// 保存用スナップショット（作品の全内容）。「作品不変」の比較に使う
const workSnapshot = () => page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);

const red = await solid('#ff0000');
const blue = await solid('#0000ff');

console.log('\n--- 2. 操作層：層の追加・並べ替え・削除 ---');
{
  const p0 = await resetPanel(0);
  await page.evaluate(async ({ p0, red }) => { await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: red }); }, { p0, red });
  let L = await layersOf(0);
  check(L.length === 1 && L[0].kind === 'image' && L[0].clip === true, '画像を入れると image 層が1つ', JSON.stringify(L));

  await page.evaluate(async ({ p0, blue }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'add', layer: { kind: 'image', src: blue } }); }, { p0, blue });
  L = await layersOf(0);
  check(L.length === 2 && L[1].kind === 'image', '追加は差し替えではなく層が1枚増える', JSON.stringify(L));

  // 重ね順：上が青、下が赤。中央の画素は青
  const c0 = await centerOf(0);
  let px = await pixel(c0[0], c0[1]);
  check(px[2] > 200 && px[0] < 60, '上の層（青）が見える', JSON.stringify(px));

  // 青を一番下へ動かす → 中央は赤
  const topId = (await layersOf(0))[1].id;
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'move', layerId: id, to: 0 }); }, { p0, id: topId });
  px = await pixel(c0[0], c0[1]);
  check(px[0] > 200 && px[2] < 60, '並べ替えると描画順が本当に変わる（中央が赤）', JSON.stringify(px));

  // 表示/非表示
  const redId = (await layersOf(0))[1].id;   // いま上は赤
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'update', layerId: id, layer: { visible: false } }); }, { p0, id: redId });
  px = await pixel(c0[0], c0[1]);
  check(px[2] > 200, '非表示にすると下の層（青）が出る', JSON.stringify(px));
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'update', layerId: id, layer: { visible: true } }); }, { p0, id: redId });

  // 削除
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'delete', layerId: id }); }, { p0, id: redId });
  L = await layersOf(0);
  check(L.length === 1, '層を消せる', JSON.stringify(L));
}

console.log('\n--- 3. トーンを層として上下に置く ---');
{
  const p0 = await resetPanel(0);
  await page.evaluate(async ({ p0, red }) => {
    await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: red });
    await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'add', layer: { kind: 'tone', tone: 'black' } });
  }, { p0, red });
  const st = await page.evaluate(async () => (await KomaAPI.call('state', { detail: true })).panels[0]);
  check(st.bg === 'black' && st.bgFront === true, '画像の上のトーンは bgFront:true と同じ意味になる', JSON.stringify({ bg: st.bg, bgFront: st.bgFront }));
  const c3 = await centerOf(0);
  const px = await pixel(c3[0], c3[1]);
  check(px[0] < 60 && px[1] < 60 && px[2] < 60, '上に置いたトーンが絵を覆う（黒）', JSON.stringify(px));

  // 下へ動かす → 赤い絵が見える
  const toneId = (await layersOf(0)).find(L => L.kind === 'tone').id;
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'move', layerId: id, to: 0 }); }, { p0, id: toneId });
  const px2 = await pixel(c3[0], c3[1]);
  check(px2[0] > 200, '下へ動かすと絵が出る', JSON.stringify(px2));
}

console.log('\n--- 4. レイヤーごとのはみ出し ---');
{
  const p0 = await resetPanel(0);
  // 赤＝コマの中（clip:true, 拡大してはみ出す素地あり）。青＝枠から飛び出す（clip:false, 右へずらす）
  const geo = await page.evaluate(async ({ p0, red, blue }) => {
    await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: red });
    await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'update', layerId: state.panels[0].layers[0].id, layer: { scale: 300, clip: true } });
    await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'add', layer: { kind: 'image', src: blue, clip: false, sx: 700, scale: 100 } });
    const b = window.Studio.panelShape(0).reduce((a, p) => ({ minx: Math.min(a.minx, p[0]), maxx: Math.max(a.maxx, p[0]), miny: Math.min(a.miny, p[1]), maxy: Math.max(a.maxy, p[1]) }), { minx: 1e9, maxx: -1e9, miny: 1e9, maxy: -1e9 });
    return b;
  }, { p0, red, blue });
  const cy = Math.round((geo.miny + geo.maxy) / 2);
  const leftPx  = await pixel(Math.max(2, Math.round(geo.minx) - 6), cy);
  const rightPx = await pixel(Math.min(await page.evaluate(() => PW()) - 3, Math.round(geo.maxx) + 30), cy);
  check(leftPx[0] > 200 && leftPx[1] > 200 && leftPx[2] > 200, 'clip:true の赤はコマの外へ出ない（左外は紙）', JSON.stringify(leftPx));
  check(rightPx[2] > 200 && rightPx[0] < 60, 'clip:false の青はコマの外（右）まで届く', JSON.stringify(rightPx));
}

console.log('\n--- 5. エラーは機械可読 ---');
{
  const p0 = await page.evaluate(async () => (await KomaAPI.call('state', { detail: true })).panels[0].id);
  const badKind = await page.evaluate(async ({ p0 }) => KomaAPI.call('setPanel', { panelId: p0, layerAction: 'add', layer: { kind: 'nope' } }), { p0 });
  check(badKind.ok === false && badKind.error.code === 'BAD_LAYER_KIND', '不明な kind は BAD_LAYER_KIND', JSON.stringify(badKind));
  const notFound = await page.evaluate(async ({ p0 }) => KomaAPI.call('setPanel', { panelId: p0, layerAction: 'delete', layerId: 'zzz' }), { p0 });
  check(notFound.ok === false && notFound.error.code === 'LAYER_NOT_FOUND', '無い層は LAYER_NOT_FOUND', JSON.stringify(notFound));
}

console.log('\n--- 5b. 吹き出し（object）層：上下・clip 連動・保存・undo・一覧 ---');
{
  const p0 = await resetPanel(0);
  const redBg = await solid('#ff0000');
  const objCenter = await page.evaluate(async ({ p0, redBg }) => {
    await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: redBg });
    await KomaAPI.call('balloon', { action:'add', panelId: p0, type: 'flash', text: 'ドン' });
    const o = state.objects[0];
    return [Math.round(o.x + o.w / 2), Math.round(o.y + o.h / 2)];
  }, { p0, redBg });
  // 初期は吹き出しが画像の上（object 層が最前面）
  const pxTop = await pixel(objCenter[0], objCenter[1]);
  const objId = (await layersOf(0)).find(L => L.kind === 'object').id;
  await page.evaluate(async ({ p0, id }) => { await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'move', layerId: id, to: 0 }); }, { p0, id: objId });
  const pxBottom = await pixel(objCenter[0], objCenter[1]);
  check(JSON.stringify(pxTop) !== JSON.stringify(pxBottom),
        '吹き出しを最前面から画像の下へ動かせる（画素が変わる）', JSON.stringify({ pxTop, pxBottom }));
  check(pxBottom[0] > 200 && pxBottom[1] < 60 && pxBottom[2] < 60,
        '画像の下に置くと吹き出しが隠れる（赤い画像が見える）', JSON.stringify(pxBottom));

  // clip を page に変えると層から外れ、panel に戻すと層に載る
  const clipSync = await page.evaluate(async ({ p0 }) => {
    const bid = state.objects[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: bid, clip: 'page' });
    const off = state.panels[0].layers.some(L => L.kind === 'object');
    await KomaAPI.call('balloon', { action:'set', balloonId: bid, clip: 'panel' });
    const on = state.panels[0].layers.some(L => L.kind === 'object');
    return { off, on };
  }, { p0 });
  check(clipSync.off === false && clipSync.on === true, 'clip を page にすると層から外れ、panel に戻すと載る', JSON.stringify(clipSync));

  // 保存 → 読み込みで層構成が保たれる
  const round = await page.evaluate(async () => {
    const before = state.panels[0].layers.map(L => L.kind + ':' + (L.tone || '')).join(',');
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    state.panels.forEach(p => { p.layers = []; });
    await KomaAPI.call('project', { action: 'load', data: saved });
    const after = state.panels[0].layers.map(L => L.kind + ':' + (L.tone || '')).join(',');
    return { before, after };
  });
  check(round.before !== '' && round.before === round.after, '保存→読み込みで層構成が保たれる', JSON.stringify(round));

  // undo
  const und = await page.evaluate(async () => {
    const before = state.panels[0].layers.length;
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: 'dotM' } });
    const mid = state.panels[0].layers.length;
    await KomaAPI.call('undo');
    const back = state.panels[0].layers.length;
    return { before, mid, back };
  });
  check(und.mid === und.before + 1 && und.back === und.before, '層の追加を undo で戻せる', JSON.stringify(und));

  // レイヤー一覧に画像・トーン・吹き出しが出る（選択中のコマのみ）
  const list = await page.evaluate(async () => {
    await KomaAPI.call('setPanel', { panelId: state.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: 'dotM' } });
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    const html = document.getElementById('layers').textContent;
    // 別のコマにも吹き出しを置き、混ざらないことを見る
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[1].id, type: 'bubble', text: 'ほかのコマ' });
    state.sel = { kind: 'panel', i: 0 }; syncInspector(); render();
    const html2 = document.getElementById('layers').textContent;
    return { html, html2 };
  });
  check(/画像/.test(list.html) && /(地色|網・柄|効果線)・/.test(list.html) && /爆発/.test(list.html), '一覧に画像・トーン（分類表示）・吹き出しが全部出る', list.html.slice(0, 90));
  check(!/ほかのコマ/.test(list.html2), '選択中のコマのものだけが出る（別コマは出ない）', list.html2.slice(0, 60));
}

console.log('\n--- 6. 仕様の往復（layers / clipImage / ページ直置き） ---');
{
  const p0 = await page.evaluate(async ({ red, blue }) => {
    state.objects = []; state.panels.forEach(p => { p.layers = []; });
    const id = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    await KomaAPI.call('setPanel', { panelId: id, imageDataUrl: red });
    await KomaAPI.call('setPanel', { panelId: id, layerAction: 'add', layer: { kind: 'image', src: blue, clip: false, scale: 150 } });
    await KomaAPI.call('setPanel', { panelId: id, layerAction: 'add', layer: { kind: 'tone', tone: 'focus' } });
    return id;
  }, { red, blue });
  const before = await layersOf(0);
  const spec = await page.evaluate(async () => (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec);
  await page.evaluate(async (s) => { await KomaAPI.call('applySpec', { pages: s.pages, page: s.page, assets: s.assets }); }, spec);
  const after = await layersOf(0);
  const sig = arr => arr.map(L => `${L.kind}:${L.clip === undefined ? '-' : L.clip}:${L.tone || ''}`).join(',');
  check(sig(before) === sig(after) && before.length === after.length,
        'state format:spec → applySpec で層構成が一致（往復）', `before=${sig(before)} after=${sig(after)}`);

  // 旧仕様の clipImage:false は画像層のはみ出しとして復元される
  const legacy = { page: { shape: 'v' }, pages: [{ template: 'one', panels: [{ clipImage: false, image: red }] }] };
  await page.evaluate(async (s) => { await KomaAPI.call('applySpec', { pages: s.pages, page: s.page }); }, legacy);
  const lgl = await layersOf(0);
  check(lgl.length === 1 && lgl[0].kind === 'image' && lgl[0].clip === false,
        '旧仕様の clipImage:false を画像層のはみ出しとして復元', JSON.stringify(lgl));

  // §11-6：4コマに吹き出し → one にすると、仕様の往復でも消えない
  const loose = await page.evaluate(async () => {
    state.objects = []; state.panels.forEach(p => { p.layers = []; });
    await KomaAPI.call('setPage', { shape: 'v' });
    await KomaAPI.call('applyTemplate', { templateId: 'v4', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[3].id, type: 'bubble', text: '4コマ目' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    const hasLoose = Array.isArray(spec.pages[0].looseBalloons) && spec.pages[0].looseBalloons.length === 1;
    await KomaAPI.call('applySpec', { pages: spec.pages, page: spec.page, assets: spec.assets });
    const after = await KomaAPI.call('state', {});
    return { hasLoose, n: after.balloons.length, t: after.balloons[0] && after.balloons[0].text };
  });
  check(loose.hasLoose && loose.n === 1 && /4コマ目/.test(loose.t || ''),
        'コマに属さない吹き出しが仕様にも残り、往復で消えない（§11-6）', JSON.stringify(loose));
}

console.log('\n--- 7. 入力に無いものは既定へ戻る ---');
{
  const r = await page.evaluate(async () => {
    const spec = { page: { shape: 'v' }, pages: [{ template: 'one', panels: [{ layers: [{ kind: 'tone', tone: 'dotM' }] }] }] };
    await KomaAPI.call('applySpec', { pages: spec.pages, page: spec.page });
    const st = await KomaAPI.call('state', { detail: true });
    return { n: st.panels.length, layers: st.panels[0].layers, bg: st.panels[0].bg };
  });
  check(r.n === 1 && r.layers.length === 1 && r.layers[0].tone === 'dotM', '仕様どおり層が復元される', JSON.stringify(r.layers));
  check(r.bg === 'dotM', 'state の bg も層から導出される', String(r.bg));
}

console.log('\n--- 8. 移行の画素一致（§11-3） ---');
{
  const r = await page.evaluate(async ({ red, white }) => {
    // 一致する作例：トーン（下）＋画像、はみ出し無し
    state.objects = []; state.panels.forEach(p => { p.layers = []; });
    const p0 = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: red });
    await KomaAPI.call('setPanel', { panelId: p0, bg: 'focus' });
    const withLayers = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;

    // 保存を旧形式（layers を消して img/bg を持たせる）に変換して読み込む
    const save = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
    const pn = save.pages[0].panels[0];
    const imgLayer = state.panels[0].layers.find(L => L.kind === 'image');
    pn.img = imgLayer.src; pn.bg = 'focus'; pn.bgFront = false; pn.clip = true;
    pn.sx = 0; pn.sy = 0; pn.scale = 100; pn.rot = 0; delete pn.layers;
    save.pages[0].objects = [];
    await KomaAPI.call('project', { action: 'load', data: JSON.stringify(save) });
    const migrated = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;

    // (b) の修正：clip:false + bgFront:true はトーンが絵の上に来る（旧実装は絵の後ろに隠れた）
    state.panels.forEach(p => { p.layers = []; });
    const p1 = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    await KomaAPI.call('setPanel', { panelId: p1, imageDataUrl: white });
    await KomaAPI.call('setPanel', { panelId: p1, clipImage: false, bg: 'black', bgFront: true });
    const urlB = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const im = new Image(); await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = urlB; });
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
    const pts = window.Studio.panelShape(0);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const mx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2), my = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
    const d = cx.getImageData(mx, my, 1, 1).data;
    return { same: withLayers === migrated, b: [d[0], d[1], d[2]] };
  }, { red, white: await solid('#ffffff') });
  check(r.same, 'はみ出しを含まない作例は、移行前後で書き出しPNGが画素単位で一致', String(r.same));
  check(r.b[0] < 80 && r.b[1] < 80 && r.b[2] < 80,
        'clip:false + bgFront:true はトーンが絵の上に来る（(b) の修正）', JSON.stringify(r.b));
}

console.log('\n--- 9. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const n = await page.evaluate(async () => (await KomaAPI.call('describe')).commands.length);
  check(n === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', String(n));
}

console.log('\n--- 10. 画面に出ていない例外がないこと ---');
check(errs.length === 0, 'JavaScriptの例外は出ていない', errs.join(' / '));

console.log('\n--- 11. 監査の指摘（据え置きオブジェクトの非表示・並べ替え・上限の漏れ）---');
{
  const px = async () => page.evaluate(async () => {
    const d = await KomaAPI.call('export', { what:'png', inline:true });
    const im = new Image(); await new Promise(r=>{ im.onload=r; im.src=d.dataUrl||d.dataURL; });
    const c = document.createElement('canvas'); c.width=im.width; c.height=im.height;
    const x = c.getContext('2d',{willReadFrequently:true}); x.drawImage(im,0,0);
    window.__pick = (X,Y)=>[...x.getImageData(X,Y,1,1).data].slice(0,3);
    return true;
  });
  const pick = (X,Y) => page.evaluate(([X,Y])=>window.__pick(X,Y), [X,Y]);

  // (1) 最前面の吹き出しを visible:false にすると、本当に消える
  const one = await page.evaluate(async (RED) => {
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
    const pid = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId:pid, imageDataUrl:RED });
    const ab = await KomaAPI.call('balloon', { action:'add', panelId:pid, type:'flash', text:'バン' });
    const o = (await KomaAPI.call('state',{detail:true})).balloons.find(x=>x.id===ab.balloonId);
    const L = (await KomaAPI.call('state',{detail:true})).panels[0].layers.find(x=>x.kind==='object');
    return { pid, layerId:L.id, cx:Math.round(o.x+o.w/2), cy:Math.round(o.y+o.h/2) };
  }, red);
  await px(); const shown = await pick(one.cx, one.cy);
  await page.evaluate(async o => KomaAPI.call('setPanel',
    { panelId:o.pid, layerAction:'update', layerId:o.layerId, layer:{ visible:false } }), one);
  await px(); const hidden = await pick(one.cx, one.cy);
  check(String(shown) === '255,255,255', '最前面の吹き出しが見えている（白）', String(shown));
  check(String(hidden) === '255,0,0', '非表示にすると本当に消える（下の絵が出る）', String(hidden));

  // (2) 最前面の吹き出し同士を並べ替えると、描画順が変わる
  const two = await page.evaluate(async () => {
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
    const pid = (await KomaAPI.call('state')).panels[0].id;
    const A = await KomaAPI.call('balloon', { action:'add', panelId:pid, type:'rect', text:'A' });
    const B = await KomaAPI.call('balloon', { action:'add', panelId:pid, type:'rect', text:'B' });
    await KomaAPI.call('balloon', { action:'set', balloonId:A.balloonId, x:200, y:300, w:400, h:300 });
    await KomaAPI.call('balloon', { action:'set', balloonId:B.balloonId, x:400, y:450, w:400, h:300 });
    const L = (await KomaAPI.call('state',{detail:true})).panels[0].layers.find(x=>x.objectId===B.balloonId);
    return { pid, bLayer:L.id };
  });
  await px(); const bTop = await pick(600, 520);
  await page.evaluate(async o => KomaAPI.call('setPanel',
    { panelId:o.pid, layerAction:'move', layerId:o.bLayer, to:0 }), two);
  await px(); const aTop = await pick(600, 520);
  check(String(bTop) === '255,255,255', 'あとに足した吹き出しが上にある（Aの枠線が隠れる）', String(bTop));
  check(String(aTop) !== String(bTop), '並べ替えると描画順が本当に変わる（画素で確認）',
        JSON.stringify({ bTop, aTop }));

  // (3) 上限：画像は12枚で止まり、吹き出し・トーンはそれとは別に積める
  const lim = await page.evaluate(async (RED) => {
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
    const pid = (await KomaAPI.call('state')).panels[0].id;
    for (let i=0;i<12;i++) await KomaAPI.call('setPanel',{panelId:pid,layerAction:'add',layer:{kind:'image',src:RED}});
    const r = {};
    r.add13   = await KomaAPI.call('setPanel',{panelId:pid,layerAction:'add',layer:{kind:'image',src:RED}});
    r.legacy  = await KomaAPI.call('setPanel',{panelId:pid,imageDataUrl:RED});
    r.balloon = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',text:'吹き出しは別枠'});
    r.tone    = await KomaAPI.call('setPanel',{panelId:pid,bg:'dotM'});
    const sd = await KomaAPI.call('state',{detail:true});
    r.kinds = sd.panels[0].layers.map(L=>L.kind);
    return r;
  }, red);
  const imgs = lim.kinds.filter(k=>k==='image').length;
  check(lim.add13.ok === false && lim.add13.error.code === 'TOO_MANY_LAYERS',
        '13枚目の画像は layerAction:add で断られる', JSON.stringify(lim.add13.error||{}));
  check(lim.legacy.ok === false && lim.legacy.error.code === 'TOO_MANY_LAYERS',
        '13枚目の画像は imageDataUrl でも断られる（抜け道をふさいだ）', JSON.stringify(lim.legacy.error||{}));
  check(imgs === 12, '画像は12枚で止まっている', String(imgs));
  check(lim.balloon.ok !== false, '吹き出しは画像の上限とは別枠で足せる', JSON.stringify(lim.balloon.error||{}));
  check(lim.tone.ok !== false, 'トーンも別枠で足せる', JSON.stringify(lim.tone.error||{}));

  // (4) 総数の上限は、どの経路から積んでも効く
  const total = await page.evaluate(async () => {
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
    const pid = (await KomaAPI.call('state')).panels[0].id;
    let last=null, n=0;
    for (let i=0;i<40;i++){
      const r = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'text',text:'t'+i});
      if (r.ok===false){ last=r; break; }
      n++;
    }
    const sd = await KomaAPI.call('state',{detail:true});
    return { last, n, count: sd.panels[0].layers.length, objects:(await KomaAPI.call('state')).balloons.length };
  });
  check(total.last && total.last.error.code === 'TOO_MANY_LAYERS',
        '総数の上限に達したら吹き出しも断られる', JSON.stringify(total.last&&total.last.error||{}));
  check(total.count <= 30, '総数は30層で止まる', String(total.count));
  check(total.objects === total.n,
        '断られたときに吹き出しだけ増えていない（中途半端に残らない）',
        JSON.stringify({ balloons: total.objects, added: total.n }));
}

/* =========================================================================
   12. 上限に達したコマでの追加・変更（再監査の指摘①②）
   満杯のときに「断ったつもりで既存を壊す」のが本題。件数だけでなく
   既存の本文が変わっていないことまで見る
   ========================================================================= */
console.log('\n--- 12. 上限に達したコマでの追加・変更 ---');
{
  const r = await page.evaluate(async () => {
    const out = {};
    const list = async () => ((await KomaAPI.call('state',{detail:true})).balloons||[]);
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'one', keepContent:false });
    const pid = (await KomaAPI.call('state')).panels[0].id;

    // まだ空いているうちに「このコマに属するページ直置き」を1つ作っておく（指摘②で使う）
    const loose = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',clip:'page',text:'ORIG'});
    out.looseId = loose.balloonId;
    // 総数30層まで埋める
    for (let i=0;i<40;i++){ const x=await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',text:'F'+i}); if(x.ok===false) break; }

    const b0 = await list();
    out.n0 = b0.length; out.texts0 = b0.map(b=>b.text); out.ids0 = b0.map(b=>b.id);

    // ① 満杯コマへ page 直置きで足す。層を使わないので通るはず
    const addPage = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',clip:'page',text:'NEW_PAGE'});
    const b1 = await list();
    out.addPage = { ok: addPage.ok!==false, id: addPage.balloonId, n: b1.length,
                    isNewId: !out.ids0.includes(addPage.balloonId),
                    textOfReturned: (b1.find(b=>b.id===addPage.balloonId)||{}).text,
                    clipOfReturned: (b1.find(b=>b.id===addPage.balloonId)||{}).clip,
                    keptOld: out.texts0.every(t => b1.some(b=>b.text===t)) };

    // ① free も同じ構造
    const addFree = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',clip:'free',text:'NEW_FREE'});
    const b2 = await list();
    out.addFree = { ok: addFree.ok!==false, n: b2.length,
                    isNewId: !b1.map(b=>b.id).includes(addFree.balloonId),
                    keptOld: out.texts0.every(t => b2.some(b=>b.text===t)) };

    // ① コマ内（clip 指定なし）は上限どおり断り、既存を一切変えない
    const before = await list();
    const refused = await KomaAPI.call('balloon',{action:'add',panelId:pid,type:'bubble',text:'GHOST'});
    const after = await list();
    out.refused = { code: refused.ok===false ? refused.error.code : null,
                    sameCount: before.length===after.length,
                    noGhost: !after.some(b=>b.text==='GHOST'),
                    sameTexts: JSON.stringify(before.map(b=>b.text))===JSON.stringify(after.map(b=>b.text)) };

    // ② 満杯コマへ載せ替えつつ本文も変える。断るなら何も変わっていないこと
    const t0 = (await list()).find(b=>b.id===out.looseId);
    out.setBefore = { text:t0.text, clip:t0.clip };
    const setRes = await KomaAPI.call('balloon',{ action:'set', balloonId:out.looseId, text:'CHANGED', clip:'panel' });
    const t1 = (await list()).find(b=>b.id===out.looseId);
    out.setRes = setRes.ok===false ? setRes.error.code : 'ok';
    out.setAfter = { text:t1.text, clip:t1.clip };

    // GUI 経路：断られたら null を返し、効かない undo を積まない
    state.sel = { kind:'panel', i:0 };
    undoStack.length = 0;
    const nObj = state.objects.length;
    const ret = addObject('bubble');
    out.gui = { returnedNull: ret===null, undoPushed: undoStack.length, added: state.objects.length-nObj };
    return out;
  });

  check(r.addPage.ok && r.addPage.n === r.n0 + 1,
        '満杯のコマでも clip:page は足せる（層を使わないので上限に当たらない）',
        JSON.stringify({ before:r.n0, after:r.addPage.n, ok:r.addPage.ok }));
  check(r.addPage.isNewId, '返った balloonId は本当に新しいもの（既存のidを返さない）', String(r.addPage.id));
  check(r.addPage.textOfReturned === 'NEW_PAGE', '新しいほうに本文が入っている', String(r.addPage.textOfReturned));
  check(r.addPage.clipOfReturned === 'page', '新しいものはページ直置きになっている', String(r.addPage.clipOfReturned));
  check(r.addPage.keptOld, '既存の吹き出しの本文を1つも書き換えていない');
  check(r.addFree.ok && r.addFree.n === r.addPage.n + 1 && r.addFree.isNewId,
        '満杯のコマでも clip:free は足せる', JSON.stringify(r.addFree));
  check(r.addFree.keptOld, 'free でも既存の本文を書き換えていない');
  check(r.refused.code === 'TOO_MANY_LAYERS', 'コマ内に収める指定は上限どおり断る', String(r.refused.code));
  check(r.refused.sameCount && r.refused.noGhost, '断ったとき吹き出しは増えていない', JSON.stringify(r.refused));
  check(r.refused.sameTexts, '断ったとき既存の本文は一切変わらない');
  check(r.setRes === 'TOO_MANY_LAYERS', '満杯のコマへ載せ替える balloon set は断る', String(r.setRes));
  check(r.setAfter.text === r.setBefore.text,
        '断った balloon set が本文を書き換えていない', JSON.stringify({ before:r.setBefore, after:r.setAfter }));
  check(r.setAfter.clip === r.setBefore.clip,
        '断った balloon set が clip を書き換えていない', JSON.stringify({ before:r.setBefore, after:r.setAfter }));
  check(r.gui.returnedNull, 'GUI 経路の addObject は断ったとき null を返す（呼び出し側が見分けられる）');
  check(r.gui.added === 0, 'GUI 経路で断ったとき吹き出しは増えていない', String(r.gui.added));
  check(r.gui.undoPushed === 0, 'GUI 経路で断ったとき「効かない undo」を積まない', String(r.gui.undoPushed));
}

/* =========================================================================
   13. 本文だけの編集で層を動かさない（再監査の指摘③）
   本文・書体・大きさを変えても、層の id・順番・非表示はそのまま。
   逆に、所属やはみ出しが本当に変わるときは載せ替わること（直しすぎの確認）
   ========================================================================= */
console.log('\n--- 13. 本文だけの編集で層を動かさない ---');
{
  const r = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'tb', keepContent:false });
    const st = await KomaAPI.call('state');
    const p0 = st.panels[0].id, p1 = st.panels[1].id;
    const objLayers = async (k) => (await KomaAPI.call('state',{detail:true})).panels[k].layers
        .filter(L=>L.kind==='object').map(L=>({ id:L.id, obj:L.objectId, visible:L.visible }));

    const A = (await KomaAPI.call('balloon',{action:'add',panelId:p0,type:'bubble',text:'A'})).balloonId;
    const B = (await KomaAPI.call('balloon',{action:'add',panelId:p0,type:'bubble',text:'B'})).balloonId;
    // A を非表示にして、下にある状態を作る
    const la = (await objLayers(0)).find(L=>L.obj===A);
    await KomaAPI.call('setPanel',{panelId:p0, layerAction:'update', layerId:la.id, layer:{visible:false}});
    out.before = await objLayers(0);

    await KomaAPI.call('balloon',{ action:'set', balloonId:A, text:'EDITED' });
    out.afterText = await objLayers(0);
    await KomaAPI.call('balloon',{ action:'set', balloonId:A, font:'mincho' });
    out.afterFont = await objLayers(0);
    await KomaAPI.call('balloon',{ action:'set', balloonId:A, size:30 });
    out.afterSize = await objLayers(0);
    out.textKept = ((await KomaAPI.call('state',{detail:true})).balloons||[]).find(b=>b.id===A).text;

    // 直しすぎの確認：本当に変わるときは載せ替わる
    await KomaAPI.call('balloon',{ action:'set', balloonId:A, clip:'page' });
    out.afterToPage = await objLayers(0);
    await KomaAPI.call('balloon',{ action:'set', balloonId:A, clip:'panel' });
    out.afterBackToPanel = await objLayers(0);
    // 別のコマへ移す
    await KomaAPI.call('balloon',{ action:'set', balloonId:A, panelId:p1 });
    out.p0AfterMove = await objLayers(0);
    out.p1AfterMove = await objLayers(1);
    out.A = A; out.B = B;
    return out;
  });

  const same = (x,y) => JSON.stringify(x)===JSON.stringify(y);
  check(same(r.before, r.afterText),
        '本文を変えても層の id・順番・非表示が変わらない',
        JSON.stringify({ before:r.before, after:r.afterText }));
  check(same(r.before, r.afterFont),
        '書体を変えても層の id・順番・非表示が変わらない',
        JSON.stringify({ before:r.before, after:r.afterFont }));
  check(same(r.before, r.afterSize),
        '大きさを変えても層の id・順番・非表示が変わらない',
        JSON.stringify({ before:r.before, after:r.afterSize }));
  check(r.before[0] && r.before[0].visible === false && r.afterSize[0] && r.afterSize[0].visible === false,
        '非表示にした吹き出しが、編集後も非表示のまま', JSON.stringify(r.afterSize));
  check(r.textKept === 'EDITED', '本文の変更自体はちゃんと効いている', String(r.textKept));
  // 直しすぎていないこと
  check(!r.afterToPage.some(L=>L.obj===r.A),
        'clip を page にしたら、コマの層から本当に外れる', JSON.stringify(r.afterToPage));
  check(r.afterBackToPanel.some(L=>L.obj===r.A),
        'clip を panel に戻したら、コマの層へ本当に載る', JSON.stringify(r.afterBackToPanel));
  check(!r.p0AfterMove.some(L=>L.obj===r.A) && r.p1AfterMove.some(L=>L.obj===r.A),
        '別のコマへ移すと、層も移る',
        JSON.stringify({ p0:r.p0AfterMove, p1:r.p1AfterMove }));
}

/* =========================================================================
   14. 既存の作品へ操作したあと、実体と層の対応が保たれるか（再監査4巡目）
   不変条件を2つ置く：
     (a) clip>=0 の吹き出しは、必ずそのコマの層に載っている（脱落なし）
     (b) object 層は、必ず実在する吹き出しを指している（孤児なし）
   ========================================================================= */
console.log('\n--- 14. 実体と層の対応（脱落・孤児・部分反映） ---');
{
  // 全ページの不変条件（ちょうど1つ・所属先・重複まで見る audit を使う）
  const invariants = audit;

  /* ① GUI：満杯のコマへ移す */
  const a = await page.evaluate(async () => {
    const out = {};
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'tb', keepContent:false});
    const st = await KomaAPI.call('state');
    const p0 = st.panels[0].id, p1 = st.panels[1].id;
    const X = (await KomaAPI.call('balloon',{action:'add',panelId:p0,type:'bubble',text:'X'})).balloonId;
    for(let i=0;i<40;i++){ const r=await KomaAPI.call('balloon',{action:'add',panelId:p1,type:'bubble',text:'f'+i}); if(r.ok===false) break; }
    const o = state.objects.find(ob=>ob.id===X);
    const on = (k,id) => ((state.panels[k].layers)||[]).some(L=>L.kind==='object'&&L.objectId===id);
    out.full = setClipValue(o, '1');                  // 満杯のコマ1へ → 断られるはず
    out.afterFull = { clip:o.clip, onP0:on(0,X), onP1:on(1,X) };
    // 空きを1つ作れば移せる（直しすぎていないこと）
    const victim = ((state.panels[1].layers)||[]).filter(L=>L.kind==='object')[0];
    await KomaAPI.call('setPanel',{panelId:p1, layerAction:'delete', layerId:victim.id});
    out.room = setClipValue(o, '1');
    out.afterRoom = { clip:o.clip, onP0:on(0,X), onP1:on(1,X) };
    return out;
  });
  const inv1 = await invariants();
  check(a.full === false, '満杯のコマへ移そうとすると断る（false を返す）', String(a.full));
  check(a.afterFull.clip === 0 && a.afterFull.onP0 && !a.afterFull.onP1,
        '断ったとき clip も層も変わらない（層から脱落しない）', JSON.stringify(a.afterFull));
  check(a.room === true && a.afterRoom.clip === 1 && !a.afterRoom.onP0 && a.afterRoom.onP1,
        '空きがあれば本当に移せる（直しすぎていない）', JSON.stringify(a.afterRoom));
  check(auditClean(inv1),
        '① のあと、脱落・孤児・重複・所属違いがない（ちょうど1つ）', JSON.stringify(inv1));

  /* ② applyPlan が古い object 層を残さない。画像・トーンは残す */
  const b = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'tb', keepContent:false});
    const q0 = (await KomaAPI.call('state')).panels[0].id;
    const red = 'data:image/gif;base64,R0lGODlhAQABAIAAAP8AAAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
    await KomaAPI.call('setPanel',{panelId:q0, imageDataUrl:red});
    await KomaAPI.call('setPanel',{panelId:q0, layerAction:'add', layer:{kind:'tone', tone:'black'}});
    await KomaAPI.call('balloon',{action:'add',panelId:q0,type:'text',text:'OLD1'});
    await KomaAPI.call('balloon',{action:'add',panelId:q0,type:'text',text:'OLD2'});
    const kinds = k => ((state.panels[k].layers)||[]).map(L=>L.kind);
    const before = kinds(0);
    await KomaAPI.call('applyPlan',{ keepTemplate:true,
      panels:[{prompt:'p', lines:[{kind:'text',text:'NEW'}]},{prompt:'q',lines:[]}] });
    return { before, after: kinds(0), texts: state.objects.map(o=>o.text) };
  });
  const inv2 = await invariants();
  check(auditClean(inv2),
        'applyPlan のあと、脱落・孤児・重複・所属違いがない（ちょうど1つ）', JSON.stringify(inv2));
  check(b.after.filter(k=>k==='image').length === 1 && b.after.filter(k=>k==='tone').length === 1,
        'applyPlan は画像とトーンの層を残す', JSON.stringify({ before:b.before, after:b.after }));
  check(b.after.filter(k=>k==='object').length === 1,
        '古い吹き出しの層は外れ、新しいぶんだけ載る', JSON.stringify(b.after));
  check(JSON.stringify(b.texts) === JSON.stringify(['NEW']),
        '吹き出しの実体も入れ替わっている', JSON.stringify(b.texts));

  /* ③ applyPlan の上限：作品を変える前に断る。境界（30と31）を見る */
  const c = await page.evaluate(async () => {
    const out = {};
    const mk = n => Array.from({length:n},(_,i)=>({kind:'text', text:'t'+i}));
    const snap = async () => {
      const st = await KomaAPI.call('state',{detail:true});
      return { objects:(st.balloons||[]).length, layers:st.panels[0].layers.length };
    };
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one', keepContent:false});
    // 30行はちょうど通る
    const r30 = await KomaAPI.call('applyPlan',{ keepTemplate:true, panels:[{prompt:'p', lines:mk(30)}] });
    out.r30 = r30.ok===false ? r30.error.code : 'ok';
    out.after30 = await snap();
    // 31行は断る。しかも作品は 30行のまま変わらない
    const before31 = await snap();
    const r31 = await KomaAPI.call('applyPlan',{ keepTemplate:true, panels:[{prompt:'q', lines:mk(31)}] });
    out.r31 = r31.ok===false ? r31.error.code : 'ok';
    out.after31 = await snap();
    out.unchanged31 = JSON.stringify(before31)===JSON.stringify(out.after31);
    // トーンが1層あると、枠が1つ減る（29は通り30は断る）
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one', keepContent:false});
    const pid = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{panelId:pid, layerAction:'add', layer:{kind:'tone', tone:'black'}});
    const r29 = await KomaAPI.call('applyPlan',{ keepTemplate:true, panels:[{prompt:'p', lines:mk(29)}] });
    out.r29withTone = r29.ok===false ? r29.error.code : 'ok';
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one', keepContent:false});
    const pid2 = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{panelId:pid2, layerAction:'add', layer:{kind:'tone', tone:'black'}});
    const r30t = await KomaAPI.call('applyPlan',{ keepTemplate:true, panels:[{prompt:'p', lines:mk(30)}] });
    out.r30withTone = r30t.ok===false ? r30t.error.code : 'ok';
    return out;
  });
  const inv3 = await invariants();
  check(c.r30 === 'ok' && c.after30.layers === 30,
        '30行はちょうど通る（境界の下側・断りすぎない）', JSON.stringify({ r:c.r30, after:c.after30 }));
  check(c.r31 === 'TOO_MANY_LAYERS', '31行は TOO_MANY_LAYERS で断る（境界の上側）', String(c.r31));
  check(c.unchanged31, '断ったとき作品は一切変わらない（部分反映が残らない）', JSON.stringify(c.after31));
  check(c.r29withTone === 'ok', 'トーンが1層あるとき29行は通る', String(c.r29withTone));
  check(c.r30withTone === 'TOO_MANY_LAYERS',
        'トーンが1層あると30行で断る（残り枠を正しく数えている）', String(c.r30withTone));
  check(auditClean(inv3),
        '③ のあと、脱落・孤児・重複・所属違いがない（ちょうど1つ）', JSON.stringify(inv3));
}

/* =========================================================================
   15. 5巡目の指摘 F5-1 / F5-2（GUI の構成反映が上限を迂回・旧仕様が層を消す）
   F5-1: GUI の runPlan は callText のあと内部 applyPlan を直に呼ぶ。API 側だけに
         検査を置くと通らないので、両方の共通処理（applyPlan）で先に検査する
   F5-2: layers を持たない旧仕様の分岐が panel.layers=[] に戻し、clip:panel の
         吹き出し層を消していた
   ========================================================================= */
console.log('\n--- 15. 構成反映（GUI/API）と旧仕様の層対応（F5-1 / F5-2）---');
{
  // 全ページの不変条件は audit（ちょうど1つ・所属先・重複）を使う
  const invariants = audit;

  /* F5-1: GUI が呼ぶ内部 applyPlan も、作品を変える前に上限を見る */
  const a = await page.evaluate(async () => {
    const out = {};
    const mk = n => Array.from({ length: n }, (_, i) => ({ kind: 'text', text: 't' + i }));
    const snap = async () => {
      const st = await KomaAPI.call('state', { detail: true });
      return { objects: (st.balloons || []).length, layers: st.panels[0].layers.length };
    };
    // 「作品不変」は件数ではなく、保存用スナップショット全体で比べる
    const full = async () => (await KomaAPI.call('project', { action: 'save' })).data;
    const droppedNow = async () => {
      const st = await KomaAPI.call('state', { detail: true });
      const layers = st.panels[0].layers;
      return state.objects.filter(o => o.clip >= 0 &&
        !layers.some(L => L.kind === 'object' && L.objectId === o.id)).length;
    };
    // GUI 経路（runPlan が呼ぶ内部関数）31行 → 断る。作品は不変
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    out.before31 = await full();
    const r31 = applyPlan({ keepTemplate: true, panels: [{ prompt: 'p', lines: mk(31) }] });
    out.gui31 = (r31 && r31.ok === false) ? r31.error.code : 'ok';
    out.after31 = await full();
    out.unchanged31 = out.before31 === out.after31;
    // GUI 経路 30行 → ちょうど通る
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const r30 = applyPlan({ keepTemplate: true, panels: [{ prompt: 'p', lines: mk(30) }] });
    out.gui30 = (r30 && r30.ok === false) ? r30.error.code : 'ok';
    out.after30 = await snap();
    out.dropped30 = await droppedNow();
    // API と同じ判定になること（同じ入力・同じ成否）
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const api31 = await KomaAPI.call('applyPlan', { keepTemplate: true, panels: [{ prompt: 'p', lines: mk(31) }] });
    out.api31 = api31.ok === false ? api31.error.code : 'ok';
    return out;
  });
  check(a.gui31 === 'TOO_MANY_LAYERS',
        'GUI 経路（内部 applyPlan）でも31行を TOO_MANY_LAYERS で断る（F5-1）', String(a.gui31));
  check(a.unchanged31,
        'GUI 経路で断ったとき作品はスナップショット全体で不変（部分反映なし）',
        `before/after equal=${a.unchanged31}`);
  check(a.gui30 === 'ok' && a.after30.layers === 30 && a.dropped30 === 0,
        'GUI 経路の30行はちょうど通る（断りすぎない）',
        JSON.stringify({ r: a.gui30, after: a.after30, dropped: a.dropped30 }));
  check(a.api31 === a.gui31,
        '同じ入力で GUI と API の成否が一致する', JSON.stringify({ gui: a.gui31, api: a.api31 }));

  /* 必須修正1・2: 全ページの最終構成を検証してから一括反映する。
     - 旧仕様 31吹き出し / 30吹き出し+トーン1層 / 新仕様の参照欠落 → 拒否し、作品は不変
     - 同じ吹き出しを指す層が2つ → DUP_OBJECT_LAYER で拒否し、作品は不変
     - 30吹き出しは成功する（境界の下側） */
  const d = await page.evaluate(async (RED) => {
    const out = {};
    // 保存用snapshotだけでなく、rtl・体裁など操作対象全体を比較する
    const full = async () => JSON.stringify({
      snap: (await KomaAPI.call('project', { action: 'save' })).data,
      rtl: state.rtl, page: state.page, gutter: state.gutter,
      margin: state.margin, stroke: state.stroke, radius: state.radius, style: state.style
    });
    // 比較に意味を持たせるため、タイトル・画像・吹き出し・ページ直置きを入れておく
    const seed = async () => {
      await KomaAPI.call('project', { action: 'clear' });
      await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
      const st = await KomaAPI.call('state');
      await KomaAPI.call('setPage', { title: '既存の見出し', showTitle: true });
      await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: RED });
      await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: '既存' });
      await KomaAPI.call('balloon', { action:'add', panelId: st.panels[1].id, type: 'bubble', clip: 'page', text: 'ページ直置き' });
      return await full();
    };
    const texts = n => Array.from({ length: n }, (_, i) => ({ type: 'text', text: 't' + i, clip: 'panel' }));

    // 31吹き出し + rtl:false（rtl が拒否時に変わりやすい）
    let before = await seed();
    const r31 = await KomaAPI.call('applySpec', { page: { rtl: false }, pages: [{ template: 'one', panels: [{ balloons: texts(31) }] }] });
    out.legacy31 = { code: r31.ok === false ? r31.error.code : 'ok', unchanged: before === await full() };

    before = await seed();
    const rTone = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{ bg: 'focus', balloons: texts(30) }] }] });
    out.legacy30tone = { code: rTone.ok === false ? rTone.error.code : 'ok', unchanged: before === await full() };

    before = await seed();
    const r30 = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{ balloons: texts(30) }] }] });
    const st30 = await KomaAPI.call('state', { detail: true });
    out.legacy30 = { code: r30.ok === false ? r30.error.code : 'ok', layers: st30.panels[0].layers.length,
                     changed: before !== await full() };

    before = await seed();
    const rOrphan = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{ layers: [{ id: 'l1', kind: 'object', objectId: 'nope' }] }] }] });
    out.orphan = { code: rOrphan.ok === false ? rOrphan.error.code : 'ok', unchanged: before === await full() };

    // balloons の要素が null（型検査で止まり、例外で作品を壊さない）
    before = await seed();
    const rNull = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{ prompt: 'PARTIAL', balloons: [null] }] }] });
    const stNull = await KomaAPI.call('state', { detail: true });
    out.nullEl = { code: rNull.ok === false ? rNull.error.code : 'ok', unchanged: before === await full(),
                   promptKept: stNull.panels[0].prompt };

    // 後半ページが不正（前半ページを反映しない）
    before = await seed();
    const rLater = await KomaAPI.call('applySpec', { pages: [
      { template: 'one', panels: [{ prompt: 'GOOD' }] },
      { template: 'one', panels: [{ prompt: 'BAD', balloons: [null] }] }
    ] });
    out.later = { code: rLater.ok === false ? rLater.error.code : 'ok', unchanged: before === await full() };

    before = await seed();
    const rDup = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{
      balloons: [{ id: 'b1', type: 'text', text: 'dup' }],
      layers: [{ id: 'l1', kind: 'object', objectId: 'b1' }, { id: 'l2', kind: 'object', objectId: 'b1' }]
    }] }] });
    out.dup = { code: rDup.ok === false ? rDup.error.code : 'ok', unchanged: before === await full() };

    // 新仕様：吹き出しを宣言したのに layers に object 層が無い（参照欠落）
    before = await seed();
    const rMiss = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{
      balloons: [{ id: 'b3', type: 'text', text: 'missing' }],
      layers: [{ id: 't1', kind: 'tone', tone: 'focus' }]
    }] }] });
    out.miss = { code: rMiss.ok === false ? rMiss.error.code : 'ok', unchanged: before === await full() };

    before = await seed();
    const rWrong = await KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{
      balloons: [{ id: 'b2', type: 'text', text: 'x', clip: 'page' }],
      layers: [{ id: 'l1', kind: 'object', objectId: 'b2' }]
    }] }] });
    out.wrong = { code: rWrong.ok === false ? rWrong.error.code : 'ok', unchanged: before === await full() };
    return out;
  }, red);
  check(d.legacy31.code === 'TOO_MANY_LAYERS' && d.legacy31.unchanged,
        '旧仕様31吹き出しは拒否し、rtl含め作品は不変（必須修正1）', JSON.stringify(d.legacy31));
  check(d.legacy30tone.code === 'TOO_MANY_LAYERS' && d.legacy30tone.unchanged,
        '旧仕様30吹き出し+トーン1層は拒否し、作品は不変（必須修正1）', JSON.stringify(d.legacy30tone));
  check(d.legacy30.code === 'ok' && d.legacy30.layers === 30 && d.legacy30.changed,
        '旧仕様30吹き出しは成功して30層になる（境界の下側）', JSON.stringify(d.legacy30));
  check(d.orphan.code === 'ORPHAN_OBJECT_LAYER' && d.orphan.unchanged,
        '実在しない吹き出しを指す層は拒否し、作品は不変', JSON.stringify(d.orphan));
  check(d.nullEl.code === 'BAD_BALLOON' && d.nullEl.unchanged && d.nullEl.promptKept !== 'PARTIAL',
        'balloons の null 要素は型検査で拒否し、例外でも作品を壊さない', JSON.stringify(d.nullEl));
  check(d.later.code === 'BAD_BALLOON' && d.later.unchanged,
        '後半ページが不正なら、前半ページも含めて何も反映しない', JSON.stringify(d.later));
  check(d.dup.code === 'DUP_OBJECT_LAYER' && d.dup.unchanged,
        '同じ吹き出しを指す層2つは拒否し、作品は不変（必須修正2）', JSON.stringify(d.dup));
  check(d.miss.code === 'MISSING_OBJECT_LAYER' && d.miss.unchanged,
        '新仕様で吹き出しの object 層が欠けていたら拒否し、作品は不変（参照欠落）', JSON.stringify(d.miss));
  check(d.wrong.code === 'OBJECT_LAYER_MISMATCH' && d.wrong.unchanged,
        '所属が違う吹き出しを層に載せるのは拒否し、作品は不変', JSON.stringify(d.wrong));
  const invD = await invariants();
  check(auditClean(invD), '拒否を重ねたあとも不変条件は保たれている', JSON.stringify(invD));

  /* 候補の構築中（画像デコードの await 中）は live state から見えないこと。
     まだキャッシュに無い画像を取り込み中で止め、その間の state.pages を調べる */
  const pending = await page.evaluate(async () => {
    const FRESH = await (async () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 8;
      const x = cv.getContext('2d'); x.fillStyle = `rgb(${Math.random()*200|0},30,40)`; x.fillRect(0, 0, 8, 8);
      return cv.toDataURL('image/png');
    })();
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
    const st = await KomaAPI.call('state');
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'keep' });
    const beforePages = JSON.stringify(state.pages);
    const realFetch = window.fetch;
    let release = null;
    window.fetch = function(...args){ return new Promise((res, rej) => { release = () => realFetch.apply(window, args).then(res, rej); }); };
    const p = KomaAPI.call('applySpec', { pages: [{ template: 'one', panels: [{ image: FRESH }] }] });
    for (let i = 0; i < 200 && !release; i++) await new Promise(r => setTimeout(r, 10));
    const reachedAwait = !!release;
    const during = JSON.stringify(state.pages);   // 未確定の候補が見えていないか
    if (release) release();
    const res = await p;
    window.fetch = realFetch;
    return { reachedAwait, sameDuring: beforePages === during, code: res.ok === false ? res.error.code : 'ok' };
  });
  check(pending.reachedAwait && pending.sameDuring,
        '候補の構築中（画像デコードのawait中）は live state から見えない', JSON.stringify(pending));
  check(pending.code === 'ok', '止めていた画像デコードを再開すると成功する', JSON.stringify(pending));

  /* F5-2: 旧仕様（layers を持たない）でも clip:panel の層が残る */
  const b = await page.evaluate(async (RED) => {
    const out = {};
    await KomaAPI.call('project', { action: 'clear' });
    const r = await KomaAPI.call('applySpec', {
      pages: [{ template: 'one', panels: [{ balloons: [{ type: 'text', text: 'legacy', clip: 'panel' }] }] }]
    });
    const st = await KomaAPI.call('state', { detail: true });
    out.panel = { ok: r.ok !== false, clip: st.balloons[0] && st.balloons[0].clip,
                  kinds: st.panels[0].layers.map(L => L.kind),
                  objectLayers: st.panels[0].layers.filter(L => L.kind === 'object').length };
    // clip:page は層に載らない（直しすぎていない）
    await KomaAPI.call('project', { action: 'clear' });
    const r2 = await KomaAPI.call('applySpec', {
      pages: [{ template: 'one', panels: [{ balloons: [{ type: 'text', text: 'p', clip: 'page' }] }] }]
    });
    const st2 = await KomaAPI.call('state', { detail: true });
    out.page = { ok: r2.ok !== false, clip: st2.balloons[0] && st2.balloons[0].clip,
                 kinds: st2.panels[0].layers.map(L => L.kind) };
    // 旧仕様で画像・トーン・吹き出しを一緒に指定したときの層の順
    await KomaAPI.call('project', { action: 'clear' });
    const r3 = await KomaAPI.call('applySpec', {
      pages: [{ template: 'one', panels: [{ image: RED, bg: 'focus',
                balloons: [{ type: 'text', text: 'onTop', clip: 'panel' }] }] }]
    });
    const st3 = await KomaAPI.call('state', { detail: true });
    out.mixed = { ok: r3.ok !== false, kinds: st3.panels[0].layers.map(L => L.kind) };
    return out;
  }, red);
  check(b.panel.ok && b.panel.clip === 'panel' && b.panel.objectLayers === 1,
        '旧仕様の clip:panel 吹き出しが object 層として残る（F5-2）', JSON.stringify(b.panel));
  check(b.page.ok && b.page.clip === 'page' && b.page.kinds.length === 0,
        '旧仕様の clip:page はコマの層に載らない（直しすぎていない）', JSON.stringify(b.page));
  check(JSON.stringify(b.mixed.kinds) === JSON.stringify(['tone', 'image', 'object']),
        '旧仕様で画像・トーン・吹き出しを組み立てると トーン→画像→object の順', JSON.stringify(b.mixed));
  const invLegacy = await invariants();
  check(auditClean(invLegacy),
        '旧仕様の applySpec のあと、脱落・孤児・重複・所属違いがない（ちょうど1つ）', JSON.stringify(invLegacy));

  /* 新仕様の往復・保存読込・undo・ページ複製/削除を、各操作の直後に不変条件で見る。
     最後にまとめて見ると、後の restore が途中の孤児を掃除して見逃す可能性がある。
     複製は空ページではなく、画像・吹き出し・非表示層を持つページで行う */
  const step = async (label, fn, arg) => {
    await page.evaluate(fn, arg);
    const inv = await invariants();
    check(auditClean(inv), `${label} の直後も不変条件が保たれる`, JSON.stringify(inv));
  };
  await page.evaluate(async (RED) => {
    await KomaAPI.call('project', { action: 'clear' });
    await KomaAPI.call('applyTemplate', { templateId: 'tb', keepContent: false });
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: RED });
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layerAction: 'add', layer: { kind: 'tone', tone: 'focus' } });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'A' });
    await KomaAPI.call('balloon', { action:'add', panelId: st.panels[1].id, type: 'bubble', text: 'B' });
    const st2 = await KomaAPI.call('state', { detail: true });
    const objLayer = st2.panels[0].layers.find(L => L.kind === 'object');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, layerAction: 'update', layerId: objLayer.id, layer: { visible: false } });
  }, red);
  check(auditClean(await invariants()), '中身のあるページの準備直後も不変条件が保たれる', '');

  await step('新仕様の往復', async () => {
    const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
    await KomaAPI.call('applySpec', { pages: spec.pages, page: spec.page, assets: spec.assets });
  });
  await step('保存→読み込み', async () => {
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('project', { action: 'load', data: saved });
  });
  await step('本文の変更→undo', async () => {
    const bid = (await KomaAPI.call('state')).balloons[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: bid, text: 'changed' });
    await KomaAPI.call('undo');
  });
  // 中身のあるページ（画像・吹き出し・非表示層）へ移動してから複製する。
  // 要約形の仕様は画像の画素を運ばないので、往復のあと画像を入れ直しておく
  await page.evaluate(async (RED) => {
    await KomaAPI.call('pages', { action: 'goto', index: 1 });
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, imageDataUrl: RED });
  }, red);
  check(auditClean(await invariants()), '複製前の画像入れ直し直後も不変条件が保たれる', '');
  const dupInfo = await page.evaluate(async () => {
    await KomaAPI.call('pages', { action: 'duplicate' });
    const pg = state.pages[state.cur];
    const layers = pg.panels.flatMap(p => p.layers || []);
    return { images: layers.filter(L => L.kind === 'image').length,
             objectLayers: layers.filter(L => L.kind === 'object').length,
             hidden: layers.filter(L => L.kind === 'object' && L.visible === false).length,
             balloons: pg.objects.length, index: state.cur };
  });
  check(dupInfo.images > 0 && dupInfo.objectLayers > 0 && dupInfo.hidden > 0 && dupInfo.balloons > 0,
        '複製したのは中身のあるページ（画像・吹き出し・非表示層）', JSON.stringify(dupInfo));
  const invDup = await invariants();
  check(auditClean(invDup), 'ページ複製の直後も不変条件が保たれる', JSON.stringify(invDup));
  await step('ページ削除', async () => { await KomaAPI.call('pages', { action: 'delete' }); });
  await step('ページ追加', async () => { await KomaAPI.call('pages', { action: 'add' }); });
}

await browser.close();
console.log(failures ? `\n${failures} 件 失敗` : '\nALL PASS');
process.exit(failures ? 1 : 0);
