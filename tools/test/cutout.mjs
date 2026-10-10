/**
 * 素材だけ作る／背景を抜く（クロマキー）の検証。
 *
 * 画像AIが透過PNGを返すかは提供元次第で、こちらでは決められない。
 * そこで「単色の背景で描かせて、その色を抜く」方式をとっている。
 * 抜けたかどうかは、書き出した画素を Python の Pillow で開いて確かめる。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/cutout.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { cutout, removeBackground, detectKey, backgroundIsTransparent, CHROMA } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

// 64x64。中央に被写体の四角、あとは純マゼンタ（実際の生成画像に近い大きさで見る）
const MAGENTA_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAZklEQVR4nO3PQQnAQBDAwBVxj/o3ejVRSBcGIiAzd+7qJj8AqA8A6gOA+gCgPgCoDwDqA4D6oASc83wSAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAWwB8CqAOoA6gDqAOoWw94AeNcAEe6fTWSAAAAAElFTkSuQmCC';
// 全面が青。抜ける単色背景ではない（マゼンタが無い）
const PLAIN_B64   = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGOQqzhBEmIY1TCqYfhqAABoaV4Qi1HI+QAAAABJRU5ErkJggg==';
// 64x64。被写体の内側に「背景色の縁の光」が塗られている（実機で起きたこと）
const RIM_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAIAAABt+uBvAAAENElEQVR4nO2c227jNhRF9+bFuhmTMTD9rAL91AL9rBbxZBBZtiny9EFO2peZMxpQiQOc9eA35jBLJEVbW6RAYHwf994duHdMkIIJUjBBCiZIwQQpmCAFE6RgghRMkIIJUjBBCiZIwQQpmCCFsLbB7w9/HOQwSN9I6+EIbtGtiggko1x4Hnk68vjX05+rmq8WdJDDb+XLgzy00gYEd/eCCmTGfOb5iU+/MGFWCxqk/yyfD+XQSRcRP8QISkgTJzqe5LS2+WpBjbSNNJ10A/ooH0QQEwQnOTXSrm2+WpCHCwgRMUqMiO7ul/mCAkFkDAh+fW9XCyLoQIIEHRzk3keQo3vpLX9hvN/79X93TJCCCVJYvQb9FHynh5EbLIgbCKIAKCgCKSgAtnt4uyy6Du52x6BUd1RbEEUgGTkjz8jCUlBeNFWtAwBwcA6O4gK8h/fwZOVxVH8EZeSEOfF6xuXKa0LKyJtMOqGHj4g77Fo0UXYAQu3/qOqfoxSUjJx4febzM8eR44Rz5rzMuJqlQAfnJXRoBxn2Muyxd0IH51hzd1bZt0Bm5DMuzxwf+Xh0x5HjBdfMuW4hAF5Cg90gw6EcAASJHuG+R9CyNrNceR05Ht3xb/7zzX07Ycqcq48gL6FH96l8gkNTmp59j65I8fAVC22yBs2YJ5xHjk/u6ZHHiVPitXqhKLtJOnHSl27CecackatXqT/FBDJjzpwvuE44T5xGjglJWCoWorjIBGCSbpnCM+alesUq2GIECf5brTPnhJSQElPlKUZCkJAy54xcUECRDW6V2+ykl80h5fbJssW1FRZARF4KbYN9F1MwQQomSMEEKZggBROkYIIUTJCCCVIwQQomSMEEKZggBROkYIIUTJCCCVIwQQomSMEEKZggBROkYIIUTJCCCVLY6skqQQhfPh1ZORlHkOL+V2KruHZ9QQQgdHAe3kuIjBERgvrhBcSI6CV4+CXSvoWkyoKWTHtAWNJNHdpOOgCJ1+pPz6PsOuk6tA12XkJA4C9l6X9M/RHk4QNuybiH8kDHk2wboBpk6NAGhLrRqYXKgpbM6e41GefQl+4NIniDDDvZUVz1l2vqT7EA36LZywCgKc2bhThbNAH+vqeY0NF5+Ci7PfZBYs/+LWLAcosBv67WFYtssgYBcEKP0KO7BclrJ5y+FySvWgSoL0hIIiA4uIBQ5G1fRUD91zU22CgKQVm6u8UlVUrXZpud9N2/hvjz2HcxBROkYIIUVq9BAimQJfdcUBzvXfGyR33t9trmqwVllBnzEp6H4KMcLJCQZswZq39RWC3owvOFl4nT8rb+xxCENHG68HLheW3z1YJGnr7yqzj5iIebjNz+7I4jj3C3czA+4vE4a5vTzpP+Mfd+D3p3TJCCCVIwQQomSMEEKZggBROkYIIUTJCCCVIwQQomSMEEKZgghX8Bvt7eSfzNfNMAAAAASUVORK5CYII=';
// もともと透過を持っている
const TRANS_B64   = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAHElEQVR4nGNgGAW0ASIiIv+x4VED6GnAKCANAADSFSxNpj1h4wAAAABJRU5ErkJggg==';
const durl = b64 => 'data:image/png;base64,' + b64;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

/* ---- 偽Google。マゼンタ背景の絵を返し、受け取った本文を記録する ---- */
function fakeGoogle(reply) {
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
        parts: [{ inlineData: { mimeType: 'image/png', data: reply() } }] }, finishReason: 'STOP' }] }));
    });
  });
  return { reqs, server };
}

