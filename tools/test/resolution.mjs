/**
 * 解像度まわりの検証。
 *
 * 顔のアップにするとぼやける、という話への対応。いちばん効くのは
 * 「アップの絵をアップとして生成する」ことだが、こちらが黙って落として
 * いるぶん（素材ストックの縮小）は選べるようにした。その確認。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/resolution.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { STOCK_DIMS, IMAGE_SIZES, STOCK_FMTS, normalizeStockDim, normalizeImageSize, normalizeStockFmt } from '../../src/core.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

console.log('\n--- 1. 値の正規化（Node）---');
{
  check(normalizeStockDim(9999) === 1024, '知らない値は標準に戻す', String(normalizeStockDim(9999)));
  check(normalizeStockDim('1536') === 1536, '文字列でも受ける', String(normalizeStockDim('1536')));
  check(normalizeImageSize('nope') === '1024x1024', '知らない大きさは正方形に戻す', normalizeImageSize('nope'));
  check(IMAGE_SIZES.length === 3 && STOCK_DIMS.length === 3, '選択肢は3つずつ');
  check(normalizeStockFmt('nope') === 'auto' && normalizeStockFmt('png') === 'png' && STOCK_FMTS.length === 2,
        '形式は auto / png の2つ。知らない値は auto', normalizeStockFmt('nope'));
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }

// 1600x1600 の見本。縮小がかかるかどうかが分かる大きさ
const BIG = 'data:image/png;base64,' + fs.readFileSync(path.join(HERE, 'fixtures/big-1600.b64'), 'utf8').trim();

/* ---- 偽OpenAI互換。受け取った body を記録する ---- */
const reqs = [];
const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS'){
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, authorization', 'Access-Control-Allow-Private-Network': 'true' });
    return res.end();
  }
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    reqs.push(JSON.parse(raw || '{}'));
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ b64_json: BIG.split(',')[1] }] }));
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage();
await page.goto('file://' + STUDIO);
await page.evaluate(() => localStorage.clear());
await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), {
  keepTpl: true, cutout: false,
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov: 'openai', model: 'gpt-image-1', key: 'test-key', base: `http://127.0.0.1:${port}` },
  noText: true, avoidIP: true
});
await page.reload();
await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
// file:// では、OpenAI互換以外の提供元に保存された接続先（base）を、読み込みで捨てる（#234。画面の外から書かれたものとみなす）。
// 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
await page.evaluate(p => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: 'openai', model: 'gpt-image-1', apiKey: 'test-key', base: `http://127.0.0.1:${p}` }), port);
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));

console.log('\n--- 2. 素材ストックの縮小は、設定で変えられる ---');
{
  const r = await page.evaluate(async (big) => {
    const out = {};
    for (const dim of [undefined, 1536, 2048]){
      await KomaAPI.call('assets', { action: 'clear' });
      const a = await KomaAPI.call('assets', { action: 'add', src: big, prompt: 'big', maxDim: dim });
      out[String(dim)] = { w: a.w, h: a.h, fmt: a.fmt, bytes: a.bytes };
    }
    return out;
  }, BIG);
  check(r.undefined.w === 1024, '既定は長辺1024pxに縮小する', JSON.stringify(r.undefined));
  check(r['1536'].w === 1536, 'maxDim:1536 なら1536pxで持つ', JSON.stringify(r['1536']));
  check(r['2048'].w === 1600, '元より大きくは引き伸ばさない（1600pxのまま）', JSON.stringify(r['2048']));
  check(r['1536'].bytes > r.undefined.bytes, '大きく持つほど容量を食う', `${r.undefined.bytes} → ${r['1536'].bytes}`);
  // この見本は線と塗りだけなので PNG のほうが小さい。決め打ちをやめた結果
  check(r.undefined.fmt === 'png', '平坦な絵は PNG が選ばれる（小さいほうを採るため）', String(r.undefined.fmt));
}

console.log('\n--- 3. 設定から選ぶと、それ以降の素材に効く ---');
{
  const r = await page.evaluate(async (big) => {
    await KomaAPI.call('assets', { action: 'clear' });
    const sel = document.getElementById('g-stockdim');
    sel.value = '1536'; sel.dispatchEvent(new Event('change'));
    const a = await KomaAPI.call('assets', { action: 'add', src: big, prompt: 'via setting' });
    const shown = document.querySelector('#stock-grid .meta').textContent;
    sel.value = '1024'; sel.dispatchEvent(new Event('change'));
    return { w: a.w, shown };
  }, BIG);
  check(r.w === 1536, '設定した大きさで保持される', String(r.w));
  check(/1536×1536/.test(r.shown), '一覧に実際の画素数が出る', r.shown.replace(/\s+/g, ' ').slice(0, 60));
}

