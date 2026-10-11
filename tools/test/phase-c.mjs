/**
 * 段階C（参照画像を渡して生成）の検証。複数参照（最大3枚）まで含む。
 *
 * 「動いたように見える」ではなく、偽のサーバーで「こちらが何を送ったか」を見る。
 * 偽サーバーで分かるのは送信内容だけ。Google が受け付け、同じ人物の絵が返るかは
 * 実キーでしか分からない（C-2。実キーでの確認）。
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/phase-c.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { STYLE_PRESETS, composeImageRefs, imageRefInstruction } from '../../src/core.mjs';
const STYLE_COUNT = STYLE_PRESETS.length;

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

/* ---- 画像。素材と返答は別物にして、取り違えが起きていないかも見る ---- */
const ASSET_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAHElEQVQoz2P8z8BQz0AEYBxVOKpwVOGowlGFxCkEAHrdB/1xI4hSAAAAAElFTkSuQmCC';
const REPLY_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// 2枚目。1枚目と中身が違うので、送信順や取り違えが起きたら気づける（青一色 8x8）
const ASSET2_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEElEQVR4nGNgYPiPAw0pCQCpcD/BFMrqcwAAAABJRU5ErkJggg==';
const ASSET_DATA_URL  = 'data:image/png;base64,' + ASSET_B64;
const ASSET2_DATA_URL = 'data:image/png;base64,' + ASSET2_B64;

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};
// 配列の中身が同じか。参照は配列になったので、=== では比べられない
const eq = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

/* ---- 偽Google（generateContent）。受信したリクエスト本文を全部記録する ---- */
function fakeGoogleServer() {
  const reqs = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type',
        // file:// のページから localhost への要求に Chromium が付ける事前飛行に応じる
        'Access-Control-Allow-Private-Network': 'true' });
      return res.end();
    }
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      let body = null; try { body = JSON.parse(raw || '{}'); } catch (_) {}
      reqs.push({ url: req.url, body, headers: req.headers });
      const model = decodeURIComponent((req.url.match(/models\/([^:?]+)/) || [])[1] || '');
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
      if (/safety/.test(model)) {
        // 画像の代わりに文章を返す。finishReason が画面に出るかを見るための応答
        res.end(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }));
      } else {
        res.end(JSON.stringify({ candidates: [{ content: { role: 'model',
          parts: [{ inlineData: { mimeType: 'image/png', data: REPLY_B64 } }] }, finishReason: 'STOP' }] }));
      }
    });
  });
  return { reqs, server };
}

/* ---- 偽OpenAI互換（images/generations）。参照指定時は呼ばれてはいけない ---- */
function fakeOaiServer() {
  const reqs = [];
  const server = http.createServer((req, res) => {
    // file:// のページからの POST に Chromium が付ける事前飛行。CORS を許可して通す
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'content-type, authorization',
        'Access-Control-Allow-Private-Network': 'true' });
      return res.end();
    }
    let raw = '';
    req.on('data', c => raw += c);
    req.on('end', () => {
      reqs.push({ url: req.url, body: raw, headers: req.headers });
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: REPLY_B64 }] }));
    });
  });
  return { reqs, server };
}

/* ---- 偽Googleを中継（/api/ai）越しに使うための同期サーバーは、本体で createServer を直接使う ---- */