console.log('\n--- 1. 抜く処理そのもの（Node。ブラウザ不要）---');
{
  // 背景マゼンタ、中央が被写体。被写体の中に「マゼンタに近い鮮やかなピンク」を混ぜる。
  // 色だけで消していた頃は、この画素も消えていた（レビュー指摘A）
  const W = 8, H = 8;
  const make = (subj) => {
    const px = new Uint8ClampedArray(W*H*4);
    for (let y=0;y<H;y++) for (let x=0;x<W;x++){
      const i=(y*W+x)*4;
      const c = (x>=2&&x<6&&y>=2&&y<6) ? ((x===3&&y===3) ? subj : [20,20,20]) : [255,0,255];
      px[i]=c[0]; px[i+1]=c[1]; px[i+2]=c[2]; px[i+3]=255;
    }
    return px;
  };
  const px = make([255,0,200]);                       // 距離55。純マゼンタにきわめて近い
  const r = cutout(px, W, H);
  const A = (x,y) => px[(y*W+x)*4+3];
  check(A(0,0) === 0, '端の背景は抜ける');
  check(A(4,4) === 255, '被写体は残る');
  check(A(3,3) === 255, '**被写体の中の鮮やかなピンク（距離55）が残る**（指摘A）', JSON.stringify(Array.from(px.slice((3*8+3)*4,(3*8+3)*4+4))));
  check(r.problems.length === 0, '素直な絵では問題を報告しない', JSON.stringify(r.problems));

  // 背景に接している黒画素は、キー色の混ざりを落とす（指摘B）
  const edge = new Uint8ClampedArray(3*1*4);
  [[255,0,255],[128,0,128],[20,20,20]].forEach((c,i)=>{ edge[i*4]=c[0]; edge[i*4+1]=c[1]; edge[i*4+2]=c[2]; edge[i*4+3]=255; });
  removeBackground(edge, 3, 1, { key: CHROMA });
  const mid = Array.from(edge.slice(4,8));
  // p = α·s + (1−α)·k として解くので、半分混ざった画素は「内側の色を半分の不透明度で」になる。
  // どんな背景に置いても元の見え方になる形（マゼンタを引きずらない）
  check(mid[0] < 60 && mid[2] < 60, '**黒×マゼンタの中間からマゼンタが落ちる**（指摘B）', JSON.stringify(mid));
  check(mid[3] > 100 && mid[3] < 160, '半分混ざった画素は半分の不透明度になる（正しい合成）', JSON.stringify(mid));

  // 端が単色でなければ抜かない
  const noisy = new Uint8ClampedArray(4*4*4);
  for (let i=0;i<16;i++){ noisy[i*4]=(i*37)%255; noisy[i*4+1]=(i*91)%255; noisy[i*4+2]=(i*53)%255; noisy[i*4+3]=255; }
  const nr = cutout(noisy, 4, 4);
  check(nr.cleared === 0 && nr.problems.includes('BORDER_NOT_UNIFORM'),
        '端がばらついていれば抜かずに報告する', JSON.stringify(nr.problems));

  // 「透過を含む」と「背景が抜けている」を分ける（指摘C）
  const oneSemi = new Uint8ClampedArray(3*1*4);
  [[255,0,255,255],[10,10,10,240],[255,0,255,255]].forEach((c,i)=>{ oneSemi.set(c, i*4); });
  check(backgroundIsTransparent(oneSemi, 3, 1) === false,
        '**それは「背景が抜けている」ではない**（指摘C）', String(backgroundIsTransparent(oneSemi,3,1)));
  const clearBorder = new Uint8ClampedArray(4*4*4);
  for (let y=0;y<4;y++) for (let x=0;x<4;x++){
    const inner = x>0 && x<3 && y>0 && y<3;
    clearBorder.set(inner ? [10,10,10,255] : [0,0,0,0], (y*4+x)*4);
  }
  check(backgroundIsTransparent(clearBorder, 4, 4) === true, '端が透明なら「抜けている」と判定する');

  // 背景色は実測する（ぴったり #FF00FF でなくても抜ける）
  const off = make([20,20,20]);
  for (let i=0;i<off.length;i+=4) if (off[i]===255 && off[i+2]===255){ off[i]=248; off[i+1]=8; off[i+2]=246; }
  const dr = detectKey(off, W, H);
  check(dr.ok && Math.abs(dr.key[0]-248) < 4, '端から実際の背景色を測る', JSON.stringify(dr));
  const or = cutout(off, W, H);
  check(or.cleared > 0 && or.problems.length === 0, 'ずれた背景色でも抜ける', JSON.stringify(or.problems));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

let reply = () => MAGENTA_B64;
const g = fakeGoogle(() => reply());
await new Promise(r => g.server.listen(0, '127.0.0.1', r));
const port = g.server.address().port;

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage();
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
// file:// ではキーは「このパソコンに保存する」を選んだときだけ保存される（#234）。
// この試験は途中で開き直したあとも同じキーで生成するので、保存を選んだ利用者として入れる
await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), {
  keepTpl: true, cutout: true, saveKey: true,
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov: 'google', model: 'fake-img', key: 'test-key', base: `http://127.0.0.1:${port}` },
  noText: true, avoidIP: true
});
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
// file:// では、OpenAI互換以外の提供元に保存された接続先（base）を、読み込みで捨てる（#234。画面の外から書かれたものとみなす）。
// 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
const useFake = () => page.evaluate(p => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'google', model: 'fake-img', apiKey: 'test-key', base: `http://127.0.0.1:${p}` }), port);
await useFake();
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));

