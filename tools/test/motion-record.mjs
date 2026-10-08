/** 操作録画とMP4書き出し（docs/design/motion-record.md）の受け入れ試験。
 * 画面が「それらしく動いた」ことではなく、記録と、書き出したMP4の中身を検査する（§10-2）。
 * MP4 は ffprobe で読み、ffmpeg でフレームを抜き出し、Pillow で画素を比べる（自前の容器を別の実装で確かめる）。
 *
 * 段階1 録画（受け入れ条件 #1〜#6）
 *   R1 録画中は「境界を共有」／「自由に重ねる」の切替UIが出ない
 *   R2 隣のコマが追従し、共有する辺が離れない（隙間も重なりも生じない）
 *   R3 触ったコマと隣以外の固定コマは動かない（記録に一度も出ない）
 *   R4 画像・文字の編集、ページの切替、コマの追加・削除、Undo が効かない
 *   R5 60秒で自動停止（時計を差し替えて早送り＝検査7）・残り時間の表示
 *   R6 停止後、作品データ・Undo履歴が録画開始前と完全に一致（検査6）
 * 段階2 プレビュー
 * 段階3 MP4（#7〜#14。§10-2 の検査1〜5・8）
 * 段階4 記録ファイル（#20〜#26。検査10〜13）
 * 段階5 操作層（export の what:'mp4'／'motion'）・3環境（local=file://・served=koma serve・web=配布サイト）・日英（#15〜#18）
 *
 * H.264 への変換：ブラウザの VideoEncoder が H.264 に対応していればそれを使う。
 * 対応していない Chromium（Playwright 同梱版など）では、VideoEncoder だけを ffmpeg（libx264）で
 * 置き換えて動かす（フレームの描画・時刻・VideoFrame の後始末・MP4 の容器はアプリのまま）。どちらで動いたかを最初に出す。
 *
 * 使い方: LANG=ja_JP.UTF-8 KOMA_CHROMIUM=<chromeのパス> node tools/test/motion-record.mjs
 *   KOMA_STUDIO で studio.html の場所を差し替えられる（既定はリポジトリの studio.html）
 *   KOMA_EVIDENCE=<dir> で、書き出した MP4・抜き出したフレーム・ffprobe の出力・記録ファイルをそこへ残す
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { createServer } from '../src/server.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const STUDIO = process.env.KOMA_STUDIO || path.join(root, 'studio.html');
const EVID = process.env.KOMA_EVIDENCE || '';
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' ' + detail : ''}`); if (!ok) failures++; };
const t0 = Date.now();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-motion-'));

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opts });
const has = cmd => run(cmd, ['-version']).status === 0;
const HAVE_FFMPEG = has('ffmpeg') && has('ffprobe') && /libx264/.test(run('ffmpeg', ['-hide_banner', '-encoders']).stdout || '');
const HAVE_PIL = run('python3', ['-c', 'import PIL']).status === 0;
const VIDEO_OK = HAVE_FFMPEG && HAVE_PIL;
/* MP4 のフレームと PNG 書き出しの差のしきい値（#199）。
   mean は画素の差の平均（0〜255）で、H.264 の圧縮の誤差の大きさを見る。big（差が 48 以上の画素の割合）が中身の誤りを見る。
   圧縮の誤差は変換器で変わる。Linux＋ffmpeg（libx264）では 1.5 未満、Mac mini の Chromium 自身の VideoEncoder（2026-10-03）では
   1.92〜1.97 だった。どちらも目では分からない差なので、実測に余裕を持たせて 2.5 とする。中身を見る big の条件は変えない */
const MP4_MEAN_MAX = 2.5, MP4_BIG_MAX = 0.001;
if (!VIDEO_OK) console.log(`SKIP MP4 の中身の検査（ffmpeg+libx264: ${HAVE_FFMPEG} / Pillow: ${HAVE_PIL}）。録画・記録ファイルの検査だけ行う`);

/* ---------- H.264 の代わり（ffmpeg / libx264）。試験でだけ使う ---------- */
/** Annex-B の H.264 を NAL 単位に分ける */
function nalUnits(buf){
  const out = []; let i = 0, start = -1;
  while (i + 3 <= buf.length){
    const sc3 = buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1;
    const sc4 = buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 0 && buf[i + 3] === 1;
    if (sc3 || sc4){ if (start >= 0) out.push(buf.subarray(start, i)); i += sc4 ? 4 : 3; start = i; }
    else i++;
  }
  if (start >= 0) out.push(buf.subarray(start));
  return out.map(n => { let e = n.length; while (e > 0 && n[e - 1] === 0) e--; return n.subarray(0, e); }).filter(n => n.length);
}
/** PNG 列を libx264 で符号化し、フレームごとの（長さ前置きの）データと avcC を返す */
function encodeWithFfmpeg(pngs){
  const dir = fs.mkdtempSync(path.join(TMP, 'enc-'));
  pngs.forEach((b64, i) => fs.writeFileSync(path.join(dir, String(i).padStart(5, '0') + '.png'), Buffer.from(b64, 'base64')));
  const out = path.join(dir, 'out.h264');
  const r = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-framerate', '30', '-i', path.join(dir, '%05d.png'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-crf', '16', '-bf', '0', '-g', '60', '-keyint_min', '60',
    '-sc_threshold', '0', '-x264-params', 'aud=1', '-f', 'h264', out]);
  if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr);
  const nals = nalUnits(fs.readFileSync(out));
  let sps = null, pps = null; const aus = []; let cur = null;
  for (const n of nals){
    const type = n[0] & 0x1f;
    if (type === 9){ cur = []; aus.push(cur); continue; }       // アクセス単位の区切り
    if (type === 7){ sps = sps || n; continue; }
    if (type === 8){ pps = pps || n; continue; }
    if (type === 6) continue;                                   // SEI（x264 の版情報）は入れない
    if (!cur){ cur = []; aus.push(cur); }
    cur.push(n);
  }
  const chunks = aus.filter(a => a.length).map(a => {
    const len = a.reduce((s, n) => s + 4 + n.length, 0), b = Buffer.alloc(len); let o = 0;
    for (const n of a){ b.writeUInt32BE(n.length, o); o += 4; Buffer.from(n).copy(b, o); o += n.length; }
    return { key: a.some(n => (n[0] & 0x1f) === 5), data: b.toString('base64') };
  });
  const high = [100, 110, 122, 144].includes(sps[1]);
  const avcC = Buffer.concat([Buffer.from([1, sps[1], sps[2], sps[3], 0xff, 0xe1, sps.length >> 8, sps.length & 255]), Buffer.from(sps),
    Buffer.from([1, pps.length >> 8, pps.length & 255]), Buffer.from(pps), high ? Buffer.from([0xfd, 0xf8, 0xf8, 0]) : Buffer.alloc(0)]);
  return { avcC: avcC.toString('base64'), chunks };
}
/** ページに差し込む VideoEncoder の代わり。受け取ったフレームを PNG にして Node の ffmpeg へ渡す。
 *  アプリが VideoFrame を閉じたかも数える（§12-4） */
