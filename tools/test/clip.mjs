/**
 * はみ出しの切り替え（コマの中／ページの中／どこでも自由）の検証。
 *
 * 書き出しはページと同じ大きさの canvas に描くので、ページの外に出た部分は
 * 保存すると消える。画面では見えているので気づけない。
 * 「消えること」自体と、「ページの中に収める」で防げることを実際に測る。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/clip.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
const eq = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage();
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });

const st = () => page.evaluate(() => KomaAPI.call('state', { detail: true }));

console.log('\n--- 1. 既定は変えていない ---');
{
  const r = await page.evaluate(async () => {
    const p0 = (await KomaAPI.call('state')).panels[0].id;
    const a = await KomaAPI.call('balloon', { action:'add', panelId: p0, type: 'bubble', text: 'ふつう' });
    const b = (await KomaAPI.call('state')).balloons.slice(-1)[0];
    return { id: a.balloonId, clip: b.clip, clipped: b.clipped };
  });
  check(r.clip === 'panel', '足したばかりの吹き出しはコマの中に収まる', JSON.stringify(r));
  check(r.clipped === true, '既存の clipped も変わらない（後方互換）', String(r.clipped));
}

console.log('\n--- 2. ページの外に出したものは、書き出すと消える ---');
{
  const r = await page.evaluate(async () => {
    const s = await KomaAPI.call('state');
    const id = s.balloons[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'free', x: PW() - 40, y: 300, w: 400, h: 200 });
    const o = window.Studio.state.objects.find(x => x.id === id);
    const png = await KomaAPI.call('export', { what: 'png' });
    const st2 = await KomaAPI.call('state');
    return { id, pageW: PW(), right: Math.round(o.x + o.w), outside: st2.outsidePage, bytes: png.bytes };
  });
  check(r.right > r.pageW, '吹き出しがページの右端を越えている', `右端=${r.right} ページ幅=${r.pageW}`);
  check(!!r.outside && r.outside.length === 1 && r.outside[0].id === r.id,
        'state がはみ出しを報告する（AIからも見える）', JSON.stringify(r.outside));
  check(eq(r.outside[0].sides, ['right']), 'どの辺から出ているかも返す', JSON.stringify(r.outside[0].sides));
}

console.log('\n--- 3. 「ページの中に収める」で実際に入る ---');
{
  const r = await page.evaluate(async () => {
    const id = (await KomaAPI.call('state')).balloons[0].id;
    const res = await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'page' });
    const o = window.Studio.state.objects.find(x => x.id === id);
    const s = await KomaAPI.call('state');
    return { res, x: Math.round(o.x), right: Math.round(o.x + o.w), pageW: PW(), outside: s.outsidePage,
             clip: s.balloons[0].clip };
  });
  check(r.res.ok === true && r.res.clip === 'page', 'balloon set が clip:"page" を受ける', JSON.stringify(r.res));
  check(r.right <= r.pageW && r.x >= 0, 'ページの内側へ入った', `x=${r.x} 右端=${r.right} 幅=${r.pageW}`);
  check(r.outside === undefined, 'はみ出しの報告が消える', JSON.stringify(r.outside));
  check(r.clip === 'page', 'state も page を返す', String(r.clip));

  // 収める指定のまま外へ出そうとしても、外に出ない
  const stay = await page.evaluate(async () => {
    const id = (await KomaAPI.call('state')).balloons[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: id, x: 99999, y: -500 });
    const o = window.Studio.state.objects.find(x => x.id === id);
    return { x: Math.round(o.x), y: Math.round(o.y), right: Math.round(o.x + o.w), bottom: Math.round(o.y + o.h),
             W: PW(), H: PH() };
  });
  check(stay.x >= 0 && stay.y >= 0 && stay.right <= stay.W && stay.bottom <= stay.H,
        '収める指定なら、外の座標を渡しても中に留まる', JSON.stringify(stay));
}

console.log('\n--- 4. はみ出した部分が本当に消えることを、書き出した画素で確かめる ---');
{
  // 完全にページの外へ出した吹き出しは、書き出しに1画素も現れないはず。
  // 「吹き出しを消した状態」と画素が完全に一致すれば、それが証拠になる
  const r = await page.evaluate(async () => {
    const p0 = (await KomaAPI.call('state')).panels[0].id;
    const add = await KomaAPI.call('balloon', { action:'add', panelId: p0, type: 'bubble', text: 'そとがわ' });
    const id = add.balloonId;
    const png = async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    await (document.fonts ? document.fonts.ready : Promise.resolve());
    // 完全に外（右へ）
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'free', x: PW() + 200, y: 500, w: 300, h: 160 });
    const outside = await png();
    // ページの中に収める
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'page' });
    const inside = await png();
    // 消してしまう
    await KomaAPI.call('balloon', { action:'delete', balloonId: id });
    const gone = await png();
    return { same: outside === gone, differs: inside !== gone,
             len: [outside.length, inside.length, gone.length] };
  });
  check(r.same, 'ページの外に出した吹き出しは、書き出しに1画素も残らない（消した状態と完全一致）', JSON.stringify(r.len));
  check(r.differs, '「ページの中に収める」にすると、書き出しに現れる', JSON.stringify(r.len));
}

console.log('\n--- 5. 画面：警告と「中に入れる」 ---');
{
  const r = await page.evaluate(async () => {
    const id = (await KomaAPI.call('state')).balloons[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'free', x: PW() - 40, y: 300, w: 400, h: 200 });
    window.Studio.state.sel = null; syncInspector();
    const box = document.getElementById('overflow-warn');
    const shown = box.style.display;
    const text = box.textContent;
    document.getElementById('overflow-fix').click();
    const after = document.getElementById('overflow-warn').style.display;
    const s = await KomaAPI.call('state');
    return { shown, text, after, clip: s.balloons[0].clip, outside: s.outsidePage };
  });
  check(r.shown === 'block' && /はみ出しているパーツ/.test(r.text), 'はみ出していると警告が出る', r.text.slice(0, 80));
  check(/書き出すと、はみ出した部分は消えます/.test(r.text), '何が起きるかを書いている', r.text.slice(0, 120));
  check(r.after === 'none' && r.clip === 'page' && r.outside === undefined,
        '「中に入れる」で解消する', JSON.stringify(r));
  // undo で戻せる
  const undone = await page.evaluate(async () => {
    await KomaAPI.call('undo');
    return (await KomaAPI.call('state')).balloons[0].clip;
  });
  check(undone === 'free', 'undo で元の指定に戻る', String(undone));
}

console.log('\n--- 6. 機械可読なエラー ---');
{
  const r = await page.evaluate(async () => {
    const id = (await KomaAPI.call('state')).balloons[0].id;
    const p0 = (await KomaAPI.call('state')).panels[0].id;
    return {
      set: await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'nope' }),
      add: await KomaAPI.call('balloon', { action:'add', panelId: p0, type: 'bubble', text: 'x', clip: 'nope' })
    };
  });
  check(r.set.ok === false && r.set.error.code === 'BAD_CLIP', '不明な clip は BAD_CLIP（balloon set）', JSON.stringify(r.set));
  check(r.add.ok === false && r.add.error.code === 'BAD_CLIP', '不明な clip は BAD_CLIP（balloon add）', JSON.stringify(r.add));
}

console.log('\n--- 7. 四経路：保存と仕様 ---');
{
  const r = await page.evaluate(async () => {
    const id = (await KomaAPI.call('state')).balloons[0].id;
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'page' });
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('balloon', { action:'set', balloonId: id, clip: 'free' });
    const before = (await KomaAPI.call('state')).balloons[0].clip;
    await KomaAPI.call('project', { action: 'load', data: saved });
    const afterLoad = (await KomaAPI.call('state')).balloons[0].clip;

    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const inSpec = spec.pages[0].panels.flatMap(p => (p.balloons || []).map(b => b.clip));
    await KomaAPI.call('applySpec', spec);
    const kept = (await KomaAPI.call('state')).balloons[0].clip;
    const noClip = JSON.parse(JSON.stringify(spec));
    noClip.pages[0].panels.forEach(p => (p.balloons || []).forEach(b => { delete b.clip; }));
    await KomaAPI.call('applySpec', noClip);
    const reset = (await KomaAPI.call('state')).balloons[0].clip;
    const bad = JSON.parse(JSON.stringify(spec));
    bad.pages[0].panels.forEach(p => (p.balloons || []).forEach(b => { b.clip = 'nope'; }));
    const badRes = await KomaAPI.call('applySpec', bad);
    return { before, afterLoad, inSpec, kept, reset, badRes };
  });
  check(r.before === 'free' && r.afterLoad === 'page', '保存→読み込みで指定が残る', JSON.stringify(r));
  check(r.inSpec.includes('page'), '仕様に clip:"page" が出る', JSON.stringify(r.inSpec));
  check(r.kept === 'page', '仕様を適用し直しても残る（往復）', String(r.kept));
  check(r.reset === 'panel', '仕様に無ければ既定（コマの中）に戻る（宣言性）', String(r.reset));
  check(r.badRes.ok === false && r.badRes.error.code === 'BAD_CLIP', '仕様の不明な clip は BAD_CLIP', JSON.stringify(r.badRes).slice(0, 140));
}

console.log('\n--- 7b. レイヤーごとのはみ出し（背景はコマの中、キャラだけ枠外） ---');
{
  // 指示書 §11-2 を決めた理由そのもの。1枚目 clip:true はコマの中、2枚目 clip:false だけ枠を越える
  const r = await page.evaluate(async () => {
    state.panels.forEach(p => { p.layers = []; });
    const p0 = (await KomaAPI.call('state', { detail: true })).panels[0].id;
    const mk = c => { const cv = document.createElement('canvas'); cv.width = cv.height = 16;
      const x = cv.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 16, 16); return cv.toDataURL('image/png'); };
    await KomaAPI.call('setPanel', { panelId: p0, imageDataUrl: mk('#ff0000') });
    await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'update', layerId: state.panels[0].layers[0].id, layer: { scale: 300, clip: true } });
    await KomaAPI.call('setPanel', { panelId: p0, layerAction: 'add', layer: { kind: 'image', src: mk('#0000ff'), clip: false, sx: 700, scale: 100 } });
    const pts = window.Studio.panelShape(0);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const b = { minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys) };
    const url = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    const im = new Image(); await new Promise((res, rej) => { im.onload = res; im.onerror = rej; im.src = url; });
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const cx = cv.getContext('2d'); cx.drawImage(im, 0, 0);
    const at = (x, y) => { const d = cx.getImageData(Math.max(0, Math.min(cv.width - 1, Math.round(x))), Math.max(0, Math.min(cv.height - 1, Math.round(y))), 1, 1).data; return [d[0], d[1], d[2]]; };
    const cy = (b.miny + b.maxy) / 2;
    return { left: at(b.minx - 8, cy), right: at(b.maxx + 40, cy) };
  });
  check(r.left[0] > 200 && r.left[1] > 200 && r.left[2] > 200, 'clip:true の画像はコマの外へ出ない（左外は紙）', JSON.stringify(r.left));
  check(r.right[2] > 200 && r.right[0] < 60, 'clip:false の画像だけが枠を越える（右外は青）', JSON.stringify(r.right));
}

console.log('\n--- 8. 断ったときに、作品の状態が変わらない ---');
{
  // エラーを返しても一部だけ書き換わっていた、を作らない（レビュー指摘E）
  const snap = () => page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  const before = await snap();

  const r = await page.evaluate(async () => {
    const st = await KomaAPI.call('state');
    const id = st.balloons[0].id, p0 = st.panels[0].id;
    return {
      add:  await KomaAPI.call('balloon', { action:'add', panelId: p0, type: 'bubble', text: 'だめな追加', clip: 'nope' }),
      set:  await KomaAPI.call('balloon', { action:'set', balloonId: id, text: 'だめな変更', size: 99, clip: 'nope' }),
      spec: await KomaAPI.call('applySpec', { page:{shape:'v'}, assets:[],
              pages:[{ template:'v4', panels:[{ balloons:[{ type:'bubble', text:'x', clip:'nope' }] }] }] })
    };
  });
  check(r.add.ok === false && r.set.ok === false && r.spec.ok === false, '3経路とも断る', JSON.stringify(r).slice(0, 160));
  const after = await snap();
  check(before === after, '**断ったあと、作品の状態が1バイトも変わっていない**（指摘E）',
        before === after ? '' : '保存データが変化した');

  // 実際に何が守られたかも個別に見る
  const detail = await page.evaluate(async () => {
    const st = await KomaAPI.call('state', { detail: true });
    return { count: st.balloons.length, first: st.balloons[0] };
  });
  check(detail.first.text !== 'だめな変更', 'balloon set は text も書き換えていない', JSON.stringify(detail.first.text));
  check(!(await page.evaluate(async () => (await KomaAPI.call('state')).balloons.some(b => b.text === 'だめな追加'))),
        'balloon add は吹き出しを足していない');
}

console.log('\n--- 9. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const d = await page.evaluate(() => KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
}

await browser.close();
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