const waitAsset = () => page.waitForFunction(() => {
  const t = (document.getElementById('asset-gen-msg') || {}).textContent || '';
  return t.length > 0 && !t.startsWith('作っています');
}, null, { timeout: 60000 }).then(() => page.evaluate(() => document.getElementById('asset-gen-msg').textContent));

console.log('\n--- 2. 素材だけ作る（背景を抜く：入）---');
{
  const before = g.reqs.length;
  await page.evaluate(() => {
    document.getElementById('asset-prompt').value = 'a girl in a blue hoodie, full body';
    document.getElementById('asset-gen').click();
  });
  const msg = await waitAsset();
  check(/素材ストックに入れました/.test(msg), '素材ができた（' + msg + '）', msg);
  check(/背景を抜きました/.test(msg), '抜いたことを、割合つきで知らせる', msg);
  check(g.reqs.length === before + 1, '画像AIへ1回だけ送った', '受信数=' + (g.reqs.length - before));
  const t = g.reqs[g.reqs.length - 1].body.contents[0].parts[0].text;
  check(t.includes('a girl in a blue hoodie'), '書いた文はそのまま送る', t.slice(0, 80));
  check(/solid pure magenta/.test(t), '単色背景で描かせる指示が付く', t.slice(-200));
  check(/do not use magenta anywhere on the subject/.test(t), '被写体にマゼンタを使わせない指示も付く', t.slice(-200));

  const r = await page.evaluate(async () => {
    const s = await KomaAPI.call('state');
    const list = await KomaAPI.call('assets', { action: 'list' });
    return { count: list.assets.length, fmt: list.assets[0].fmt,
             panelHasImage: s.panels.some(p => p.hasImage) };
  });
  check(r.count === 1, 'ストックに1件入った', String(r.count));
  check(r.panelHasImage === false, '**コマには入っていない**（素材だけ作る、が守られている）', String(r.panelHasImage));
  check(r.fmt === 'png', '透過があるので PNG のまま保たれる', String(r.fmt));
}