const SHIM = () => {
  const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const dec = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  window.__kmShim = { frames: 0, refs: [] };
  class ShimVideoEncoder {
    static async isConfigSupported(cfg){ return { supported: /^avc1\./.test(cfg.codec) && !!cfg.avc && cfg.avc.format === 'avc', config: cfg }; }
    constructor(init){ this._out = init.output; this._err = init.error; this.state = 'unconfigured'; this.encodeQueueSize = 0; this._f = []; }
    configure(cfg){ this._cfg = cfg; this.state = 'configured'; }
    encode(frame){
      if (this.state !== 'configured') throw new DOMException('not configured', 'InvalidStateError');
      const c = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
      c.getContext('2d').drawImage(frame, 0, 0);
      this._f.push({ p: c.convertToBlob({ type: 'image/png' }), ts: frame.timestamp, dur: frame.duration });
      window.__kmShim.frames++; window.__kmShim.refs.push(frame);
    }
    async flush(){
      const pngs = await Promise.all(this._f.map(async f => b64(new Uint8Array(await (await f.p).arrayBuffer()))));
      const r = await window.__kmEncodeH264(pngs);
      r.chunks.forEach((ch, i) => {
        const f = this._f[i];
        const chunk = new EncodedVideoChunk({ type: ch.key ? 'key' : 'delta', timestamp: f.ts, duration: f.dur, data: dec(ch.data) });
        this._out(chunk, i === 0 ? { decoderConfig: { codec: this._cfg.codec, codedWidth: this._cfg.width, codedHeight: this._cfg.height, description: dec(r.avcC) } } : undefined);
      });
      this._f = [];
    }
    close(){ this.state = 'closed'; }
  }
  window.VideoEncoder = ShimVideoEncoder;
};

const browser = await chromium.launch({ executablePath: CHROME });
// このブラウザが H.264 に変換できるか（file:// は安全な文脈なので VideoEncoder が出る）
let NATIVE_H264 = false;
{
  const p = await browser.newPage();
  fs.writeFileSync(path.join(TMP, 'probe.html'), '<!doctype html><p>probe');
  await p.goto(pathToFileURL(path.join(TMP, 'probe.html')).href);
  NATIVE_H264 = await p.evaluate(async () => {
    if (typeof VideoEncoder === 'undefined') return false;
    try { return !!(await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: 1080, height: 1920, bitrate: 8e6, framerate: 30, avc: { format: 'avc' } })).supported; }
    catch (_) { return false; }
  });
  await p.close();
}
console.log(`H.264: ${NATIVE_H264 ? 'ブラウザの VideoEncoder' : 'ffmpeg（libx264）で代替（このブラウザは H.264 に変換できない）'}`);

/** 画面を開く。外部への要求はすべて数えて止める（検査9・#16・#25） */
async function open({ clock = false, shim = !NATIVE_H264 && VIDEO_OK, noEncoder = false, url = null, locale = 'ja-JP', allow = null } = {}){
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale, acceptDownloads: true });
  const page = await ctx.newPage();
  const errs = []; collectPageErrors(page, errs);
  page.on('console', m => { if (m.type() === 'error') errs.push('console.error: ' + m.text()); });
  const external = [];
  // allow(url) が返すものだけ通す（served・web のアプリ本体）。それ以外の外部への要求は数えて止める
  await page.route(/^(https?|wss?):/, r => { const a = allow && allow(r.request().url()); if (a) return a(r); external.push(r.request().url()); return r.abort(); });
  if (shim){ await page.exposeFunction('__kmEncodeH264', pngs => encodeWithFfmpeg(pngs)); await page.addInitScript(SHIM); }
  if (noEncoder) await page.addInitScript(() => { delete window.VideoEncoder; });
  if (clock) await page.clock.install();
  await page.goto(url || pathToFileURL(STUDIO).href);
  await page.evaluate(() => window.KOMA_READY);
  // 初回の案内（メニューを小さくする方法）は表示済みにしておく。400ms 後に出て、ほかの案内を上書きするため
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('koma-ui', JSON.stringify({ iconModeHinted: true })); });
  await page.reload();
  await page.evaluate(() => window.KOMA_READY);
  await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'v4' }); });
  return { ctx, page, errs, external };
}

/** 紙面の座標 → 画面の座標 */
const screenOf = (page, x, y) => page.evaluate(({ x, y }) => {
  const r = document.getElementById('stage').getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const t = VIEW.rot * Math.PI / 180, co = Math.cos(t), si = Math.sin(t);
  const dx = (x - PW() / 2) * VIEW.k, dy = (y - PH() / 2) * VIEW.k;
  return [cx + dx * co - dy * si, cy + dx * si + dy * co];
}, { x, y });

/** 紙面の座標 (x,y) から ms ミリ秒かけて (dx,dy) 動かし、同じ時間をかけて戻す */
async function slowDrag(page, x, y, dx, dy, ms){
  const k = await page.evaluate(() => VIEW.k);
  const [sx, sy] = await screenOf(page, x, y);
  const steps = Math.max(2, Math.round(ms / 33));
  await page.mouse.move(sx, sy); await page.mouse.down();
  for (let i = 1; i <= steps; i++){ await page.mouse.move(sx + dx * k * i / steps, sy + dy * k * i / steps); await page.waitForTimeout(33); }
  for (let i = steps - 1; i >= 0; i--){ await page.mouse.move(sx + dx * k * i / steps, sy + dy * k * i / steps); await page.waitForTimeout(33); }
  await page.mouse.up();
}
/** 人の操作の再現（§10-1）：コマに触れて形の編集に入り、辺のハンドルを掴んで動かして戻す。
 *  which='own' は触ったコマと隣が共有する辺、which=[i,j] はコマ i と j が共有する辺（触ったコマの辺でなくてもよい） */
async function humanEdgeDrag(page, panelIndex, which, dx, dy, ms = 1000){
  if (panelIndex !== null){
    const c = await page.evaluate(i => { const b = bbox(panelShape(i)); return [b.x + b.w * 0.3, b.y + b.h * 0.3]; }, panelIndex);
    const [px, py] = await screenOf(page, c[0], c[1]);
    await page.mouse.click(px, py);   // 触ったコマの形の編集に入る
  }
  await page.evaluate(() => Studio.FRAME.tool = 'edge');
  const h = await page.evaluate(which => {
    const e = Studio.RIG.edges.find(e => which === 'own' ? (e.panels.includes(Studio.FRAME.pi) && e.panels.length > 1)
      : (e.panels.length === 2 && e.panels.includes(which[0]) && e.panels.includes(which[1])));
    const a = Studio.RIG.nodes[e.a], b = Studio.RIG.nodes[e.b];
    return [(a.x + b.x) / 2, (a.y + b.y) / 2];
  }, which);
  await slowDrag(page, h[0], h[1], dx, dy, ms);
}

const workState = page => page.evaluate(() => JSON.stringify({ snap: snapshot(), undo: undoStack, redo: redoStack,
  hist: Studio.FRAME.hist.map(h => JSON.stringify(h.polys)), epoch: WORK_EPOCH }));

