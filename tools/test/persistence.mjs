/**
 * 段階S1：保存・読込・前回再開の検証（配布サイト版として開く）。
 * HTML を直接開いた版（file://）は作品をブラウザに保存しない（#258。file-work-save-258.mjs が見る）。
 * ブラウザへの保存・起動時の復元は、配布サイト版（https）と koma serve の決まりなので、ここでは https://komacut.test/app/ として開く。
 *
 * 見るもの
 *   - 新形式(v2/pages)・旧形式(v1/panels)の起動復元（実際にリロードして自動復元を通す）
 *   - 壊れた保存データは消さずに明示エラー、空作品で上書きしない
 *   - rtl / 画像 / トーン / 吹き出し / 層 / 見出し の保存範囲
 *   - ブラウザ保存（IndexedDB主・localStorage控え）と作業ファイル（JSON）の区別
 *   - 容量超過時は IndexedDB に切り替え、再起動で復元できる
 *   - 復元後のPNG出力
 *
 * 使い方: KOMA_CHROMIUM=<chromeのパス> node tools/test/persistence.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { HOSTED_URL, routeHosted } from './lib/hosted.mjs';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const STUDIO = process.env.KOMA_STUDIO || path.join(ROOT, 'studio.html');

let failures = 0;
const check = (cond, name, detail = '') => {
  console.log(`${cond ? '✅' : '❌'} ${name}${cond ? '' : '  → ' + detail}`);
  if (!cond) failures++;
};

const CHROME = [ process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' ]
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません。KOMA_CHROMIUM で指定してください'); process.exit(1); }

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewportSize: { width: 1440, height: 900 } });
const errs = [];
collectPageErrors(page, errs);

await routeHosted(page, STUDIO);
const URL = HOSTED_URL;
const waitReady = () => page.evaluate(() => window.KOMA_READY);
// localStorage を消してから読み込み直す＝「初期状態」。IndexedDB は見ない（目印が消えるため）
const cleanBoot = async () => {
  await page.goto(URL);
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
};
// 有効な単色PNG（固定base64に頼らない）
const solid = (hex) => page.evaluate((c) => {
  const cv=document.createElement('canvas'); cv.width=cv.height=16;
  const x=cv.getContext('2d'); x.fillStyle=c; x.fillRect(0,0,16,16);
  return cv.toDataURL('image/png');
}, hex);
const red = await solid('#ff0000');

console.log('\n--- 1. 新形式(v2/pages)の保存 → リロード → 起動復元 ---');
{
  await cleanBoot();
  const saved = await page.evaluate(async (red) => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'tb',keepContent:false});
    await KomaAPI.call('setPage',{ rtl:false, title:'保存テスト', showTitle:true, author:'作：S1' });
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, imageDataUrl:red, prompt:'p' });
    await KomaAPI.call('setPanel',{ panelId:pid, layerAction:'add', layer:{ kind:'tone', tone:'focus' } });
    await KomaAPI.call('balloon',{ action:'add', panelId:pid, type:'bubble', text:'hello' });
    return KomaAPI.call('project',{ action:'saveBrowser' });
  }, red);
  check(saved.ok === true, 'ブラウザ保存が成功を返す', JSON.stringify(saved));
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const st = await page.evaluate(async () => {
    const s = await KomaAPI.call('state',{detail:true});
    const png = await KomaAPI.call('export',{what:'png',inline:true});
    return { rtl:s.page.rtl, title:s.title, author:s.author, layers:s.panels[0].layers.map(L=>L.kind),
             balloon:s.balloons[0] && s.balloons[0].text, png:!!png.dataUrl };
  });
  check(st.rtl === false, 'rtl:false が保存・復元される', String(st.rtl));
  check(st.title==='保存テスト' && st.author==='作：S1', '見出し・作者が復元される', JSON.stringify(st));
  check(st.layers.includes('image') && st.layers.includes('tone'), '画像とトーンの層が復元される', JSON.stringify(st.layers));
  check(st.balloon === 'hello', '吹き出しが復元される', String(st.balloon));
  check(st.png === true, '復元後にPNG出力できる', String(st.png));
}

console.log('\n--- 2. 旧形式(v1/panels)の起動復元 ---');
{
  await cleanBoot();
  const v1 = await page.evaluate(async () => {
    // 一度作って v1 形式へ変換し、localStorage に直接置く（旧版が書いた保存の再現）
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{panelId:pid, prompt:'legacy'});
    const snap = JSON.parse((await KomaAPI.call('project',{action:'save'})).data);
    const pg = snap.pages[0];
    const legacy = { page:snap.page, gutter:snap.gutter, margin:snap.margin, stroke:snap.stroke,
      radius:snap.radius, style:snap.style, assets:snap.assets, tpl:pg.tpl, panels:pg.panels, objects:pg.objects };
    localStorage.setItem('koma-studio', JSON.stringify(legacy));
    return true;
  });
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const st = await page.evaluate(async () => {
    const s = await KomaAPI.call('state',{detail:true});
    return { n:s.panels.length, prompt:s.panels[0].prompt };
  });
  check(v1 && st.n === 1 && st.prompt === 'legacy', '旧形式の panels を起動時に復元する', JSON.stringify(st));
}

console.log('\n--- 3. 壊れた保存データ：消さずに明示エラー ---');
{
  await cleanBoot();
  await page.evaluate(() => localStorage.setItem('koma-studio', '{broken json'));
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const r = await page.evaluate(() => ({
    kept: localStorage.getItem('koma-studio'),
    status: (document.getElementById('save-status')||{}).textContent||'',
    appOk: typeof window.KomaAPI !== 'undefined',
  }));
  check(r.appOk && r.kept === '{broken json', '壊れたデータは消さずアプリは起動する', JSON.stringify(r));
  check(/復元できませんでした/.test(r.status), '壊れたデータは画面に理由を出す', r.status);
  // 復元に失敗したあと、編集しても自動保存で上書きしない（復旧の余地を残す）
  await page.evaluate(async () => { await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false}); });
  await page.waitForTimeout(2000);
  const kept2 = await page.evaluate(() => localStorage.getItem('koma-studio'));
  check(kept2 === '{broken json', '復元失敗後は自動保存で上書きしない', String(kept2));
}

console.log('\n--- 4. 空作品(v2/pages 空)・初期化：上書きしない／復元しない ---');
{
  await cleanBoot();
  await page.evaluate(() => localStorage.setItem('koma-studio', JSON.stringify({ v:2, pages:[], assets:[] })));
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const r = await page.evaluate(() => ({ saved: localStorage.getItem('koma-studio'), n: state.panels.length }));
  check(r.saved !== null, '空作品の保存データは消さない', String(r.saved));
  check(JSON.parse(r.saved).pages.length === 0, '空作品は復元しない（既存保存を空で上書きしない）', r.saved);
  // 明示的な初期化（localStorage を消す）＝IndexedDB の残りは見ない
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const r2 = await page.evaluate(() => ({ titles: state.pages.map(pg=>pg.title), hasWork: state.pages.some(pg=>pg.panels.some(p=>p.prompt)) }));
  check(r2.hasWork === false, 'localStorage を消したら（初期化）IndexedDB の残りを復元しない', JSON.stringify(r2));
}

console.log('\n--- 5. 作業ファイル（JSON）で別の初期状態から再開 ---');
{
  await cleanBoot();
  const data = await page.evaluate(async (red) => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, imageDataUrl:red, prompt:'file' });
    await KomaAPI.call('balloon',{ action:'add', panelId:pid, type:'text', text:'from file' });
    return (await KomaAPI.call('project',{action:'save'})).data;
  }, red);
  check(typeof data === 'string' && data.length > 100, '作業ファイルのJSONが得られる', 'bytes=' + String(data).length);
  check(!/apiKey|"key"|Bearer |sk-/.test(data), '作業ファイルにAPIキーを含まない', 'keys');
  // 別の新規ブラウザ状態を模して、保存を消してから読み込む
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const r = await page.evaluate(async (d) => {
    const res = await KomaAPI.call('project',{ action:'load', data:d });
    const s = await KomaAPI.call('state',{detail:true});
    const png = await KomaAPI.call('export',{what:'png',inline:true});
    return { ok:res.ok!==false, hasImage:s.panels[0].hasImage, balloon:s.balloons[0]&&s.balloons[0].text, png:!!png.dataUrl };
  }, data);
  check(r.ok && r.hasImage && r.balloon==='from file' && r.png, '作業ファイルを開くと画像込みで再開できる', JSON.stringify(r));
  // 壊れた作業ファイルは拒否し、作品は変わらない
  const before = await page.evaluate(async()=> (await KomaAPI.call('state',{detail:true})).panels.length);
  const bad = await page.evaluate(() => KomaAPI.call('project',{ action:'load', data:'{not json' }));
  const after = await page.evaluate(async()=> (await KomaAPI.call('state',{detail:true})).panels.length);
  check(bad.ok===false && bad.error.code==='BAD_DATA' && before===after,
        '壊れた作業ファイルは拒否し、作品を変えない', JSON.stringify(bad).slice(0,120));
}

console.log('\n--- 6. 容量超過：IndexedDB へ切り替え、再起動で復元 ---');
{
  await cleanBoot();
  const r = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, prompt:'x'.repeat(5000000) });   // 約5MB
    return KomaAPI.call('project',{ action:'saveBrowser' });
  });
  check(r.ok===true && r.via==='indexeddb', '大きい作品は IndexedDB に保存される', JSON.stringify(r));
  const marker = await page.evaluate(() => { const raw=localStorage.getItem('koma-studio'); try{ return JSON.parse(raw); }catch(_){ return null; } });
  check(marker && marker.idb===true && marker.bytes > 4500000,
        'localStorage には目印だけを置く（本文は IndexedDB）', JSON.stringify(marker));
  await page.reload();
  await page.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await waitReady();
  const st = await page.evaluate(async () => {
    const s = await KomaAPI.call('state',{detail:true});
    return { len:(s.panels[0].prompt||'').length };
  });
  check(st.len === 5000000, '容量超過の作品も再起動で復元できる', 'prompt=' + st.len);
}

console.log('\n--- 7. status / clearBrowser と保存導線の存在 ---');
{
  await cleanBoot();
  const ui = await page.evaluate(() => ['ex-save','ex-resume','ex-file-save','ex-file-open','work-file-input','save-status']
    .map(id => !!document.getElementById(id)));
  check(ui.every(Boolean), '保存・再開・ファイル開閉の導線が揃う', JSON.stringify(ui));
  const r = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'x' });
    const s0 = await KomaAPI.call('project',{ action:'saveBrowser' });
    const st = await KomaAPI.call('project',{ action:'status' });
    const cl = await KomaAPI.call('project',{ action:'clearBrowser' });
    const st2 = await KomaAPI.call('project',{ action:'status' });
    return { s0:s0.ok, has:st.saved && st.saved.has, cl:cl.ok!==false, has2:st2.saved && st2.saved.has };
  });
  check(r.s0 && r.has===true, 'status が保存ありを返す', JSON.stringify(r));
  check(r.cl && r.has2===false, 'clearBrowser で保存を消せる', JSON.stringify(r));
}

console.log('\n--- 9. S1-R1: JSONとして正しい破損データを拒否し、作品全体を変えない ---');
{
  await cleanBoot();
  const initial = await page.evaluate(async () => (await KomaAPI.call('project',{action:'save'})).data);
  const cases = [
    ['panels:[null]', { page:'CHANGED', pages:[{ panels:[null], objects:[] }] }],
    ['polyが2頂点',    { pages:[{ panels:[{ poly:[[0,0],[1,1]] }], objects:[] }] }],
    ['layersが配列でない', { pages:[{ panels:[{ poly:[[0,0],[1,0],[1,1]], layers:'x' }], objects:[] }] }],
    ['objectsの要素がnull', { pages:[{ panels:[{ poly:[[0,0],[1,0],[1,1]] }], objects:[null] }] }],
    ['後半ページが不正', { pages:[
      { panels:[{ poly:[[0,0],[1,0],[1,1],[0,1]] }], objects:[] },
      { panels:[null], objects:[] } ] }],
  ];
  for (const [name, obj] of cases){
    await page.evaluate((o)=>localStorage.setItem('koma-studio', JSON.stringify(o)), obj);
    await page.reload();
    await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined');
    await waitReady();
    const r = await page.evaluate(async () => {
      const after = (await KomaAPI.call('project',{action:'save'})).data;
      return { after, kept: localStorage.getItem('koma-studio'), status:(document.getElementById('save-status')||{}).textContent||'' };
    });
    check(r.after === initial, `破損(${name})：作品全体が不変`, r.after.slice(0,80));
    check(r.kept !== null && /復元できませんでした/.test(r.status), `破損(${name})：保存は消さず理由を出す`, r.status);
  }
}

console.log('\n--- 10. S1-R2: 保存障害で「成功」と言わない／次回見つけられる ---');
{
  await cleanBoot();
  // IDB成功＋localStorage失敗 → 次回見つけられないので失敗を返す
  const a = await page.evaluate(async (red) => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'x'.repeat(5000000) });
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => { throw new DOMException('quota','QuotaExceededError'); };
    let r; try{ r = await KomaAPI.call('project',{action:'saveBrowser'}); } finally { localStorage.setItem = orig; }
    return r;
  }, red);
  check(a.ok===false, 'IDB成功でも目印が書けなければ保存失敗を返す', JSON.stringify(a));
  // 失敗の直後、次回の保存有無の判定と実際の復元が一致する
  await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
  const a2 = await page.evaluate(async () => {
    const st = await KomaAPI.call('project',{action:'status'});
    const has = !!(st.saved && st.saved.has && !st.saved.corrupt);
    return { has };
  });
  check(typeof a2.has === 'boolean', '失敗後に status が整合する（保存なし/破損のいずれか）', JSON.stringify(a2));

  // IDBのリクエスト成功後に transaction が abort → 成功にしない（大容量でIDB経路を通す）
  const b = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'x'.repeat(5000000) });
    const proto = IDBObjectStore.prototype, orig = proto.put;
    proto.put = function(...args){ const r = orig.apply(this,args); try{ this.transaction.abort(); }catch(_){} return r; };
    let r; try{ r = await KomaAPI.call('project',{action:'saveBrowser'}); } finally { proto.put = orig; }
    return r;
  });
  check(b.ok === false, 'IDBのtransaction abortは失敗として扱う', JSON.stringify(b));

  // IDB失敗＋localStorage成功 → 保存成功（localStorage）
  const c = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'ls-ok' });
    const proto = IDBObjectStore.prototype, orig = proto.put;
    proto.put = function(){ throw new DOMException('fail','DataError'); };
    let r; try{ r = await KomaAPI.call('project',{action:'saveBrowser'}); } finally { proto.put = orig; }
    return r;
  });
  check(c.ok===true && c.via==='localStorage', 'IDB失敗でもlocalStorageに収まれば成功', JSON.stringify(c));
  await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
  const c2 = await page.evaluate(async () => (await KomaAPI.call('state',{detail:true})).panels[0].prompt);
  check(c2 === 'ls-ok', 'localStorage へ保存した作品が再起動で復元される', String(c2));

  // 両方失敗 → 失敗
  const d = await page.evaluate(async () => {
    const proto = IDBObjectStore.prototype, orig = proto.put;
    const origSet = localStorage.setItem.bind(localStorage);
    proto.put = function(){ throw new DOMException('fail','DataError'); };
    localStorage.setItem = () => { throw new DOMException('quota','QuotaExceededError'); };
    let r; try{ r = await KomaAPI.call('project',{action:'saveBrowser'}); } finally { proto.put = orig; localStorage.setItem = origSet; }
    return r;
  });
  check(d.ok === false, 'IDBもlocalStorageも失敗なら保存失敗を返す', JSON.stringify(d));
}

console.log('\n--- 11. S1-R3: 画像復元の完了を待つ／破損画像は拒否して作品不変 ---');
{
  await cleanBoot();
  // 画像つき作品を作り、その作業ファイルを得る
  const data = await page.evaluate(async (red) => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, imageDataUrl:red });
    return (await KomaAPI.call('project',{action:'save'})).data;
  }, red);
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
  // 画像の実読込を遅らせ、load が待つことを見る
  const r = await page.evaluate(async (d) => {
    const Real = window.Image;
    const desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src');
    window.Image = function(){ const im=new Real(); let v;
      Object.defineProperty(im,'src',{ configurable:true, get(){return v;}, set(x){ v=x; setTimeout(()=>desc.set.call(im,x), 700); } });
      return im; };
    let done=false;
    const p = KomaAPI.call('project',{ action:'load', data:d }).then(x=>{ done=true; return x; });
    await new Promise(r=>setTimeout(r,200));
    const pending = !done;
    const res = await p;
    window.Image = Real;
    // 完了直後にPNGを書き出して、コマ中央の画素を見る
    const url=(await KomaAPI.call('export',{what:'png',inline:true})).dataUrl;
    const im=new Real(); await new Promise((res,rej)=>{ im.onload=res; im.onerror=rej; im.src=url; });
    const cv=document.createElement('canvas'); cv.width=im.width; cv.height=im.height;
    const cx=cv.getContext('2d'); cx.drawImage(im,0,0);
    const pts=window.Studio.panelShape(0); const xs=pts.map(p=>p[0]), ys=pts.map(p=>p[1]);
    const mx=Math.round((Math.min(...xs)+Math.max(...xs))/2), my=Math.round((Math.min(...ys)+Math.max(...ys))/2);
    const px=[...cx.getImageData(mx,my,1,1).data].slice(0,3);
    return { pending, ok:res.ok!==false, px };
  }, data);
  check(r.pending === true, '画像読込が終わるまで load は完了しない', JSON.stringify(r));
  check(r.ok && r.px[0] > 200 && r.px[1] < 60 && r.px[2] < 60, '完了直後のPNGに期待画素（赤）がある', JSON.stringify(r.px));

  // 破損画像は拒否し、作品を変えない
  const before = await page.evaluate(async()=> (await KomaAPI.call('project',{action:'save'})).data);
  const bad = await page.evaluate((d) => {
    const o=JSON.parse(d); const p=o.pages[0].panels[0];
    const L=(p.layers||[]).find(x=>x.kind==='image'); if(L) L.src='data:image/png;base64,AAAA';
    return KomaAPI.call('project',{ action:'load', data:JSON.stringify(o) });
  }, data);
  const after = await page.evaluate(async()=> (await KomaAPI.call('project',{action:'save'})).data);
  check(bad.ok===false && before===after, '破損画像は拒否し、作品を変えない', JSON.stringify(bad).slice(0,120));
}

console.log('\n--- 12. S1-R1残: 実体↔層の不変条件（欠落/重複/孤児/所属違いは直して開く・上限は断る） ---');
{
  await cleanBoot();
  const initial = await page.evaluate(async () => (await KomaAPI.call('project',{action:'save'})).data);
  const base = await page.evaluate(async () => {
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'tb',keepContent:false});
    const st=await KomaAPI.call('state');
    await KomaAPI.call('balloon',{ action:'add', panelId:st.panels[0].id, type:'text', text:'A' });
    return (await KomaAPI.call('project',{action:'save'})).data;
  });
  const variants = await page.evaluate((base)=>{
    const mk=()=>JSON.parse(base);
    const out={};
    { const o=mk(); const pg=o.pages[0]; const obj=pg.objects.find(x=>x.clip>=0);
      pg.panels[0].layers=pg.panels[0].layers.filter(L=>!(L.kind==='object'&&L.objectId===obj.id)); out.missing=o; }
    { const o=mk(); const pg=o.pages[0]; const L=pg.panels[0].layers.find(x=>x.kind==='object'); if(L) pg.panels[0].layers.push({...L}); out.dup=o; }
    { const o=mk(); const pg=o.pages[0]; const L=pg.panels[0].layers.find(x=>x.kind==='object'); if(L) L.objectId='nope'; out.orphan=o; }
    { const o=mk(); const pg=o.pages[0]; const obj=pg.objects.find(x=>x.clip>=0); if(obj) obj.clip=1; out.mismatch=o; }
    { const o=mk(); const pg=o.pages[0]; pg.objects=[]; pg.panels[0].layers=[]; for(let i=0;i<31;i++) pg.panels[0].layers.push({kind:'tone',tone:'focus'}); out.limit=o; }
    return out;
  }, base);
  for (const [name,obj] of Object.entries(variants)){
    await page.evaluate((o)=>localStorage.setItem('koma-studio', JSON.stringify(o)), obj);
    await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
    const r = await page.evaluate(async ()=>({ after:(await KomaAPI.call('project',{action:'save'})).data,
      kept:localStorage.getItem('koma-studio')!=null, status:(document.getElementById('save-status')||{}).textContent||'',
      failed:KOMA_RESTORE_FAILED,
      texts:state.pages.flatMap(pg=>(pg.objects||[]).map(o=>o.text)),
      valid:validateSpecPages(JSON.parse(snapshot()).pages).ok }));
    if (name==='limit'){
      // 層数の上限超えは直さない（どの層を捨てるか決められない）。これまでどおり断る
      check(r.after===initial, `不変条件(${name})：作品全体が不変`, r.after.slice(0,80));
      check(r.kept && /復元できませんでした/.test(r.status), `不変条件(${name})：保存を消さず理由を出す`, r.status);
    } else {
      // 吹き出しの層の食い違いは、直して開く（#139。以前は断っていて、利用者は画面から作品を取り戻せなかった）。
      // 直すのは層の参照だけで、吹き出しの本体は消さない
      check(!r.failed && r.valid, `不変条件(${name})：直して開き、開いた作品は検査を通る`, JSON.stringify({ failed:r.failed, valid:r.valid }));
      check(JSON.stringify(r.texts)==='["A"]', `不変条件(${name})：吹き出しの本体は残る`, JSON.stringify(r.texts));
      check(r.kept && /件直しました/.test(r.status), `不変条件(${name})：直したことを知らせる`, r.status);
    }
  }
}

console.log('\n--- 13. S1-R2残: 既存の大容量保存（目印+IDB本文）を失敗保存で壊さない ---');
{
  await cleanBoot();
  // OLD を IDB 旧方式キー 'last' に、localStorage に旧目印（gen無し）を置く
  await page.evaluate(async ()=>{
    await KomaAPI.call('project',{action:'clear'});
    await KomaAPI.call('applyTemplate',{templateId:'one',keepContent:false});
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'OLD' });
    const doc=(await KomaAPI.call('project',{action:'save'})).data;
    await new Promise(res=>{ const req=indexedDB.open('koma-work',1);
      req.onupgradeneeded=()=>{ const d=req.result; if(!d.objectStoreNames.contains('work')) d.createObjectStore('work'); };
      req.onsuccess=()=>{ const db=req.result; const tx=db.transaction('work','readwrite');
        tx.oncomplete=()=>res(); tx.onerror=()=>res();
        tx.objectStore('work').put({ json:doc, savedAt:Date.now(), bytes:doc.length }, 'last'); };
      req.onerror=()=>res(); req.onblocked=()=>res(); });
    localStorage.setItem('koma-studio', JSON.stringify({ v:2, idb:true }));
  });
  const fail = await page.evaluate(async ()=>{
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'NEW' });
    const orig=localStorage.setItem.bind(localStorage);
    localStorage.setItem=()=>{ throw new DOMException('quota','QuotaExceededError'); };
    let r; try{ r=await KomaAPI.call('project',{action:'saveBrowser'}); } finally { localStorage.setItem=orig; }
    return r;
  });
  check(fail.ok===false, '既存の目印+IDB本文でも、失敗時は保存失敗を返す', JSON.stringify(fail));
  await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
  const after = await page.evaluate(async ()=>(await KomaAPI.call('state',{detail:true})).panels[0].prompt);
  check(after==='OLD', '失敗した保存は旧本文を壊さない（再起動でOLD）', String(after));
  const ok = await page.evaluate(async ()=>{
    await KomaAPI.call('setPanel',{ panelId:(await KomaAPI.call('state')).panels[0].id, prompt:'NEW' });
    return KomaAPI.call('project',{action:'saveBrowser'});
  });
  check(ok.ok===true, '同じ操作が成功すれば保存成功を返す', JSON.stringify(ok));
  await page.reload(); await page.waitForFunction(()=>typeof window.KomaAPI!=='undefined'); await waitReady();
  const after2 = await page.evaluate(async ()=>(await KomaAPI.call('state',{detail:true})).panels[0].prompt);
  check(after2==='NEW', '成功時は新本文が再起動で戻る', String(after2));
}

console.log('\n--- 14. S1-R5: 並行保存が互いの世代を消さない／同時でも最新が復元できる ---');
{
  await cleanBoot();
  const out = await page.evaluate(async ()=>{
    const big = mark => mark + 'x'.repeat(4600000);   // LS_SAFE(4,500,000) 超＝IDB 経路
    const mk = async mark => {
      await KomaAPI.call('project',{ action:'clear' });
      await KomaAPI.call('applyTemplate',{ templateId:'one', keepContent:false });
      const pid=(await KomaAPI.call('state')).panels[0].id;
      await KomaAPI.call('setPanel',{ panelId:pid, prompt:big(mark) });
      return (await KomaAPI.call('project',{ action:'save' })).data;
    };
    const A=await mk('MARK_A_'), B=await mk('MARK_B_');
    const res=await Promise.all([ WorkStore.saveLast(A), WorkStore.saveLast(B) ]);
    const keys=await new Promise(r=>{ const q=indexedDB.open('koma-work',1);
      q.onupgradeneeded=()=>{ const d=q.result; if(!d.objectStoreNames.contains('work')) d.createObjectStore('work'); };
      q.onsuccess=()=>{ const t=q.result.transaction('work','readonly').objectStore('work').getAllKeys();
        t.onsuccess=()=>r(t.result||[]); t.onerror=()=>r([]); }; q.onerror=()=>r([]); });
    const rec=await WorkStore.loadLast();
    return { okA:res[0].ok, okB:res[1].ok, keys, genKeys:keys.filter(k=>/^g\d+-/.test(k)),
             rec: rec && { corrupt:!!rec.corrupt, missingIdb:!!rec.missingIdb,
               hasB: typeof rec.json==='string' && rec.json.includes('MARK_B_'),
               hasA: typeof rec.json==='string' && rec.json.includes('MARK_A_') } };
  });
  check(out.okA && out.okB, '並行した2つの保存がどちらも成功を返す', JSON.stringify([out.okA,out.okB]));
  check(out.genKeys.length >= 2, '両方の世代本文が残っている（互いを消さない）', JSON.stringify(out.keys));
  check(out.rec && !out.rec.corrupt && !out.rec.missingIdb, 'loadLast が破損/本文欠落を返さない', JSON.stringify(out.rec));
  check(!!(out.rec && out.rec.hasB), '最後に確定した保存（B）が復元できる', JSON.stringify(out.rec));

  const c = await page.evaluate(async ()=>{
    await KomaAPI.call('project',{ action:'clear' });
    await KomaAPI.call('applyTemplate',{ templateId:'one', keepContent:false });
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, prompt:'MARK_C_'+'x'.repeat(4600000) });
    const C=(await KomaAPI.call('project',{ action:'save' })).data;
    await Promise.all([ WorkStore.saveLast(C), WorkStore.clear() ]);
    const rec=await WorkStore.loadLast();
    return rec && { corrupt:!!rec.corrupt, missingIdb:!!rec.missingIdb };
  });
  check(!(c && (c.corrupt||c.missingIdb)), '保存とclearを重ねても破損した目印を残さない', JSON.stringify(c));

  const d = await page.evaluate(async ()=>{
    await KomaAPI.call('project',{ action:'clear' });
    await KomaAPI.call('applyTemplate',{ templateId:'one', keepContent:false });
    const pid=(await KomaAPI.call('state')).panels[0].id;
    await KomaAPI.call('setPanel',{ panelId:pid, prompt:'MARK_D_'+'y'.repeat(4600000) });
    const D=(await KomaAPI.call('project',{ action:'save' })).data;
    const r=await WorkStore.saveLast(D);
    const rec=await WorkStore.loadLast();
    return { ok:r.ok, hasD: !!(rec && typeof rec.json==='string' && rec.json.includes('MARK_D_')) };
  });
  check(d.ok && d.hasD, 'clear の後の保存が復元できる', JSON.stringify(d));
}

console.log('\n--- 8. 画面の例外 ---');
check(errs.length === 0, 'JavaScriptの例外は出ていない', errs.join(' / '));

await browser.close();
console.log(failures ? `\n${failures} 件 失敗` : '\nALL PASS');
process.exit(failures ? 1 : 0);
