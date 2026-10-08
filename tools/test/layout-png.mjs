// #54 第2弾 PR-B: 「コマ割りのみ（コマ番号入り）」PNG の回帰試験。
// - Pillow 別実装照合（サイズ・紙色・枠・番号ラベル・画素数）
// - 画像素材/吹き出し/見出し/クレジットを含めないこと
// - 番号は画面の「コマ N」と同じ規則（読み順）であること
// - 全判型・API/describe・GUIダウンロード
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
import { nextFrames } from './lib/wait.mjs';

// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = process.env.KOMA_LAYOUTPNG_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'koma-layoutpng-'));
fs.mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'from PIL import Image']);
let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? '✅' : '❌'} ${name}${detail ? '  → ' + detail : ''}`); if (!ok) failures++; };
const writePng = (dataUrl, name) => { const f = path.join(out, name); fs.writeFileSync(f, Buffer.from(dataUrl.split(',')[1], 'base64')); return f; };
// Pillow: 画像の要約（サイズ・指定点の色・暗い画素の数と範囲）をJSONで返す
function pillowSummary(file, box){
  const py = `import json
from PIL import Image
im=Image.open(${JSON.stringify(file)}).convert('RGBA')
W,H=im.size; px=im.load()
def dark(x,y):
  r,g,b,a=px[x,y]; return r<230 and g<230 and b<230
cnt=0; minx=10**9; miny=10**9; maxx=-1; maxy=-1
for y in range(max(0,${box[1]}), min(H,${box[3]})):
  for x in range(max(0,${box[0]}), min(W,${box[2]})):
    if dark(x,y):
      cnt+=1; minx=min(minx,x); miny=min(miny,y); maxx=max(maxx,x); maxy=max(maxy,y)
print(json.dumps({'W':W,'H':H,'paper':list(px[2,2]),'count':cnt,
  'bbox':[minx,miny,maxx,maxy] if cnt else None}))`;
  return JSON.parse(execFileSync('python3', ['-c', py], { encoding: 'utf8' }).trim());
}
function pillowCounts(file, boxes){
  const py = `import json
from PIL import Image
im=Image.open(${JSON.stringify(file)}).convert('RGBA'); W,H=im.size; px=im.load()
def dark(x,y):
  r,g,b,a=px[x,y]; return r<230 and g<230 and b<230
out=[]
for (x0,y0,x1,y1) in ${JSON.stringify(boxes)}:
  c=0; minx=10**9; miny=10**9; maxx=-1; maxy=-1
  for y in range(max(0,y0),min(H,y1)):
    for x in range(max(0,x0),min(W,x1)):
      if dark(x,y):
        c+=1; minx=min(minx,x); miny=min(miny,y); maxx=max(maxx,x); maxy=max(maxy,y)
  out.append({'count':c,'bbox':[minx,miny,maxx,maxy] if c else None})
