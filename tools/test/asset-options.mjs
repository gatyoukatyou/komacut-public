/**
 * 素材だけ作るときの指定（何を・トーン/効果・画風・静止画/動く素材）の検証。
 *
 * 見るのは「選べること」ではなく、外に出たもの
 *   - 画像AIに実際に届いた本文に、選んだ指定の英文が入っていること
 *   - 素材ごとの画風が、作品ぜんぶの画風の代わりに使われること
 *   - 動く素材が本当に複数コマのGIFになっていること（Python の Pillow で別に開く）
 *   - ぶつかる指定（風景＋背景を抜く など）を黙って直さず、知らせること
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/asset-options.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { collectPageErrors } from './lib/page-errors.mjs';
import { ASSET_SUBJECTS, ASSET_FX, ASSET_KINDS, ANIM_FRAMES, ANIM_FPS,
         assetSubjectText, assetFxText, joinSuffix, assetConflicts, validateAssetOpts, animFrameInstruction,
         encodeGIF, gifImageCount, isAnimatedGif, STYLE_PRESETS } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-asset-'));

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
// 64x64。中央に被写体、まわりは純マゼンタ（抜ける絵）
const MAGENTA_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAZklEQVR4nO3PQQnAQBDAwBVxj/o3ejVRSBcGIiAzd+7qJj8AqA8A6gOA+gCgPgCoDwDqA4D6oASc83wSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAWwB8CqAOoA6gDqAOoWw94AeNcAEe6fTWSAAAAAElFTkSuQmCC';

/* ---- 偽Google。届いた本文を記録し、マゼンタ背景の絵を返す ---- */
function fakeGoogle() {
  const reqs = [];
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
      let body = null; try { body = JSON.parse(raw || '{}'); } catch (_) {}
      reqs.push({ body });
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { role: 'model',
        parts: [{ inlineData: { mimeType: 'image/png', data: MAGENTA_B64 } }] }, finishReason: 'STOP' }] }));
    });
  });
  return { reqs, server };
}
const listen = srv => new Promise(r => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
const pyOK = (() => { try { execFileSync('python3', ['-c', 'import PIL']); return true; } catch (_) { return false; } })();

console.log('\n--- 1. 語彙と組み立て（Node。ブラウザ不要）---');
{
  check(ASSET_SUBJECTS.length === 5, '対象は5種（人物・顔・物・風景・効果）', String(ASSET_SUBJECTS.length));
  check(ASSET_FX.length === 7, 'トーン・効果は7種', String(ASSET_FX.length));
  check(ASSET_KINDS.map(r => r[0]).join(',') === 'still,anim', '種類は静止画と動く素材', JSON.stringify(ASSET_KINDS.map(r => r[0])));
  // 画面（assets generate）は、対象と効果を joinSuffix でつなぎ、画風は imageSuffix で足す（#139 の 6：同じ組み立ての複写 assetPromptParts は消した）
  check(/no characters/.test(assetSubjectText('scene')), '風景の指定には「人物なし」が入る', assetSubjectText('scene'));
  check(/halftone/.test(assetFxText('screentone')), 'スクリーントーンの指定が入る', assetFxText('screentone'));
  check(assetFxText('none') === '' && joinSuffix([assetSubjectText('person'), assetFxText('none')]) === ' -- ' + assetSubjectText('person'),
        '「なし」は文を足さない', joinSuffix([assetSubjectText('person'), assetFxText('none')]));

  // 使えない値は黙って捨てず、何が使えるかまで返す
  check(validateAssetOpts({}).length === 0, '省略はすべて通る');
  const bad = validateAssetOpts({ subject: 'dog', fx: 'sparkle', kind: 'movie', frames: 7, fps: 99, style: 'nope' });
  check(bad.length === 6, '6つとも弾かれる', JSON.stringify(bad.map(b => b.code)));
  check(bad[0].code === 'BAD_SUBJECT' && Array.isArray(bad[0].allowed), '使える値の一覧も返す', JSON.stringify(bad[0]));
  check(validateAssetOpts({ frames: ANIM_FRAMES[0], fps: ANIM_FPS[0] }).length === 0, '許された値は通る');

  // ぶつかる指定は直さずに知らせる
  check(assetConflicts({ subject: 'scene', cutout: true }).includes('SCENE_WITH_CUTOUT'),
        '風景＋背景を抜く＝何も残らないことを知らせる');
  check(!assetConflicts({ subject: 'scene', cutout: false }).includes('SCENE_WITH_CUTOUT'),
        '抜かない指定なら風景は問題にしない');
  check(assetConflicts({ fx: 'glow', cutout: true }).includes('GLOW_WITH_CUTOUT'),
        '光をまとわせる＋背景を抜く＝縁に色が残ることを知らせる');
  check(assetConflicts({ subject: 'person', fx: 'none', cutout: true }).length === 0, '普通の組み合わせでは何も言わない');

  const ins = animFrameInstruction(1, 3, 'blinking');
  check(/same character/.test(ins) && /frame 2 of 3/.test(ins) && /blinking/.test(ins),
        '動くコマの指示に「同じ人物のまま」「2/3コマ目」「動き」が入る', ins);
  check(/a small natural movement/.test(animFrameInstruction(1, 2, '')), '動きを書かなくても指示は成り立つ');
}

console.log('\n--- 2. 透過GIF（自前の符号化器を Pillow で確かめる）---');
{
  const W = 24, H = 24;
  const frame = rgb => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, on = x >= 6 && x < 18 && y >= 6 && y < 18;
      d[i] = on ? rgb[0] : 0; d[i+1] = on ? rgb[1] : 0; d[i+2] = on ? rgb[2] : 0;
      d[i+3] = on ? 255 : 0;
    }
    return { data: d };
  };
  const frames = [frame([220, 40, 40]), frame([40, 80, 220]), frame([40, 200, 90])];
  const clearBuf  = Buffer.from(await encodeGIF(frames, W, H, 25, { transparent: true }).arrayBuffer());
  const opaqueBuf = Buffer.from(await encodeGIF(frames, W, H, 25).arrayBuffer());
  check(gifImageCount(clearBuf) === 3, 'コマ数を数えられる（3）', String(gifImageCount(clearBuf)));
  check(isAnimatedGif(clearBuf) && !isAnimatedGif(Buffer.from(MAGENTA_B64, 'base64')),
        'GIFでない絵は「動く」と誤判定しない');
  const cp = path.join(TMP, 'clear.gif'), op = path.join(TMP, 'opaque.gif');
  fs.writeFileSync(cp, clearBuf); fs.writeFileSync(op, opaqueBuf);
  if (pyOK) {
    const probe = f => JSON.parse(execFileSync('python3', ['-c', `
from PIL import Image
import json,sys
im = Image.open(sys.argv[1])
out = {"n": im.n_frames, "size": list(im.size), "loop": im.info.get("loop"),
       "duration": im.info.get("duration"), "transparency": im.info.get("transparency"), "px": []}
for i in range(im.n_frames):
    im.seek(i)
    r = im.convert("RGBA")
    out["px"].append([list(r.getpixel((0,0))), list(r.getpixel((12,12)))])
print(json.dumps(out))
`, f]).toString());
    const c = probe(cp), o = probe(op);
    check(c.n === 3 && c.size[0] === W && c.size[1] === H, 'Pillow で3コマ・大きさも一致', JSON.stringify(c).slice(0, 120));
    check(c.loop === 0, 'ループする', String(c.loop));
    check(c.duration === 250, '遅れは指定どおり（25/100秒）', String(c.duration));
    check(c.transparency === 0, '透明の色番号が入っている', String(c.transparency));
    check(c.px.every(p => p[0][3] === 0), '外側はどのコマも透明', JSON.stringify(c.px.map(p => p[0])));
    check(c.px[0][1][0] > 180 && c.px[1][1][2] > 180 && c.px[2][1][1] > 150,
          '中身はコマごとに色が変わっている', JSON.stringify(c.px.map(p => p[1])));
    check(o.transparency === undefined || o.transparency === null,
          '透過を指定しなければ従来どおり不透明（既存の書き出しに影響しない）', String(o.transparency));
    check(o.px.every(p => p[0][3] === 255), '不透明GIFの外側は塗られたまま');
  } else console.log('（Pillow が無いのでGIFの中身の確認は飛ばします）');
}