const CHROME_CANDIDATES = [
  process.env.KOMA_CHROMIUM,
  '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  path.join(process.env.HOME || '', 'Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find(p => { try { return p && fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const aiCfg = (prov, base, model) => ({
  keepTpl: true,
  text: { prov: 'anthropic', model: '', key: '', base: '' },
  image: { prov, model, key: 'test-key', base },
  noText: true, avoidIP: true
});

async function openStudio(browser, url, cfg) {
  const page = await browser.newPage({locale:'ja-JP'});
  await page.goto(url);
  // AI設定は localStorage（'koma-ai'）経由で入れる。AI.load() が読むのは初期化時なので一度焼いてから開き直す
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(c => localStorage.setItem('koma-ai', JSON.stringify(c)), cfg);
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined', null, { timeout: 30000 });
  // file:// では、保存領域のキーと接続先（base）を、どの提供元でも使わない（#234・#255。画面の外から書かれたものと見分けられない）。
  // 偽サーバーへ向けるため、読み込みのあとに操作層で入れる（その回の記憶では、どの提供元でも接続先が効く）
  await page.evaluate(c => KomaAPI.call('aiStatus', { action: 'set', which: 'image', provider: c.image.prov, model: c.image.model, apiKey: c.image.key, base: c.image.base }), cfg);
  await page.evaluate(() => KomaAPI.call('project', { action:'ui', mode:'ai' }));
  return page;
}

// 素材を登録し、参照をコマに設定して「このコマを生成」を押す。GUI と同じ1本の道を通る
async function gen(page, { prompt, withRef }) {
  return page.evaluate(async ([prompt, withRef, assetSrc]) => {
    const add = await KomaAPI.call('assets', { action: 'add', src: assetSrc, prompt: 'ref girl' });
    if (!add.ok) return { fail: 'assets add failed: ' + JSON.stringify(add) };
    const st = await KomaAPI.call('state');
    const panelId = st.panels[0].id;
    const sp = await KomaAPI.call('setPanel', { panelId, prompt, refAsset: withRef ? add.id : null });
    if (!sp.ok) return { fail: 'setPanel failed: ' + JSON.stringify(sp) };
    // 参照素材はストック登録時に変換（縮小・JPEG化）される。送信されるのはその変換後のsrc
    const asset = window.Studio.state.assets.find(a => a.id === add.id);
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    document.getElementById('p-gen').click();
    return { convertedB64: asset.src.split(',')[1] || '' };
  }, [prompt, withRef, ASSET_DATA_URL]);
}

// 「生成しています…」が消えるまで待って、画面に出た文言を返す
async function genResult(page) {
  await page.waitForFunction(() => {
    const e = document.getElementById('p-gen-msg');
    const t = (e && e.textContent) || '';
    return t.length > 0 && !/^(生成しています|描き直しています)/.test(t);
  }, null, { timeout: 60000 });
  return page.evaluate(() => document.getElementById('p-gen-msg').textContent);
}

const summary = async page => page.evaluate(() => KomaAPI.call('state'));

/* =========================================================================
   段階H（画風の見本）の純粋ロジック。ブラウザ不要
   ========================================================================= */
console.log('\n--- H0. 参照構成（Node。DOM不要） ---');
{
  const c1 = composeImageRefs({ styleSrc:'S', assetSrcs:[] });
  check(c1.ok && c1.styleRefIncluded && eq(c1.refs, ['S']), '見本だけ → 先頭に見本', JSON.stringify(c1));
  const c2 = composeImageRefs({ styleSrc:'S', assetSrcs:['A','B'] });
  check(eq(c2.refs, ['S','A','B']) && c2.characterCount === 2, '見本＋素材2 → 見本が1枚目', JSON.stringify(c2));
  const c3 = composeImageRefs({ styleSrc:'S', assetSrcs:['A','B','C'] });
  check(c3.ok && !c3.styleRefIncluded && eq(c3.refs, ['A','B','C']) && c3.notices.some(n => n.code === 'STYLE_REF_OVER_LIMIT'),
        '素材3＋見本 → 見本を足さず理由を返す', JSON.stringify(c3));
  const c4 = composeImageRefs({ styleSrc:'A', assetSrcs:['A','B'] });
  check(c4.styleRefIncluded && eq(c4.refs, ['A','B']) && c4.characterCount === 1,
        '見本が素材と重複 → 二重に足さない（見本は先頭のまま）', JSON.stringify(c4));
  const c5 = composeImageRefs({ styleSrc:'S', currentSrc:'CUR', assetSrcs:['A'] });
  check(eq(c5.refs, ['S','CUR','A']) && c5.hasCurrent, '描き直し → 見本が1枚目、元画像が2枚目', JSON.stringify(c5));
  const c6 = composeImageRefs({ styleSrc:'S', assetSrcs:[], supportsRefs:false });
  check(!c6.styleRefIncluded && c6.refs.length === 0 && c6.notices.some(n => n.code === 'STYLE_REF_UNSUPPORTED'),
        '参照非対応の提供元 → 見本を送らず理由を返す', JSON.stringify(c6));
  const c7 = composeImageRefs({ styleSrc:'S', currentSrc:'CUR', assetSrcs:['A','B','C'] });
  check(c7.ok === false && c7.error.code === 'TOO_MANY_REFS', '元画像と素材で上限超過 → エラー', JSON.stringify(c7));
  check(/FIRST attached image is a STYLE reference/.test(imageRefInstruction({ styleRefIncluded:true, redraw:false, characterCount:0 })),
        '見本ありの指示文に「1枚目は絵柄の見本」が入る');
  check(/SECOND attached image is the current artwork/.test(imageRefInstruction({ styleRefIncluded:true, redraw:true, characterCount:1 })),
        '描き直し＋見本の指示文は「2枚目が元画像」');
  check(!/STYLE reference/.test(imageRefInstruction({ styleRefIncluded:false, redraw:false, characterCount:1 })),
        '見本を送らないときは「1枚目は見本」と言わない');
  // 見本と描き直し元が同一画像（H-R2）。重複除去後は1枚で兼ねる。2枚目は無い
  const cs = composeImageRefs({ styleSrc:'SAME', currentSrc:'SAME', assetSrcs:[] });
  check(cs.currentIsStyle && eq(cs.refs, ['SAME']) && cs.characterCount === 0,
        '見本=元画像なら1枚で兼ねる', JSON.stringify(cs));
  check(/BOTH the current artwork of this panel AND the style reference/.test(imageRefInstruction({ ...cs, redraw:true })),
        '同一画像の指示文は兼用と分かる', imageRefInstruction({ ...cs, redraw:true }).slice(0, 120));
  check(!/SECOND attached image/.test(imageRefInstruction({ ...cs, redraw:true })), '同一画像で「2枚目が元画像」とは言わない');
  const cs2 = composeImageRefs({ styleSrc:'SAME', currentSrc:'SAME', assetSrcs:['A'] });
  check(cs2.currentIsStyle && eq(cs2.refs, ['SAME','A']) &&
        /later attached images \(2nd onward\) are character references/.test(imageRefInstruction({ ...cs2, redraw:true })),
        '同一画像＋人物参照は「2枚目以降が人物参照」と指示する', JSON.stringify(cs2));
  const cs3 = composeImageRefs({ styleSrc:'SAME', currentSrc:'SAME', assetSrcs:['A','B','C'] });
  check(cs3.ok === false && cs3.error.code === 'TOO_MANY_REFS', '同一画像＋素材3で上限超過はエラー', JSON.stringify(cs3));
}

/* ========================= 本体 ========================= */
const gSrv = fakeGoogleServer();
const oaiSrv = fakeOaiServer();
await new Promise(r => gSrv.server.listen(0, '127.0.0.1', r));
await new Promise(r => oaiSrv.server.listen(0, '127.0.0.1', r));
const gPort = gSrv.server.address().port;
const oaiPort = oaiSrv.server.address().port;

// 中継（koma serve の実物）も立てる。偽Googleへ飛ばせるように extraHosts で許可する
const { createServer } = await import('../src/server.mjs');
const relay = createServer({ studio: STUDIO, extraHosts: ['127.0.0.1'] });
await relay.listen(0);
const relayPort = relay.server.address().port;

const browser = await chromium.launch({ executablePath: CHROME });
const fileURL = 'file://' + STUDIO;

/* ---- 1. file:// 直接経路：参照あり生成のリクエスト本文 ---- */
console.log('\n--- 1. file:// 直接経路：参照あり生成（Google） ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const prep = await gen(page, { prompt: 'a girl waving, smiling', withRef: true });
  check(!prep.fail, '素材の登録と参照の設定', prep.fail || '');
  const msg = await genResult(page);
  const req = gSrv.reqs[gSrv.reqs.length - 1];
  check(/画像が返ってきませんでした/.test(msg) === false, '生成が成功した（画面文言: ' + msg + '）', msg);
  check(gSrv.reqs.length === 1, '偽Googleに1回届いた', '受信数=' + gSrv.reqs.length);
  check(!!req.body?.contents?.[0], '本文に contents[0] がある', JSON.stringify(req.body).slice(0, 200));
  const parts = req.body.contents[0].parts;
  const text = parts.find(p => p.text);
  const img = parts.find(p => p.inlineData);
  check(!!text && text.text.includes('a girl waving, smiling'), '本文に利用者のプロンプトがそのまま入る', JSON.stringify(parts).slice(0, 300));
  check(!!text && /same character|same art style/.test(text.text), '「同じ人物・同じ画風で」の指示が末尾に自動で付く', text && text.text);
  check(!!img, '本文に inlineData がある', JSON.stringify(parts.map(p => Object.keys(p))));
  check(img?.inlineData?.data === prep.convertedB64, 'inlineData の中身はストックのその素材と一致', '受信=' + String(img?.inlineData?.data || '').slice(0, 40));
  check(img?.inlineData?.mimeType === 'image/png', 'mimeType が付いている', String(img?.inlineData?.mimeType));
  check(!!req.headers.key || req.url.includes('key=test-key'), 'キーはURLに乗る（中継されない場合と同じ形）', req.url.slice(0, 80));
  const st = await summary(page);
  check(st.panels[0].hasImage === true, '返ってきた画像がコマに入る（応答の inlineData を data URL で復元）', JSON.stringify(st.panels[0]));
  await page.close();
}

/* ---- 2. 回帰：参照なしでは従来どおり本文だけ ---- */
console.log('\n--- 2. file:// 直接経路：参照なし（回帰確認） ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  await gen(page, { prompt: 'plain generation without reference', withRef: false });
  const msg = await genResult(page);
  check(!/参照画像|エラー/.test(msg), '参照なしの生成は従来どおり通る（' + msg + '）', msg);
  const req = gSrv.reqs[gSrv.reqs.length - 1];
  const parts = req.body.contents[0].parts;
  check(parts.length === 1 && !!parts[0].text, 'parts はテキスト1つだけ（inlineData を送っていない）', JSON.stringify(parts).slice(0, 200));
  check(parts[0].text.includes('plain generation without reference'), 'プロンプトは従来どおり', parts[0].text.slice(0, 120));
  check(!parts[0].text.includes('same character'), '参照指示は付かない', parts[0].text.slice(-120));
  await page.close();
}

/* ---- 3. finishReason が画面に出る ---- */
console.log('\n--- 3. 失敗時に終了理由（finishReason）が出る ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-safety-model'));
  await gen(page, { prompt: 'anything at all', withRef: false });
  const msg = await genResult(page);
  check(/終了理由: SAFETY/.test(msg), '画面に「終了理由: SAFETY」が出る', msg);
  await page.close();
}

/* ---- 4. OpenAI互換で参照を指定 → 使えない旨を明示し、黙って送らない ---- */
console.log('\n--- 4. OpenAI互換＋参照：使えない旨を画面に出す ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('openai', `http://127.0.0.1:${oaiPort}`, 'gpt-image-1'));
  await gen(page, { prompt: 'a girl waving', withRef: true });
  const msg = await genResult(page);
  check(/参照画像・描き直しを使えません/.test(msg), '「この提供元では参照画像・描き直しを使えません」の旨が画面に出る', msg);
  check(oaiSrv.reqs.length === 0, 'OpenAI互換への送信は行っていない（無言の失敗ではない）', '受信数=' + oaiSrv.reqs.length);
  // 参照なしの既存経路（回帰）
  await gen(page, { prompt: 'no reference here', withRef: false });
  const msg2 = await genResult(page);
  check(!/エラー|⚠/.test(msg2) && /コマに入れました/.test(msg2), '参照なしのOpenAI互換生成は従来どおり動く（' + msg2 + '）', msg2);
  check(oaiSrv.reqs.length === 1, 'images/generations に1回届いた', '受信数=' + oaiSrv.reqs.length);
  const oaiBody = JSON.parse(oaiSrv.reqs[0]?.body || '{}');
  check(oaiBody.prompt?.includes('no reference here') && oaiSrv.reqs[0].url.endsWith('/images/generations'),
        '従来どおり JSON の prompt で送る', String(oaiSrv.reqs[0]?.body).slice(0, 120));
  await page.close();
}

/* ---- 5. ローカル版の中継経路（/api/ai）。ブラウザ→中継→偽Google→応答の往復 ---- */
console.log('\n--- 5. 中継経路（koma serve の /api/ai）：参照あり生成 ---');
{
  const page = await openStudio(browser, `http://127.0.0.1:${relayPort}/?as=ai:phase-c`,
    aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const prep = await gen(page, { prompt: 'relay path with reference', withRef: true });
  check(!prep.fail, '素材の登録と参照の設定', prep.fail || '');
  const msg = await genResult(page);
  check(/コマに入れました/.test(msg), '中継を通って生成が成功する（' + msg + '）', msg);
  const req = gSrv.reqs[gSrv.reqs.length - 1];
  const parts = req.body.contents[0].parts;
  check(parts.some(p => p.text && p.text.includes('relay path with reference')), '中継でも本文が正しく届く', JSON.stringify(parts).slice(0, 300));
  check(parts.some(p => p.text && /same character|same art style/.test(p.text)), '参照指示も届いている', JSON.stringify(parts).slice(0, 300));
  const img = parts.find(p => p.inlineData);
  check(!!img && img.inlineData.data === prep.convertedB64, '中継でも inlineData が壊れず届く', JSON.stringify(parts.map(p => Object.keys(p))));
  const st = await summary(page);
  check(st.panels[0].hasImage === true, '応答も中継を通って戻り、コマに入る', JSON.stringify(st.panels[0]));
  await page.close();
}

console.log('\n--- 6. undo・保存・読み込み・GUI選択・古いデータ ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  // setPanel → undo（API経路のundoも参照を戻す）
  const refId1 = await page.evaluate(async (assetSrc) => {
    const add = await KomaAPI.call('assets', { action: 'add', src: assetSrc, prompt: 'ref' });
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, refAssets: [add.id] });
    return add.id;
  }, ASSET_DATA_URL);
  let st = await summary(page);
  check(eq(st.panels[0].refAssets, [refId1]), 'setPanel で参照が付く', JSON.stringify(st.panels[0]));
  await page.evaluate(() => KomaAPI.call('undo'));
  st = await summary(page);
  check(eq(st.panels[0].refAssets, []), 'undo で参照が外れる', JSON.stringify(st.panels[0]));
  // GUIの一覧から参照を選ぶ（本物のクリックで切り替える）
  const refId2 = await page.evaluate(async (assetSrc) => {
    await KomaAPI.call('assets', { action: 'add', src: assetSrc, prompt: 'gui ref' });
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    syncInspector();
    const items = document.querySelectorAll('#p-ref-list .ref-item');
    items[items.length - 1].click();
    return (await KomaAPI.call('state')).panels[0].refAssets;
  }, ASSET_DATA_URL);
  check(refId2.length === 1, 'GUIのクリックで参照が付く（undoも積まれる）', JSON.stringify(refId2));
  // もう一度押すと外れる（トグル）
  const offAgain = await page.evaluate(async () => {
    const items = document.querySelectorAll('#p-ref-list .ref-item');
    items[items.length - 1].click();
    return (await KomaAPI.call('state')).panels[0].refAssets;
  });
  check(eq(offAgain, []), 'GUIでもう一度押すと外れる', JSON.stringify(offAgain));
  await page.evaluate(() => KomaAPI.call('undo'));
  st = await summary(page);
  check(eq(st.panels[0].refAssets, refId2), 'undo で外す前に戻る', JSON.stringify(st.panels[0]));
  // 保存→読み込みで残る（§2-4 保存経路）
  const saved = await page.evaluate(async () => (await KomaAPI.call('project', { action: 'save' })).data);
  check(typeof saved === 'string' && saved.length > 0, 'project save がデータを返す', typeof saved);
  await page.evaluate(async () => { const id = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId: id, refAssets: [] }); });
  st = await summary(page);
  check(eq(st.panels[0].refAssets, []), '参照を外した状態にする', JSON.stringify(st.panels[0]));
  await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), saved);
  st = await summary(page);
  check(eq(st.panels[0].refAssets, refId2), '保存→読み込みで参照が残る', JSON.stringify(st.panels[0]));
  // 旧形式（refAsset が単数の文字列）の保存データを読める＝v1互換
  const v1 = JSON.parse(saved);
  v1.pages.forEach(pg => pg.panels.forEach(p => { p.refAsset = refId2[0]; delete p.refAssets; }));
  const loadV1 = await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), JSON.stringify(v1));
  check(loadV1.ok === true, '旧形式（refAsset 単数）の保存データを読める', JSON.stringify(loadV1).slice(0, 200));
  st = await summary(page);
  check(eq(st.panels[0].refAssets, refId2), '旧形式は refAssets 配列に読み替えられる', JSON.stringify(st.panels[0]));
  // refAsset も assets も持たない古い保存データでも例外が出ない
  const oldData = JSON.parse(saved);
  oldData.assets = undefined;
  oldData.pages.forEach(pg => pg.panels.forEach(p => { delete p.refAsset; delete p.refAssets; }));
  const loadOld = await page.evaluate(d => KomaAPI.call('project', { action: 'load', data: d }), JSON.stringify(oldData));
  check(loadOld.ok === true, '古い保存データ（参照なし・assetsなし）を読んでも例外が出ない', JSON.stringify(loadOld).slice(0, 200));
  st = await summary(page);
  check(eq(st.panels[0].refAssets, []), '古いデータでは参照なしに戻る', JSON.stringify(st.panels[0]));
  check(st.assets.count === 0, 'assets の無い古いデータではストックが空に戻る', JSON.stringify(st.assets));
  await page.close();
}

