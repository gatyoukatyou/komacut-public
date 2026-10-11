/**
 * 分離生成の回帰試験（#222）。
 *
 * 1コマの絵を「背景」と「人物（複数ならそれぞれ）」の別々の画像層として作る。
 * 偽の画像AI（Google generateContent）を立て、何回・どんな指示で届いたかと、
 * できた層の数・位置・透過で確かめる。画面の文言ではなく、GUIと同じ入口
 * （applyPlan / setPanel / assets action:batchStart）を通す。
 *
 * 見るもの
 *   - normalizeCast: 不正な cast を理由つきで断る。pos が無ければ人数に応じて自動
 *   - applyPlan: characters を cast に取り込む。single:true なら一枚絵（cast なし）。
 *     不正なときは作品もUndoも変えない
 *   - 生成: 背景1回＋人物の人数ぶん。背景は「人物なし」、人物は単色背景の指示。
 *     できた層は画像が 1+人数 枚で、人物は背景が透過し左右に振られる
 *   - 途中で失敗したら、作品にもUndoにも何も積まない
 *   - cast の無いコマは従来どおり 1回・画像層1枚
 *   - setPanel で cast を足す／外す。state と spec で往復できる
 *   - 層の空きが足りないときは、画像AIを呼ぶ前に断る
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/cast-separate-222.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import zlib from 'node:zlib';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

/* ---- 試験用のPNG：純マゼンタの地に、赤い被写体（縦長の長方形）。自前で符号化する ---- */
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function makePng(w, h) {
  const rows = [];
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(1 + w * 3);
    for (let x = 0; x < w; x++) {
      const inSubject = x >= w * 0.3 && x < w * 0.7 && y >= h * 0.2 && y < h * 0.9;
      const o = 1 + x * 3;
      if (inSubject) { row[o] = 200; row[o + 1] = 40; row[o + 2] = 40; }
      else { row[o] = 255; row[o + 1] = 0; row[o + 2] = 255; }
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const REPLY_B64 = makePng(96, 96).toString('base64');

/* ---- 偽Google。受け取った本文を残し、failAt(n) で n回目だけ500を返す ---- */
function fakeGoogle() {
  const reqs = [], fail = new Set();
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
        'Access-Control-Allow-Private-Network': 'true' });
      return res.end();
    }
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      reqs.push({ url: req.url, body: raw });
      const n = reqs.length;
      if (fail.has(n)) {
        fail.delete(n);
        res.writeHead(500, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'boom' } }));
      }
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { role: 'model',
        parts: [{ inlineData: { mimeType: 'image/png', data: REPLY_B64 } }] }, finishReason: 'STOP' }] }));
    });
  });
  return { reqs, server, failAt(n) { fail.add(n); },
           texts() { return reqs.map(r => { try { return JSON.parse(r.body).contents[0].parts.map(p => p.text || '').join(' '); } catch (_) { return ''; } }); } };
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const g = fakeGoogle();
await new Promise(r => g.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${g.server.address().port}`;
const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
const errs = []; collectPageErrors(page, errs);
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), {
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov: 'google', model: 'fake-img', key: 'test-key', base },
  noText: true, avoidIP: true, keepTpl: false
});
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
// file:// では、保存領域のキーと接続先（base）を、どの提供元でも使わない（#234・#255。画面の外から書かれたものと見分けられない）。
// 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
await page.evaluate(b => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'google', model: 'fake-img', apiKey: 'test-key', base: b }), base);
const call = (verb, args) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [verb, args]);
const idle = () => page.waitForFunction(() => typeof GEN !== 'undefined' && !GEN.batch && !batchGen.running, null, { timeout: 30000 });
const layerInfo = () => page.evaluate(() => state.panels.map(p => ({
  images: (p.layers || []).filter(L => L.kind === 'image').map(L => ({ sx: L.sx, scale: L.scale, src: L.src })),
  cast: p.cast || null })));
const undoDepth = () => page.evaluate(() => (typeof undoStack !== 'undefined' ? undoStack.length : -1));

console.log('\n--- 1. normalizeCast（検証と自動配置） ---');
{
  const r = await page.evaluate(() => ({
    none: normalizeCast(undefined), nul: normalizeCast(null), empty: normalizeCast([]),
    one: normalizeCast([{ prompt: 'a' }]),
    two: normalizeCast([{ prompt: 'a' }, { prompt: 'b' }]),
    three: normalizeCast([{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }]),
    keep: normalizeCast([{ prompt: 'a', pos: 'right' }, { prompt: 'b' }]),
    notArr: normalizeCast('x'), noPrompt: normalizeCast([{ pos: 'left' }]), blank: normalizeCast([{ prompt: '  ' }]),
    badPos: normalizeCast([{ prompt: 'a', pos: 'up' }]),
    tooMany: normalizeCast(Array.from({ length: MAX_CAST + 1 }, () => ({ prompt: 'a' }))) }));
  check(r.none.ok && r.none.cast.length === 0 && r.nul.cast.length === 0 && r.empty.cast.length === 0, '未指定・null・[] は一枚絵（空）');
  check(r.one.cast[0].pos === 'center', '1人は中央', JSON.stringify(r.one));
  check(r.two.cast.map(c => c.pos).join() === 'left,right', '2人は左右', JSON.stringify(r.two));
  check(r.three.cast.map(c => c.pos).join() === 'left,center,right', '3人は左・中央・右', JSON.stringify(r.three));
  check(r.keep.cast[0].pos === 'right', '指定した pos は変えない', JSON.stringify(r.keep));
  check(!r.notArr.ok && r.notArr.code === 'BAD_CAST', '配列でなければ BAD_CAST', JSON.stringify(r.notArr));
  check(!r.noPrompt.ok && r.noPrompt.code === 'BAD_CAST', 'prompt が無ければ BAD_CAST');
  check(!r.blank.ok && r.blank.code === 'BAD_CAST', '空白だけの prompt も BAD_CAST');
  check(!r.badPos.ok && r.badPos.code === 'BAD_CAST_POS' && /left/.test(r.badPos.hint), '不正な pos は BAD_CAST_POS（使える値を案内）', JSON.stringify(r.badPos));
  check(!r.tooMany.ok && r.tooMany.code === 'TOO_MANY_CAST', '人数の上限を超えると TOO_MANY_CAST', JSON.stringify(r.tooMany));
}

console.log('\n--- 2. applyPlan：characters を取り込む／single は一枚絵／不正は何も変えない ---');
{
  await call('applyTemplate', { templateId: 'v4', keepContent: false });
  const res = await call('applyPlan', { template: 'v4', panels: [
    { prompt: 'a classroom after school', characters: [{ prompt: 'a girl, long hair', pos: 'left' }, { prompt: 'a boy, short hair' }],
      lines: [{ kind: 'bubble', text: 'やあ' }] },
    { prompt: 'one full illustration of a cat on a sofa', single: true, characters: [{ prompt: 'ignored' }] },
    { prompt: 'a street', characters: [] },
    { prompt: 'a roof' }
  ] });
  check(res.ok, 'applyPlan が通る', JSON.stringify(res));
  const info = await layerInfo();
  check(info[0].cast && info[0].cast.length === 2 && info[0].cast[1].pos === 'right', 'コマ1：人物2人（2人目は自動で右）', JSON.stringify(info[0].cast));
  check(info[1].cast === null, 'コマ2：single:true は人物を無視して一枚絵', JSON.stringify(info[1].cast));
  check(info[2].cast === null && info[3].cast === null, 'characters が空・無いコマは一枚絵');
  const st = await call('state');
  check(st.panels[0].cast && st.panels[0].cast.length === 2, 'state に cast が出る', JSON.stringify(st.panels[0]));
  check(st.panels[1].cast === undefined, 'cast の無いコマは state に cast を出さない');

  const before = await page.evaluate(() => JSON.stringify(state.panels.map(p => [p.prompt, p.cast || null])));
  const d0 = await undoDepth();
  const bad = await call('applyPlan', { template: 'v4', panels: [
    { prompt: 'ok', characters: [{ prompt: 'x' }] }, { prompt: 'bad', characters: [{ prompt: 'y', pos: 'sideways' }] }, { prompt: 'c' }, { prompt: 'd' }] });
  const after = await page.evaluate(() => JSON.stringify(state.panels.map(p => [p.prompt, p.cast || null])));
  check(!bad.ok && bad.error.code === 'BAD_CAST_POS' && /2コマ目/.test(bad.error.message), '不正な pos は 2コマ目と分かる形で断る', JSON.stringify(bad));
  check(before === after, '断ったとき作品は1バイトも変わらない');
  check((await undoDepth()) === d0, '断ったときUndoを積まない');
}

console.log('\n--- 3. 生成：背景1回＋人物の人数ぶん。別々の画像層になる ---');
{
  const n = g.reqs.length;
  const res = await call('assets', { action: 'batchStart' });
  check(res.ok && res.started, 'batchStart が始まる', JSON.stringify(res));
  await page.waitForFunction(() => batchGen.running, null, { timeout: 5000 }).catch(() => {});
  await idle();
  const sent = g.reqs.length - n;
  // 対象：コマ1（背景＋人物2＝3回）、コマ2・3・4（一枚絵で各1回）
  check(sent === 3 + 3, '呼出はコマ1が3回＋残り3コマが各1回＝6回', `送信=${sent}`);
  const texts = g.texts().slice(n);
  check(/a classroom after school/.test(texts[0]) && /no people/.test(texts[0]), '1回目は背景（人物なしの指示つき）', texts[0]);
  check(!/a girl/.test(texts[0]), '背景の指示に人物の描写を混ぜない');
  check(/a girl, long hair/.test(texts[1]) && /magenta/i.test(texts[1]), '2回目は人物1（単色マゼンタ背景の指示つき）', texts[1]);
  check(/a boy, short hair/.test(texts[2]) && /magenta/i.test(texts[2]), '3回目は人物2（単色マゼンタ背景の指示つき）', texts[2]);
  check(!/classroom/.test(texts[1]) && !/classroom/.test(texts[2]), '人物の指示に背景の描写を混ぜない');
  check(/no text, no letters, no speech bubbles/.test(texts[0] + texts[1]), '「画像に文字を描かせない」は分離生成にも効く');
  check(!/no people/.test(texts[3]), '一枚絵のコマに「人物なし」を付けない', texts[3]);

  const info = await layerInfo();
  check(info[0].images.length === 3, 'コマ1：背景＋人物2＝画像層が3枚', `n=${info[0].images.length}`);
  check(info[1].images.length === 1 && info[2].images.length === 1, '一枚絵のコマは画像層1枚のまま');
  check(info[0].images[1].sx < 0 && info[0].images[2].sx > 0 && info[0].images[0].sx === 0, '人物は左・右に振られ、背景は動かさない', JSON.stringify(info[0].images.map(i => i.sx)));
  check(info[0].images[0].scale === 100 && info[0].images[1].scale < 100, '背景は全面、人物は小さめ', JSON.stringify(info[0].images.map(i => i.scale)));
  // 偽のAIは毎回同じ絵を返すので、背景（そのまま）と人物（抜いた後）の2種類になる
  check(new Set(info[0].images.map(i => i.src)).size === 2 && info[0].images[0].src !== info[0].images[1].src, '背景と人物は別の画像（人物は抜いた後の絵）');
  // 人物は背景が透過になっている（四隅が透明）。背景はマゼンタのまま
  const alpha = await page.evaluate(async (srcs) => {
    const out = [];
    for (const s of srcs) {
      const im = new Image(); await new Promise(r => { im.onload = r; im.src = s; });
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      out.push({ corner: d[3], center: d[((c.height >> 1) * c.width + (c.width >> 1)) * 4 + 3] });
    }
    return out;
  }, info[0].images.map(i => i.src));
  check(alpha[0].corner === 255, '背景の層は抜かない（不透明のまま）', JSON.stringify(alpha[0]));
  check(alpha[1].corner === 0 && alpha[1].center === 255, '人物1は背景が透明・被写体は残る', JSON.stringify(alpha[1]));
  check(alpha[2].corner === 0 && alpha[2].center === 255, '人物2は背景が透明・被写体は残る', JSON.stringify(alpha[2]));
}

console.log('\n--- 4. 途中で失敗したら何も積まない ---');
{
  await call('applyTemplate', { templateId: 'v4', keepContent: false });
  await call('applyPlan', { template: 'v4', panels: [
    { prompt: 'bg', characters: [{ prompt: 'p1' }, { prompt: 'p2' }] }, { prompt: '' }, { prompt: '' }, { prompt: '' }] });
  const d0 = await undoDepth();
  g.failAt(g.reqs.length + 3);        // 背景・人物1は成功、人物2で500
  await call('assets', { action: 'batchStart' });
  await idle();
  const info = await layerInfo();
  check(info[0].images.length === 0, '人物2で失敗 → コマに画像層を1枚も入れない（部分反映なし）', `n=${info[0].images.length}`);
  check((await undoDepth()) === d0, '失敗したときUndoを積まない', `before=${d0}`);
  const failed = await page.evaluate(() => batchGen.failed.map(f => f.code));
  check(failed.join() === 'GENERATE_FAILED', '失敗は GENERATE_FAILED として記録', failed.join());
}

console.log('\n--- 5. setPanel の cast と、spec・state の往復 ---');
{
  await call('applyTemplate', { templateId: 'v4', keepContent: false });
  const st = await call('state');
  const id = st.panels[0].id;
  const r1 = await call('setPanel', { panelId: id, prompt: 'park', cast: [{ prompt: 'a dog', pos: 'left' }] });
  check(r1.ok && r1.cast.length === 1 && r1.cast[0].pos === 'left', 'setPanel で cast を足せる', JSON.stringify(r1));
  const d0 = await undoDepth();
  const bad = await call('setPanel', { panelId: id, prompt: 'changed', cast: [{ prompt: 'x', pos: 'back' }] });
  check(!bad.ok && bad.error.code === 'BAD_CAST_POS', '不正な cast は断る', JSON.stringify(bad));
  check((await page.evaluate(() => state.panels[0].prompt)) === 'park', '断ったとき同時に渡した prompt も反映されない');
  check((await undoDepth()) === d0, '断ったときUndoを積まない');

  const spec = await call('state', { format: 'spec' });
  const specPanel = (spec.spec || spec).pages[0].panels[0];
  check(specPanel.cast && specPanel.cast[0].prompt === 'a dog', 'state --format spec に cast が出る', JSON.stringify(specPanel));
  const ap = await call('applySpec', spec.spec || spec);
  check(ap.ok, 'その spec を applySpec できる', JSON.stringify(ap));
  check((await page.evaluate(() => state.panels[0].cast || null))?.[0]?.prompt === 'a dog', 'spec で往復しても cast が残る');
  const spec2 = JSON.parse(JSON.stringify(spec.spec || spec));
  delete spec2.pages[0].panels[0].cast;
  await call('applySpec', spec2);
  check((await page.evaluate(() => state.panels[0].cast || null)) === null, 'spec に cast が無ければ一枚絵に戻る（宣言的）');

  await call('setPanel', { panelId: (await call('state')).panels[0].id, cast: [{ prompt: 'a dog' }] });
  const r2 = await call('setPanel', { panelId: (await call('state')).panels[0].id, cast: null });
  check(r2.ok && r2.cast.length === 0 && (await page.evaluate(() => state.panels[0].cast || null)) === null, 'cast:null で外せる（一枚絵に戻る）', JSON.stringify(r2));
}

console.log('\n--- 6. 層の空きが足りないときは、画像AIを呼ぶ前に断る ---');
{
  await call('applyTemplate', { templateId: 'v4', keepContent: false });
  await page.evaluate(() => {
    const p = state.panels[0];
    p.prompt = 'bg'; p.cast = [{ prompt: 'a', pos: 'left' }, { prompt: 'b', pos: 'right' }];
    p.layers = p.layers || [];
    for (let i = 0; i < 10; i++) p.layers.push({ id: 'fill' + i, kind: 'image', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      sx: 0, sy: 0, scale: 100, rot: 0, opacity: 100, visible: true, speed: 1, offset: 0, clip: true });
  });
  const n = g.reqs.length;
  const r = await page.evaluate(() => genOnePanel(0, { redraw: false, msg: () => {} }));
  check(!r.ok && r.code === 'TOO_MANY_LAYERS', '空きが足りなければ TOO_MANY_LAYERS', JSON.stringify(r));
  check(g.reqs.length === n, '画像AIを呼ばない（課金されない）', `送信=${g.reqs.length - n}`);
}

console.log('\n--- 7. 例外・警告が出ていない ---');
check(errs.length === 0, 'ページの例外・警告は0件', JSON.stringify(errs.slice(0, 3)));

await browser.close();
g.server.close();
console.log(failures ? `\n${failures} 件失敗` : '\n全部通りました');
process.exit(failures ? 1 : 0);
