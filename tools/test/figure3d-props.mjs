/** 持ち物の 3D の形（E-1 変換）。
 * A. docs/figure3d/models/prop-<種類>.glb（tools/figure3d/build_props.py が作る）を core の fig3dPropFromGlb で読む：
 *    5種（剣・花・本・カバン・盾。銃は 2D の絵のまま）・三角形の数（決めた細かさ）・埋め込みの大きさ（計 45.3KiB 以内）・
 *    2D の絵の決まり（握る所・向き・長さ。単位 0.15m）にそろっている・閉じた面（花びらとカバンは減らすと残る辺が少しある）・prop-stats.json と合う
 * B. 読めない GLB は断る（GLB でない・拡張を使う・prop_body が無い）。断った種類は入れない
 * C. 画面：起動時に5種を読み、銃は無い。読み込みで警告を出さない。動くコマの HTML でも読む。studio.html の埋め込みはファイルと同じ
 * 描き方（2D の絵の置き換え）は E-2。この試験では、まだ描かないことを確かめない（今の描き方の試験が見る）
 * 使い方: node tools/test/figure3d-props.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const models = path.join(root, 'docs/figure3d/models');
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 600)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);
const UNIT = .15;   // 2D の持ち物の絵の単位（core の FIG_UNIT）
const KINDS = ['sword', 'flower', 'book', 'bag', 'shield'];
const TRIS = { sword:300, flower:600, book:224, bag:300, shield:300 };   // 決めた細かさ（2026-12-19）
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const range = (parts, k) => { let lo = Infinity, hi = -Infinity; for (const p of parts) for (let i = k; i < p.pos.length; i += 3){ lo = Math.min(lo, p.pos[i] / UNIT); hi = Math.max(hi, p.pos[i] / UNIT); } return [lo, hi]; };
const odd = p => { const n = new Map(); for (let i = 0; i < p.idx.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]){ const x = p.idx[i + a], y = p.idx[i + b], k = Math.min(x, y) * 65536 + Math.max(x, y); n.set(k, (n.get(k) || 0) + 1); } return [...n.values()].filter(c => c !== 2).length; };

console.log('--- A. 変換した GLB ---');
const files = Object.fromEntries(KINDS.map(k => [k, path.join(models, `prop-${k}.glb`)]));
check(KINDS.every(k => fs.existsSync(files[k])) && !fs.existsSync(path.join(models, 'prop-gun.glb')), '5種の GLB がある（銃は作らない）');
const P = {}, emb = {};
for (const k of KINDS){
  try { P[k] = C.fig3dPropFromGlb(fs.readFileSync(files[k])); } catch (e){ P[k] = null; check(false, `${k} を読める`, e.message); }
  emb[k] = 4 * Math.ceil(fs.statSync(files[k]).size / 3);
}
const ok = KINDS.every(k => P[k]);
check(ok, '5種とも fig3dPropFromGlb で読める');
if (ok){
  check(KINDS.every(k => P[k].tris <= TRIS[k] * 1.02 && P[k].tris >= TRIS[k] * .9), '三角形の数は決めた細かさ（剣 300・花 600・本 224・カバン 300・盾 300）', J(Object.fromEntries(KINDS.map(k => [k, P[k].tris]))));
  const total = KINDS.reduce((s, k) => s + emb[k], 0);
  check(total <= 45.3 * 1024, `埋め込みの大きさは計 45.3KiB 以内（${total} バイト）`, J(emb));
  check(KINDS.every(k => P[k].parts.every(p => !p.nrm || p.nrm.length === p.pos.length)) && KINDS.every(k => (k === 'flower') === P[k].parts.some(p => p.name === 'accent')),
    '部品は prop_body と、花だけに差し色の prop_accent（花びら）');
  const T = C.FIG_PROP_ANGLES;
  const sw = P.sword.parts, [su0, su1] = range(sw, 0), [sv0, sv1] = range(sw, 1);
  const grip = Array.from({ length:sw[0].pos.length / 3 }, (_, i) => [0, 1, 2].map(q => sw[0].pos[3 * i + q] / UNIT)).filter(([u]) => Math.abs(u) < .2);
  check(near(su1, T.sword.tip[0], .1) && su0 < -.6 && su0 > -1.3 && near(-sv0, .6, .15) && near(sv1, .6, .15) && grip.length && grip.every(([, v, w]) => Math.abs(v) < .3 && Math.abs(w) < .3),
    `剣：先は 2D の先のつまみ（u=${T.sword.tip[0]}）、つばは v に ±0.6 ほど、握る所は柄の中`, J({ su0, su1, sv0, sv1, grip:grip.length }));
  const acc = P.flower.parts.find(p => p.name === 'accent'), [au0, au1] = range([acc], 0), [fu0] = range(P.flower.parts, 0);
  check(near((au0 + au1) / 2, T.flower.tip[0], .3) && fu0 < 0 && fu0 > -1,
    `花：花びら（差し色）の真ん中は 2D の花の中心（u=${T.flower.tip[0]}）、茎は握る所の少し下から`, J({ au0, au1, fu0 }));
  const [bu0, bu1] = range(P.book.parts, 0), [bv0, bv1] = range(P.book.parts, 1), [bw0, bw1] = range(P.book.parts, 2);
  check(near(bv0, -.2, .03) && near(bv1, T.book.tip[1], .03) && near(bu0, -bu1, .03) && bw1 - bw0 < .35,
    `本：v は 2D の絵と同じ -0.2〜${T.book.tip[1]}（上の端が先のつまみ）、u は真ん中・薄い`, J({ bu0, bu1, bv0, bv1, bw0, bw1 }));
  const [gu0, gu1] = range(P.bag.parts, 0), [gv0, gv1] = range(P.bag.parts, 1);
  check(near(gu0, 0, .03) && gu1 > 1 && near(gv0, -.85, .03) && near(gv1, .85, .03), 'カバン：持ち手の上が握る所で、u の向き（下）に垂れる。幅は 2D の絵と同じ 1.7', J({ gu0, gu1, gv0, gv1 }));
  const [hu0, hu1] = range(P.shield.parts, 0), [hv0, hv1] = range(P.shield.parts, 1), [hw0, hw1] = range(P.shield.parts, 2);
  check(near(hu0, -1.3, .03) && near(hu1, 1.3, .03) && near(hv0, -1.3, .05) && near(hv1, 1.3, .05) && near(hw0, 0, .02) && hw1 > .2,
    '盾：真ん中が原点（前腕の真ん中）・直径 2.6・裏が w=0 で前が +w', J({ hu0, hu1, hv0, hv1, hw0, hw1 }));
  const odds = Object.fromEntries(KINDS.flatMap(k => P[k].parts.map(p => [`${k}.${p.name}`, odd(p)])));
  check(['sword.body', 'flower.body', 'book.body', 'shield.body'].every(k => odds[k] === 0) && odds['flower.accent'] <= 10 && odds['bag.body'] <= 10,
    '閉じた面（どの辺も三角形2つに挟まれる）。花びらとカバンは、減らすと残る辺が 10 本以内', J(odds));
  const stats = JSON.parse(fs.readFileSync(path.join(models, 'prop-stats.json'), 'utf8'));
  check(KINDS.every(k => stats[k] && stats[k].embedded === emb[k] && Object.values(stats[k].tris).reduce((a, b) => a + b, 0) === P[k].tris),
    'prop-stats.json（作ったときの記録）は GLB と合う', J(Object.fromEntries(KINDS.map(k => [k, stats[k] && stats[k].embedded]))));
}

console.log('--- B. 読めない GLB は断り、5種だけを採用する ---');
check(J(C.FIG3D_PROP_KINDS) === J(KINDS), 'FIG3D_PROP_KINDS は銃を除く5種（sword・flower・book・bag・shield）', J(C.FIG3D_PROP_KINDS));
const glb = (j, verts = [0, 0, 0, 1, 0, 0, 0, 1, 0], tris = [0, 1, 2]) => {
  let js = Buffer.from(JSON.stringify(j)); while (js.length % 4) js = Buffer.concat([js, Buffer.from(' ')]);
  const bin = Buffer.alloc(48); new Float32Array(bin.buffer, bin.byteOffset, 9).set(verts); new Uint16Array(bin.buffer, bin.byteOffset + 36, 3).set(tris);
  const h = Buffer.alloc(12); h.writeUInt32LE(0x46546C67, 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const c = (b, t) => { const x = Buffer.alloc(8); x.writeUInt32LE(b.length, 0); x.writeUInt32LE(t, 4); return Buffer.concat([x, b]); };
  return new Uint8Array(Buffer.concat([h, c(js, 0x4E4F534A), c(bin, 0x004E4942)]));
};
const base = name => ({ asset:{ version:'2.0' }, nodes:[{ name, mesh:0 }], meshes:[{ primitives:[{ attributes:{ POSITION:0 }, indices:1, mode:4 }] }],
  accessors:[{ bufferView:0, componentType:5126, count:3, type:'VEC3', min:[0, 0, 0], max:[1, 1, 0] }, { bufferView:1, componentType:5123, count:3, type:'SCALAR' }],
  bufferViews:[{ buffer:0, byteOffset:0, byteLength:36 }, { buffer:0, byteOffset:36, byteLength:6 }], buffers:[{ byteLength:48 }] });
const tryRead = b => { try { return C.fig3dPropFromGlb(b).tris; } catch (e){ return 'error:' + e.message; } };
const validGlb = glb(base('prop_body')), validB64 = Buffer.from(validGlb).toString('base64');
const nanGlb = glb(base('prop_body'), [0, 0, 0, NaN, 0, 0, 0, 1, 0]);
const infGlb = glb(base('prop_body'), [0, 0, 0, Infinity, 0, 0, 0, 1, 0]);
const overflowGlb = glb({ ...base('prop_body'), nodes:[{ name:'prop_body', mesh:0, translation:[3e38, 0, 0] }] }, [1e38, 0, 0, 1, 0, 0, 0, 1, 0]);
const r = {
  good:tryRead(validGlb),
  nonBytes:tryRead('not-bytes'),
  notGlb:tryRead(new Uint8Array(40)),
  extUsed:tryRead(glb({ ...base('prop_body'), extensionsUsed:['KHR_draco_mesh_compression'] })),
  extReq:tryRead(glb({ ...base('prop_body'), extensionsRequired:['KHR_draco_mesh_compression'] })),
  extBad:tryRead(glb({ ...base('prop_body'), extensionsRequired:'bad' })),
  extBuf:tryRead(glb({ ...base('prop_body'), buffers:[{ byteLength:48, uri:'ext.bin' }] })),
  noBody:tryRead(glb(base('prop_handle'))),
  onlyAcc:tryRead(glb(base('prop_accent'))),
  dupBody:tryRead(glb({ ...base('prop_body'), nodes:[{ name:'prop_body', mesh:0 }, { name:'prop_body', mesh:0 }] })),
  rotBody:tryRead(glb({ ...base('prop_body'), nodes:[{ name:'prop_body', mesh:0, rotation:[0, .7071068, 0, .7071068] }] })),
  degen:tryRead(glb(base('prop_body'), [0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 0, 0])),
  nanPos:tryRead(nanGlb),
  infPos:tryRead(infGlb),
  overflowPos:tryRead(overflowGlb),
};
check(r.good === 1 && Object.entries(r).every(([k, v]) => k === 'good' || String(v).startsWith('error:')),
  '三角形1つの GLB は読め、非バイト列・非GLB・extensionsUsed/extensionsRequired・外部バッファ・prop_body欠落/重複/回転・退化面・NaN/Infinity/桁あふれ頂点は断る', J(r));

// 除外（gun・未知名・Object.prototype 名・プロトタイプ継承キー）
const protoProps = Object.assign(Object.create({ sword:validB64 }), { gun:validB64, hammer:validB64, toString:validB64, constructor:validB64 });
const adExcl = C.fig3dAdoptModels({ props:protoProps });
const adProtoTop = C.fig3dAdoptModels(Object.create({ props:{ sword:validB64 } }));
check(!adExcl.props.length && !adExcl.loaded.length && !adExcl.failed.length && !adProtoTop.props.length && !adProtoTop.failed.length
  && ['sword', 'gun', 'hammer', 'toString', 'constructor'].every(k => C.fig3dProp(k) === null),
  '読み込み除外：gun・未知の名前・Object.prototype 名・継承プロパティは採用せず failed にも入れない', J({ adExcl, adProtoTop }));

// base64 の型・空文字・非オブジェクト（既存の人形の読込と同じく無視し、例外を出さない）
const adTypes = [
  C.fig3dAdoptModels(null),
  C.fig3dAdoptModels('bad'),
  C.fig3dAdoptModels({ props:null }),
  C.fig3dAdoptModels({ props:[validB64] }),
  C.fig3dAdoptModels({ watari:'', dora:null, props:{ sword:'', flower:null, book:123, bag:{}, shield:undefined } }),
];
check(adTypes.every(x => !x.props.length && !x.loaded.length && !x.failed.length) && KINDS.every(k => C.fig3dProp(k) === null),
  'base64 の型違い・空文字・非オブジェクトは採用せず無視する（人形と同じ扱い）', J(adTypes));

// 対象キーの不正データは failed に記録し、採用しない
const adBad = C.fig3dAdoptModels({ props:{
  sword:'not-base64',
  flower:Buffer.from(glb({ ...base('prop_body'), extensionsRequired:['KHR_mesh_quantization'] })).toString('base64'),
  book:Buffer.from(nanGlb).toString('base64'),
} });
check(!adBad.props.length && adBad.failed.length === 3 && J(adBad.failed.map(f => f.body)) === J(['prop:sword', 'prop:flower', 'prop:book'])
  && KINDS.every(k => C.fig3dProp(k) === null),
  '対象5種の不正 base64・extensionsRequired・非有限頂点は採用せず failed に記録する', J(adBad));

// 5種の正常読込（gun・未知名が混ざっていても5種だけを採用する）
const adOk = C.fig3dAdoptModels({ props:{
  ...Object.fromEntries(KINDS.map(k => [k, fs.readFileSync(files[k]).toString('base64')])),
  gun:validB64,
  hammer:validB64,
} });
check(J(adOk.props.slice().sort()) === J(['bag', 'book', 'flower', 'shield', 'sword']) && !adOk.loaded.length && !adOk.failed.length
  && KINDS.every(k => C.fig3dProp(k) && C.fig3dProp(k).tris === P[k].tris) && C.fig3dProp('gun') === null && C.fig3dProp('hammer') === null,
  '5種の正常読込：sword・flower・book・bag・shield の5種だけを採用し、gun・未知名・loaded には混ぜない', J(adOk));

console.log('--- C. 画面 ---');
const browser = await chromium.launch({ executablePath:process.env.KOMA_CHROMIUM || undefined });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-props-'));
try {
  const ctx = await browser.newContext({ viewport:{ width:1400, height:1000 }, locale:'ja-JP' });
  const page = await ctx.newPage(), errs = collectPageErrors(page);
  await page.route(/^https?:/, rt => rt.abort());
  await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
  await page.evaluate(() => window.KOMA_READY);
  const a = await page.evaluate(() => ({
    props:(FIG3D_MODEL_ADOPT.props || []).slice().sort(), loaded:FIG3D_MODEL_ADOPT.loaded.slice().sort(), failed:FIG3D_MODEL_ADOPT.failed.length,
    tris:typeof fig3dProp === 'function' ? ['sword', 'flower', 'book', 'bag', 'shield'].map(k => fig3dProp(k) && fig3dProp(k).tris) : null,
    gun:typeof fig3dProp === 'function' ? fig3dProp('gun') : 'none', data:Object.keys((FIG3D_MODEL_DATA || {}).props || {}),
    embedded:Object.fromEntries(Object.entries((FIG3D_MODEL_DATA || {}).props || {})),
  }));
  check(J(a.props) === J(['bag', 'book', 'flower', 'shield', 'sword']) && a.loaded.join() === 'dora,watari' && !a.failed && a.gun === null,
    '起動時に5種を読む（銃は無い）。人形の一覧は Watari・Dora のまま', J({ ...a, embedded:undefined }));
  check(KINDS.every(k => a.embedded[k] === fs.readFileSync(files[k]).toString('base64')), 'studio.html に埋め込んだ形は docs/figure3d/models/prop-*.glb と同じ（組み立て直し忘れなし）', J(a.data));
  // 動くコマの HTML（人形があると 3D のデータを一緒に入れる。持ち物は使っている種類だけ）でも読む
  const ex = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId:'v4ochi' });
    await KomaAPI.call('figure', { action:'add', panelId:state.panels[3].id, preset:'slash' });
    const one = (await KomaAPI.call('export', { what:'html', inline:true })).dataUrl;
    await KomaAPI.call('figure', { action:'add', panelId:state.panels[2].id, preset:'stand', props:['flower', 'book', 'bag'],
      motion:{ keys:[{ props:['flower'] }, { props:['shield'] }], step:400 } });
    const all = (await KomaAPI.call('export', { what:'html', inline:true })).dataUrl;
    return { one, all };
  });
  const readHtmlProps = async (name, url) => {
    const file = path.join(tmp, name); fs.writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
    const v = await ctx.newPage(), ve = collectPageErrors(v);
    await v.route(/^https?:/, rt => rt.abort());
    await v.goto(pathToFileURL(file).href);
    const m = await v.evaluate(() => (typeof FIG3D_PROPS !== 'undefined' ? [...FIG3D_PROPS.keys()].sort() : null));
    await v.close();
    return { m, ve };
  };
  const rOne = await readHtmlProps('one.html', ex.one), rAll = await readHtmlProps('all.html', ex.all);
  check(J(rOne.m) === J(['sword']) && !rOne.ve.length && J(rAll.m) === J(['bag', 'book', 'flower', 'shield', 'sword']) && !rAll.ve.length,
    '動くコマの HTML は使用中の持ち物（コマ撮りを含む）だけを埋め込んで読む（画面の例外なし）', J({ rOne, rAll }));
  check(!errs.length, '画面の例外・アプリの警告0', J(errs));
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive:true, force:true });
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