console.log('\n--- 3. 別実装（Pillow）で、本当に透過になっているか見る ---');
{
  let havePillow = true;
  try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
  if (!havePillow) console.log('… python3/Pillow が無いので飛ばします');
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-cut-'));
    const src = await page.evaluate(async () => {
      const id = (await KomaAPI.call('assets', { action: 'list' })).assets[0].id;
      return (await KomaAPI.call('assets', { action: 'export', id, inline: true })).dataURL;
    });
    fs.writeFileSync(path.join(dir, 'a.png'), Buffer.from(src.split(',')[1], 'base64'));
    const py = `
from PIL import Image
import json,sys
im = Image.open(sys.argv[1]+'/a.png')
mode = im.mode
im = im.convert('RGBA')
W,H = im.size
px = im.load()
corner  = px[0,0]
centre  = px[W//2, H//2]
clear   = sum(1 for y in range(H) for x in range(W) if px[x,y][3] == 0)
opaque  = sum(1 for y in range(H) for x in range(W) if px[x,y][3] == 255)
print(json.dumps({'mode':mode,'size':[W,H],'corner':list(corner),'centre':list(centre),
                  'clear':clear,'opaque':opaque}))`;
    const out = JSON.parse(execFileSync('python3', ['-c', py, dir], { encoding: 'utf8' }));
    check(out.mode === 'RGBA', 'アルファチャンネルを持つPNGになっている', JSON.stringify(out.mode));
    check(out.corner[3] === 0, '背景（隅）は完全に透明', JSON.stringify(out.corner));
    check(out.centre[3] === 255 && out.centre[0] < 80, '被写体（中央）は不透明のまま残っている', JSON.stringify(out.centre));
    check(out.clear > out.opaque, '抜けたのは背景のほう（面積で確認）', JSON.stringify({ clear: out.clear, opaque: out.opaque }));
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('\n--- 4. 背景を抜く：切 ---');
{
  const before = g.reqs.length;
  await page.evaluate(async () => {
    await KomaAPI.call('assets', { action: 'clear' });
    document.getElementById('asset-cut').click();          // 切にする
    document.getElementById('asset-prompt').value = 'a plain drawing';
    document.getElementById('asset-gen').click();
  });
  const msg = await waitAsset();
  const t = g.reqs[g.reqs.length - 1].body.contents[0].parts[0].text;
  check(!/solid pure magenta/.test(t), '切のときは単色背景の指示を送らない', t.slice(-160));
  check(!/背景を抜きました/.test(msg), '抜いたとは言わない', msg);
  // 保持形式は決め打ちしない。PNGとJPEGの小さいほうを採るので、平坦な絵はPNGになる。
  // 大事なのは「透過が無いので JPEG も選択肢に入る」ことと、劣化しない側が選ばれること
  const fmt = await page.evaluate(async () => (await KomaAPI.call('assets', { action: 'list' })).assets[0].fmt);
  check(fmt === 'png' || fmt === 'jpeg', '透過が無ければ PNG と JPEG の小さいほうで保持される', String(fmt));
  const bothWays = await page.evaluate(async (src) => {
    const one = async (format) => {
      await KomaAPI.call('assets', { action: 'clear' });
      const a = await KomaAPI.call('assets', { action: 'add', src, prompt: 'x', format });
      return (await KomaAPI.call('assets', { action: 'list' })).assets[0].bytes;
    };
    return { auto: await one(undefined), png: await one('png') };
  }, durl(MAGENTA_B64));
  check(bothWays.auto <= bothWays.png, '自動は常時PNGより大きくならない', JSON.stringify(bothWays));
  // 設定は覚える
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  await useFake();
  const off = await page.evaluate(() => document.getElementById('asset-cut').classList.contains('on'));
  check(off === false, '「背景を抜く」の入切を覚えている', String(off));
  await page.evaluate(() => document.getElementById('asset-cut').click());
}

console.log('\n--- 5. AI経路：assets action:"cutout" ---');
{
  const r = await page.evaluate(async ([mag, plain, trans]) => {
    await KomaAPI.call('assets', { action: 'clear' });
    const a1 = await KomaAPI.call('assets', { action: 'add', src: mag,   prompt: 'magenta' });
    const a2 = await KomaAPI.call('assets', { action: 'add', src: plain, prompt: 'plain' });
    const a3 = await KomaAPI.call('assets', { action: 'add', src: trans, prompt: 'already' });
    return {
      ok:      await KomaAPI.call('assets', { action: 'cutout', id: a1.id }),
      nothing: await KomaAPI.call('assets', { action: 'cutout', id: a2.id }),
      already: await KomaAPI.call('assets', { action: 'cutout', id: a3.id }),
      noId:    await KomaAPI.call('assets', { action: 'cutout' }),
      badId:   await KomaAPI.call('assets', { action: 'cutout', id: 'nope' }),
      undone:  null, id: a1.id
    };
  }, [durl(MAGENTA_B64), durl(PLAIN_B64), durl(TRANS_B64)]);
  check(r.ok.ok === true && r.ok.cleared > 0 && r.ok.fmt === 'png',
        '単色背景の素材を抜ける（抜いた画素数と割合を返す）', JSON.stringify(r.ok));
  check(r.nothing.ok === false && r.nothing.error.code === 'CUT_WOULD_ERASE_ALL',
        '全面が単色の絵は「全部消える」と断る（指摘A：成功扱いにしない）', JSON.stringify(r.nothing));
  check(r.already.ok === false && r.already.error.code === 'ALREADY_TRANSPARENT',
        'すでに透過なら ALREADY_TRANSPARENT', JSON.stringify(r.already));
  check(r.noId.ok === false && r.noId.error.code === 'MISSING_ARG', 'id 無しは MISSING_ARG', JSON.stringify(r.noId));
  check(r.badId.ok === false && r.badId.error.code === 'ASSET_NOT_FOUND', '無いidは ASSET_NOT_FOUND', JSON.stringify(r.badId));
  const undone = await page.evaluate(async (id) => {
    await KomaAPI.call('undo');
    return (await KomaAPI.call('assets', { action: 'list' })).assets.find(a => a.id === id).fmt;
  }, r.id);
  check(undone === 'jpeg' || undone === 'png', 'undo で抜く前に戻せる', String(undone));
}

console.log('\n--- 6. AI経路：assets action:"generate"（GUIと同じ道）---');
{
  const before = g.reqs.length;
  const r = await page.evaluate(async () => {
    await KomaAPI.call('assets', { action: 'clear' });
    const gen = await KomaAPI.call('assets', { action: 'generate', prompt: 'a boy in a green coat, full body' });
    const st  = await KomaAPI.call('state');
    const noPrompt = await KomaAPI.call('assets', { action: 'generate' });
    const off = await KomaAPI.call('assets', { action: 'generate', prompt: 'plain', cutout: false });
    return { gen, panelHasImage: st.panels.some(p => p.hasImage), noPrompt, off,
             count: (await KomaAPI.call('assets', { action: 'list' })).assets.length };
  });
  check(r.gen.ok === true && r.gen.cutout === 'done', 'AIからも素材を作れる（指摘D）', JSON.stringify(r.gen).slice(0, 200));
  check(typeof r.gen.ratio === 'number' && Array.isArray(r.gen.problems),
        '抜けた割合と気になる点を機械可読で返す', JSON.stringify({ ratio: r.gen.ratio, problems: r.gen.problems, key: r.gen.key }));
  check(r.panelHasImage === false, 'AI経路でもコマには入らない', String(r.panelHasImage));
  check(r.noPrompt.ok === false && r.noPrompt.error.code === 'MISSING_ARG', 'prompt 無しは MISSING_ARG', JSON.stringify(r.noPrompt));
  check(r.off.ok === true && r.off.cutout === 'off', 'cutout:false なら抜かない', JSON.stringify(r.off).slice(0, 120));
  const t = g.reqs[g.reqs.length - 1].body.contents[0].parts[0].text;
  check(!/solid pure magenta/.test(t), 'cutout:false のときは単色背景の指示も送らない', t.slice(-140));
  check(g.reqs.length === before + 2, '送信は生成した回数ぶんだけ', '受信数=' + (g.reqs.length - before));
}

console.log('\n--- 7. 透過が、保存・読み込み・書き出しを通って残る ---');
{
  const r = await page.evaluate(async ([mag]) => {
    await KomaAPI.call('assets', { action: 'clear' });
    const a = await KomaAPI.call('assets', { action: 'add', src: mag, prompt: 'cut me' });
    await KomaAPI.call('assets', { action: 'cutout', id: a.id });
    const before = (await KomaAPI.call('assets', { action: 'export', id: a.id, inline: true })).dataURL;
    // 保存 → 読み込み
    const saved = (await KomaAPI.call('project', { action: 'save' })).data;
    await KomaAPI.call('assets', { action: 'clear' });
    await KomaAPI.call('project', { action: 'load', data: saved });
    const list = await KomaAPI.call('assets', { action: 'list' });
    const after = (await KomaAPI.call('assets', { action: 'export', id: list.assets[0].id, inline: true })).dataURL;
    // その素材をコマに入れて、ページを書き出す
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, imageDataUrl: after });
    const png = (await KomaAPI.call('export', { what: 'png', inline: true })).dataUrl;
    return { same: before === after, fmt: list.assets[0].fmt, png };
  }, [durl(MAGENTA_B64)]);
  check(r.same, '保存→読み込みで、抜いた素材がそのまま残る（byte一致）', String(r.same));
  check(r.fmt === 'png', '透過があるので PNG のまま（JPEGに落とされない）', String(r.fmt));

  let havePillow = true;
  try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); } catch (_) { havePillow = false; }
  if (havePillow){
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-cut2-'));
    fs.writeFileSync(path.join(dir, 'page.png'), Buffer.from(r.png.split(',')[1], 'base64'));
    // 位置で当てず、ページ全体を走査する。マゼンタが1画素でも出ていたら滲んでいる
    const py = `
from PIL import Image
import json,sys
im = Image.open(sys.argv[1]+'/page.png').convert('RGB')
W,H = im.size
px = im.load()
mag = 0; white = 0
for y in range(H):
    for x in range(W):
        r,g,b = px[x,y]
        if min(r,b) - g > 60 and r > 120 and b > 120: mag += 1
        if r > 245 and g > 245 and b > 245: white += 1
print(json.dumps({'size':[W,H],'magenta':mag,'white':white}))`;
    const out = JSON.parse(execFileSync('python3', ['-c', py, dir], { encoding: 'utf8' }));
    check(out.magenta === 0, 'PNG書き出しにマゼンタが1画素も出ない（抜いた色が滲まない）', JSON.stringify(out));
    check(out.white > out.size[0] * out.size[1] * 0.3,
          '抜いたところは紙の白が見えている（黒く塗り潰されていない）', JSON.stringify(out));
    fs.rmSync(dir, { recursive: true, force: true });
  } else console.log('… python3/Pillow が無いので書き出しの画素確認は飛ばします');
}

