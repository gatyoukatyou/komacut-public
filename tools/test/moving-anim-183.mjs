/** 動くコマの GIF・動画と、HTML の中で動くもの（#183 の 2）の試験。
 * 決定（2026-09-28）：GIF・動画は「曲がって戻る」（全部の角が一度に曲がって、まっすぐに戻る）。動く大きさは弱い・ふつう・強い
 * 要望（あとから）：「GIFで動いている（例えばマネキンがループで動いている）際に、そのコマを引っ張って枠内の見える範囲を広げたり動かせたりするイメージ」
 *   → HTML の中でも、コマ撮りの人形・動く素材はループで動き、動いたまま枠を引っ張れる。GIF・動画でも中身は動いたまま
 * A. core：曲がり具合の時間割・曲げる先（決まった向き・大きさの順・形が壊れない）・途中の形
 * B. HTML：コマ撮りの人形はその場で描いてループで動く・動く素材も動く・動いている間も枠を引っ張れる・人形はページに止まる
 * C. GIF・動画：export の moving（名前・長さ・曲がる・継ぎ目なくループ・大きさの違い・人形も動く・断る値）
 * D. 画面：「動くコマ」の欄・ボタン・コマ/秒と幅の共有・7言語・MCP と CLI
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/moving-anim-183.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const C = await import(pathToFileURL(path.join(root, 'src', 'core.mjs')).href);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail && !ok ? ' ' + String(detail).slice(0, 400) : ''}`); if (!ok) failures++; };

console.log('--- A. core：曲がって戻る ---');
{
  const at = ms => C.movingBendAt(ms);
  check(C.MOVING_CYCLE_MS === 3000 && at(0) === 0 && at(250) === 0 && at(1500) === 1 && at(1650) === 1 && at(2900) === 0 && at(3000 + 1500) === 1 && at(-1500) === 1,
    '時間割：まっすぐ 0.3秒→曲がる→止まる→戻る→まっすぐ（3秒で1周・繰り返す）');
  let up = true, down = true; for (let t = 300; t < 1400; t += 50) if (at(t + 50) < at(t)) up = false; for (let t = 1700; t < 2800; t += 50) if (at(t + 50) > at(t)) down = false;
  check(up && down && at(850) > .4 && at(850) < .6, '曲がるときは増えるだけ、戻るときは減るだけ（ゆっくり動き出して、ゆっくり止まる）');
  const page = { W:1000, H:1400 }, b = { x0:40, y0:40, x1:960, y1:1360 }, B = [b, b, b, b, b, b];
  const grid = [0, 1, 2].flatMap(r => [0, 1].map(c => { const x0 = 40 + c * 460, y0 = 40 + r * 440; return [[x0, y0], [x0 + 460, y0], [x0 + 460, y0 + 440], [x0, y0 + 440]]; }));
  const st0 = C.movingRig(grid, B, page);
  const disp = s => { const bt = C.movingBend(st0, B, page, s); return { bt, d:bt.nodes.reduce((a, n, i) => a + Math.hypot(n.x - st0.nodes[i].x, n.y - st0.nodes[i].y), 0) }; };
  const w = disp('weak'), n = disp('normal'), s = disp('strong');
  check(w.d > 0 && w.d < n.d && n.d < s.d, '動く大きさ：弱い < ふつう < 強い', JSON.stringify([w.d, n.d, s.d]));
  check(JSON.stringify(C.movingBend(st0, B, page, 'normal')) === JSON.stringify(n.bt) && JSON.stringify(C.movingBend(st0, B, page, 'x')) === JSON.stringify(n.bt), '曲げる先は毎回同じ（知らない大きさは「ふつう」）');
  check(s.bt.cells.every(p => C.polySimple(p) && C.polyArea(p) > 1000 * 1400 * .004) && s.bt.nodes.every((m, i) => (!st0.nodes[i].lockX || m.x === st0.nodes[i].x) && (!st0.nodes[i].lockY || m.y === st0.nodes[i].y)),
    '強く曲げても、どのコマもねじれず・小さすぎず、縁の点は縁の上だけ');
  check(C.movingTween(st0, n.bt, 0, B, page) === st0, '曲がり具合 0 はまっすぐのまま');
  // 小さなコマ（1辺100の 2×2）を「強く」曲げると、真ん中の点はそのままではコマが壊れる。半分以下の大きさで試して曲げる（動かさないのではない）
  { const sq = (x, y) => [[x, y], [x + 100, y], [x + 100, y + 100], [x, y + 100]], b2 = { x0:40, y0:40, x1:240, y1:240 }, B2 = [b2, b2, b2, b2];
    const T = C.movingRig([sq(40, 40), sq(140, 40), sq(40, 140), sq(140, 140)], B2, page), i = T.nodes.findIndex(m => m.x === 140 && m.y === 140), a = i * 2.39996, amp = page.W * C.MOVING_STRENGTHS.strong;
    const full = C.movingMove(T, i, 140 + Math.cos(a) * amp, 140 + Math.sin(a) * amp, B2, page), bt = C.movingBend(T, B2, page, 'strong'), d = Math.hypot(bt.nodes[i].x - 140, bt.nodes[i].y - 140);
    check(full === null && d > 5 && d < amp * .6 && bt.cells.every(p => C.polySimple(p)), 'そのままでは壊れる角は、半分以下の大きさで試して曲げる', JSON.stringify({ full:!!full, d })); }
  const L = C.movingLoopLength;
  check(L([], 3000, 12000) === 3000 && L([1200], 3000, 12000) === 3600 && L([1000, 1200], 3000, 12000) === 6000 && L([4000], 3000, 12000) === 4000
    && L([700, 1100], 3000, 12000) === 7700 && L([1300, 1700], 3000, 12000) === 3400 && L([20000], 3000, 12000) === 12000,
    'GIF の長さ：動くものどれもの1周の倍数で3秒以上（割り切れなければ、いちばん長い1周の倍数・12秒まで）');
  const t1 = C.movingTween(st0, n.bt, 1, B, page), th = C.movingTween(st0, n.bt, .5, B, page);
  check(t1.nodes.every((m, i) => Math.hypot(m.x - n.bt.nodes[i].x, m.y - n.bt.nodes[i].y) < 1e-6), '曲がり具合 1 は、曲げた先と同じ');
  check(th.nodes.every((m, i) => { const a = st0.nodes[i], z = n.bt.nodes[i]; return Math.hypot(m.x - (a.x + z.x) / 2, m.y - (a.y + z.y) / 2) < 1e-6; }), '曲がり具合 0.5 は、まっすぐと曲げた先のちょうど間');
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-mvanim-'));
try {
  const ctx = await browser.newContext({ viewport:{ width:1400, height:1000 }, locale:'ja-JP', acceptDownloads:true });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  // 2×3：コマ0 に大きな絵、コマ3 にコマ撮りの人形（1.2秒で1周）、コマ5 に止まった人形、コマ4 に動く素材（赤と青が 0.5 秒ずつ）
  const setup = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'v6' });
    const ids = state.panels.map(p => p.id);
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const x = c.getContext('2d'); x.fillStyle = '#39f'; x.fillRect(0, 0, 1600, 1000);
    await KomaAPI.call('setPanel', { panelId:ids[0], imageDataUrl:c.toDataURL('image/png'), scale:170 });
    const f = await KomaAPI.call('figure', { action:'add', panelId:ids[3], preset:'walk' });
    const m = await KomaAPI.call('figure', { action:'set', layerId:f.layerId, motion:{ keys:[{ preset:'walk' }, { preset:'jump' }, { preset:'run' }], step:400 } });
    await KomaAPI.call('figure', { action:'add', panelId:ids[5], preset:'stand' });
    // 動く素材：2コマの GIF（赤・青、0.5 秒ずつ）
    const W = 60, H = 60, px = col => { const d = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++){ d.set(col, i * 4); d[i * 4 + 3] = 255; } return { data:d }; };
    const gif = encodeGIF([px([230, 20, 20]), px([20, 40, 230])], W, H, 50);
    const gu = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(gif); });
    const sp = await KomaAPI.call('setPanel', { panelId:ids[4], imageDataUrl:gu, scale:100 });
    await new Promise(r => setTimeout(r, 300));
    return { ids, m:m.ok, sp:sp.ok, anim:!!animCache.get(state.panels[4].layers.find(L => L.kind === 'image').src) };
  });
  check(setup.m && setup.sp && setup.anim, '準備：コマ撮りの人形と動く素材（GIF）を置ける', JSON.stringify(setup));

  console.log('--- B. HTML の中で動く ---');
  const ex = await page.evaluate(async () => { const r = await KomaAPI.call('export', { what:'html', inline:true }); return r.ok ? r.dataUrl : null; });
  const file = path.join(tmp, 'anim.html'); fs.writeFileSync(file, Buffer.from(ex.slice(ex.indexOf(',') + 1), 'base64'));
  const v = await ctx.newPage(), ve = collectPageErrors(v);
  await v.goto(pathToFileURL(file).href);
  await v.waitForFunction(() => window.KOMA_MOVING && KOMA_MOVING.loaded());   // 下地・絵・動く素材の画像の列を全部読み込むまで
  const items = await v.evaluate(() => KOMA_MOVING.pages[0].pg.items.map(it => it.k + (it.k === 'fig' ? (figureMotionTotal(it.L) > 0 ? ':motion' : ':still') : it.k === 'anim' ? ':' + it.frames.length : '')));
  check(items.filter(k => k === 'fig:motion').length === 1 && items.filter(k => k === 'fig:still').length === 1 && items.some(k => /^anim:[2-9]/.test(k)),
    '人形は形のデータのまま入れる（コマ撮りの人形も止まった人形も）。動く素材は、絵が変わるたびの画像の列', JSON.stringify(items));
  check(await v.evaluate(() => KOMA_MOVING.pages[0].live), '動くものがあるページは、ループで描き直す');
  // 人形のコマ（コマ3）と、動く素材のコマ（コマ4）の中の画素が、時間とともに変わる
  const probe = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0], sh = movingShapes(Q.st.cells, Q.pg.gutter), c3 = bbox(sh[3]), c4 = bbox(sh[4]);
    return { fig:[c3.x, c3.y, c3.w, c3.h], anim:[c4.x + c4.w / 2, c4.y + c4.h / 2] }; });
  const snap = () => v.evaluate(p => { const x = document.getElementById('kmv-canvas').getContext('2d');
    const f = x.getImageData(...p.fig.map(Math.round)).data; let h = 0; for (let i = 0; i < f.length; i += 16) h = (h * 31 + f[i]) >>> 0;
    return { fig:h, anim:[...x.getImageData(Math.round(p.anim[0]), Math.round(p.anim[1]), 1, 1).data].slice(0, 3) }; }, probe);
  const seen = []; for (let k = 0; k < 10; k++){ seen.push(await snap()); await v.waitForTimeout(150); }
  const figHashes = new Set(seen.map(s => s.fig)), reds = seen.filter(s => s.anim[0] > 180 && s.anim[2] < 80).length, blues = seen.filter(s => s.anim[2] > 180 && s.anim[0] < 80).length;
  check(figHashes.size >= 3, 'コマ撮りの人形は、HTML の中でループで動く（歩く・跳ぶ・走るの3つの姿勢を通る）', String(figHashes.size));
  check(reds >= 1 && blues >= 1, '動く素材（GIF）も、HTML の中で動く（赤と青が入れ替わる）', JSON.stringify({ reds, blues }));
  // 動いている間も枠を引っ張れる。止まった人形（コマ5）はページに止まる
  // 人形自身の外接矩形の中だけを見る（コマの枠線が動いても数えない）
  const still = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0], it = Q.pg.items.find(x => x.k === 'fig' && figureMotionTotal(x.L) === 0), b = figureBounds(it.L, it.box); return [b.x, b.y, b.w, b.h]; });
  const figPix = () => v.evaluate(b => { const x = document.getElementById('kmv-canvas').getContext('2d'), d = x.getImageData(...b.map(Math.round)).data; const o = []; for (let i = 0; i < d.length; i += 4) if (d[i] < 90) o.push(i / 4); return o; }, still);
  const before = await figPix();
  // 下の段の合わせ目を右上へ：止まった人形のコマ（コマ5・左下）が広がる向き（縮めると、人形のはみ出た所が切り抜かれて見えなくなる）
  const r = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0], i = Q.st.nodes.findIndex(n => !n.lockX && !n.lockY && n.y > Q.pg.H * .55); const n = Q.st.nodes[i]; return { i, x:n.x, y:n.y }; });
  const hb = await v.evaluate(i => { const b = [...document.querySelectorAll('.kmv-h')].find(x => +x.dataset.i === i).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, r.i);
  const sc = await v.evaluate(() => { const c = document.getElementById('kmv-canvas'); return c.getBoundingClientRect().width / c.width; });
  await v.mouse.move(hb[0], hb[1]); await v.mouse.down();
  for (let k = 1; k <= 6; k++){ await v.mouse.move(hb[0] + k * 12 * sc, hb[1] - k * 10 * sc); await v.waitForTimeout(80); }
  await v.mouse.up(); await v.waitForTimeout(100);
  const moved = await v.evaluate(i => { const n = KOMA_MOVING.pages[0].st.nodes[i]; return [n.x, n.y]; }, r.i);
  const after = await figPix();
  check(Math.hypot(moved[0] - r.x - 72, moved[1] - r.y + 60) < 3, '動いている間も、枠を引っ張れる', JSON.stringify({ from:[r.x, r.y], to:moved }));
  // 線の縁の画素は、切り抜きの形が変わるとわずかにゆらぐ（数個）。重心と、違う画素の割合で見る
  { const w = Math.round(still[2]), cen = a => a.reduce((m, i) => [m[0] + (i % w) / a.length, m[1] + Math.floor(i / w) / a.length], [0, 0]);
    const A = new Set(before), Bs = new Set(after), sym = before.filter(i => !Bs.has(i)).length + after.filter(i => !A.has(i)).length, c0 = cen(before), c1 = cen(after);
    check(before.length > 1000 && Math.hypot(c0[0] - c1[0], c0[1] - c1[1]) < .5 && sym / before.length < .01, '人形はページに止まる（コマを動かしても、人形の線は同じ所）', JSON.stringify({ n:before.length, sym, c0, c1 })); }
  check(ve.length === 0, 'HTML の中で例外が出ない', ve.join(' / '));
  await v.close();

  console.log('--- C. GIF・動画 ---');
  // GIF を書き出し、ページの中で1枚ずつ読み出す（ImageDecoder）
  const gifInfo = async (args) => page.evaluate(async a => {
    const r = await KomaAPI.call('export', { what:'gif', inline:true, ...a });
    if (!r.ok) return { err:r.error.code };
    const blob = await (await fetch(r.dataUrl)).blob(), dec = new ImageDecoder({ data:await blob.arrayBuffer(), type:'image/gif' });
    await dec.tracks.ready; const n = dec.tracks.selectedTrack.frameCount;
    const frame = async i => { const { image } = await dec.decode({ frameIndex:i }); const c = new OffscreenCanvas(image.displayWidth, image.displayHeight); c.getContext('2d').drawImage(image, 0, 0); image.close(); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
    const diff = (x, y) => { let s = 0; for (let i = 0; i < x.length; i += 4) s += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]); return s / (x.length / 4) / 3; };
    const f0 = await frame(0), peak = await frame(Math.round(n * 1550 / 3000));   // 曲がり具合 1 の所（長さに合わせて伸ばしている）
    return { name:r.name, n, peak:diff(f0, peak) };
  }, args);
  const gN = await gifInfo({ moving:'normal' }), gW = await gifInfo({ moving:'weak' }), gS = await gifInfo({ moving:true });
  check(/^komacut-moving-p01-.*-normal\.gif$/.test(gN.name) && gN.n === 72, 'moving の GIF：名前に moving と大きさ。長さは人形（1.2秒）と動く素材（1秒）どちらの1周の倍数にもなる 6秒（12コマ/秒で 72コマ）', JSON.stringify(gN));
  check(gN.peak > 3 && gW.peak > 1 && gW.peak < gN.peak, '途中で枠が曲がる。弱いほうが曲がりが小さい', JSON.stringify([gW.peak, gN.peak]));
  // 継ぎ目なくループする：長さちょうど後の絵は、最初の絵と同じ（枠も、人形も、動く素材も）
  const seam = await page.evaluate(async () => { const M = await movingPrepare('normal'), a = offscreen(), b = offscreen(), c = offscreen();
    M.draw(a.getContext('2d'), 0); M.draw(b.getContext('2d'), M.total); M.draw(c.getContext('2d'), M.total / 2 + 317);
    // 枠がまっすぐな間（最初の 0.6 秒）でも、人形はコマ撮りのとおり動く
    const d = offscreen(); M.draw(d.getContext('2d'), 450); const pd = d.getContext('2d').getImageData(0, 0, d.width, d.height).data;
    let still = 0; { const pa0 = a.getContext('2d').getImageData(0, 0, a.width, a.height).data; for (let i = 0; i < pa0.length; i++) if (pa0[i] !== pd[i]) still++; }
    const px = x => x.getContext('2d').getImageData(0, 0, x.width, x.height).data, pa = px(a), pb = px(b), pc = px(c);
    let same = true, diff = 0; for (let i = 0; i < pa.length; i++){ if (pa[i] !== pb[i]) same = false; if (pa[i] !== pc[i]) diff++; }
    return { total:M.total, same, diff, still, bend0:movingBendAt(450 * MOVING_CYCLE_MS / M.total) }; });
  check(seam.total === 6000 && seam.same && seam.diff > 1000, '継ぎ目なくループする（長さちょうど後の絵は、最初の絵と同じ）', JSON.stringify(seam));
  check(seam.bend0 === 0 && seam.still > 500, 'GIF・動画でも、人形は動いたまま（枠がまっすぐな間でも姿勢が変わる）', JSON.stringify(seam));
  check(gS.name && /-normal\.gif$/.test(gS.name), 'moving:true は「ふつう」', JSON.stringify(gS));
  const bad = await page.evaluate(async () => Promise.all([
    KomaAPI.call('export', { what:'png', moving:'normal' }), KomaAPI.call('export', { what:'html', moving:true }), KomaAPI.call('export', { what:'gif', moving:'huge' })
  ]).then(rs => rs.map(r => r.ok ? 'ok' : r.error.code)));
  check(JSON.stringify(bad) === '["BAD_MOVING","BAD_MOVING","BAD_MOVING"]', 'moving は gif・webm だけ。知らない大きさは断る', JSON.stringify(bad));
  const vid = await page.evaluate(async () => { const r = await KomaAPI.call('export', { what:'webm', moving:'strong' }); return r.ok ? { bytes:r.bytes, name:r.name, mime:r.mime } : { err:r.error.code }; });
  check(vid.bytes > 1000 && /^komacut-moving-p01-strong\.webm$/.test(vid.name), 'moving の動画も書き出せる', JSON.stringify(vid));
  // 動く素材の GIF（moving なし）は今までどおり
  const plain = await page.evaluate(async () => { const r = await KomaAPI.call('export', { what:'gif' }); return r.ok ? r.name : r.error.code; });
  check(/^komacut-p01-.*fps\.gif$/.test(plain), 'moving を付けない GIF は、今までどおり動く素材・人形の GIF', plain);

  console.log('--- D. 画面 ---');
  const ui = await page.evaluate(() => { const box = document.getElementById('moving-export');
    return { visible:box && getComputedStyle(box).display !== 'none', strength:document.getElementById('ex-mv-strength').value,
      opts:[...document.querySelectorAll('#ex-mv-strength option')].map(o => o.value + ':' + o.textContent),
      shared:box.contains(document.getElementById('an-fps')) && box.contains(document.getElementById('an-w')),
      btns:['ex-moving', 'ex-mv-gif', 'ex-mv-video'].map(id => box.contains(document.getElementById(id)) && document.getElementById(id).textContent) }; });
  check(ui.visible && ui.strength === 'normal' && JSON.stringify(ui.opts) === '["weak:弱い","normal:ふつう","strong:強い"]', '「動くコマ」の欄はいつも見える。動く大きさ（弱い・ふつう・強い、初めはふつう）', JSON.stringify(ui));
  check(ui.shared && JSON.stringify(ui.btns) === '["動くコマ（HTML）で保存","動くコマをGIFで保存","動くコマを動画で保存"]', 'コマ/秒・幅の欄は「動くコマ」の欄にあり、動く素材の GIF と共有。ボタンは HTML・GIF・動画', JSON.stringify(ui));
  await page.evaluate(() => { document.getElementById('ex-mv-strength').value = 'strong'; document.getElementById('an-fps').value = '8'; });
  const [dlw] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('ex-mv-gif').click())]);
  check(/^komacut-moving-p01-480px-8fps-strong\.gif$/.test(dlw.suggestedFilename()), 'ボタンで、選んだ大きさ・コマ/秒の GIF を保存する', dlw.suggestedFilename());
  const keys = ['動くコマ', '動く大きさ', '弱い', 'ふつう', '強い', '動くコマをGIFで保存', '動くコマを動画で保存', '動くコマの GIF・動画を作っています…',
    'HTML は、読む人が枠を動かせます（コマの外に隠れていた絵が見えてきます）。GIF・動画は、枠が曲がって、まっすぐに戻る動きを記録します（このページ。3秒ほど）。コマ撮りの人形や動く素材は、どちらでもループで動きます。',
    '動く素材と、コマ撮りの人形のコマ用です。コマ/秒と幅は「動くコマ」の欄を使います。'];
  const miss = await page.evaluate(ks => { const out = {}; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); const d = I18N.dict(); const m = ks.filter(k => d[k] == null); if (m.length) out[l] = m; } setLang('ja'); return out; }, keys);
  check(Object.keys(miss).length === 0, '新しい文言は7言語すべてに訳がある', JSON.stringify(miss));
  const mcp = fs.readFileSync(path.join(root, 'tools', 'src', 'mcp.mjs'), 'utf8'), drv = fs.readFileSync(path.join(root, 'tools', 'src', 'driver.mjs'), 'utf8'), cli = fs.readFileSync(path.join(root, 'tools', 'src', 'cli.mjs'), 'utf8');
  check(/moving: z\.union\(\[z\.boolean\(\), z\.enum\(Object\.keys\(MOVING_STRENGTHS\)\)\]\)/.test(mcp) && /moving: noDry\.moving/.test(mcp) && /extra\.moving = pages\.moving/.test(drv) && /--moving \[weak\|normal\|strong\]/.test(cli),
    'MCP（ファイルに保存するときも）・ドライバ・CLI に moving');
  const desc = await page.evaluate(async () => (await KomaAPI.call('describe')).commands.find(c => c.name === 'export'));
  check(/moving/.test(desc.doc) && /gif\/webm用/.test(desc.args.moving || ''), 'describe の export に moving', JSON.stringify(desc.args.moving));
  check(errs.length === 0, '画面の例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive:true, force:true });
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