console.log('\n--- 4. 「作る大きさ」は OpenAI互換にだけ送る ---');
{
  const before = reqs.length;
  await page.evaluate(async () => {
    const sel = document.getElementById('g-imgsize');
    sel.value = '1024x1536'; sel.dispatchEvent(new Event('change'));
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, prompt: 'a girl' });
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    document.getElementById('p-gen').click();
  });
  await page.waitForFunction(() => {
    const t = (document.getElementById('p-gen-msg') || {}).textContent || '';
    return t.length > 0 && !/^(生成しています|描き直しています)/.test(t);
  }, null, { timeout: 60000 });
  check(reqs.length === before + 1, '1回送った', String(reqs.length - before));
  check(reqs[reqs.length - 1].size === '1024x1536', '選んだ大きさがそのまま送られる', JSON.stringify(reqs[reqs.length - 1].size));
}

console.log('\n--- 5. コマの絵は縮小していない（実測できる）---');
{
  const st = await page.evaluate(() => KomaAPI.call('state', { detail: true }));
  const p0 = st.panels[0];
  check(p0.imageW === 1600 && p0.imageH === 1600,
        'コマに入れた絵は原寸のまま。state で画素数を確認できる', JSON.stringify({ w: p0.imageW, h: p0.imageH }));
  // 同じ絵を素材に入れると縮む＝縮小はストックだけで起きている
  const a = await page.evaluate(async () => {
    const st2 = await KomaAPI.call('state');
    return KomaAPI.call('assets', { action: 'add', panelId: st2.panels[0].id, prompt: 'from panel' });
  });
  check(a.w === 1024, '素材に入れるときだけ縮む（既定1024px）', JSON.stringify({ w: a.w, h: a.h }));
}

console.log('\n--- 6. 保持形式：決め打ちせず小さいほうを採る ---');
{
  const ANIME = 'data:image/png;base64,' + fs.readFileSync(path.join(HERE, 'fixtures/anime-1024.b64'), 'utf8').trim();
  const PHOTO = 'data:image/png;base64,' + fs.readFileSync(path.join(HERE, 'fixtures/photo-1024.b64'), 'utf8').trim();
  const r = await page.evaluate(async ([anime, photo]) => {
    const one = async (src, format) => {
      await KomaAPI.call('assets', { action: 'clear' });
      const a = await KomaAPI.call('assets', { action: 'add', src, prompt: 'x', format });
      const it = (await KomaAPI.call('assets', { action: 'list' })).assets[0];
      return { fmt: a.fmt, bytes: it.bytes };
    };
    return {
      animeAuto: await one(anime, undefined),
      animePng:  await one(anime, 'png'),
      photoAuto: await one(photo, undefined),
      photoPng:  await one(photo, 'png'),
      bad:       await one(anime, 'nope')
    };
  }, [ANIME, PHOTO]);
  check(r.animeAuto.fmt === 'png',
        '**アニメ調は自動でPNGが選ばれる**（劣化せず、しかも小さい）', JSON.stringify(r.animeAuto));
  check(r.photoAuto.fmt === 'jpeg',
        '写真調は自動でJPEGが選ばれる（PNGだと容量を食う）', JSON.stringify(r.photoAuto));
  check(r.animeAuto.bytes === r.animePng.bytes,
        'アニメ調は自動でも常時PNGでも同じ結果', `${r.animeAuto.bytes} / ${r.animePng.bytes}`);
  check(r.photoPng.fmt === 'png' && r.photoPng.bytes > r.photoAuto.bytes,
        '常時PNGを選べば写真調もPNGになる（容量は増える）', `JPEG ${r.photoAuto.bytes} → PNG ${r.photoPng.bytes}`);
  check(r.bad.fmt === r.animeAuto.fmt, '知らない format は自動として扱う', JSON.stringify(r.bad));
  console.log(`   実測: アニメ調 PNG ${Math.round(r.animeAuto.bytes/1024)}KB / 写真調 JPEG ${Math.round(r.photoAuto.bytes/1024)}KB・PNG ${Math.round(r.photoPng.bytes/1024)}KB`);
}

console.log('\n--- 7. 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const d = await page.evaluate(() => KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
}

await browser.close();
await new Promise(r => server.close(r));
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