console.log('\n--- 3. 画像AIに届いた本文（ブラウザ）---');
const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const g = fakeGoogle();
const gPort = await listen(g.server);
const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewportSize: { width: 1440, height: 900 } });
const errs = [];
collectPageErrors(page, errs);

async function open(prov) {
  await page.goto('file://' + STUDIO);
  await page.evaluate(cfg => {
    localStorage.clear();
    localStorage.setItem('koma-ai', JSON.stringify(cfg));
  }, { text: {}, image: { prov, model: 'fake-img-model', key: 'k', base: `http://127.0.0.1:${gPort}` },
       noText: false, avoidIP: false, cutout: true });
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // file:// では、保存領域のキーと接続先（base）を、どの提供元でも使わない（#234・#255。画面の外から書かれたものと見分けられない）。
  // 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
  await page.evaluate(([p, b]) => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: p, model: 'fake-img-model', apiKey: 'k', base: b }), [prov, `http://127.0.0.1:${gPort}`]);
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));
}
const lastPrompt = () => {
  const b = g.reqs[g.reqs.length - 1].body;
  return (b.contents[0].parts.find(p => p.text) || {}).text || '';
};

await open('google');
{
  // 作品ぜんぶの画風を入れておき、素材の画風がそれを置き換えることを見る
  await page.evaluate(() => KomaAPI.call('setPage', { style: 'WHOLE WORK STYLE' }));
  g.reqs.length = 0;
  let r = await page.evaluate(() => KomaAPI.call('assets', {
    action: 'generate', prompt: 'a red umbrella', subject: 'object', fx: 'screentone', style: 'gekiga' }));
  check(r.ok !== false, '指定つきで作れる', JSON.stringify(r.error || {}));
  const t = lastPrompt();
  check(t.startsWith('a red umbrella'), '書いた文がそのまま先頭に来る', t.slice(0, 60));
  check(/single object, product shot/.test(t), '「物」の構図の指定が届く', t);
  check(/halftone dot pattern/.test(t), 'スクリーントーンの指定が届く', t);
  check(/gekiga style/.test(t), '素材に選んだ画風が届く', t);
  check(!/WHOLE WORK STYLE/.test(t), '素材の画風は作品ぜんぶの画風を置き換える（両方は付かない）', t);
  check(/pure magenta/.test(t), '背景を抜くための単色背景の指定も付く', t.slice(-120));

  // 画風を選ばなければ、作品ぜんぶの画風に従う
  g.reqs.length = 0;
  await page.evaluate(() => KomaAPI.call('assets', { action: 'generate', prompt: 'a blue cup', subject: 'object' }));
  check(/WHOLE WORK STYLE/.test(lastPrompt()), '画風を選ばなければ作品ぜんぶの画風に従う', lastPrompt().slice(0, 160));

  // 使えない値
  r = await page.evaluate(() => KomaAPI.call('assets', { action: 'generate', prompt: 'x', subject: 'dog' }));
  check(r.ok === false && r.error.code === 'BAD_SUBJECT', '知らない対象は BAD_SUBJECT', JSON.stringify(r));
  check(/person/.test(r.error.hint), '何が使えるかも返す', r.error.hint);

  // ぶつかる指定は、断らずに作りつつ知らせる
  g.reqs.length = 0;
  r = await page.evaluate(() => KomaAPI.call('assets', { action: 'generate', prompt: 'a street', subject: 'scene', cutout: true }));
  check(r.ok !== false && (r.conflicts || []).includes('SCENE_WITH_CUTOUT'),
        '風景＋背景を抜くは、作ったうえで矛盾を返す', JSON.stringify(r.conflicts || r.error));
}