/* ---- 7. 複数参照（最大3枚）。②の本体 ---- */
console.log('\n--- 7. 複数参照：2枚を1回の生成で送る ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const before = gSrv.reqs.length;
  const prep = await page.evaluate(async ([girl, boy]) => {
    const a1 = await KomaAPI.call('assets', { action: 'add', src: girl, prompt: 'girl' });
    const a2 = await KomaAPI.call('assets', { action: 'add', src: boy,  prompt: 'boy' });
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    const sp = await KomaAPI.call('setPanel', { panelId, prompt: 'a girl and a boy talking', refAssets: [a1.id, a2.id] });
    if (!sp.ok) return { fail: JSON.stringify(sp) };
    const src = id => window.Studio.state.assets.find(a => a.id === id).src.split(',')[1];
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    document.getElementById('p-gen').click();
    return { ids: [a1.id, a2.id], b64: [src(a1.id), src(a2.id)] };
  }, [ASSET_DATA_URL, ASSET2_DATA_URL]);
  check(!prep.fail, '2枚の素材を1コマに設定できる', prep.fail || '');
  const msg = await genResult(page);
  check(/コマに入れました/.test(msg), '2枚参照でも生成が通る（' + msg + '）', msg);
  check(gSrv.reqs.length === before + 1, '偽Googleに1回だけ届いた', '受信数=' + (gSrv.reqs.length - before));
  const parts = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts;
  const imgs = parts.filter(p => p.inlineData);
  check(parts.length === 3, 'parts はテキスト1＋画像2の計3つ', JSON.stringify(parts.map(p => Object.keys(p))));
  check(imgs.length === 2, 'inlineData が2つ入っている', String(imgs.length));
  check(imgs[0].inlineData.data === prep.b64[0] && imgs[1].inlineData.data === prep.b64[1],
        '2枚とも中身が一致し、順番も選んだとおり', imgs.map(i => i.inlineData.data.slice(0, 16)).join(' / '));
  const t = parts.find(p => p.text).text;
  check(/ALL the attached reference images/.test(t), '複数枚用の指示（ALL …）に切り替わる', t.slice(-200));
  check(!/^use the attached reference image:/m.test(t.split('\n').pop() || ''), '単数用の指示は使われない', t.slice(-200));
  check(t.includes('a girl and a boy talking'), '利用者のプロンプトはそのまま残る', t.slice(0, 120));
  await page.close();
}