console.log('\n--- 8. 縁に残った背景色（画像AIが縁の光を描いた場合）---');
{
  const r = await page.evaluate(async ([rim]) => {
    await KomaAPI.call('assets', { action: 'clear' });
    const a = await KomaAPI.call('assets', { action: 'add', src: rim, prompt: 'rim' });
    const normal = await KomaAPI.call('assets', { action: 'cutout', id: a.id });
    // すでに抜けた素材は、通常なら断る
    const again = await KomaAPI.call('assets', { action: 'cutout', id: a.id });
    // strength を渡したときだけ、縁の掃除だけを行う
    const cleaned = await KomaAPI.call('assets', { action: 'cutout', id: a.id, strength: 'strong' });
    const bad = await KomaAPI.call('assets', { action: 'cutout', id: a.id, strength: 'nope' });
    return { normal, again, cleaned, bad };
  }, [durl(RIM_B64)]);
  check(r.normal.ok === true && r.normal.problems.includes('EDGE_KEY_LEFT'),
        '縁に背景色が残ったことを検出して報告する', JSON.stringify(r.normal.problems));
  check(typeof r.normal.edgeTintedRatio === 'number' && r.normal.edgeTintedRatio > 0.08,
        '縁のうちどれだけ残ったかを数で返す', String(r.normal.edgeTintedRatio));
  check(r.again.ok === false && r.again.error.code === 'ALREADY_TRANSPARENT',
        '抜き済みの素材は、通常なら断る', JSON.stringify(r.again.error && r.again.error.code));
  check(/strong/.test(r.again.error.hint), '断るときに「strongで掃除できる」と教える', r.again.error.hint);
  check(r.cleaned.ok === true && r.cleaned.cleaned === true,
        '**抜き済みの素材でも、strong なら縁だけ掃除できる**（作り直さずに直せる）', JSON.stringify(r.cleaned).slice(0, 200));
  // この見本は縁の光が14px幅で塗られている。そこまで来ると「絵」なので落とせない。
  // 大事なのは、落とせないときに落とせたと言わないこと
  check(r.cleaned.problems.includes('EDGE_KEY_LEFT'),
        '**幅の広い塗りは落とせず、そのことを隠さない**', JSON.stringify(r.cleaned.problems));
  check(r.cleaned.edgeTintedRatio >= 0.08,
        '掃除しても残るなら、残っていると報告し続ける', String(r.cleaned.edgeTintedRatio));
  check(r.bad.ok === false && r.bad.error.code === 'BAD_STRENGTH', '不明な strength は BAD_STRENGTH', JSON.stringify(r.bad));
}

console.log('\n--- 9. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const d = await page.evaluate(() => KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
}

await browser.close();
await new Promise(r => g.server.close(r));
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