console.log('\n--- 4. 動く素材（GIF）---');
{
  g.reqs.length = 0;
  const r = await page.evaluate(() => KomaAPI.call('assets', {
    action: 'generate', prompt: 'a waving girl', subject: 'person',
    kind: 'anim', frames: 3, fps: 4, motion: 'waving her hand' }));
  check(r.ok !== false, '動く素材を作れる', JSON.stringify(r.error || {}));
  check(r.calls === 3 && g.reqs.length === 3, 'コマ数ぶん画像AIを呼ぶ（3回）', JSON.stringify({ calls: r.calls, reqs: g.reqs.length }));
  check(r.kind === 'anim' && r.fmt === 'gif' && r.frames === 3, '結果はGIFで3コマ', JSON.stringify(r).slice(0, 140));

  const p1 = g.reqs[0].body.contents[0].parts;
  const p2 = g.reqs[1].body.contents[0].parts;
  check(!p1.some(p => p.inlineData), '1コマ目は参照なし', JSON.stringify(p1.map(Object.keys)));
  check(p2.some(p => p.inlineData), '2コマ目からは1コマ目を参照に渡す', JSON.stringify(p2.map(Object.keys)));
  const t2 = p2.filter(p => p.text).map(p => p.text).join(' ');
  check(/frame 2 of 3/.test(t2) && /waving her hand/.test(t2), '「2/3コマ目」「動き」の指示が届く', t2.slice(-160));

  // 出来上がりを Pillow で開く（自前の符号化器を自分のコードで確かめない）
  const b64 = await page.evaluate(() => {
    const a = window.Studio.state.assets[window.Studio.state.assets.length - 1];
    return a.fmt === 'gif' ? a.src.split(',')[1] : null;
  });
  check(!!b64, '素材としてGIFのまま貯まっている（1コマ目に潰れていない）');
  if (b64 && pyOK) {
    const f = path.join(TMP, 'made.gif');
    fs.writeFileSync(f, Buffer.from(b64, 'base64'));
    const info = JSON.parse(execFileSync('python3', ['-c', `
from PIL import Image
import json,sys
im = Image.open(sys.argv[1])
print(json.dumps({"n": im.n_frames, "size": list(im.size), "duration": im.info.get("duration"),
                  "transparency": im.info.get("transparency"),
                  "corner": list(im.convert("RGBA").getpixel((0,0)))}))
`, f]).toString());
    check(info.n === 3, 'Pillow でも3コマ', JSON.stringify(info));
    check(info.duration === 250, '4コマ/秒＝250ミリ秒の遅れ', String(info.duration));
    check(info.transparency === 0 && info.corner[3] === 0, '背景を抜いた素材は透過のまま', JSON.stringify(info));
    check(Math.max(...info.size) <= 512, '長辺は512pxまでに抑えられている（保存容量のため）', JSON.stringify(info.size));
  }
}