console.log('\n--- 8. 複数参照：上限・欠け・仕様の出入り ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const r = await page.evaluate(async (src) => {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await KomaAPI.call('assets', { action: 'add', src, prompt: 'a' + i })).id);
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    return {
      ids,
      over:    await KomaAPI.call('setPanel', { panelId, refAssets: ids }),                 // 4枚 → 上限超え
      bad:     await KomaAPI.call('setPanel', { panelId, refAssets: 'a1' }),                // 配列でない
      badItem: await KomaAPI.call('setPanel', { panelId, refAssets: [ids[0], 7] }),         // 中身が文字列でない
      missing: await KomaAPI.call('setPanel', { panelId, refAssets: [ids[0], 'nope'] }),    // 無いid
      ok3:     await KomaAPI.call('setPanel', { panelId, refAssets: ids.slice(0, 3) }),     // 3枚は通る
      state3:  (await KomaAPI.call('state')).panels[0].refAssets,
      nulled:  await KomaAPI.call('setPanel', { panelId, refAssets: null }),                // null で外す
      state0:  (await KomaAPI.call('state')).panels[0].refAssets,
      v1:      await KomaAPI.call('setPanel', { panelId, refAsset: ids[1] }),               // 旧形式も受ける
      stateV1: (await KomaAPI.call('state')).panels[0].refAssets
    };
  }, ASSET_DATA_URL);
  check(r.over.ok === false && r.over.error.code === 'TOO_MANY_REFS', '4枚は TOO_MANY_REFS で断る', JSON.stringify(r.over));
  check(r.bad.ok === false && r.bad.error.code === 'BAD_REFS', '配列でなければ BAD_REFS', JSON.stringify(r.bad));
  check(r.badItem.ok === false && r.badItem.error.code === 'BAD_REFS', '中身が文字列でなければ BAD_REFS', JSON.stringify(r.badItem));
  check(r.missing.ok === false && r.missing.error.code === 'ASSET_NOT_FOUND', '無いidは ASSET_NOT_FOUND', JSON.stringify(r.missing));
  check(r.ok3.ok === true && eq(r.state3, r.ids.slice(0, 3)), '3枚までは通る', JSON.stringify(r.state3));
  check(r.nulled.ok === true && eq(r.state0, []), 'null で参照を外せる', JSON.stringify(r.state0));
  check(r.v1.ok === true && eq(r.stateV1, [r.ids[1]]), '旧形式 refAsset も受け続ける', JSON.stringify(r.stateV1));

  // 仕様（buildSpec / applySpec）の往復と、仕様に無ければ既定へ戻ること（§2-4）
  const sp = await page.evaluate(async () => {
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    const ids = (await KomaAPI.call('assets', { action: 'list' })).assets.map(a => a.id).slice(0, 2);
    await KomaAPI.call('setPanel', { panelId, refAssets: ids });
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const back = await KomaAPI.call('applySpec', spec);
    const kept = (await KomaAPI.call('state')).panels[0].refAssets;
    const noRef = JSON.parse(JSON.stringify(spec));
    delete noRef.pages[0].panels[0].refAssets;
    await KomaAPI.call('applySpec', noRef);
    const reset = (await KomaAPI.call('state')).panels[0].refAssets;
    // 仕様に無い素材を参照したら、黙って無視せず欠けとして返す
    const bad = JSON.parse(JSON.stringify(spec));
    bad.pages[0].panels[0].refAssets = ['ghost1'];
    const badRes = await KomaAPI.call('applySpec', bad);
    // 上限超えの仕様は黙って切り詰めず、機械可読なエラーで断る
    const over = JSON.parse(JSON.stringify(spec));
    over.pages[0].panels[0].refAssets = ['a1', 'a2', 'a3', 'a4'];
    const overRes = await KomaAPI.call('applySpec', over);
    return { ids, specRefs: spec.pages[0].panels[0].refAssets, ok: back.ok, kept, reset, badRes, overRes };
  });
  check(eq(sp.specRefs, sp.ids), '仕様に refAssets が配列で出る', JSON.stringify(sp.specRefs));
  check(sp.ok === true && eq(sp.kept, sp.ids), '仕様を適用し直しても参照が残る（往復）', JSON.stringify(sp.kept));
  check(eq(sp.reset, []), '仕様に無ければ参照なしに戻る（宣言性）', JSON.stringify(sp.reset));
  check(!!sp.badRes.refsMissing && sp.badRes.refsMissing.length > 0, '仕様に無い素材を参照したら欠けとして報告する', JSON.stringify(sp.badRes).slice(0, 200));
  check(sp.overRes.ok === false && sp.overRes.error.code === 'TOO_MANY_REFS', '仕様で4枚を指したら黙って切り詰めず断る', JSON.stringify(sp.overRes).slice(0, 200));
  await page.close();
}

/* ---- 9. 描き直し：今の絵を1枚目の参照として送る ---- */
console.log('\n--- 9. 描き直し：今の絵を1枚目の参照として送る ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const before = gSrv.reqs.length;
  const prep = await page.evaluate(async (src) => {
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    const sp = await KomaAPI.call('setPanel', { panelId, imageDataUrl: src, prompt: 'a girl in a blue hoodie' });
    if (!sp.ok) return { fail: JSON.stringify(sp) };
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    syncInspector();
    const shown = document.getElementById('p-redraw-box').style.display;
    document.getElementById('p-edit').value = 'make the hoodie red';
    document.getElementById('p-redraw').click();
    return { shown };
  }, ASSET_DATA_URL);
  check(!prep.fail, 'コマに絵を入れられる', prep.fail || '');
  check(prep.shown === 'block', '絵があるコマでは描き直し欄が出る', String(prep.shown));
  const msg = await genResult(page);
  check(/描き直してコマに入れました/.test(msg), '描き直しが通る（' + msg + '）', msg);
  check(gSrv.reqs.length === before + 1, '偽Googleに1回だけ届いた', '受信数=' + (gSrv.reqs.length - before));
  const parts = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts;
  const imgs = parts.filter(p => p.inlineData);
  check(parts.length === 2 && imgs.length === 1, 'parts はテキスト1＋画像1', JSON.stringify(parts.map(p => Object.keys(p))));
  check(imgs[0].inlineData.data === ASSET_B64, '送ったのは「いまコマに入っている絵」そのもの', imgs[0].inlineData.data.slice(0, 24));
  const t = parts.find(p => p.text).text;
  check(t.includes('make the hoodie red'), '書いた直し方がそのまま入る', t.slice(0, 120));
  check(/FIRST attached image is the current artwork/.test(t), '描き直し用の指示に切り替わる', t.slice(-240));
  check(!/ALL the attached reference images/.test(t), '複数参照用の指示は使われない', t.slice(-240));
  check(!t.includes('a girl in a blue hoodie'), '作画プロンプトは送らない（直し方だけを送る）', t.slice(0, 160));
  const st = await summary(page);
  check(st.panels[0].hasImage === true, '返ってきた絵がコマに入る', JSON.stringify(st.panels[0]));
  await page.close();
}