print(json.dumps(out))`;
  return JSON.parse(execFileSync('python3', ['-c', py], { encoding: 'utf8' }).trim());
}

const CHROME = [process.env.KOMA_CHROMIUM, '/opt/pw-browsers/chromium-1194/chrome-linux/chrome']
  .filter(Boolean).find(p => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chromium が見つかりません'); process.exit(1); }
const browser = await chromium.launch({ executablePath: CHROME });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ja-JP' });
const page = await ctx.newPage();
const errs = []; collectPageErrors(page, errs);
await page.route(/^https?:/, r => r.abort());
await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root, 'studio.html')).href);
await page.evaluate(() => window.KOMA_READY);
const call = (v, a) => page.evaluate(([v, a]) => KomaAPI.call(v, a), [v, a]);
// plan と stage を dataURL で受け取る。boxes はコマの中心帯（番号ラベルだけが入る領域）
const renderBoth = () => page.evaluate(() => {
  const plan = offscreen(); renderLayoutOnly(plan.getContext('2d'));
  const stage = offscreen(); renderTo(stage.getContext('2d'), true);
  const W = PW(), H = PH();
  const boxes = state.panels.map((_, i) => {
    const q = panelShape(i); if (!q) return null;
    let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
    for (const p of q){ x0=Math.min(x0,p[0]); y0=Math.min(y0,p[1]); x1=Math.max(x1,p[0]); y1=Math.max(y1,p[1]); }
    const w=x1-x0, h=y1-y0;
    return [Math.round(x0+w*0.20), Math.round(y0+h*0.35), Math.round(x0+w*0.80), Math.round(y0+h*0.65)];
  }).filter(Boolean);
  const bbox0 = (function(){ const q=panelShape(0); let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; for(const p of q){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1]);} return [Math.round(x0),Math.round(y0),Math.round(x1),Math.round(y1)]; })();
  return { W, H, paper: state.paper, panels: state.panels.length, boxes, bbox0,
           plan: plan.toDataURL(), stage: stage.toDataURL() };
});

console.log('\n--- 1. コンテンツを含めない（画像・吹き出し・見出し・クレジット） ---');
{
  const r = await page.evaluate(async () => {
    await KomaAPI.call('applyTemplate', { templateId: 'g22', keepContent: false });
    const pid = state.panels[0].id;
    await KomaAPI.call('setPanel', { panelId: pid, prompt: 'x', layers: [{ kind: 'image', src: 'data:image/png;base64,' +
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }] });
    await KomaAPI.call('setPage', { showTitle: true, title: 'テスト見出し', author: '作：テスト' });
    await KomaAPI.call('balloon', { action:'add', type: 'speech', text: 'ふきだし', panelId: pid });
    const ex = await KomaAPI.call('export', { what: 'plan', inline: true });
    return { ok: ex.ok, W: PW(), H: PH() };
  });
  const r2 = await renderBoth();
  const f = writePng(r2.plan, 'plan-no-content.png');
  // 見出し帯・クレジット・コマ中心に注目して、内容が入っていないことを見る
  const title = await page.evaluate(() => ({ band: titleTop(), cband: creditBottom(), margin: state.margin }));
  const summary = pillowSummary(f, [0, 0, r.W, r.H]);
  check(r.ok && summary.W === r.W && summary.H === r.H, 'plan はページ寸法のPNG', `${summary.W}x${summary.H}`);
  // タイトル帯（上）とクレジット（下）に暗い画素が無い（見出し・クレジットを含めない）
  const bandPix = pillowSummary(f, [0, 0, r.W, Math.round(title.band + title.margin)]).count;
  const creditPix = pillowSummary(f, [0, r.H - Math.round(title.cband + title.margin) - 1, r.W, r.H]).count;
  check(bandPix === 0, '見出し帯に文字が入らない', String(bandPix));
  check(creditPix === 0, 'クレジット帯に文字が入らない', String(creditPix));
  check(summary.count > 0, '番号ラベルは描かれている', String(summary.count));
  // 純マゼンタ等の色は無い（念のため原色を数える）
  const color = execFileSync('python3', ['-c', `from PIL import Image