/** 記録から時刻 t の形を引く（試験側の独自実装。アプリの motionPlayer とは別に書く） */
function shapesAt(rec, t){
  const cur = JSON.parse(JSON.stringify(rec.initial));
  for (const e of rec.events){ if (e.t > t) break; Object.assign(cur, e.shapes); }
  return cur;
}
/** 作品そのものの形を操作層で置き換えて、PNG 書き出しを参照画像にする（アプリの動画用の描画を通さない） */
async function referencePng(page, shapes, file){
  const url = await page.evaluate(async shapes => {
    for (const [panelId, points] of Object.entries(shapes)){
      const r = await KomaAPI.call('reshapePanel', { panelId, points, link: false });
      if (!r.ok) return 'ERR ' + r.error.code + ' ' + r.error.message;
    }
    const r = await KomaAPI.call('export', { what: 'png', inline: true });
    return r.ok ? r.dataUrl : 'ERR ' + r.error.code;
  }, shapes);
  if (!url.startsWith('data:')) throw new Error('参照画像を作れません: ' + url);
  fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
}
async function saveDownload(page, clickSel, dest){
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(clickSel)]);
  await dl.saveAs(dest);
  return dl.suggestedFilename();
}
const ffprobe = file => JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-count_frames', '-of', 'json', file]).stdout);
function extractFrames(file, dir){
  fs.mkdirSync(dir, { recursive: true });
  const r = run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-fps_mode', 'passthrough', path.join(dir, '%05d.png')]);
  if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr);
  return fs.readdirSync(dir).filter(f => f.endsWith('.png')).length;
}
/* Pillow での画素の検査。spec は JSON で渡す */
const PY = String.raw`
import sys, json, glob, os
from PIL import Image, ImageChops, ImageStat
spec = json.loads(sys.argv[1])
def load(p): return Image.open(p).convert('RGB')
def diffstat(a, b, box=None):
    if box: a = a.crop(tuple(box)); b = b.crop(tuple(box))
    d = ImageChops.difference(a, b)
    r, g, bb = d.split()
    m = ImageChops.lighter(ImageChops.lighter(r, g), bb)
    h = m.histogram()
    return {'mean': round(sum(ImageStat.Stat(d).mean) / 3, 3), 'big': round(sum(h[48:]) / (m.width * m.height), 6), 'max': max(i for i, v in enumerate(h) if v)}
def near(img, rgb, tol):
    masks = [ch.point(lambda v, c=c: 255 if abs(v - c) <= tol else 0) for ch, c in zip(img.split(), rgb)]
    return ImageChops.multiply(ImageChops.multiply(masks[0], masks[1]), masks[2]).histogram()[255]
out = {}
frames = sorted(glob.glob(os.path.join(spec['dir'], '*.png')))
out['n'] = len(frames)
f0 = load(frames[0]); out['size'] = [f0.width, f0.height]
if spec.get('first'): out['first'] = diffstat(f0, load(spec['first']).crop((0, 0, f0.width, f0.height)))
colors = spec.get('colors', {})
out['colorHits'] = {k: 0 for k in colors}
out['whiteMin'] = [255, 255, 255]
fixed = []
for i, p in enumerate(frames):
    im = f0 if i == 0 else load(p)
    for k, rgb in colors.items(): out['colorHits'][k] += near(im, rgb, spec.get('tol', 40))
    for box in spec.get('white', []):
        ex = ImageStat.Stat(im.crop(tuple(box))).extrema
        out['whiteMin'] = [min(out['whiteMin'][c], ex[c][0]) for c in range(3)]
    if spec.get('fixedBox'): fixed.append(diffstat(im, f0, spec['fixedBox']))
out['fixedWorst'] = max(fixed, key=lambda s: s['mean']) if fixed else None
out['fixedWorstBig'] = max((s['big'] for s in fixed), default=None)
out['refs'] = {k: diffstat(load(frames[int(k)]), load(v).crop((0, 0, f0.width, f0.height))) for k, v in spec.get('refs', {}).items()}
out['regionMean'] = {k: [round(x, 1) for x in ImageStat.Stat(load(frames[int(v[0])]).crop(tuple(v[1]))).mean] for k, v in spec.get('regions', {}).items()}
if spec.get('other'):
    others = sorted(glob.glob(os.path.join(spec['other'], '*.png')))
    out['otherN'] = len(others)
    out['otherWorst'] = max((diffstat(load(a), load(b))['mean'] for a, b in zip(frames, others)), default=None)
print(json.dumps(out))
`;
function analyze(spec){
  const r = run('python3', ['-c', PY, JSON.stringify(spec)]);
  if (r.status !== 0) throw new Error('Pillow: ' + r.stderr);
  return JSON.parse(r.stdout);
}
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
/** 動画に映ってはいけない色：アクセント色（--ac の昼夜）と、編集用の表示の色（CANVAS_UI） */
const UI_COLORS = {
  acDay: hex('#2c63cf'), acNight: hex('#5b8def'),
  sel: hex('#ec4899'), selPanel: hex('#2563eb'), selText: hex('#c2410c'), selFigure: hex('#7e22ce'),
  rigShared: hex('#38bdf8'), rigOwn: hex('#f59e0b'), badgeEdit: [178, 46, 107],
};
// 試験の絵の色（上の色から十分に離す）
const ART_A = '#14532d', ART_B = '#7f1d1d';

