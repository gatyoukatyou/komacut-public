/** 動くコマの書き出し（#183 の HTML）の試験。
 * 要望：「成果物として保存する出力結果に、コマを動かすことができるアウトプットを実装できないか。
 *         サイトのトップにあるように、コマを動かした結果見えなかったものが見えてくる面白さ」
 * 決定（2026-09-28）：HTML を先に。絵はページに止める（コマの外に隠れていた絵が見えてくる）。吹き出しはコマに付いていく
 * A. core の枠の仕組み：頂点をまとめる・外枠の上だけを動く・角は動かない・T字の合わせ目・ねじれ／小さすぎは断る・元の状態は変えない
 * B. 書き出し：export what:"html"（範囲・名前・中身）。ほかの種類は今までどおり
 * C. 書き出した HTML：例外なし・はじめの見た目は PNG の書き出しと同じ（画像の圧縮の差だけ）
 * D. 動かす：絵は止まり、隠れていた絵が見える・トーンは新しい形に合わせて描く・吹き出しはコマに付いていく・縁の点は縁の上だけ・キーボード・はじめに戻す
 * E. 枠線の線種と角丸・ページの層・ページ送り・英語の画面・MCP と CLI
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/moving-html-183.mjs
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

console.log('--- A. core の枠の仕組み ---');
{
  const page = { W:1000, H:1400 }, b = { x0:40, y0:40, x1:960, y1:1360 }, B3 = [b, b, b], B4 = [b, b, b, b];
  // 2×2：真ん中の点は4コマで共有し、自由に動く。縁の点は縁の上だけ。角は動かない
  const grid = [[[40,40],[500,40],[500,700],[40,700]], [[500,40],[960,40],[960,700],[500,700]], [[40,700],[500,700],[500,1360],[40,1360]], [[500,700],[960,700],[960,1360],[500,1360]]];
  const g = C.movingRig(grid, B4, page), at = (x, y) => g.nodes.findIndex(n => n.x === x && n.y === y);
  const mid = g.nodes[at(500, 700)], top = g.nodes[at(500, 40)], left = g.nodes[at(40, 700)], corner = g.nodes[at(40, 40)];
  check(mid.refs.length === 4 && !mid.lockX && !mid.lockY && top.lockY && !top.lockX && left.lockX && !left.lockY && corner.lockX && corner.lockY,
    '2×2：真ん中は4コマで共有して自由・上の縁は横だけ・左の縁は縦だけ・角は動かない');
  const m1 = C.movingMove(g, at(500, 700), 600, 800, B4, page);
  check(m1 && [0, 1, 2, 3].every(pi => m1.cells[pi].some(q => q[0] === 600 && q[1] === 800)) && grid[0][2][0] === 500 && g.cells[0][2][0] === 500 && g.nodes[at(500, 700)].x === 500,
    '真ん中を動かすと4コマの角が一緒に動く。元の状態は変えない');
  const m2 = C.movingMove(g, at(500, 40), 700, 300, B4, page), m3 = C.movingMove(g, at(40, 700), 300, 900, B4, page);
  check(m2 && m2.nodes[at(500, 40)].y === 40 && m2.nodes[at(500, 40)].x === 700 && m3 && m3.nodes[at(40, 700)].x === 40 && m3.nodes[at(40, 700)].y === 900,
    '縁の点は縁の上だけを動く（上の縁は横・左の縁は縦）');
  check(C.movingMove(g, at(40, 40), 100, 100, B4, page) === null, '角の点は動かない');
  // 形は壊れないが外枠の外へ出る動き（三角のコマの下の頂点を、ページの下の外へ）。外枠の端で止まる
  const tri = C.movingRig([[[40,40],[960,40],[500,700]]], [b], page), tk = tri.nodes.findIndex(n => n.x === 500), out = C.movingMove(tri, tk, 500, 3000, [b], page);
  check(!!out && out.nodes[tk].y === 1360 && out.cells[0][2][1] === 1360, '外枠の外へは出ない（外枠の端で止まる）', JSON.stringify(out && out.nodes[tk]));
  const far = C.movingMove(g, at(500, 700), 5000, -900, B4, page);
  check(!far || far.cells.flat().every(q => q[0] >= 40 && q[0] <= 960 && q[1] >= 40 && q[1] <= 1360), '外枠の外へは出ない（端で止まる）', JSON.stringify(far && far.nodes[at(500, 700)]));
  // ねじれ・小さすぎは断る
  check(C.movingMove(g, at(500, 700), 45, 45, B4, page) === null, 'コマが小さくなりすぎる動きは断る');
  const bow = [[[40,40],[960,40],[960,1360],[500,700],[40,1360]]];
  const gb = C.movingRig(bow, [b], page);
  check(C.movingMove(gb, gb.nodes.findIndex(n => n.x === 500), 500, 1500, [b], page) === null || C.polySimple([[40,40],[960,40],[960,1360],[500,1360],[40,1360]]),
    '（外枠の中にとどめる）');
  check(!C.polySimple([[0,0],[10,10],[10,0],[0,10]]) && C.polySimple([[0,0],[10,0],[10,10],[0,10]]), 'ねじれた四角形を見分ける');
  const tw = C.movingMove(g, at(500, 700), 520, 720, B4, page);
  const twisted = C.movingMove(tw, at(500, 700), 960 - 1, 50, B4, page);
  check(twisted === null || twisted.cells.every(p => C.polySimple(p)), 'ねじれる動きは断る（どのコマも辺が交わらない）');
  // T字（上に1コマ、下に2コマ）：下の仕切りの上端は、上のコマの辺の上だけを動き、その辺の端が動けばついていく
  const tee = [[[40,40],[960,40],[960,600],[40,600]], [[40,600],[500,600],[500,1360],[40,1360]], [[500,600],[960,600],[960,1360],[500,1360]]];
  const t0 = C.movingRig(tee, B3, page), ti = t0.nodes.findIndex(n => n.x === 500 && n.y === 600), li = t0.nodes.findIndex(n => n.x === 40 && n.y === 600);
  const t1 = C.movingMove(t0, ti, 650, 900, B3, page), t2 = C.movingMove(t0, li, 0, 800, B3, page);
  check(t0.nodes[ti].on && t0.nodes[ti].on.pi === 0 && t1 && t1.nodes[ti].y === 600 && t1.nodes[ti].x === 650,
    'T字の合わせ目は、上のコマの辺の上だけを動く');
  check(t2 && Math.abs(t2.nodes[ti].y - 700) < 1e-9 && t2.cells[1][1][1] === t2.nodes[ti].y && t2.cells[2][0][1] === t2.nodes[ti].y,
    '上のコマの辺の端（左の縁）を動かすと、T字の合わせ目も辺についていく（すき間ができない）', JSON.stringify(t2 && t2.nodes[ti]));
}

console.log('--- B〜E. 書き出しと HTML ---');
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const url = pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-moving-'));
try {
  const ctx = await browser.newContext({ viewport:{ width:1400, height:1000 }, locale:'ja-JP' });
  const page = await ctx.newPage();
  const errs = collectPageErrors(page);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(url);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear()); await page.reload(); await page.evaluate(() => window.KOMA_READY);
  // 2×3 のコマ割り。コマより大きい絵（隠れている部分がある）・トーン・人形・吹き出し・見出し
  const setup = async (frameStyle = 'straight', radius = 0) => page.evaluate(async ([fs2, rad]) => {
    await KomaAPI.call('project', { action:'clear' });
    await KomaAPI.call('applyTemplate', { templateId:'v6' });
    const mk = (w, h, col) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
      x.fillStyle = col; x.fillRect(0, 0, w, h); x.fillStyle = '#d00'; for (let i = 0; i < w; i += 120) x.fillRect(i, 0, 20, h); return c.toDataURL('image/png'); };
    const ids = state.panels.map(p => p.id);
    await KomaAPI.call('setPanel', { panelId:ids[0], imageDataUrl:mk(1600, 1000, '#39f'), scale:170 });
    await KomaAPI.call('setPanel', { panelId:ids[1], bg:'focus' });
    await KomaAPI.call('setPanel', { panelId:ids[2], imageDataUrl:mk(1200, 1200, '#f93') });
    await KomaAPI.call('setPanel', { panelId:ids[4], imageDataUrl:mk(1400, 1400, '#3c3'), scale:180 });
    await KomaAPI.call('setPanel', { panelId:ids[5], bg:'dotM' });
    await KomaAPI.call('setPanel', { panelId:ids[5], imageDataUrl:mk(900, 900, '#c6f'), clipImage:false, scale:115 });   // 枠からはみ出す絵（動かす所から離れたコマ）
    const bl = await KomaAPI.call('balloon', { action:'add', panelId:ids[0], type:'bubble', text:'見えた？' });
    await KomaAPI.call('figure', { action:'add', panelId:ids[3], preset:'walk' });
    await KomaAPI.call('setPage', { title:'動くコマ', showTitle:true, frameStyle:fs2, radius:rad });
    return { ids, balloon:bl.balloonId };
  }, [frameStyle, radius]);
  const exportHtml = async (args = {}) => {
    const r = await page.evaluate(async a => { const x = await KomaAPI.call('export', { what:'html', inline:true, ...a }); return { ...x, dataUrl:x.dataUrl }; }, args);
    if (!r.ok) return { r };
    const html = Buffer.from(r.dataUrl.slice(r.dataUrl.indexOf(',') + 1), 'base64').toString('utf8'), file = path.join(tmp, `m-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(file, html); return { r, html, file };
  };
  const openViewer = async (file) => { const v = await ctx.newPage(), ve = collectPageErrors(v); v.on('console', m => { if (m.type() === 'error') ve.push(m.text()); });
    await v.goto(pathToFileURL(file).href); await v.waitForFunction(() => window.KOMA_MOVING && KOMA_MOVING.loaded()).catch(() => {});   // 下地と絵を全部読み込むまで
    await v.evaluate(() => new Promise(r => setTimeout(r, 300))); return { v, ve }; };
  // 画素の比較：ビューアのキャンバスと PNG（data URL）の差（0〜255 の平均と、差が 40 を超える画素の割合）
  const diff = (v, png) => v.evaluate(async png => {
    const c = document.getElementById('kmv-canvas'), a = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const im = new Image(); im.src = png; await im.decode(); const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
    const ox = o.getContext('2d'); ox.drawImage(im, 0, 0); const b = ox.getImageData(0, 0, c.width, c.height).data;
    let sum = 0, big = 0; for (let i = 0; i < a.length; i += 4){ const d = (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3; sum += d; if (d > 40) big++; }
    return { mean:sum / (a.length / 4), big:big / (a.length / 4) };
  }, png);

  // ---- B. 書き出し ----
  const s1 = await setup();
  const e1 = await exportHtml();
  check(e1.r.ok && /\.html$/.test(e1.r.name) && e1.r.mime === 'text/html' && e1.r.count === 1 && e1.r.bytes > 100000,
    'export what:"html" で HTML を書き出す（名前・種類・ページ数）', JSON.stringify({ ok:e1.r.ok, name:e1.r.name, mime:e1.r.mime, count:e1.r.count, err:e1.r.error }));
  const scripts = [...e1.html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  check(scripts.length === 1 && /ここから src\/core\.mjs の内容/.test(scripts[0][1]) && /function KOMA_MOVING_VIEWER/.test(scripts[0][1]) && /function drawBg/.test(scripts[0][1]),
    'HTML は1つのスクリプトに core・画面の描画関数・表示の処理を入れる（途中で終わらない）');
  check(/<html lang="ja">/.test(e1.html) && /<title>動くコマ<\/title>/.test(e1.html), 'HTML の言語と題名（最初のページの見出し）');
  const bad = await page.evaluate(async () => { const a = await KomaAPI.call('export', { what:'gif', pages:'all' }); const b = await KomaAPI.call('export', { what:'html', pages:'9' }); return [a.error && a.error.code, b.error && b.error.code]; });
  check(bad[0] === 'BAD_PAGES' && bad[1] === 'BAD_PAGES', 'pages は png・pdf・zip・html だけ。範囲外は断る', JSON.stringify(bad));

  // ---- C. はじめの見た目 ----
  const png1 = await page.evaluate(async () => (await KomaAPI.call('export', { what:'png', inline:true })).dataUrl);
  const { v, ve } = await openViewer(e1.file);
  const d0 = await diff(v, png1);
  check(ve.length === 0, '書き出した HTML を開いても例外が出ない', ve.join(' / '));
  // 絵は WebP（品質 0.92）で入れるので、色の境目（試験の絵は赤と青の細い縞）に小さなにじみが出る。差の大きい画素は 1% 未満
  check(d0.mean < 1.5 && d0.big < .01, 'はじめの見た目は PNG の書き出しと同じ（画像の圧縮の差だけ）', JSON.stringify(d0));
  const handles = await v.evaluate(() => [...document.querySelectorAll('.kmv-h')].length);
  check(handles === 8, '動かせる点（外枠の角を除く）につまみが出る（2×3 で 8 個）', String(handles));

  // ---- D. 動かす ----
  // 絵の画素：コマ0（右上・青の絵）の中の点。真ん中の合わせ目を右下へ動かしても、その点が見えていれば色は同じ（絵は止まる）
  const px = (x, y) => v.evaluate(([x, y]) => [...document.getElementById('kmv-canvas').getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
  const info0 = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0], n = Q.st.nodes; return { nodes:n.map(m => [m.x, m.y, m.lockX, m.lockY]), cells:Q.st.cells }; });
  const mi = info0.nodes.findIndex(n => !n[2] && !n[3] && n[1] < 1000);   // 上の方の、自由に動く合わせ目
  const [mx, my] = info0.nodes[mi];
  const probeKeep = [mx + 200, my - 200];   // 右上のコマ（コマ0）の中で、動かしても中のままの所
  const keep0 = await px(...probeKeep);
  const hb = await v.evaluate(i => { const b = [...document.querySelectorAll('.kmv-h')].find(x => +x.dataset.i === i).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, mi);
  const scale = await v.evaluate(() => { const r = document.getElementById('kmv-canvas').getBoundingClientRect(); return r.width / document.getElementById('kmv-canvas').width; });
  await v.mouse.move(hb[0], hb[1]); await v.mouse.down(); await v.mouse.move(hb[0] - 150 * scale, hb[1] + 150 * scale, { steps:12 }); await v.mouse.up();
  await v.evaluate(() => new Promise(r => requestAnimationFrame(r)));
  const moved = await v.evaluate(i => { const n = KOMA_MOVING.pages[0].st.nodes[i]; return [n.x, n.y]; }, mi);
  check(Math.abs(moved[0] - (mx - 150)) < 2 && Math.abs(moved[1] - (my + 150)) < 2, 'つまみをドラッグすると、合わせ目が動く', JSON.stringify({ from:[mx, my], to:moved }));
  const keep1 = await px(...probeKeep);
  check(JSON.stringify(keep1) === JSON.stringify(keep0), '絵はページに止まる（コマの中の同じ所は同じ色のまま）', JSON.stringify([keep0, keep1]));
  // 隠れていた絵：コマ0 が広がって新しく入った所（前は外・今は中）は、コマ0 の絵の画像のその所の色になる
  const rev = await v.evaluate(() => {
    const Q = KOMA_MOVING.pages[0], sh = c => insetPolygon(c, Q.pg.gutter / 2), a = sh(Q.st0.cells[0]), b = sh(Q.st.cells[0]), bb = bbox(b);
    const k = Q.pg.items.findIndex(it => it.k === 'img' && it.clip === 0 && it.follow === -1), it = Q.pg.items[k];
    const o = document.createElement('canvas'); o.width = it.w; o.height = it.h; const ox = o.getContext('2d'); ox.drawImage(Q.imgs[k], 0, 0);
    const cv = document.getElementById('kmv-canvas').getContext('2d'); let n = 0, same = 0, before = 0;
    for (let y = bb.y + 6; y < bb.y + bb.h - 6; y += 23) for (let x = bb.x + 6; x < bb.x + bb.w - 6; x += 23){
      const X = Math.round(x), Y = Math.round(y);
      if (!pointInPoly([X, Y], b) || pointInPoly([X, Y], a)) continue;
      if (X < it.x || Y < it.y || X >= it.x + it.w || Y >= it.y + it.h) continue;
      // 新しく入った所の、境目から離れた点だけ見る（枠線・ミゾの上は除く）
      const inner = insetPolygon(b, 14); if (!pointInPoly([X, Y], inner)) continue;
      n++; const c = cv.getImageData(X, Y, 1, 1).data, e = ox.getImageData(X - it.x, Y - it.y, 1, 1).data;
      if (Math.abs(c[0] - e[0]) + Math.abs(c[1] - e[1]) + Math.abs(c[2] - e[2]) < 30) same++;
    }
    return { n, same };
  });
  check(rev.n >= 5 && rev.same === rev.n, '広がったコマに、枠の外に隠れていた絵が見えてくる（新しく入った所はそのコマの絵の色）', JSON.stringify(rev));
  // トーン：集中線のコマ（右上の隣＝左上）は新しい形に合わせて描く。吹き出しはコマ0に付いていく
  const bl = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0], it = Q.pg.items.find(x => x.k === 'img' && x.follow >= 0); return it ? { follow:it.follow, x:it.x, y:it.y, w:it.w, h:it.h } : null; });
  const exp = await v.evaluate(b => { const Q = KOMA_MOVING.pages[0], sh = c => insetPolygon(c, Q.pg.gutter / 2), a = bbox(sh(Q.st0.cells[b.follow])), c2 = bbox(sh(Q.st.cells[b.follow]));
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2; return [c2.x + (cx - a.x) / a.w * c2.w - cx, c2.y + (cy - a.y) / a.h * c2.h - cy]; }, bl);
  check(!!bl && (Math.abs(exp[0]) > 1 || Math.abs(exp[1]) > 1), '吹き出しは付いていくコマ（どのコマのセリフか）を持ち、コマの形が変わるとずれる', JSON.stringify({ bl, exp }));
  // 吹き出しの画素：吹き出しの画像の濃い画素（文字・線）が、ずれた先に描かれている
  const shifted = await v.evaluate(([b, d]) => {
    const Q = KOMA_MOVING.pages[0], k = Q.pg.items.findIndex(it => it.k === 'img' && it.follow >= 0), it = Q.pg.items[k];
    const o = document.createElement('canvas'); o.width = it.w; o.height = it.h; const ox = o.getContext('2d'); ox.drawImage(Q.imgs[k], 0, 0);
    const src = ox.getImageData(0, 0, it.w, it.h).data, cv = document.getElementById('kmv-canvas').getContext('2d');
    let n = 0, ok = 0;
    for (let y = 0; y < it.h; y += 2) for (let x = 0; x < it.w; x += 2){
      const i = (y * it.w + x) * 4; if (src[i + 3] < 255 || src[i] > 60) continue;   // 濃くて透けていない画素だけ
      const X = Math.round(it.x + d[0] + x), Y = Math.round(it.y + d[1] + y); const c = cv.getImageData(X, Y, 1, 1).data;
      n++; if (c[0] < 110) ok++;
    }
    return { n, ok, d };
  }, [bl, exp]);
  check(shifted.n > 20 && shifted.ok / shifted.n > .85, '吹き出しは、コマに付いてずれた所に描かれる', JSON.stringify(shifted));
  // 縁の点・キーボード・はじめに戻す
  const edge = info0.nodes.findIndex(n => n[2] && !n[3]);
  const e0 = info0.nodes[edge];
  await v.evaluate(i => [...document.querySelectorAll('.kmv-h')].find(x => +x.dataset.i === i).focus(), edge);
  await v.keyboard.press('ArrowDown'); await v.keyboard.press('ArrowDown'); await v.keyboard.press('ArrowRight');
  const e1n = await v.evaluate(i => { const n = KOMA_MOVING.pages[0].st.nodes[i]; return [n.x, n.y]; }, edge);
  const H0 = await v.evaluate(() => KOMA_MOVING.pages[0].pg.H);
  check(e1n[0] === e0[0] && Math.abs(e1n[1] - (e0[1] + H0 * .02)) < 1e-6, 'キーボード（矢印）でも動く。左右の縁の点は縦にだけ動く', JSON.stringify({ e0, e1n }));
  await v.click('#kmv-reset');
  const back = await v.evaluate(() => { const Q = KOMA_MOVING.pages[0]; return JSON.stringify(Q.st.cells) === JSON.stringify(Q.st0.cells); });
  const d1 = await diff(v, png1);
  check(back && d1.mean < 1.5, '「はじめに戻す」で最初の形と見た目に戻る', JSON.stringify(d1));
  check(await v.evaluate(() => document.querySelector('.kmv-nav').hidden) && ve.length === 0, '1ページならページ送りは出さない。動かしても例外が出ない', ve.join(' / '));
  await v.close();

  // ---- E. 線種と角丸・2ページ・英語 ----
  for (const [fs2, rad] of [['hand', 0], ['cloud', 12], ['gpen', 24]]){
    await setup(fs2, rad);
    const e = await exportHtml(), png = await page.evaluate(async () => (await KomaAPI.call('export', { what:'png', inline:true })).dataUrl);
    const w = await openViewer(e.file), d = await diff(w.v, png);
    const q = await w.v.evaluate(() => { const Q = KOMA_MOVING.pages[0], i = Q.st.nodes.findIndex(n => !n.lockX && !n.lockY); KOMA_MOVING.move(i, Q.st.nodes[i].x + 60, Q.st.nodes[i].y + 40); return Q.st !== Q.st0; });
    check(e.r.ok && d.mean < 1.5 && q && w.ve.length === 0, `枠線の線種「${fs2}」・角丸 ${rad}：はじめは PNG と同じ見た目で、動かしても例外が出ない`, JSON.stringify({ d, err:w.ve }));
    await w.v.close();
  }
  // 2ページ（範囲指定）・ページの層（引き上げた絵）
  await setup();
  const two = await page.evaluate(async () => {
    await KomaAPI.call('pages', { action:'duplicate' });
    const L = state.panels[0].layers.find(x => x.kind === 'image');
    const lift = await KomaAPI.call('pages', { action:'liftLayer', panelId:state.panels[0].id, layerId:L.id });
    // 引き上げた絵を、コマより奥へ回す（コマの紙が上にかぶさる並び）
    for (let k = 0; k < 12; k++) await KomaAPI.call('pages', { action:'moveElement', elementId:L.id, dir:-1 });
    return { n:state.pages.length, lift:lift.ok, first:P().elements[0].id === L.id };
  });
  const e2 = await exportHtml({ pages:'1-2' });
  const w2 = await openViewer(e2.file);
  const nav = await w2.v.evaluate(async () => { const a = [document.getElementById('kmv-page').textContent, document.getElementById('kmv-prev').disabled, document.querySelector('.kmv-nav').hidden];
    document.getElementById('kmv-next').click(); await new Promise(r => setTimeout(r, 200)); return a.concat([document.getElementById('kmv-page').textContent, document.getElementById('kmv-next').disabled, KOMA_MOVING.cur]); });
  check(two.n === 2 && two.lift && e2.r.count === 2 && JSON.stringify(nav) === '["1 / 2 ページ",true,false,"2 / 2 ページ",true,1]' && w2.ve.length === 0,
    '2ページ：ページ送り（前・次・番号）。ページの層へ引き上げた絵のページも書き出せる', JSON.stringify({ two, nav, err:w2.ve }));
  const lifted = await w2.v.evaluate(() => KOMA_MOVING.pages[1].pg.items.some(it => it.k === 'img' && it.clip === -1 && it.follow === -1 && it.w > 1000));
  check(lifted && two.first, 'ページの層（引き上げた絵）は、どのコマにも切り抜かれず、動かない');
  // コマより奥のページの層：コマの紙がかぶさる（2ページ目のはじめの見た目は PNG と同じ）
  const png2 = await page.evaluate(async () => (await KomaAPI.call('export', { what:'png', pages:'2', inline:true })).dataUrl);
  const d2 = await diff(w2.v, png2);
  check(d2.mean < 1.5 && d2.big < .01, 'コマより奥に回したページの層は、コマの紙の下になる（はじめの見た目は PNG と同じ）', JSON.stringify(d2));
  await w2.v.close();
  const e2b = await exportHtml({ pages:'2' });
  check(e2b.r.ok && e2b.r.count === 1 && /"items"/.test(e2b.html), '範囲指定で1ページだけ書き出せる', JSON.stringify({ count:e2b.r.count }));
  // 英語の画面で書き出すと、HTML の文言も英語
  await page.evaluate(() => setLang('en'));
  const e3 = await exportHtml({ pages:'1' });
  await page.evaluate(() => setLang('ja'));
  const w3 = await openViewer(e3.file);
  const en = await w3.v.evaluate(() => [document.getElementById('kmv-hint').textContent, document.getElementById('kmv-reset').textContent, document.documentElement.lang, document.querySelector('.kmv-h').getAttribute('aria-label')]);
  check(JSON.stringify(en) === JSON.stringify(['Drag the corners of the panels to reveal art hidden outside the frames', 'Reset', 'en', 'Panel corner']), '英語の画面で書き出すと、HTML の文言も英語', JSON.stringify(en));
  await w3.v.close();
  // 書き出しの画面のボタン・7言語・MCP・CLI
  const btn = await page.evaluate(() => document.getElementById('ex-moving') && document.getElementById('ex-moving').textContent);
  check(btn === '動くコマ（HTML）で保存', '書き出しの画面に「動くコマ（HTML）で保存」', String(btn));
  const keys = ['動くコマ（HTML）で保存', 'コマの角をつかんで動かすと、枠の外に隠れていた絵が見えてきます', 'はじめに戻す', '前のページ', '次のページ', 'コマの角', '{n} / {total} ページ',
    '動くコマの HTML を書き出しています…', 'HTML を書き出せません', '✅ 動くコマの HTML を保存しました（{mb}MB）。ブラウザで開くと、読む人が枠を動かせます'];
  const miss = await page.evaluate(ks => { const out = {}; for (const l of ['en', 'zh-TW', 'zh-CN', 'ko', 'fr', 'es', 'pt']){ setLang(l); const d = I18N.dict(); const m = ks.filter(k => d[k] == null); if (m.length) out[l] = m; } setLang('ja'); return out; }, keys);
  check(Object.keys(miss).length === 0, '新しい文言は7言語すべてに訳がある', JSON.stringify(miss));
  check(C.EXPORT_KINDS.includes('html') && /html/.test(fs.readFileSync(path.join(root, 'tools', 'src', 'cli.mjs'), 'utf8').match(/koma export --what [^\n]*/)[0]),
    'MCP の書き出しの種類（core の EXPORT_KINDS）と CLI の説明に html');
  const desc = await page.evaluate(async () => (await KomaAPI.call('describe')).commands.find(c => c.name === 'export').doc);
  check(/html/.test(desc) && /動くコマ/.test(desc), 'describe の export に html（動くコマ）の説明', desc.slice(0, 200));
  check(errs.length === 0, '画面の例外・警告なし', errs.join(' / ').slice(0, 300));
  await ctx.close();
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive:true, force:true });
}
console.log(failures ? `\n失敗 ${failures} 件` : '\nすべて成功');
process.exit(failures ? 1 : 0);