/* ---- 10. 描き直しと素材参照の組み合わせ、上限、断る条件 ---- */
console.log('\n--- 10. 描き直し：素材参照との併用・上限・断る条件 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  // 絵の無いコマでは欄が出ない
  const hidden = await page.evaluate(() => {
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    return document.getElementById('p-redraw-box').style.display;
  });
  check(hidden === 'none', '絵の無いコマでは描き直し欄が出ない', String(hidden));

  const before = gSrv.reqs.length;
  const prep = await page.evaluate(async ([cur, girl, boy]) => {
    const a1 = await KomaAPI.call('assets', { action: 'add', src: girl, prompt: 'girl' });
    const a2 = await KomaAPI.call('assets', { action: 'add', src: boy,  prompt: 'boy' });
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, imageDataUrl: cur, refAssets: [a1.id, a2.id] });
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    const src = id => window.Studio.state.assets.find(a => a.id === id).src.split(',')[1];
    document.getElementById('p-edit').value = 'add the boy next to her';
    document.getElementById('p-redraw').click();
    return { b64: [src(a1.id), src(a2.id)] };
  }, [ASSET_DATA_URL, ASSET_DATA_URL, ASSET2_DATA_URL]);
  const msg = await genResult(page);
  check(/描き直してコマに入れました/.test(msg), '素材参照つきの描き直しも通る（' + msg + '）', msg);
  const parts = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts;
  const imgs = parts.filter(p => p.inlineData);
  check(parts.length === 4 && imgs.length === 3, 'parts はテキスト1＋画像3（今の絵＋素材2）', JSON.stringify(parts.map(p => Object.keys(p))));
  check(imgs[0].inlineData.data === ASSET_B64, '1枚目は今の絵', imgs[0].inlineData.data.slice(0, 24));
  check(imgs[1].inlineData.data === prep.b64[0] && imgs[2].inlineData.data === prep.b64[1],
        '2枚目以降は選んだ素材（順番どおり）', imgs.map(i => i.inlineData.data.slice(0, 12)).join(' / '));
  const t = parts.find(p => p.text).text;
  check(/FIRST attached image is the current artwork/.test(t) && /other attached images are character references/.test(t),
        '「1枚目は今の絵、あとは人物の参照」と伝えている', t.slice(-320));
  check(gSrv.reqs.length === before + 1, '送信は1回だけ', '受信数=' + (gSrv.reqs.length - before));

  // 素材3枚＋今の絵＝4枚。上限を超えるので黙って切らずに断る
  const over = await page.evaluate(async (src) => {
    const a3 = await KomaAPI.call('assets', { action: 'add', src, prompt: 'third' });
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    const ids = (await KomaAPI.call('assets', { action: 'list' })).assets.map(a => a.id).slice(0, 3);
    await KomaAPI.call('setPanel', { panelId, refAssets: ids });
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    document.getElementById('p-edit').value = 'anything';
    const n = window.__sent = 0;
    document.getElementById('p-redraw').click();
    await new Promise(r => setTimeout(r, 200));
    return document.getElementById('p-gen-msg').textContent;
  }, ASSET_DATA_URL);
  check(/参照できるのは 3 枚まで/.test(over), '今の絵＋素材3枚は断る（黙って切り詰めない）', over);
  check(gSrv.reqs.length === before + 1, '断ったときは送信していない', '受信数=' + (gSrv.reqs.length - before));

  // 直し方が空なら送らない
  const empty = await page.evaluate(async () => {
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, refAssets: [] });
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    document.getElementById('p-edit').value = '   ';
    document.getElementById('p-redraw').click();
    await new Promise(r => setTimeout(r, 200));
    return document.getElementById('p-gen-msg').textContent;
  });
  check(/どう直すかを書いてください/.test(empty), '直し方が空なら送らずに促す', empty);
  check(gSrv.reqs.length === before + 1, '空のときも送信していない', '受信数=' + (gSrv.reqs.length - before));

  // 別のコマに移ったら直し方は消える（前のコマ向けの指示で描き直さないように）
  const cleared = await page.evaluate(async (src) => {
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[1].id, imageDataUrl: src });
    window.Studio.state.sel = { kind: 'panel', i: 0 }; syncInspector();
    document.getElementById('p-edit').value = 'コマ1向けの指示';
    window.Studio.state.sel = { kind: 'panel', i: 1 }; syncInspector();
    const afterMove = document.getElementById('p-edit').value;
    window.Studio.state.sel = { kind: 'panel', i: 1 }; syncInspector();   // 同じコマなら消えない
    document.getElementById('p-edit').value = '打ちかけ';
    syncInspector();
    return { afterMove, sameePanel: document.getElementById('p-edit').value };
  }, ASSET_DATA_URL);
  check(cleared.afterMove === '', '別のコマに移ると直し方が消える', JSON.stringify(cleared.afterMove));
  check(cleared.sameePanel === '打ちかけ', '同じコマのままなら打ちかけは消えない', JSON.stringify(cleared.sameePanel));
  await page.close();
}

/* ---- 11. 同じことがAI経路でもできる（GUI専用機能になっていないこと） ---- */
console.log('\n--- 11. AI経路でも「今の絵を取り出して差し替える」ができる ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const r = await page.evaluate(async ([a, b]) => {
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, imageDataUrl: a });
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const got = spec.pages[0].panels[0].image;
    const put = await KomaAPI.call('setPanel', { panelId, imageDataUrl: b });
    const after = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec.pages[0].panels[0].image;
    return { got, putOk: put.ok, after };
  }, [ASSET_DATA_URL, ASSET2_DATA_URL]);
  check(r.got === ASSET_DATA_URL, '今の絵を data URL として取り出せる（state --format spec --withImages）', String(r.got).slice(0, 48));
  check(r.putOk === true && r.after === ASSET2_DATA_URL, '直した絵を差し替えられる（setPanel imageDataUrl）', String(r.after).slice(0, 48));
  await page.close();
}