try {
  /* ================= 段階1〜3 ================= */
  const { ctx, page, errs, external } = await open();
  // 前準備：コマ3に画像、コマ2に吹き出し、作品名
  await page.evaluate(async ({ a }) => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d'); g.fillStyle = a; g.fillRect(0, 0, 64, 64);
    await KomaAPI.call('setPanel', { panelId: state.panels[3].id, imageDataUrl: c.toDataURL('image/png') });
    await KomaAPI.call('balloon', { action: 'add', type: 'bubble', panelId: state.panels[2].id, text: '録画前の台詞' });
    await KomaAPI.call('setPage', { title: 'テスト作品', showTitle: false });
  }, { a: ART_A });
  check(await page.evaluate(() => (state.panels[3].layers || []).some(L => L.kind === 'image') && state.objects.length === 1), '（前準備：コマ3に画像、コマ2に吹き出し）');
  const ids = await page.evaluate(() => state.panels.map(p => p.id));
  const before = await workState(page);
  const ref0 = path.join(TMP, 'ref-start.png');
  {
    const url = (await page.evaluate(() => KomaAPI.call('export', { what: 'png', inline: true }))).dataUrl;
    fs.writeFileSync(ref0, Buffer.from(url.split(',')[1], 'base64'));
  }
  check(await workState(page) === before, '（PNG 書き出しは作品を変えない）');

  console.log('--- 段階1 録画（#1〜#6） ---');
  await page.evaluate(() => Studio.recEnter());
  check(await page.evaluate(() => !document.getElementById('rec-bar').hidden && document.body.classList.contains('rec-mode')), '録画モードに入ると録画の帯が出る');
  await page.click('#rec-start');
  check(await page.evaluate(() => Studio.REC.phase === 'recording'), '「録画開始」で記録を始める');
  const remain = await page.evaluate(() => document.getElementById('rec-time').textContent);
  check(/残り\s*60\s*秒/.test(remain), 'R5 残り時間を表示する', remain);

  // コマ0（いちばん上）に触れ、コマ1と共有する下の辺を 1 秒かけて下へ 200px 動かし、1 秒かけて戻す
  await humanEdgeDrag(page, 0, 'own', 0, 200, 1000);
  // コマ0を編集中のまま、接していないコマ1・2の境目の辺を掴もうとする（固定なので動かない）
  const i12 = await page.evaluate(ids => [state.panels.findIndex(p => p.id === ids[1]), state.panels.findIndex(p => p.id === ids[2])], ids);
  await humanEdgeDrag(page, null, i12, 0, 150, 500);

  // R1：切替UIが出ていない（形の編集の帯・左のパレットとも）
  const ui = await page.evaluate(() => {
    const vis = id => { const e = document.getElementById(id); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none'; };
    return { hud: vis('frame-hud'), share: vis('hud-share'), free: vis('hud-free'), howS: vis('how-share'), howF: vis('how-free'),
      whole: vis('hud-whole'), mode: Studio.FRAME.mode, active: Studio.FRAME.active };
  });
  check(ui.hud && ui.active && !ui.share && !ui.free && !ui.howS && !ui.howF, 'R1 録画中は「境界を共有」／「自由に重ねる」の切替UIを出さない', JSON.stringify(ui));
  check(ui.mode === 'share' && !ui.whole, 'R1 録画中は「境界を共有」に固定し、コマ全体の道具も出さない', JSON.stringify(ui));
  await page.evaluate(() => window.setFrameMode('free'));
  check(await page.evaluate(() => Studio.FRAME.mode) === 'share', 'R1 動かし方を切り替える関数を呼んでも「境界を共有」のまま');

  // R4：画像・文字・ページ・コマ・Undo が効かない
  const probe = () => page.evaluate(() => JSON.stringify({ cur: state.cur, n: state.panels.length, pages: state.pages.length,
    scale: (state.panels[3].layers || []).map(L => L.scale), objs: state.objects.map(o => [o.text, o.x, o.y]) }));
  const w0 = await probe();
  const api = await page.evaluate(async () => {
    const out = {};
    for (const [verb, args] of [['setPanel', { panelId: state.panels[3].id, prompt: 'x' }], ['pages', { action: 'add' }],
      ['reshapePanel', { panelId: state.panels[0].id, action: 'delete' }], ['undo', {}], ['balloon', { action: 'add', type: 'bubble', text: 'x' }]]){
      const r = await KomaAPI.call(verb, args); out[verb] = r.ok ? 'OK' : r.error.code;
    }
    return out;
  });
  check(Object.values(api).every(c => c === 'RECORDING'), 'R4 録画中は操作層の編集・ページ・コマ・Undo を断る（RECORDING）', JSON.stringify(api));
  const c3 = await page.evaluate(() => { const b = bbox(panelShape(3)); return [b.x + b.w / 2, b.y + b.h / 2]; });
  const [s3x, s3y] = await screenOf(page, c3[0], c3[1]);
  await page.mouse.move(s3x, s3y); await page.mouse.wheel(0, -300);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Delete'); await page.keyboard.press('PageDown');
  for (const sel of ['#btn-undo', '#strip .pg', '[data-add]', '#tpl-grid button', '#ex-open']){
    const box = await page.evaluate(sel => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null; }, sel);
    if (box) await page.mouse.click(box[0], box[1]);
  }
  const ob = await page.evaluate(() => { const o = state.objects[0]; return [o.x + o.w / 2, o.y + o.h / 2]; });
  const [obx, oby] = await screenOf(page, ob[0], ob[1]);
  await page.mouse.dblclick(obx, oby); await page.keyboard.type('abc');
  const w1 = await probe();
  check(w0 === w1, 'R4 録画中は画面からも画像の拡大・文字の入力・ページの切替・追加・コマの変更・Undo が効かない', `${w0} → ${w1}`);
  check(await page.evaluate(() => Studio.REC.phase === 'recording'), 'R4 （録画は続いている）');

  await page.click('#rec-stop');
  const rec = await page.evaluate(() => Studio.REC.record);
  check(!!rec && rec.events.length > 10, '停止すると記録が残る', rec ? `events=${rec.events.length} duration=${rec.duration}` : 'null');

  // R2：共有する辺が、どの時刻でも離れない（コマ0の下辺＝コマ1の上辺）
  let shared = true, moved = false;
  { const cur = { ...rec.initial };
    for (const e of rec.events){
      Object.assign(cur, e.shapes);
      const a = cur[ids[0]], b = cur[ids[1]];
      if (!(a[3][1] === b[0][1] && a[2][1] === b[1][1] && a[3][0] === b[0][0] && a[2][0] === b[1][0])) shared = false;
      if (Math.abs(a[2][1] - rec.initial[ids[0]][2][1]) > 0.05) moved = true;
    } }
  check(moved, 'R2 （コマ0の下辺が実際に動いた）');
  check(shared, 'R2 隣のコマ（コマ1）が追従し、共有する辺がどの時刻でも一致する（隙間も重なりもない）');
  const touched = new Set(rec.events.flatMap(e => Object.keys(e.shapes)));
  check(touched.has(ids[0]) && touched.has(ids[1]), 'R2 記録には動かしたコマと追従したコマの両方が入る', JSON.stringify([...touched]));
  check(!touched.has(ids[2]) && !touched.has(ids[3]), 'R3 触ったコマと隣以外の固定コマ（2・3）は、掴もうとしても一度も動かない', JSON.stringify([...touched]));
  check(rec.duration >= 2400 && rec.duration < 60000, '記録の長さ（3秒ほどの操作）', String(rec.duration));
  const recBytes = JSON.stringify(rec).length;
  console.log(`  記録の大きさ ${(recBytes / 1024).toFixed(1)}KB（${rec.events.length}件・${(rec.duration / 1000).toFixed(2)}秒）`);

  // R6：作品データ・Undo履歴が録画開始前と完全に一致
  check(await workState(page) === before, 'R6 停止後、作品データ・Undo履歴・形の履歴が録画開始前と完全に一致する（検査6）');

  console.log('--- 段階2 プレビュー ---');
  {
    await page.click('#rec-play');
    check(await page.evaluate(() => !!Studio.REC.play && !document.getElementById('rec-pause').hidden), '「プレビュー」で再生が始まる');
    await page.waitForFunction(() => !Studio.REC.play, null, { timeout: 15000 });
    check(await page.evaluate(() => !document.getElementById('rec-play').hidden), '記録の長さだけ再生して止まる');
    check(await workState(page) === before, 'プレビューは作品を変えない');
  }

  console.log('--- 段階3 MP4（#7〜#14） ---');
  let mp4A = null;
  if (VIDEO_OK){
    mp4A = path.join(TMP, 'a.mp4');
    const name = await saveDownload(page, '#rec-mp4', mp4A);
    check(name === 'テスト作品_p01.mp4', 'ファイル名は「作品名_ページ番号.mp4」', name);
    check(await workState(page) === before, 'MP4 の書き出しは作品を変えない');
    const shimInfo = await page.evaluate(() => window.__kmShim ? { frames: window.__kmShim.frames, open: window.__kmShim.refs.filter(f => f.format !== null).length } : null);
    if (shimInfo) check(shimInfo.frames > 0 && shimInfo.open === 0, 'VideoFrame は使い終わるたびに閉じる（§12-4）', JSON.stringify(shimInfo));

    // 検査1：形式・長さ・寸法・フレームレート（ffprobe）
    const pr = ffprobe(mp4A);
    const v = pr.streams.find(s => s.codec_type === 'video');
    const expect = Math.max(1, Math.round(rec.duration * 30 / 1000));
    check(/mp4/.test(pr.format.format_name) && v.codec_name === 'h264' && pr.streams.length === 1, '#7 検査1 出力は MP4（H.264）・音声なし', `${pr.format.format_name} ${v.codec_name} ${v.profile} streams=${pr.streams.length}`);
    check(v.width === 1080 && v.height === 1920, '#9 検査1 寸法が判型の書き出し解像度（1080×1920）', `${v.width}×${v.height}`);
    check(v.r_frame_rate === '30/1' && v.avg_frame_rate === '30/1', '検査1 フレームレート 30fps', `${v.r_frame_rate} ${v.avg_frame_rate}`);
    const dur = +pr.format.duration * 1000;
    check(Math.abs(+v.nb_read_frames - expect) <= 1 && Math.abs(dur - rec.duration) <= 1000 / 30 + 1, '#8 検査1 長さが記録の長さと一致（±1フレーム）',
      `frames=${v.nb_read_frames} (期待 ${expect}) duration=${dur.toFixed(1)}ms 記録=${rec.duration}ms`);

    // 検査2〜5：フレームを抜き出して画素を比べる
    const dirA = path.join(TMP, 'frames-a');
    const nA = extractFrames(mp4A, dirA);
    // 参照画像：作品そのものの形を操作層で置き換えて PNG 書き出し（アプリの動画用の描画を通さない）
    const refs = {};
    const idxs = [...new Set([0, Math.round(nA * 0.2), Math.round(nA * 0.35), Math.round(nA * 0.5), Math.round(nA * 0.8), nA - 1])].filter(i => i >= 0 && i < nA);
    for (const i of idxs){ const f = path.join(TMP, `ref-${i}.png`); await referencePng(page, shapesAt(rec, i * 1000 / 30), f); refs[i] = f; }
    await referencePng(page, rec.initial, path.join(TMP, 'ref-restore.png'));
    // 固定コマ（2・3）の領域と、紙の余白
    const boxes = await page.evaluate(ids => {
      const b = i => bbox(panelShape(state.panels.findIndex(p => p.id === ids[i])));
      const b2 = b(2), b3 = b(3), m = state.margin;
      return { fixed: [Math.floor(b2.x) + 4, Math.floor(b2.y) + 4, Math.ceil(b3.x + b3.w) - 4, Math.ceil(b3.y + b3.h) - 4],
        white: [[4, 4, Math.max(8, Math.floor(m) - 4), Math.max(8, Math.floor(m) - 4)], [PW() - Math.max(8, Math.floor(m) - 4), 4, PW() - 4, Math.max(8, Math.floor(m) - 4)]],
        art: [Math.floor(b3.x + b3.w * 0.4), Math.floor(b3.y + b3.h * 0.4), Math.floor(b3.x + b3.w * 0.6), Math.floor(b3.y + b3.h * 0.6)] };
    }, ids);
    const A = analyze({ dir: dirA, first: ref0, colors: UI_COLORS, tol: 40, white: boxes.white, fixedBox: boxes.fixed, refs, regions: { art: [0, boxes.art] } });
    console.log('  画素の検査:', JSON.stringify({ first: A.first, colorHits: A.colorHits, whiteMin: A.whiteMin, fixedWorst: A.fixedWorst, refs: A.refs, art: A.regionMean.art }));
    check(A.first.mean < MP4_MEAN_MAX && A.first.big < MP4_BIG_MAX, '#10 検査2 最初のフレームが、録画開始時のページのPNG書き出しと一致（圧縮の誤差の範囲）', JSON.stringify(A.first));
    check(A.colorHits.acDay === 0 && A.colorHits.acNight === 0, '#11 検査3 全フレームでアクセント色（--ac の昼夜）の画素が0', JSON.stringify(A.colorHits));
    check(Object.values(A.colorHits).every(v => v === 0), '#11 検査3 全フレームで編集用の表示の色（ハンドル・選択・錠）の画素が0', JSON.stringify(A.colorHits));
    check(Object.values(A.refs).every(s => s.mean < MP4_MEAN_MAX && s.big < MP4_BIG_MAX), '#11 検査3 抜き出したフレームが、同じ形の作品のPNG書き出しと一致（編集用の表示が何も足されていない）', JSON.stringify(A.refs));
    check(A.whiteMin.every(v => v >= 250), '#12 検査4 紙面の余白が全フレームで純白（#ffffff・圧縮の誤差の範囲）', JSON.stringify(A.whiteMin));
    check(A.fixedWorst.mean < 0.5 && A.fixedWorstBig < 0.0005, '#13 検査5 固定されて動かなかったコマ（2・3）の領域が全フレームで変わらない', JSON.stringify(A.fixedWorst));
    check(A.n === nA && nA === +v.nb_read_frames, '（抜き出したフレーム数）', `${A.n}`);
    const art = A.regionMean.art, want = hex(ART_A);
    check(art.every((c, k) => Math.abs(c - want[k]) < 12), '（コマ3の絵が写っている）', JSON.stringify(art));
    if (EVID){
      fs.mkdirSync(EVID, { recursive: true });
      fs.copyFileSync(mp4A, path.join(EVID, 'motion-record.mp4'));
      fs.writeFileSync(path.join(EVID, 'ffprobe.json'), JSON.stringify(pr, null, 2));
      for (const i of idxs) fs.copyFileSync(path.join(dirA, String(i + 1).padStart(5, '0') + '.png'), path.join(EVID, `frame-${String(i).padStart(3, '0')}.png`));
      fs.writeFileSync(path.join(EVID, 'pixel-check.json'), JSON.stringify(A, null, 2));
    }
  }

  console.log('--- 段階4 記録ファイル（#20〜#26） ---');
  {
    const recFile = path.join(TMP, 'a.komarec.json');
    const name = await saveDownload(page, '#rec-save', recFile);
    check(name === 'テスト作品_p01_motion.komarec.json', '#20 「記録を保存」で記録ファイルがダウンロードされる（作品名_ページ番号_motion.komarec.json）', name);
    const text = fs.readFileSync(recFile, 'utf8');
    const saved = JSON.parse(text);
    check(saved.format === 'komacut-motion' && saved.formatVersion === 1 && JSON.stringify(saved.panelIds) === JSON.stringify(ids)
      && Object.keys(saved).sort().join() === 'appVersion,duration,events,format,formatVersion,initial,pageId,panelIds,size', '記録ファイルの中身は §5-1 の項目だけ', Object.keys(saved).join());
    check(!/data:|https?:/.test(text), '記録ファイルに画像・URL は入らない');
    if (EVID) fs.copyFileSync(recFile, path.join(EVID, 'motion-record.komarec.json'));

    // 読み込み（撮り直してから読み込む＝記録を捨てた状態から戻せる）
    await page.click('#rec-retake');
    const w0 = await workState(page);
    await page.setInputFiles('#rec-file', recFile);
    await page.waitForFunction(() => Studio.REC.phase === 'review' && !!Studio.REC.record, null, { timeout: 5000 });
    check(JSON.stringify(await page.evaluate(() => Studio.REC.record)) === JSON.stringify(rec), '保存した記録ファイルを読み込むと同じ記録になる');
    check(await workState(page) === w0, '#26 記録ファイルを読み込んでも作品データ・Undo履歴は変わらない');
    if (VIDEO_OK){
      // 検査10：保存 → 再読み込み → 書き出し。保存前の書き出しとフレーム単位で比べる
      const mp4B = path.join(TMP, 'b.mp4');
      await saveDownload(page, '#rec-mp4', mp4B);
      const dirB = path.join(TMP, 'frames-b'); extractFrames(mp4B, dirB);
      const B = analyze({ dir: path.join(TMP, 'frames-a'), other: dirB });
      check(B.otherN === B.n && B.otherWorst < 0.5, '#21 検査10 読み込んだ記録で書き出したMP4が、保存前の書き出しとフレーム単位で一致', JSON.stringify({ n: B.n, otherN: B.otherN, worst: B.otherWorst }));
    }
    // 検査11：コマの画像を差し替えてから読み込んでも使え、差し替え後の絵で書き出される
    await page.click('#rec-exit');
    await page.evaluate(async ({ b }) => {
      const c = document.createElement('canvas'); c.width = 64; c.height = 64;
      const g = c.getContext('2d'); g.fillStyle = b; g.fillRect(0, 0, 64, 64);
      const L = state.panels[3].layers.find(L => L.kind === 'image');
      await KomaAPI.call('setPanel', { panelId: state.panels[3].id, layerAction: 'delete', layerId: L.id });
      await KomaAPI.call('setPanel', { panelId: state.panels[3].id, imageDataUrl: c.toDataURL('image/png') });
      await KomaAPI.call('balloon', { action: 'set', balloonId: state.objects[0].id, text: '直した台詞' });
    }, { b: ART_B });
    const w1 = await workState(page);
    await page.evaluate(() => Studio.recEnter());
    await page.setInputFiles('#rec-file', recFile);
    await page.waitForFunction(() => Studio.REC.phase === 'review' && !!Studio.REC.record, null, { timeout: 5000 });
    check(JSON.stringify(await page.evaluate(() => Studio.REC.record)) === JSON.stringify(rec), '#22 コマの画像・文字を変えた後でも記録ファイルを読み込める（同じ記録になる）');
    check(await workState(page) === w1, '#26 （読み込みは作品を変えない）');
    if (VIDEO_OK){
      const mp4C = path.join(TMP, 'c.mp4');
      await saveDownload(page, '#rec-mp4', mp4C);
      const dirC = path.join(TMP, 'frames-c'); const nC = extractFrames(mp4C, dirC);
      const artBox = await page.evaluate(ids => { const b = bbox(panelShape(state.panels.findIndex(p => p.id === ids[3])));
        return [Math.floor(b.x + b.w * 0.4), Math.floor(b.y + b.h * 0.4), Math.floor(b.x + b.w * 0.6), Math.floor(b.y + b.h * 0.6)]; }, ids);
      const C = analyze({ dir: dirC, regions: { first: [0, artBox], last: [nC - 1, artBox] } });
      const want = hex(ART_B);
      check([C.regionMean.first, C.regionMean.last].every(m => m.every((c, k) => Math.abs(c - want[k]) < 12)), '#22 検査11 書き出した動画に差し替え後の画像が写る', JSON.stringify(C.regionMean));
      if (EVID) fs.copyFileSync(path.join(dirC, '00001.png'), path.join(EVID, 'after-art-change-frame-000.png'));
    }

    // 検査12：照合による拒否（コマを足した・ページが無い・判型が違う）
    const tryLoad = async file => {
      await page.evaluate(() => { document.getElementById('msg').textContent = ''; });
      const before = await page.evaluate(() => JSON.stringify(Studio.REC.record));
      await page.setInputFiles('#rec-file', file);
      await page.waitForFunction(() => !!document.getElementById('msg').textContent, null, { timeout: 5000 }).catch(() => {});
      return page.evaluate(b => ({ same: JSON.stringify(Studio.REC.record) === b, msg: (document.getElementById('msg') || {}).textContent || '' }), before);
    };
    await page.click('#rec-exit');
    // 最後のコマを左半分に縮めて空きを作り、そこへコマを1つ足す
    const added = await page.evaluate(async () => {
      const p = state.panels[state.panels.length - 1], q = p.poly;
      const xs = q.map(v => v[0]), ys = q.map(v => v[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), xm = (x0 + x1) / 2;
      const r1 = await KomaAPI.call('reshapePanel', { panelId: p.id, link: false, points: [[x0, y0], [xm, y0], [xm, y1], [x0, y1]] });
      const r2 = await KomaAPI.call('reshapePanel', { action: 'add', points: [[xm + 0.02, y0], [x1, y0], [x1, y1], [xm + 0.02, y1]] });
      return { n: state.panels.length, r1: r1.ok || r1.error.code, r2: r2.ok || r2.error.code };
    });
    const addN = added.n;
    await page.evaluate(() => Studio.recEnter());
    const rejAdd = await page.evaluate(t => Studio.recLoadText(t), text);
    check(addN === 5 && !rejAdd.ok && rejAdd.code === 'MOTION_PANELS_CHANGED' && /コマの構成が変わったページ/.test(rejAdd.message), '#23 検査12 コマを1つ足したページでは読み込まれず、理由を表示する', JSON.stringify({ added, rejAdd }));
    const ui12 = await tryLoad(recFile);
    check(ui12.same && /コマの構成が変わったページ/.test(ui12.msg), '#23 （画面から読み込んでも同じ理由が出て、記録は変わらない）', JSON.stringify(ui12));
    const noPage = JSON.stringify({ ...saved, pageId: 'pg-none' });
    const rejPage = await page.evaluate(t => Studio.recLoadText(t), noPage);
    check(!rejPage.ok && rejPage.code === 'MOTION_NO_PAGE' && /記録の対象ページがありません/.test(rejPage.message), '#23 存在しないページの記録は読み込まれない', JSON.stringify(rejPage));
    const bigger = JSON.stringify({ ...saved, size: { w: 1080, h: 1080 } });
    await page.click('#rec-exit');
    await page.evaluate(async () => { await KomaAPI.call('undo'); await KomaAPI.call('undo'); });   // 足したコマと縮めた形を戻す
    await page.evaluate(() => Studio.recEnter());
    const rejSize = await page.evaluate(t => Studio.recLoadText(t), bigger);
    check(!rejSize.ok && rejSize.code === 'MOTION_SIZE_MISMATCH', '#23 判型の違う記録は読み込まれない', JSON.stringify(rejSize));

    // 検査13：細工したファイルの拒否。外部への要求が0件
    const ext0 = external.length;
    const bad = {
      '余計な項目': { ...saved, script: 'alert(1)' },
      '座標にURL文字列': { ...saved, events: [{ t: 0, shapes: { [ids[0]]: [['https://example.com/x.png', 0], [1, 0], [1, 1], [0, 1]] } }] },
      '座標に data:': { ...saved, initial: { ...saved.initial, [ids[0]]: [['data:image/png;base64,AAAA', 0], [1, 0], [1, 1], [0, 1]] } },
      'duration 60,001': { ...saved, duration: 60001 },
      '時刻の逆行': { ...saved, events: [{ t: 20, shapes: saved.events[0].shapes }, { t: 10, shapes: saved.events[0].shapes }] },
      '未知の formatVersion': { ...saved, formatVersion: 2 },
      '件数の上限超え': { ...saved, events: Array.from({ length: 20001 }, (_, i) => ({ t: i, shapes: saved.events[0].shapes })), duration: 60000 },
      '数値でない寸法': { ...saved, size: { w: '1080', h: 1920 } },
    };
    const results = {};
    // 例外で止まったものは「拒否できた」と数えない（検査で断ったときだけ MOTION_* の理由が返る）
    const loadCode = t => page.evaluate(t => { try { const r = Studio.recLoadText(t); return r.ok ? 'ACCEPTED' : r.code; } catch (e) { return 'THREW ' + e.message; } }, t);
    for (const [k, v] of Object.entries(bad)) results[k] = await loadCode(JSON.stringify(v));
    const huge = '{"format":"komacut-motion","pad":"' + 'x'.repeat(9 * 1024 * 1024) + '"}';
    results['大きすぎるファイル'] = await loadCode(huge);
    const fileHuge = path.join(TMP, 'huge.komarec.json'); fs.writeFileSync(fileHuge, huge);
    const uiHuge = await tryLoad(fileHuge);
    check(Object.values(results).every(c => /^MOTION_/.test(c)), '#24 検査13 細工したファイル（余計な項目・URL・data:・duration 60,001・時刻の逆行・未知の版・上限超え）をすべて拒否する', JSON.stringify(results));
    check(uiHuge.same && /大きすぎ/.test(uiHuge.msg), '#24 （画面から大きすぎるファイルを読み込んでも拒否し、理由を出す）', JSON.stringify(uiHuge));
    check(external.length === ext0, '#25 検査13 記録ファイルの読み込みを通して、外部への要求が0件', external.slice(ext0).join(' '));
  }

  console.log('--- 段階5 操作層（export の mp4／motion） ---');
  {
    // 最初の録画の記録を読み込み直してから録画モードを出る（録画モードを出ても記録は残る）
    const loaded = await page.evaluate(t => Studio.recLoadText(t), JSON.stringify(rec));
    await page.click('#rec-exit');
    const w0 = await workState(page);
    const recNow = await page.evaluate(() => Studio.REC.record);
    check(loaded.ok && JSON.stringify(recNow) === JSON.stringify(rec), '（録画モードを出ても、読み込んだ記録は残る）', JSON.stringify(loaded));
    const r = await page.evaluate(async () => {
      const out = {};
      const m = await KomaAPI.call('export', { what: 'motion' });
      out.motion = m.ok ? { name: m.name, mime: m.mime } : m.error.code;
      out.badOther = (await KomaAPI.call('export', { what: 'png', motion: {} })).error?.code;
      out.badType = (await KomaAPI.call('export', { what: 'mp4', motion: 5 })).error?.code;
      out.badFile = (await KomaAPI.call('export', { what: 'mp4', motion: { format: 'komacut-motion' } })).error?.code;
      out.badJson = (await KomaAPI.call('export', { what: 'mp4', motion: '{not json' })).error?.code;
      return out;
    });
    check(r.motion && r.motion.name === 'テスト作品_p01_motion.komarec.json', 'export what:motion で画面の記録を記録ファイルの形で取り出せる', JSON.stringify(r.motion));
    check(r.badOther === 'BAD_MOTION' && r.badType === 'BAD_MOTION' && r.badFile === 'MOTION_BAD_FILE' && r.badJson === 'MOTION_BAD_FILE', 'motion の渡し間違い・壊れた記録は機械可読なエラーで断る', JSON.stringify(r));
    if (VIDEO_OK){
      for (const form of ['object', 'string']){
        const x = await page.evaluate(async ({ rec, form }) => {
          const res = await KomaAPI.call('export', { what: 'mp4', motion: form === 'string' ? JSON.stringify(rec) : rec, inline: true });
          return res.ok ? { ...res, dataUrl: res.dataUrl.slice(0, 40), b64: res.dataUrl.split(',')[1] } : res;
        }, { rec: recNow, form });
        const f = path.join(TMP, `api-${form}.mp4`);
        if (x.ok) fs.writeFileSync(f, Buffer.from(x.b64, 'base64'));
        const pr = x.ok ? ffprobe(f) : null, v = pr && pr.streams[0];
        check(x.ok && x.mime === 'video/mp4' && x.frames === Math.max(1, Math.round(recNow.duration * 30 / 1000)) && v && v.codec_name === 'h264' && +v.nb_read_frames === x.frames,
          `#15 export what:'mp4' に記録（${form === 'object' ? 'オブジェクト' : 'JSON 文字列'}）を渡すと MP4 を返す`, x.ok ? `${x.name} ${x.frames}frames ${x.codec} ${v && v.codec_name}` : JSON.stringify(x.error));
      }
    }
    check(await workState(page) === w0, '操作層からの書き出しも作品と Undo 履歴を変えない');
  }

  check(external.length === 0, '#16 検査9 録画から書き出しまでの全操作を通して、外部への要求が0件', external.join(' '));
  check(errs.length === 0, 'ページの例外・警告・コンソールエラーなし', errs.join(' / '));
  await ctx.close();

  console.log('--- #15 3環境（served・web）で録画から書き出しまで ---');
  {
    const html = fs.readFileSync(STUDIO);
    const session = path.join(TMP, 'serve-session.json');
    const srv = createServer({ studio: STUDIO, sessionFile: session });
    const addr = await srv.listen(0);
    const envs = [
      ['served（koma serve）', { url: `http://127.0.0.1:${addr.port}/?token=${srv.token}`, allow: u => (new URL(u).host === `127.0.0.1:${addr.port}` ? r => r.continue() : null) }],
      ['web（配布サイト）', { url: 'https://komacut.example/app/', allow: u => (u === 'https://komacut.example/app/' ? r => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }) : null) }],
    ];
    for (const [label, opt] of envs){
      const { ctx, page, errs, external } = await open(opt);
      const revBefore = label.startsWith('served') ? await (await fetch(`http://127.0.0.1:${addr.port}/api/rev`)).json() : null;
      const w0 = await workState(page);
      await page.evaluate(() => Studio.recEnter());
      await page.click('#rec-start');
      await humanEdgeDrag(page, 0, 'own', 0, 160, 500);
      if (label.startsWith('served')) await page.waitForTimeout(1500);   // 同期の送信（700ms）より長く待つ
      const revMid = label.startsWith('served') ? await (await fetch(`http://127.0.0.1:${addr.port}/api/rev`)).json() : null;
      await page.click('#rec-stop');
      const rec = await page.evaluate(() => Studio.REC.record);
      check(!!rec && rec.events.length > 0, `#15 ${label}：録画できる`, rec ? `events=${rec.events.length}` : 'null');
      if (label.startsWith('served')) check(JSON.stringify(revBefore) === JSON.stringify(revMid), `#15 ${label}：録画中の形を同期サーバーへ送らない`, `${JSON.stringify(revBefore)} → ${JSON.stringify(revMid)}`);
      await page.click('#rec-play');
      await page.waitForFunction(() => !Studio.REC.play, null, { timeout: 15000 });
      if (VIDEO_OK){
        const f = path.join(TMP, `env-${label.slice(0, 3)}.mp4`);
        const name = await saveDownload(page, '#rec-mp4', f);
        const v = ffprobe(f).streams[0];
        check(v.codec_name === 'h264' && v.width === 1080 && v.height === 1920 && Math.abs(+v.nb_read_frames - Math.round(rec.duration * 30 / 1000)) <= 1, `#15 ${label}：MP4 を書き出せる`, `${name} ${v.codec_name} ${v.nb_read_frames}frames`);
      }
      await page.click('#rec-exit');
      check(await workState(page) === w0, `#15 ${label}：作品は録画前のまま`);
      check(external.length === 0, `#16 ${label}：外部への要求が0件`, external.join(' '));
      check(errs.length === 0, `${label}：ページの例外・警告なし`, errs.join(' / '));
      await ctx.close();
    }
    await srv.close?.();
  }

  console.log('--- #18 英語の文言 ---');
  {
    const { ctx, page, errs } = await open({ locale: 'en-US', shim: false, noEncoder: true });
    await page.evaluate(() => { try { document.getElementById('export-open')?.click(); } catch (_) {} });
    const txt = await page.evaluate(() => {
      const g = id => (document.getElementById(id) || {}).textContent || '';
      return { entry: g('ex-rec') };
    });
    await page.evaluate(() => Studio.recEnter());
    const ready = await page.evaluate(() => ({ start: document.getElementById('rec-start').textContent, exit: document.getElementById('rec-exit').textContent,
      load: document.getElementById('rec-load').textContent, status: document.getElementById('rec-status').textContent, time: document.getElementById('rec-time').textContent }));
    await page.click('#rec-start');
    const live = await page.evaluate(() => ({ stop: document.getElementById('rec-stop').textContent, status: document.getElementById('rec-status').textContent, time: document.getElementById('rec-time').textContent }));
    await page.click('#rec-stop');
    const done = await page.evaluate(() => ({ play: document.getElementById('rec-play').textContent, mp4: document.getElementById('rec-mp4').textContent, save: document.getElementById('rec-save').textContent, retake: document.getElementById('rec-retake').textContent }));
    await page.click('#rec-mp4');
    await page.waitForFunction(() => /not available/.test(document.getElementById('msg').textContent), null, { timeout: 5000 }).catch(() => {});
    const m = await page.evaluate(() => document.getElementById('msg').textContent);
    const all = JSON.stringify({ txt, ready, live, done, m });
    check(txt.entry === 'Record yourself moving the panels' && ready.start === '● Start recording' && live.stop === '■ Stop' && done.mp4 === 'Save as MP4' && done.save === 'Save recording' && done.retake === 'Record again',
      '#18 英語の画面では、録画の帯・ボタンが英語で出る', all);
    check(/Press “Start recording”/.test(ready.status) && /Recording:/.test(live.status) && /left/.test(live.time) && /not available/.test(m), '#18 状態・残り時間・非対応の案内も英語', all);
    check(!/[\u3040-\u30ff\u4e00-\u9fff]/.test(JSON.stringify({ ready, live, done, m })), '#18 （録画の帯に日本語が残っていない）', all);
    check(errs.length === 0, 'ページの例外・警告なし（英語）', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- 検査7 60秒で自動停止（時計を差し替えて早送り） ---');
  {
    const { ctx, page, errs } = await open({ clock: true, shim: false });
    await page.evaluate(() => { Studio.recEnter(); Studio.recStart(); });
    await page.clock.runFor(30000);
    const mid = await page.evaluate(() => ({ phase: Studio.REC.phase, time: document.getElementById('rec-time').textContent }));
    check(mid.phase === 'recording' && /残り\s*30\s*秒/.test(mid.time), '30秒の時点では録画中で、残り30秒と表示する', JSON.stringify(mid));
    await page.clock.runFor(29000);
    check(await page.evaluate(() => Studio.REC.phase) === 'recording', '59秒の時点ではまだ録画中');
    await page.clock.runFor(1500);
    const end = await page.evaluate(() => ({ phase: Studio.REC.phase, d: Studio.REC.record && Studio.REC.record.duration }));
    check(end.phase === 'review' && end.d === 60000, '#5 検査7 60秒で自動的に停止し、長さは60,000ミリ秒', JSON.stringify(end));
    check(errs.length === 0, 'ページの例外・警告なし（検査7）', errs.join(' / '));
    await ctx.close();
  }

  console.log('--- 検査8 非対応環境（#14） ---');
  for (const [label, opt] of [['VideoEncoder が無い', { shim: false, noEncoder: true }], ...(NATIVE_H264 ? [] : [['H.264 に対応しない（このブラウザそのまま）', { shim: false }]])]){
    const { ctx, page, errs } = await open(opt);
    await page.evaluate(() => { Studio.recEnter(); Studio.recStart(); });
    await page.waitForTimeout(200);
    await page.click('#rec-stop');
    check(await page.evaluate(() => { const save = document.getElementById('rec-save');
      return !document.getElementById('rec-play').hidden && (!save || !save.hidden); }), `#14 ${label}：録画とプレビュー・記録の保存は使える`);
    await page.click('#rec-mp4');
    await page.waitForFunction(() => /この環境では動画を書き出せません/.test((document.getElementById('msg') || {}).textContent || ''), null, { timeout: 5000 }).catch(() => {});
    const m = await page.evaluate(() => (document.getElementById('msg') || {}).textContent || '');
    check(/この環境では動画を書き出せません/.test(m), `#14 検査8 ${label}：「この環境では動画を書き出せません」と表示する`, m);
    check(errs.length === 0, `#14 検査8 ${label}：コンソールエラー・例外なし`, errs.join(' / '));
    await ctx.close();
  }
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\n${failures ? failures + ' failures' : 'ALL PASS'}（${((Date.now() - t0) / 1000).toFixed(1)}s）`);
process.exit(failures ? 1 : 0);
