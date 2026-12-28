/** 吹き出し・コマ枠の線種（要望。Issue #88 の後続）。
 * A. core の純関数（straight は入力をそのまま／決定論／スタイルで結果が変わる）
 * B. 吹き出し：4種で描画が実際に異なる（ブラウザ画素＋別実装 Pillow）
 * B2. 吹き出し（丸・四角）×4種：しっぽの付け根で本体の輪郭が開き、しっぽと1本につながる（画素は別実装 Pillow で見る）
 *     Gペンのしっぽの2辺は、線の太さの半分より細くならない（純関数の幅と、書き出しの画素の両方で見る）
 * C. コマ枠：以前の線種の値は、手描き・Gペンは実線・もくもくは雲形で描く（枠の種類そのものは frame-styles.mjs）
 * D. 決定論：保存→読み込みで同じ絵（ブレの形が変わらない）
 * E. spec 往復で lineStyle/frameStyle が落ちない・旧データ（無し）は straight
 * F. undo 1段（M-18）・describe/mcp の更新・不正値の拒否
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/line-styles.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { LINE_STYLES, styledStrokePoints, lineStyleSeed } from '../../src/core.mjs';
import { collectPageErrors } from './lib/page-errors.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
let havePillow = true;
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }

console.log('--- A. core の純関数 ---');
{
  const poly = [[0,0],[100,0],[100,60],[0,60],[0,0]];
  const seed = lineStyleSeed('p1');
  const straight = styledStrokePoints(poly, 'straight', seed, 6);
  check(straight.mode === 'stroke' && JSON.stringify(straight.points) === JSON.stringify(poly), 'straight は入力をそのまま返す（現行維持）', straight.mode);
  const a1 = styledStrokePoints(poly, 'hand', seed, 6).points;
  const a2 = styledStrokePoints(poly, 'hand', seed, 6).points;
  const a3 = styledStrokePoints(poly, 'hand', lineStyleSeed('p2'), 6).points;
  check(JSON.stringify(a1) === JSON.stringify(a2), '同じ種なら同じ揺らぎ（決定論）');
  check(JSON.stringify(a1) !== JSON.stringify(a3), '種が違えば揺らぎも違う（要素ごとに変わる）');
  const g = styledStrokePoints(poly, 'gpen', seed, 10);
  check(g.mode === 'fill' && g.points.length > poly.length, 'gpen は塗りつぶしの輪郭（幅が変わる）', JSON.stringify({ mode: g.mode, n: g.points.length }));
  const c = styledStrokePoints(poly, 'cloud', seed, 6);
  check(c.mode === 'stroke' && c.points.length > 40, 'cloud はこぶ（点が増える）', String(c.points.length));
  check(LINE_STYLES.join(',') === 'straight,hand,cloud,gpen', 'LINE_STYLES の並び', LINE_STYLES.join(','));
  // Gペンの線の細さの下限。点は「左の縁 n 点＋右の縁を逆順に n 点」なので、i 番目の幅は P[i] と P[2n-1-i] の距離。
  // この折れ線は 20px（＝太さ×2）ごとに分けられるので、両端の1点を除けば、端から太さ×2 以上離れている
  const lineW = 10, bend = [[0,0],[400,0],[400,300]];
  const widths = st => { const P = st.points, n = P.length / 2; return P.slice(0, n).map((p, i) => Math.hypot(p[0] - P[2*n-1-i][0], p[1] - P[2*n-1-i][1])); };
  const w0 = widths(styledStrokePoints(bend, 'gpen', seed, lineW)), w5 = widths(styledStrokePoints(bend, 'gpen', seed, lineW, 0.5));
  check(Math.min(...w0) < lineW * 0.5, '下限を渡さなければ、Gペンの線は太さの半分より細い所がある（以前と同じ）', Math.min(...w0).toFixed(2));
  check(JSON.stringify(styledStrokePoints(bend, 'gpen', seed, lineW, 0)) === JSON.stringify(styledStrokePoints(bend, 'gpen', seed, lineW)), '下限 0 は、下限を渡さないのと同じ形');
  check(w5.slice(1, -1).every(v => v >= lineW * 0.5 - 1e-9), '下限 0.5 なら、端の近くを除いて太さの半分より細くならない', Math.min(...w5.slice(1, -1)).toFixed(2));
  check(w5[0] < lineW * 0.2 && w5[w5.length - 1] < lineW * 0.2, '下限があっても、両端は尖ったまま', JSON.stringify([w5[0], w5[w5.length - 1]].map(v => +v.toFixed(2))));
}

const browser = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || chromium.executablePath() });
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  await page.route(/^https?:/, r => r.abort());
  await page.goto(pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.waitForTimeout(300);

  const url = () => page.evaluate(async () => (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl);

  console.log('--- B. 吹き出し：4種で描画が異なる ---');
  const bid = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
    const st = await KomaAPI.call('state', { detail: true });
    const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'bubble', text: 'あ' });
    return r.balloonId;
  });
  const urls = {};
  for (const st of LINE_STYLES) {
    await page.evaluate(async ({ id, st }) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: st }); }, { id: bid, st });
    urls[st] = await url();
  }
  check(new Set(Object.values(urls)).size === 4, 'straight/hand/cloud/gpen の4種で絵がすべて異なる', Object.keys(urls).join(','));
  check(urls.straight !== urls.hand, 'straight と hand の見た目が必ず違う', '');
  // 決定論（同じ描画を2回）
  const u1 = await url(), u2 = await url();
  check(u1 === u2, '同じ状態の書き出しは同一（毎フレームで形が変わらない）');
  if (havePillow) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-ls-'));
    const f1 = path.join(dir, 's.png'), f2 = path.join(dir, 'h.png');
    await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'straight' }); }, bid);
    fs.writeFileSync(f1, Buffer.from((await url()).split(',')[1], 'base64'));
    await page.evaluate(async (id) => { await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'hand' }); }, bid);
    fs.writeFileSync(f2, Buffer.from((await url()).split(',')[1], 'base64'));
    const out = execFileSync('python3', ['-c',
      'import sys,json\nfrom PIL import Image,ImageChops\na=Image.open(sys.argv[1]).convert("RGB"); b=Image.open(sys.argv[2]).convert("RGB")\n' +
      'd=ImageChops.difference(a,b); n=sum(1 for p in d.getdata() if p!=(0,0,0))\n' +
      'print(json.dumps({"diff":n}))', f1, f2], { encoding: 'utf8' });
    check(JSON.parse(out).diff > 0, '別実装(Pillow)でも straight と hand の画素が違う', out.trim());
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('--- B2. しっぽの付け根で本体の輪郭が開き、しっぽとつながる（丸・四角 × 4種） ---');
  if (!havePillow) console.log('SKIP B2（Pillow が無いので画素を見られない）');
  else {
    // 別の画面で開く（このあとの試験が使う吹き出しと undo の履歴に触らない）。
    // 白い1コマに、丸と四角を左下向きのしっぽで置く。しっぽの3点（付け根2つと先）は画面の関数で求める
    const p2 = await ctx.newPage(); collectPageErrors(p2, errs);
    await p2.route(/^https?:/, r => r.abort());
    await p2.goto(pathToFileURL(STUDIO).href);
    await p2.evaluate(() => window.KOMA_READY);
    const geo = await p2.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'one', keepContent: false });
      const pid = (await KomaAPI.call('state', { detail: true })).panels[0].id, out = [];
      for (const [type, y, h] of [['bubble', 300, 340], ['rect', 1000, 300]]) {
        const r = await KomaAPI.call('balloon', { action: 'add', panelId: pid, type, text: 'あ' });
        await KomaAPI.call('balloon', { action: 'set', balloonId: r.balloonId, x: 300, y, w: 520, h, tail: 120, size: 40 });
        const o = state.pages[state.cur].objects.find(b => b.id === r.balloonId), S = BALLOON_SHAPE;
        out.push({ id: r.balloonId, type, x: o.x, y: o.y, w: o.w, h: o.h, tail: o.tail,
          ...balloonTail(o, type === 'bubble' ? S.bubbleTip : S.rectTip, type === 'bubble' ? 1 : S.rectBase) });
      }
      return out;
    });
    const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const ts = [0.3, 0.4, 0.5, 0.6, 0.7];
    // 墨があってはいけない所（blank）と、墨がなければいけない所（ink）
    const spots = geo.map(g => {
      const blank = ts.map(t => lerp(g.b1, g.b2, t));        // 付け根の弦（以前は本体の白の上に引かれていた）
      const ink = [lerp(g.b1, g.tip, 0.75), lerp(g.b2, g.tip, 0.75)];   // しっぽの2辺（本体の外）
      if (g.type === 'bubble') {
        const a = g.tail * Math.PI / 180;
        ink.push([g.x + g.w / 2 - Math.cos(a) * g.w / 2, g.y + g.h / 2 - Math.sin(a) * g.h / 2]);   // しっぽの反対側の輪郭
      } else {
        // 箱の下の辺のうち、しっぽの2辺が出る所の間（以前は実線でも枠が横切っていた）
        const yb = g.y + g.h, ex = p => p[0] + (g.tip[0] - p[0]) * (yb - p[1]) / (g.tip[1] - p[1]);
        const x1 = ex(g.b1), x2 = ex(g.b2), r = Math.min(g.w, g.h) * 0.1;
        check([x1, x2].every(x => x > g.x + r && x < g.x + g.w - r), '試験の前提：四角のしっぽの2辺は、箱の下の辺の真っすぐな所から出る', JSON.stringify({ x1, x2 }));
        blank.push(...ts.map(t => [x1 + (x2 - x1) * t, yb]));
        ink.push([g.x + g.w / 2, g.y]);   // 上の辺
      }
      return { type: g.type, blank, ink };
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-ls-tail-'));
    const files = {};
    for (const st of LINE_STYLES) {
      const png = await p2.evaluate(async ({ ids, st }) => {
        for (const id of ids) await KomaAPI.call('balloon', { action: 'set', balloonId: id, lineStyle: st });
        return (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
      }, { ids: geo.map(g => g.id), st });
      files[st] = path.join(dir, `${st}.png`);
      fs.writeFileSync(files[st], Buffer.from(png.split(',')[1], 'base64'));
    }
    const res = JSON.parse(execFileSync('python3', ['-c',
      'import sys,json\nfrom PIL import Image\nq=json.loads(sys.argv[1]); out={}\n' +
      'def dark(im,p,r):\n  x,y=int(round(p[0])),int(round(p[1])); return im.crop((x-r,y-r,x+r+1,y+r+1)).getextrema()[0]\n' +
      'for st,f in q["files"].items():\n  im=Image.open(f).convert("L"); out[st]={}\n' +
      '  for s in q["spots"]:\n    out[st][s["type"]]={"blank":[dark(im,p,2) for p in s["blank"]],"ink":[dark(im,p,12) for p in s["ink"]]}\n' +
      'print(json.dumps(out))', JSON.stringify({ files, spots })], { encoding: 'utf8' }));
    for (const st of LINE_STYLES) for (const type of ['bubble', 'rect']) {
      const r = res[st][type];
      check(r.blank.every(v => v > 200), `${st}・${type === 'bubble' ? '丸' : '四角'}：しっぽの付け根に本体の輪郭が残らない（付け根の中に墨が無い）`, JSON.stringify(r.blank));
      check(r.ink.every(v => v < 100), `${st}・${type === 'bubble' ? '丸' : '四角'}：しっぽの2辺と本体の輪郭は描かれている`, JSON.stringify(r.ink));
    }
    // Gペンのしっぽの2辺の墨の幅。辺に垂直な線の上を 0.1px ずつ双線形補間で足す（四角は箱の外に見えている所だけ）。
    // 線の太さは drawBalloon と同じ式（大きさ 40 なら 3.6px）。下限は半分だが、縁のぼかしで 1〜2 割細く測れるので 0.4 倍で見る
    const lw = Math.max(2, 40 * 0.09);
    const gw = JSON.parse(execFileSync('python3', ['-c',
      'import sys,json,math\nfrom PIL import Image\nq=json.loads(sys.argv[1]); im=Image.open(q["file"]).convert("L"); out={}\n' +
      'def px(x,y):\n  x0,y0=int(math.floor(x)),int(math.floor(y)); fx,fy=x-x0,y-y0; g=lambda a,b:255-im.getpixel((a,b))\n' +
      '  return (g(x0,y0)*(1-fx)*(1-fy)+g(x0+1,y0)*fx*(1-fy)+g(x0,y0+1)*(1-fx)*fy+g(x0+1,y0+1)*fx*fy)/255\n' +
      'for g in q["geo"]:\n  t=g["tip"]; out[g["type"]]=[]\n  for a in (g["b1"],g["b2"]):\n' +
      '    dx,dy=a[0]-t[0],a[1]-t[1]\n    if g["type"]=="rect":\n      u=(g["y"]+g["h"]-t[1])/dy; dx,dy=dx*u,dy*u\n' +
      '    L=math.hypot(dx,dy); n=(-dy/L,dx/L)\n' +
      '    out[g["type"]].append(round(min(sum(px(t[0]+dx*u+n[0]*k/10,t[1]+dy*u+n[1]*k/10) for k in range(-100,101))/10 for u in (0.3,0.4,0.5,0.6,0.7)),2))\n' +
      'print(json.dumps(out))', JSON.stringify({ file: files.gpen, geo })], { encoding: 'utf8' }));
    for (const type of ['bubble', 'rect'])
      check(gw[type].every(v => v >= lw * 0.4), `gpen・${type === 'bubble' ? '丸' : '四角'}：しっぽの2辺は、線の太さの半分より細くならない（画素で ${(lw * 0.4).toFixed(2)}px 以上）`, JSON.stringify(gw[type]));
    fs.rmSync(dir, { recursive: true, force: true });
    await p2.close();
  }

  console.log('--- C. コマ枠：以前の線種の値 ---');
  const frameUrls = {};
  for (const st of LINE_STYLES) {
    await page.evaluate(async (st) => { await KomaAPI.call('setPage', { frameStyle: st }); }, st);
    frameUrls[st] = await url();
  }
  check(frameUrls.hand === frameUrls.straight && frameUrls.gpen === frameUrls.straight && frameUrls.cloud !== frameUrls.straight,
    'コマ枠の手描き・Gペンは実線、もくもくは雲形で描く（1.1.0）', Object.keys(frameUrls).join(','));

  console.log('--- D. 決定論：保存→読み込みで同じ絵 ---');
  await page.evaluate(async (id) => {
    await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'cloud' });
    await KomaAPI.call('setPage', { frameStyle: 'jagged' });
  }, bid);
  const before = await url();
  const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  await page.evaluate(async (data) => { await KomaAPI.call('project', { action: 'load', data }); }, saved);
  await page.waitForTimeout(200);
  const after = await url();
  check(before === after, '保存→読み込みでブレの形が変わらない（同じ絵）');

  console.log('--- E. spec 往復・旧データ ---');
  {
    const r = await page.evaluate(async (id) => {
      const spec = (await KomaAPI.call('state', { format: 'spec' })).spec;
      const bs = (spec.pages[0].panels[0].balloons || [])[0];
      // 一度 straight に戻してから spec を当てて、往復で戻ることを見る
      await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'straight' });
      await KomaAPI.call('setPage', { frameStyle: 'straight' });
      const applied = await KomaAPI.call('applySpec', { page: spec.page, pages: spec.pages });
      const o = state.objects.find(x => x.id === id);
      return { specBalloon: bs && bs.lineStyle, specFrame: spec.page.frameStyle,
               appliedOk: applied.ok !== false, balloon: o && o.lineStyle, frame: state.frameStyle };
    }, bid);
    check(r.specBalloon === 'cloud' && r.specFrame === 'jagged', 'spec に lineStyle/frameStyle が出る', JSON.stringify({ b: r.specBalloon, f: r.specFrame }));
    check(r.appliedOk && r.balloon === 'cloud' && r.frame === 'jagged', 'applySpec で往復する', JSON.stringify({ b: r.balloon, f: r.frame }));

    const legacy = await page.evaluate(async () => {
      const saved = JSON.parse((await KomaAPI.call('project', { action: 'save' })).data);
      delete saved.frameStyle;
      saved.pages.forEach(pg => (pg.objects || []).forEach(o => { delete o.lineStyle; }));
      const load = await KomaAPI.call('project', { action: 'load', data: JSON.stringify(saved) });
      const o = state.objects[0];
      return { loadOk: load.ok, frame: state.frameStyle, balloon: o && o.lineStyle };
    });
    // 項目が無い旧データは、描画側の既定（o.lineStyle||'straight'）で straight として扱われる
    check(legacy.loadOk && legacy.frame === 'straight' && (legacy.balloon == null || legacy.balloon === 'straight'),
      '旧データ（項目なし）は straight として読める（保存形式は v4 のまま）', JSON.stringify(legacy));
  }

  console.log('--- F. undo 1段・describe/mcp・不正値の拒否 ---');
  {
    const r = await page.evaluate(async (id) => {
      const before = state.objects.find(x => x.id === id).lineStyle || 'straight';
      const u0 = undoStack.length;
      await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'gpen' });
      const u1 = undoStack.length;
      const o1 = state.objects.find(x => x.id === id).lineStyle || 'straight';
      await KomaAPI.call('undo');
      const o2 = state.objects.find(x => x.id === id).lineStyle || 'straight';
      const u2 = undoStack.length;
      const uf0 = undoStack.length;
      await KomaAPI.call('setPage', { frameStyle: 'cloud' });
      const f1 = state.frameStyle;
      await KomaAPI.call('undo');
      const f2 = state.frameStyle;
      // 不正値・対象外
      const bad1 = await KomaAPI.call('balloon', { action:'set', balloonId: id, lineStyle: 'zigzag' });
      const st = await KomaAPI.call('state', { detail: true });
      const txt = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[0].id, type: 'text', text: 'メモ' });
      const bad2 = await KomaAPI.call('balloon', { action:'set', balloonId: txt.balloonId, lineStyle: 'hand' });
      const bad3 = await KomaAPI.call('setPage', { frameStyle: 'zigzag' });
      return { before, u1: u1 - u0, o1, o2, u2: u2 - u1, f1, f2, uf: undoStack.length - uf0,
               codes: [bad1.error && bad1.error.code, bad2.error && bad2.error.code, bad3.error && bad3.error.code] };
    }, bid);
    check(r.u1 === 1 && r.o1 === 'gpen' && r.o2 === r.before && r.u2 === -1, '吹き出しの線種は undo 1段で戻る（M-18）', JSON.stringify({ u1: r.u1, o1: r.o1, o2: r.o2, before: r.before }));
    check(r.f1 === 'cloud' && r.f2 === 'straight', 'コマ枠の線種も undo で戻る', JSON.stringify({ f1: r.f1, f2: r.f2 }));
    check(r.codes.every(c => c === 'BAD_LINE_STYLE' || c === 'BAD_FRAME_STYLE'), '不正値・対象外は機械可読に断る', JSON.stringify(r.codes));

    const d = await page.evaluate(async () => {
      const desc = (await KomaAPI.call('describe')).commands;
      return { sb: desc.find(c => c.name === 'balloon').args.lineStyle, sp: desc.find(c => c.name === 'setPage').args.frameStyle };
    });
    check(/straight/.test(String(d.sb)) && /straight/.test(String(d.sp)), 'describe に lineStyle/frameStyle がある', JSON.stringify(d).slice(0, 120));
    const mcp = fs.readFileSync(path.join(root, 'tools/src/mcp.mjs'), 'utf8');
    check(/lineStyle:\s*z\.enum/.test(mcp) && /frameStyle:\s*z\.enum/.test(mcp), 'mcp.mjs に lineStyle/frameStyle がある', '');
    const i18n = await page.evaluate(() => ['直線', 'もくもく', '線種', '枠の線種'].every(k => I18N.en[k] && I18N.en[k] !== k));
    check(i18n, 'en に線種のラベルがある（各言語の訳は暫定・テスター段階）');
  }

  console.log('--- スクリーンショット（4種・昼夜） ---');
  {
    const EVID = process.env.KOMA_LINESTYLE_EVIDENCE || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-line-styles-'));
    fs.mkdirSync(EVID, { recursive: true });
    await page.evaluate(async () => {
      await KomaAPI.call('applyTemplate', { templateId: 'v4' });
      await KomaAPI.call('setPage', { frameStyle: 'cloud' });
      const st = await KomaAPI.call('state', { detail: true });
      const styles = ['straight', 'hand', 'cloud', 'gpen'];
      for (let i = 0; i < 4; i++) {
        const r = await KomaAPI.call('balloon', { action:'add', panelId: st.panels[i].id, type: 'bubble', text: styles[i] });
        await KomaAPI.call('balloon', { action:'set', balloonId: r.balloonId, lineStyle: styles[i] });
      }
      if (document.body.dataset.theme !== 'light') document.getElementById('theme-switch').click();
      render();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(EVID, 'line-styles-light.png') });
    await page.evaluate(() => { document.getElementById('theme-switch').click(); });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(EVID, 'line-styles-dark.png') });
    console.log('saved:', path.join(EVID, 'line-styles-light.png'), path.join(EVID, 'line-styles-dark.png'));
  }

  check(errs.length === 0, '画面の例外なし', errs.join(';'));
  await ctx.close();
} finally { await browser.close(); }

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