im=Image.open(${JSON.stringify(f)}).convert('RGBA')
from collections import Counter
c=Counter(im.getdata())
bad=sum(v for (r,g,b,a),v in c.items() if not(r==g==b))
print(bad)`], { encoding: 'utf8' }).trim();
  check(Number(color) === 0, '色付きの画素（素材・吹き出し）が無い', color);
}

console.log('\n--- 2. 番号は画面の「コマ N」と同じ規則（読み順・同位置） ---');
{
  const r = await page.evaluate(async () => { await KomaAPI.call('applyTemplate', { templateId: 'g22', keepContent: false }); return true; });
  const r2 = await renderBoth();
  const planFile = writePng(r2.plan, 'plan-labels.png');
  const stageFile = writePng(r2.stage, 'stage-labels.png');
  const planC = pillowCounts(planFile, r2.boxes);
  const stageC = pillowCounts(stageFile, r2.boxes);
  const allPlan = planC.every(x => x.count > 0);
  const bboxNear = planC.every((x, i) => x.bbox && stageC[i].bbox &&
    x.bbox.every((v, k) => Math.abs(v - stageC[i].bbox[k]) <= 6));
  const ratioOk = planC.every((x, i) => x.count > 0 && stageC[i].count > 0 && x.count / stageC[i].count < 1.6);
  check(r2.panels === 4 && allPlan, '4コマすべてに番号ラベルがある', JSON.stringify(planC.map(x => x.count)));
  check(bboxNear && ratioOk, 'plan の番号は画面の「コマ N」と同位置・同形（範囲・画素数が近い）',
        `plan=${JSON.stringify(planC.map(x => x.bbox))} stage=${JSON.stringify(stageC.map(x => x.bbox))}`);
  // 読み順（右→左）で1番が右上に来る
  const order = await page.evaluate(() => state.panels.map((p) => {
    let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; for(const q of panelShape(state.panels.indexOf(p))){x0=Math.min(x0,q[0]);y0=Math.min(y0,q[1]);x1=Math.max(x1,q[0]);y1=Math.max(y1,q[1]);}
    return { cx: Math.round((x0+x1)/2), cy: Math.round((y0+y1)/2) };
  }));
  check(order[0].cx > order[1].cx && order[0].cy < order[2].cy, '読み順（右→左・上→下）で並んでいる', JSON.stringify(order));
}

console.log('\n--- 3. 全判型で描ける（寸法・ラベル） ---');
{
  const shapes = ['v', 'v45', 'sq', 'wide', 'blog'];
  const results = await page.evaluate(async (shapes) => {
    const out = [];
    for (const shape of shapes) {
      const tpl = TEMPLATES.find(t => t.shapes.includes(shape));
      if (!tpl) { out.push({ shape, missing: true }); continue; }
      await KomaAPI.call('setPage', { shape });
      await KomaAPI.call('applyTemplate', { templateId: tpl.id, keepContent: false });
      const c = offscreen(); renderLayoutOnly(c.getContext('2d'));
      const boxes = state.panels.map((_, i) => { const q=panelShape(i); if(!q) return null;
        let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9; for(const p of q){x0=Math.min(x0,p[0]);y0=Math.min(y0,p[1]);x1=Math.max(x1,p[0]);y1=Math.max(y1,p[1]);}
        const w=x1-x0,h=y1-y0; return [Math.round(x0+w*.2),Math.round(y0+h*.35),Math.round(x0+w*.8),Math.round(y0+h*.65)]; }).filter(Boolean);
      out.push({ shape, id: tpl.id, W: PW(), H: PH(), n: boxes.length, boxes, data: c.toDataURL() });
    }
    return out;
  }, shapes);
  for (const r of results) {
    if (r.missing) { check(false, `${r.shape}: 対応テンプレート`, 'none'); continue; }
    const f = writePng(r.data, `plan-${r.shape}.png`);
    const s = pillowSummary(f, [0, 0, r.W, r.H]);
    const counts = pillowCounts(f, r.boxes);
    check(s.W === r.W && s.H === r.H && counts.length === r.n && counts.every(x => x.count > 0),
          `${r.shape}: ${r.W}x${r.H}・${r.n}コマにラベル`, JSON.stringify(counts.map(x => x.count)));
  }
}

console.log('\n--- 4. API・describe ---');
{
  const ex = await call('export', { what: 'plan', inline: true });
  check(ex.ok && ex.mime === 'image/png' && ex.bytes > 0 && /^data:image\/png/.test(ex.dataUrl), 'export {what:plan, inline} がPNGを返す', JSON.stringify({ ok: ex.ok, bytes: ex.bytes }));
  const bad = await call('export', { what: 'bogus' });
  check(!bad.ok && bad.error.code === 'BAD_WHAT' && /plan/.test(bad.error.hint), '不明な what は plan を含む案内になる', JSON.stringify(bad.error && bad.error.hint));
  const d = await call('describe');
  const exCmd = d.commands.find(c => c.name === 'export');
  check(!!exCmd && /plan/.test(JSON.stringify(exCmd.args)), 'describe の export args に plan がある', JSON.stringify(exCmd && exCmd.args));
  // CLI（自己記述）にも plan が出る
  const cli = execFileSync('node', [path.join(root, 'tools/src/cli.mjs'), 'describe'], { encoding: 'utf8', env: { ...process.env, KOMA_STUDIO: process.env.KOMA_STUDIO || path.join(root, 'studio.html') } });
  check(/"name":"export"[\s\S]*?plan/.test(cli) || cli.includes('plan'), 'CLI describe に plan が出る');
}

console.log('\n--- 5. GUI: ボタンとダウンロード ---');
{
  await page.evaluate(() => { showTab('page'); openSection('書き出し'); });
  const vis = await page.evaluate(() => {
    const b = document.getElementById('ex-plan');
    const r = b.getBoundingClientRect();
    return { exists: !!b, vis: r.width > 0 && r.height > 0, text: b.textContent };
  });
  check(vis.exists && vis.vis, '書き出し節にボタンがある', JSON.stringify(vis));
  const [dl] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.click('#ex-plan'),
  ]);
  check(/^komacut-layout-.*\.png$/.test(dl.suggestedFilename()), 'クリックで komacut-layout-*.png が保存される', dl.suggestedFilename());
  // EN表示
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));})());
  await nextFrames(page);
  const en = await page.evaluate(() => document.getElementById('ex-plan').textContent);
  check(en === 'Panel layout only (numbered PNG)', 'EN表示', en);
  await page.evaluate(() => (()=>{const s=document.querySelector('#lang-switch');s.value='ja';s.dispatchEvent(new Event('change',{bubbles:true}));})());
}

check(errs.length === 0, 'JS例外0', errs.join(';'));
await browser.close();
console.log(`\n出力先: ${out}`);
console.log(`${failures ? failures + ' FAILURES' : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