/* ---- 12. 画風：作品ぜんぶと、コマだけの上書き ---- */
console.log('\n--- 12. 画風：ひな型・作品ぜんぶ・コマだけの上書き ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  // ひな型を押すと欄に文が入る（欄はそのあとも自由に書き換えられる）
  const chip = await page.evaluate(async () => {
    const n = document.querySelectorAll('#style-chips [data-style]').length;
    const b = [...document.querySelectorAll('#style-chips [data-style]')].find(x => x.textContent.trim() === '少女漫画');
    b.click();
    return { n, field: document.getElementById('g-style').value,
             state: (await KomaAPI.call('state')).page.style,
             on: b.classList.contains('on') };
  });
  check(chip.n === STYLE_COUNT + 1, `ひな型が${STYLE_COUNT}件＋「指定なし」で並ぶ`, '数=' + chip.n);
  check(/shojo manga style/.test(chip.field) && chip.field === chip.state, '押すと欄と状態の両方に入る', chip.field.slice(0, 60));
  check(chip.on, '選んだひな型が押された見た目になる', String(chip.on));

  // 作品ぜんぶの画風が、生成の本文の末尾に付く
  let before = gSrv.reqs.length;
  await page.evaluate(async () => {
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel', { panelId, prompt: 'a girl waving' });
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    document.getElementById('p-gen').click();
  });
  await genResult(page);
  let t = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts[0].text;
  check(t.includes('a girl waving') && /shojo manga style/.test(t), '作品ぜんぶの画風が本文の末尾に付く', t.slice(-160));

  // コマだけ画風を変えると、そのコマは上書きされる
  before = gSrv.reqs.length;
  const overr = await page.evaluate(async () => {
    const st = await KomaAPI.call('state');
    const r = await KomaAPI.call('setPanel', { panelId: st.panels[0].id, style: 'gekiga style, heavy cross-hatching' });
    window.Studio.state.sel = { kind: 'panel', i: 0 };
    document.getElementById('p-gen').click();
    return r;
  });
  await genResult(page);
  t = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts[0].text;
  check(overr.ok === true && overr.style === 'gekiga style, heavy cross-hatching', 'setPanel でコマの画風を指定できる', JSON.stringify(overr));
  check(/gekiga style/.test(t), 'そのコマは指定した画風で送られる', t.slice(-160));
  check(!/shojo manga style/.test(t), '作品ぜんぶの画風は付かない（二重にならない）', t.slice(-160));

  // 別のコマは作品ぜんぶの画風のまま
  before = gSrv.reqs.length;
  await page.evaluate(async () => {
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[1].id, prompt: 'a boy running' });
    window.Studio.state.sel = { kind: 'panel', i: 1 };
    document.getElementById('p-gen').click();
  });
  await genResult(page);
  t = gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts[0].text;
  check(/shojo manga style/.test(t) && !/gekiga/.test(t), '指定していないコマは作品ぜんぶの画風のまま', t.slice(-160));

  // 画面の選択肢からも設定できる。型が違えば断る
  const gui = await page.evaluate(async () => {
    window.Studio.state.sel = { kind: 'panel', i: 1 }; syncInspector();
    const sel = document.getElementById('p-style');
    const opt = [...sel.options].find(o => o.textContent === '劇画');
    sel.value = opt.value; sel.dispatchEvent(new Event('change'));
    const after = (await KomaAPI.call('state')).panels[1].style;
    await KomaAPI.call('undo');
    const undone = (await KomaAPI.call('state')).panels[1].style;
    const bad = await KomaAPI.call('setPanel', { panelId: (await KomaAPI.call('state')).panels[1].id, style: 7 });
    const back = await KomaAPI.call('setPanel', { panelId: (await KomaAPI.call('state')).panels[1].id, style: null });
    return { after, undone, bad, back };
  });
  check(/gekiga/.test(gui.after), '画面の選択肢からコマの画風を設定できる', String(gui.after).slice(0, 50));
  check(gui.undone === '', 'undo で戻る', JSON.stringify(gui.undone));
  check(gui.bad.ok === false && gui.bad.error.code === 'BAD_STYLE', '数値の style は BAD_STYLE', JSON.stringify(gui.bad));
  check(gui.back.ok === true && gui.back.style === '', 'null で「作品ぜんぶと同じ」に戻る', JSON.stringify(gui.back.style));

  // 仕様の出入りと、無ければ既定に戻ること
  const sp = await page.evaluate(async () => {
    const st = await KomaAPI.call('state');
    await KomaAPI.call('setPanel', { panelId: st.panels[0].id, style: 'gekiga style, heavy cross-hatching' });
    const spec = (await KomaAPI.call('state', { format: 'spec', withImages: true })).spec;
    const inSpec = spec.pages[0].panels.map(p => p.style);
    await KomaAPI.call('applySpec', spec);
    const kept = (await KomaAPI.call('state')).panels[0].style;
    const noStyle = JSON.parse(JSON.stringify(spec));
    noStyle.pages[0].panels.forEach(p => { delete p.style; });
    await KomaAPI.call('applySpec', noStyle);
    const reset = (await KomaAPI.call('state')).panels[0].style;
    const bad = JSON.parse(JSON.stringify(spec));
    bad.pages[0].panels[0].style = 7;
    const badRes = await KomaAPI.call('applySpec', bad);
    return { inSpec, kept, reset, badRes };
  });
  check(/gekiga/.test(sp.inSpec[0]) && sp.inSpec[1] === undefined,
        '仕様には指定したコマだけ style が出る（既定は書かない）', JSON.stringify(sp.inSpec));
  check(/gekiga/.test(sp.kept), '仕様を適用し直しても残る（往復）', String(sp.kept).slice(0, 40));
  check(sp.reset === '', '仕様に無ければ「作品ぜんぶと同じ」に戻る（宣言性）', JSON.stringify(sp.reset));
  check(sp.badRes.ok === false && sp.badRes.error.code === 'BAD_STYLE', '仕様の型違いは BAD_STYLE で断る', JSON.stringify(sp.badRes).slice(0, 160));
  await page.close();
}

/* ========================= 段階H（画風の見本）========================= */
const hParts = () => gSrv.reqs[gSrv.reqs.length - 1].body.contents[0].parts;
const hImgs  = ps => ps.filter(p => p.inlineData).map(p => p.inlineData.data);
const hText  = ps => (ps.find(p => p.text) || {}).text || '';
// 素材を色違いで登録し、ストック変換後の src（送信される中身）を返す
async function hAssets(page, colors){
  return page.evaluate(async (colors) => {
    const mk = hex => { const cv=document.createElement('canvas'); cv.width=cv.height=8;
      const x=cv.getContext('2d'); x.fillStyle=hex; x.fillRect(0,0,8,8); return cv.toDataURL('image/png'); };
    const ids=[];
    for (const c of colors){ const r = await KomaAPI.call('assets',{action:'add',src:mk(c),prompt:'asset '+c}); ids.push(r.id); }
    const srcs = ids.map(id => window.Studio.state.assets.find(a=>a.id===id).src.split(',')[1]);
    return { ids, srcs };
  }, colors);
}
const hGen = (page, args) => page.evaluate(async ([panelId, prompt, styleRef, refAssets, redrawEdit]) => {
  if (styleRef !== undefined) await KomaAPI.call('setPage', { styleRef });
  await KomaAPI.call('setPanel', { panelId, prompt, refAssets });
  window.Studio.state.sel = { kind:'panel', i:0 };
  if (redrawEdit !== undefined && redrawEdit !== null){ document.getElementById('p-edit').value = redrawEdit; document.getElementById('p-redraw').click(); }
  else document.getElementById('p-gen').click();
}, [args.panelId, args.prompt, args.styleRef, args.refAssets, args.redrawEdit]);

console.log('\n--- H1. 見本だけ：1枚目に見本が届く ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00']);
  const panelId = (await summary(page)).panels[0].id;
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[] });
  const msg = await genResult(page); const ps = hParts();
  check(hImgs(ps).length===1 && hImgs(ps)[0]===a.srcs[0], '見本1枚だけが届く', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/FIRST attached image is a STYLE reference/.test(hText(ps)), '「1枚目は絵柄の見本」の指示が本文に入る', hText(ps).slice(-170));
  check(!/character reference/.test(hText(ps)), '人物参照の指示は入らない', hText(ps).slice(-170));
  check(/コマに入れました/.test(msg), '生成は成功する（' + msg + '）', msg);
  await page.close();
}

console.log('\n--- H2. 見本＋素材：見本が1枚目、素材が2枚目 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00']);
  const panelId = (await summary(page)).panels[0].id;
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[a.ids[1]] });
  await genResult(page); const ps = hParts();
  check(hImgs(ps).length===2 && hImgs(ps)[0]===a.srcs[0] && hImgs(ps)[1]===a.srcs[1],
        '見本が1枚目、素材が2枚目に届く', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/STYLE reference/.test(hText(ps)) && /other attached images \(2nd onward\) are character references/.test(hText(ps)),
        '見本と人物参照の指示が両方入る', hText(ps).slice(-210));
  await page.close();
}

console.log('\n--- H3. 素材3つ＋見本：見本を足さず、画面に理由 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00','#0000ff','#ffff00']);
  const panelId = (await summary(page)).panels[0].id;
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[a.ids[1],a.ids[2],a.ids[3]] });
  const msg = await genResult(page); const ps = hParts();
  check(hImgs(ps).length===3 && !hImgs(ps).includes(a.srcs[0]), '上限3枚のとき見本は送らない', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(!/STYLE reference/.test(hText(ps)), '見本を送っていないので「1枚目は見本」と言わない', hText(ps).slice(-160));
  check(/画風の見本は送りません/.test(msg), '画面に理由が出る（' + msg + '）', msg);
  await page.close();
}