console.log('\n--- 5. 参照を使えない提供元では、黙って失敗しない ---');
{
  await open('openai');
  const r = await page.evaluate(() => KomaAPI.call('assets', {
    action: 'generate', prompt: 'x', kind: 'anim', frames: 2 }));
  check(r.ok === false && r.error.code === 'REFS_UNSUPPORTED',
        '参照が要る動く素材は、使えない提供元では断る', JSON.stringify(r));
  check(/AI設定/.test(r.error.hint), 'どうすればよいかも返す', r.error.hint);
}

console.log('\n--- 6. 画面から同じことができる ---');
{
  await open('google');
  await page.evaluate(() => showTab('asset'));
  const opts = await page.evaluate(() => ['asset-subject', 'asset-style', 'asset-fx', 'asset-kind', 'asset-frames', 'asset-fps']
    .map(id => ({ id, n: document.getElementById(id).options.length })));
  check(opts.every(o => o.n > 1), '選ぶ欄がすべて埋まっている', JSON.stringify(opts));
  // 動く素材を選ぶと、動きの欄が出て、ボタンに呼ぶ回数が出る
  const anim = await page.evaluate(() => {
    const k = document.getElementById('asset-kind'); k.value = 'anim'; k.onchange();
    return { box: document.getElementById('asset-anim').getBoundingClientRect().height > 0,
             label: document.getElementById('asset-gen').textContent };
  });
  check(anim.box, '「動く素材」を選ぶと動きの欄が出る');
  check(/画像AIを\d回/.test(anim.label), 'ボタンに呼ぶ回数が出る（費用が見える）', anim.label);
  // ぶつかる指定を選ぶと、画面にも知らせが出る
  const warn = await page.evaluate(() => {
    const k = document.getElementById('asset-kind'); k.value = 'still'; k.onchange();
    const s = document.getElementById('asset-subject'); s.value = 'scene'; s.onchange();
    const w = document.getElementById('asset-warn');
    return { shown: w.getBoundingClientRect().height > 0, text: w.textContent };
  });
  check(warn.shown && /背景を抜く/.test(warn.text), '風景を選ぶと、抜くと何も残らないことが画面に出る', JSON.stringify(warn));
  const gone = await page.evaluate(() => {
    document.getElementById('asset-cut').click();          // 抜くのを切る
    return document.getElementById('asset-warn').textContent;
  });
  check(!/何も残りません/.test(gone), '抜くのを切ると知らせも消える', gone);
  // 選んだ内容は覚えている
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  const kept = await page.evaluate(() => document.getElementById('asset-subject').value);
  check(kept === 'scene', '選んだ内容を覚えている', kept);
}

console.log('\n--- 7. 例外が出ていないこと ---');
check(errs.length === 0, 'JavaScriptの例外は出ていない', errs.join(' / '));

await browser.close();
g.server.close();

console.log('\n--- 8. MCP の引数（zod は知らない引数を黙って捨てる）---');
{
  const transport = new StdioClientTransport({
    command: 'node',
    args: [path.resolve(HERE, '../src/mcp.mjs')],
    env: { ...process.env, KOMA_SESSION: path.join(TMP, 'mcp.json'),
           KOMA_CHROMIUM: CHROME }
  });
  const client = new Client({ name: 'asset-options-test', version: '1.0.0' });
  await client.connect(transport);
  const { tools } = await client.listTools();
  check(tools.length === VERB_COUNT, '動詞の数は期待値どおり（lib/verbs.mjs）', String(tools.length));
  const props = tools.find(t => t.name === 'assets').inputSchema.properties || {};
  for (const k of ['subject', 'fx', 'style', 'kind', 'frames', 'fps', 'motion'])
    check(!!props[k], `assets に ${k} がある（無いとAIから使えない）`, Object.keys(props).join(' '));
  await client.close();
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(failures ? `\n${failures} 件 失敗` : '\nALL PASS');
process.exit(failures ? 1 : 0);