console.log('\n--- H4. 描き直し＋見本：見本が1枚目、元画像が2枚目 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00']);
  const panelId = (await summary(page)).panels[0].id;
  // まず見本なしで1枚作る（元画像にする）
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:'', refAssets:[] });
  await genResult(page);
  const cur = await page.evaluate(() => window.Studio.state.panels[0].layers.find(l=>l.kind==='image').src.split(',')[1]);
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[a.ids[1]], redrawEdit:'make it night' });
  await genResult(page); const ps = hParts();
  check(hImgs(ps).length===3 && hImgs(ps)[0]===a.srcs[0] && hImgs(ps)[1]===cur && hImgs(ps)[2]===a.srcs[1],
        '見本・元画像・素材の順で届く', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/FIRST attached image is a STYLE reference/.test(hText(ps)) && /SECOND attached image is the current artwork/.test(hText(ps)),
        '「1枚目が見本・2枚目が元画像」の指示が入る', hText(ps).slice(-260));
  await page.close();
}

console.log('\n--- H5. 見本の素材を消した：壊れず、見つからないと分かる ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00']);
  const panelId = (await summary(page)).panels[0].id;
  await page.evaluate(async ([sid]) => { await KomaAPI.call('setPage', { styleRef:sid }); }, [a.ids[0]]);
  await page.evaluate(async ([sid]) => { await KomaAPI.call('assets', { action:'delete', id:sid }); }, [a.ids[0]]);
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:undefined, refAssets:[a.ids[1]] });
  const msg = await genResult(page); const ps = hParts();
  check(hImgs(ps).length===1 && hImgs(ps)[0]===a.srcs[1], '見本なしで素材だけ送られる', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(!/STYLE reference/.test(hText(ps)), '見本の指示は入らない', hText(ps).slice(-160));
  check(/見本が見つかりません/.test(msg), '画面に「見本が見つからない」と出る（' + msg + '）', msg);
  await page.close();
}

console.log('\n--- H6. 参照非対応の提供元：黙って無視せず理由を出す ---');
{
  const before = oaiSrv.reqs.length;
  const page = await openStudio(browser, fileURL, aiCfg('openai', `http://127.0.0.1:${oaiPort}`, 'gpt-image-1'));
  const a = await hAssets(page, ['#ff0000']);
  const panelId = (await summary(page)).panels[0].id;
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[] });
  const msg = await genResult(page);
  check(oaiSrv.reqs.length === before+1, '参照非対応でも生成自体は行う（見本は送らない）', '受信数=' + (oaiSrv.reqs.length-before));
  check(/参照を使えません|参照はGoogleのみ/.test(msg), '画面に「この提供元では参照を使えません」が出る', msg);
  const body = JSON.parse(oaiSrv.reqs[oaiSrv.reqs.length-1].body || '{}');
  check(typeof body.prompt === 'string' && !/STYLE reference/.test(body.prompt), '見本の指示は本文に混ざらない', String(body.prompt).slice(-120));
  await page.close();
}

console.log('\n--- H7. 見本が4経路を通る・拒否時に作品が不変 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000']);
  const r = await page.evaluate(async (sid) => {
    const out = {};
    out.bad = await KomaAPI.call('setPage', { styleRef:'nope' });
    out.set = await KomaAPI.call('setPage', { styleRef:sid });
    out.state = (await KomaAPI.call('state')).page.styleRef;
    // refs action（機械可読）
    const panelId = (await KomaAPI.call('state')).panels[0].id;
    out.refs = await KomaAPI.call('assets', { action:'refs', panelId });
    // 保存→読み込み
    const saved = (await KomaAPI.call('project', { action:'save' })).data;
    await KomaAPI.call('setPage', { styleRef:null });
    out.cleared = (await KomaAPI.call('state')).page.styleRef;
    await KomaAPI.call('project', { action:'load', data:saved });
    out.afterLoad = (await KomaAPI.call('state')).page.styleRef;
    // 仕様の往復と、無ければ空へ
    const spec = (await KomaAPI.call('state', { format:'spec', withImages:false })).spec;
    out.inSpec = spec.page.styleRef;
    await KomaAPI.call('applySpec', spec);
    out.afterSpec = (await KomaAPI.call('state')).page.styleRef;
    const noRef = JSON.parse(JSON.stringify(spec)); delete noRef.page.styleRef;
    await KomaAPI.call('applySpec', noRef);
    out.reset = (await KomaAPI.call('state')).page.styleRef;
    // 不正な仕様は拒否して作品不変
    await KomaAPI.call('setPage', { styleRef:sid });
    const bad = JSON.parse(JSON.stringify(spec)); bad.page.styleRef = 7;
    const before = state.styleRef;
    out.badSpec = await KomaAPI.call('applySpec', bad);
    out.unchanged = (state.styleRef === before);
    // GUI選択（今は sid が入っているので、GUIで「見本なし」に変えて、undoで戻る）
    window.Studio.state.sel = null; syncInspector();
    const sel = document.getElementById('g-styleref');
    sel.value = ''; sel.dispatchEvent(new Event('change'));
    out.gui = state.styleRef;
    await KomaAPI.call('undo');
    out.undo = state.styleRef;
    return out;
  }, a.ids[0]);
  check(r.bad.ok===false && r.bad.error.code==='STYLE_REF_NOT_FOUND', '存在しない見本idは STYLE_REF_NOT_FOUND', JSON.stringify(r.bad).slice(0,140));
  check(r.set.ok && r.state===a.ids[0], 'setPage で見本を設定でき、state に出る', JSON.stringify({ set:r.set.ok, state:r.state }));
  check(r.refs.ok && r.refs.styleRefIncluded===true && r.refs.count===1 && r.refs.supportsRefs===true,
        'assets action:refs が参照構成を機械可読で返す', JSON.stringify(r.refs));
  check(r.cleared==='' && r.afterLoad===a.ids[0], '保存→読み込みで残り、null で空へ戻る', JSON.stringify({ cleared:r.cleared, load:r.afterLoad }));
  check(r.inSpec===a.ids[0], '仕様に見本が出る', String(r.inSpec));
  check(r.afterSpec===a.ids[0], '仕様を適用し直しても残る（往復）', String(r.afterSpec));
  check(r.reset==='', '仕様に無ければ空へ戻る（宣言性）', String(r.reset));
  check(r.badSpec.ok===false && r.badSpec.error.code==='BAD_STYLE_REF' && r.unchanged,
        '不正な仕様は BAD_STYLE_REF で断り、作品を変えない', JSON.stringify(r.badSpec).slice(0,140));
  check(r.gui==='' && r.undo===a.ids[0], 'GUIで解除でき、undo で戻る', JSON.stringify({ gui:r.gui, undo:r.undo }));
  await page.close();
}

console.log('\n--- H8. 見本が素材と重複 → 二重に足さない ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000','#00ff00']);
  const panelId = (await summary(page)).panels[0].id;
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:a.ids[0], refAssets:[a.ids[0], a.ids[1]] });
  await genResult(page); const ps = hParts();
  check(hImgs(ps).length===2 && hImgs(ps)[0]===a.srcs[0] && hImgs(ps)[1]===a.srcs[1],
        '見本が素材にも入っていても1回だけ・先頭に届く', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/STYLE reference/.test(hText(ps)), '重複時も「1枚目は見本」の指示は入る', hText(ps).slice(-160));
  await page.close();
}

console.log('\n--- H9. 見本IDの存在検査は書き込み前（混在入力で作品不変） ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const a = await hAssets(page, ['#ff0000']);
  const r = await page.evaluate(async ([sid]) => {
    const out = {};
    await KomaAPI.call('setPage', { title:'ORIGINAL', showTitle:true, credit:'ORIGINAL', showCredit:true, styleRef:sid, shape:'v', gutter:18 });
    const snap = async () => JSON.stringify({ p: await KomaAPI.call('state'), save:(await KomaAPI.call('project',{action:'save'})).data });
    const before = await snap();
    // 未知ID + title/credit/体裁の同時変更 → 拒否し、作品全体が不変
    out.mixed = await KomaAPI.call('setPage', { title:'CHANGED', credit:'CHANGED', showCredit:false, styleRef:'missing', gutter:40 });
    out.unchanged = (await snap()) === before;
    // 既知IDなら通常更新できる
    out.ok = await KomaAPI.call('setPage', { title:'NEW', styleRef:sid, gutter:22 });
    const s = await KomaAPI.call('state');
    out.afterOk = { title:s.title, ref:s.page.styleRef, gutter:s.page.gutter };
    // null / 空文字で解除
    await KomaAPI.call('setPage', { styleRef:null });
    out.nullCleared = (await KomaAPI.call('state')).page.styleRef;
    await KomaAPI.call('setPage', { styleRef:'' });
    out.emptyCleared = (await KomaAPI.call('state')).page.styleRef;
    return out;
  }, [a.ids[0]]);
  check(r.mixed.ok === false && r.mixed.error.code === 'STYLE_REF_NOT_FOUND', '未知IDは STYLE_REF_NOT_FOUND', JSON.stringify(r.mixed).slice(0,140));
  check(r.unchanged === true, '混在入力で拒否したとき作品全体が不変（title/credit/体裁も）', String(r.unchanged));
  check(r.ok.ok !== false && r.afterOk.title === 'NEW' && r.afterOk.ref === a.ids[0] && r.afterOk.gutter === 22,
        '既知IDなら title・見本・体裁がそろって更新される', JSON.stringify(r.afterOk));
  check(r.nullCleared === '' && r.emptyCleared === '', 'null / 空文字で解除できる', JSON.stringify({ n:r.nullCleared, e:r.emptyCleared }));
  await page.close();
}

console.log('\n--- H10. 見本と描き直し元が同一画像：送る配列と指示文が一致 ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const panelId = (await summary(page)).panels[0].id;
  // まず1枚作る（元画像）
  await hGen(page, { panelId, prompt:'a girl waving', styleRef:'', refAssets:[] });
  await genResult(page);
  // その元画像を素材として登録し、コマの画像層をその素材の src に合わせて「同一画像」を作る
  const same = await page.evaluate(async (pid) => {
    const r = await KomaAPI.call('assets', { action:'add', panelId:pid, prompt:'same as current' });
    const src = window.Studio.state.assets.find(a=>a.id===r.id).src;
    const st = await KomaAPI.call('state', { detail:true });
    const L = st.panels[0].layers.find(x=>x.kind==='image');
    await KomaAPI.call('setPanel', { panelId:pid, layerAction:'update', layerId:L.id, layer:{ src } });
    return { id:r.id, src };
  }, panelId);
  const cur = same.src.split(',')[1];
  const char = await hAssets(page, ['#00ff00']);
  // 同一画像のみ（人物参照なし）
  await page.evaluate(async ([pid, sid]) => {
    await KomaAPI.call('setPage', { styleRef:sid });
    await KomaAPI.call('setPanel', { panelId:pid, prompt:'a girl waving', refAssets:[] });
    window.Studio.state.sel = { kind:'panel', i:0 };
    document.getElementById('p-edit').value = 'make it night';
    document.getElementById('p-redraw').click();
  }, [panelId, same.id]);
  await genResult(page); let ps = hParts();
  check(hImgs(ps).length===1 && hImgs(ps)[0]===cur, '同一画像は1枚だけ送られる', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/BOTH the current artwork of this panel AND the style reference/.test(hText(ps)) && !/SECOND attached image/.test(hText(ps)),
        '「1枚目が兼用」と指示し、2枚目には触れない', hText(ps).slice(-240));
  // 同一画像＋人物参照（描き直しで画像が入れ替わるので、コマの画像層を再び素材srcに合わせる）
  await page.evaluate(async ([pid, cid, src]) => {
    const st = await KomaAPI.call('state', { detail:true });
    const L = st.panels[0].layers.find(x=>x.kind==='image');
    await KomaAPI.call('setPanel', { panelId:pid, layerAction:'update', layerId:L.id, layer:{ src } });
    await KomaAPI.call('setPanel', { panelId:pid, refAssets:[cid] });
    window.Studio.state.sel = { kind:'panel', i:0 };
    document.getElementById('p-edit').value = 'make it night';
    document.getElementById('p-redraw').click();
  }, [panelId, char.ids[0], same.src]);
  await genResult(page); ps = hParts();
  check(hImgs(ps).length===2 && hImgs(ps)[0]===cur && hImgs(ps)[1]===char.srcs[0],
        '同一画像が1枚目、人物参照が2枚目に届く', JSON.stringify(hImgs(ps).map(x=>x.slice(0,8))));
  check(/later attached images \(2nd onward\) are character references/.test(hText(ps)),
        '人物参照を「2枚目以降」と番号で指示する', hText(ps).slice(-200));
  // assets action:refs も同じ構成を返す（コマの画像層を素材srcに合わせて同一画像にする）
  const refs = await page.evaluate(async ([pid, src]) => {
    const st = await KomaAPI.call('state', { detail:true });
    const L = st.panels[0].layers.find(x=>x.kind==='image');
    await KomaAPI.call('setPanel', { panelId:pid, layerAction:'update', layerId:L.id, layer:{ src } });
    return KomaAPI.call('assets', { action:'refs', panelId:pid, redraw:true });
  }, [panelId, same.src]);
  check(refs.ok && refs.currentIsStyle===true && refs.count===2 && /BOTH the current artwork/.test(refs.instruction),
        'assets action:refs も兼用構成に追随する', JSON.stringify({ c:refs.currentIsStyle, n:refs.count }));
  // 上限の両側：同一画像＋人物参照2＝3枚は通り、3＝4枚は断る
  const lim = await page.evaluate(async ([pid, cid]) => {
    const extra = [];
    for (const c of ['#0000ff','#ffff00']){ const r=await KomaAPI.call('assets',{action:'add',src:(()=>{const cv=document.createElement('canvas');cv.width=cv.height=8;const x=cv.getContext('2d');x.fillStyle=c;x.fillRect(0,0,8,8);return cv.toDataURL('image/png');})(),prompt:'x'}); extra.push(r.id); }
    await KomaAPI.call('setPanel',{panelId:pid,refAssets:[cid,extra[0]]});
    const okRefs = await KomaAPI.call('assets',{action:'refs',panelId:pid,redraw:true});
    await KomaAPI.call('setPanel',{panelId:pid,refAssets:[cid,extra[0],extra[1]]});
    const over = await KomaAPI.call('assets',{action:'refs',panelId:pid,redraw:true});
    return { okCount: okRefs.count, over: over.ok===false ? over.error.code : 'ok' };
  }, [panelId, char.ids[0]]);
  check(lim.okCount===3 && lim.over==='TOO_MANY_REFS', '上限の両側（3枚は通り、4枚は断る）', JSON.stringify(lim));
  await page.close();
}

console.log('\n--- 動詞の数（期待値は lib/verbs.mjs） ---');
{
  const page = await openStudio(browser, fileURL, aiCfg('google', `http://127.0.0.1:${gPort}`, 'fake-img-model'));
  const d = await page.evaluate(() => KomaAPI.describe ? KomaAPI.describe : KomaAPI.call('describe'));
  check(d.commands.length === VERB_COUNT, 'describe のコマンド数は期待値どおり（lib/verbs.mjs）', 'count=' + d.commands.length);
  await page.close();
}

await browser.close();
await Promise.all([
  new Promise(r => gSrv.server.close(r)),
  new Promise(r => oaiSrv.server.close(r)),
  new Promise(r => relay.server.close(r))
]);

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
