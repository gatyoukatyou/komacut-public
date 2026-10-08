/** Phase 4 の検証：AI と人が同じ文書を同時に編集できるか、競合を検出するか */
import { chromium } from 'playwright';
import { createServer } from '../src/server.mjs';
import path from 'node:path'; import fs from 'node:fs';

const SESSION = '/tmp/koma-sync-session.json';
fs.rmSync(SESSION, { force: true });
const srv = createServer({ sessionFile: SESSION });
const addr = await srv.listen(0);
const URL = `http://127.0.0.1:${addr.port}`;
console.log('同期サーバー:', URL);

const b = await chromium.launch({ executablePath: process.env.KOMA_CHROMIUM || '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const open = async as => {
  const p = await (await b.newContext({ viewport:{width:1200,height:800} })).newPage();
  p.on('pageerror', e => console.log(`  [${as}] PAGEERROR`, e.message));
  await p.goto(`${URL}/?as=${as}&token=${srv.token}`);   // H-2: 書き込みにトークン
  await p.waitForFunction(() => typeof window.KomaAPI !== 'undefined');
  await p.waitForTimeout(900);
  return p;
};
const call = (p,v,a) => p.evaluate(([v,a]) => KomaAPI.call(v,a), [v,a]);
const rev  = p => p.evaluate(() => SYNC.rev);
const pill = p => p.locator('#sync-pill').textContent();

// --- 起動直後の初回 push（退行の回帰） ---
// 以前は起動 push の引き金が「document.fonts.ready → render() → syncTouch()」という
// 偶然に依存していた。Google Fonts を遅延読込にすると fonts.ready が即解決し、
// 引き金が SYNC.on=false の間に走って握りつぶされ、サーバーが空のまま止まった。
// フォント読込に依存せず、ページを開いただけでサーバーの版が進むことを見る。
console.log('\n--- 起動直後に push される（フォント読込に依存しない） ---');
{
  const before = srv.rev;
  const p = await open('startup');
  await p.waitForTimeout(1200);
  const r1 = await (await fetch(`${URL}/api/rev`)).json();
  console.log(`  server rev: ${before} -> ${r1.rev}`);
  if (!(before === 0 && r1.rev >= 1)) { console.log('FAIL: 起動直後に push されていない'); process.exitCode = 1; }
  if (await p.evaluate(() => SYNC.lastSent === null)) { console.log('FAIL: 初回 push 後も lastSent が未設定'); process.exitCode = 1; }
  // 差分が無いので、debounce 後に余計な push が続かない
  await p.waitForTimeout(1500);
  const r2 = await (await fetch(`${URL}/api/rev`)).json();
  if (r2.rev !== r1.rev) { console.log(`FAIL: 起動直後に余計な push が続いている（${r1.rev} -> ${r2.rev}）`); process.exitCode = 1; }
  await p.close();
}

const human = await open('human');
const ai    = await open('ai:claude');
console.log('2つの画面が接続:', await pill(human), '/', await pill(ai));

// --- AI が変更 → 人間の画面に届くか ---
console.log('\n--- AI が変更する ---');
await call(ai, 'applyTemplate', { templateId:'v4ochi' });
await call(ai, 'balloon', { action:'add', type:'narration', text:'AIが書きました' });
await ai.waitForTimeout(1600);
await human.waitForTimeout(1200);
const h = await call(human, 'state');
console.log('人間の画面 → テンプレ:', h.template, '| 吹き出し:', h.balloons.map(x=>x.text).join(','));
console.log('人間の画面の表示:', await pill(human));

// --- 人間が変更 → AI の画面に届くか ---
console.log('\n--- 人間が変更する ---');
await call(human, 'balloon', { action:'add', type:'bubble', text:'人間が足しました' });
await human.waitForTimeout(1600);
await ai.waitForTimeout(1200);
const a = await call(ai, 'state');
console.log('AIの画面 → 吹き出し:', a.balloons.map(x=>x.text).join(','));

// --- 同時に編集して競合するか（黙って上書きしないこと） ---
console.log('\n--- 同時に編集する ---');
await Promise.all([
  human.evaluate(() => { SYNC.timer && clearTimeout(SYNC.timer); }),
  ai.evaluate(()    => { SYNC.timer && clearTimeout(SYNC.timer); })
]);
// 両方が同じ版を見ている状態で、それぞれ別の変更をして同時に送る
await call(human, 'balloon', { action:'add', type:'text', text:'人間の同時編集' });
await call(ai,    'balloon', { action:'add', type:'text', text:'AIの同時編集' });
await Promise.all([ human.evaluate(()=>syncPush()), ai.evaluate(()=>syncPush()) ]);
await human.waitForTimeout(800); await ai.waitForTimeout(800);
const pills = [await pill(human), await pill(ai)];
console.log('表示:', pills.join(' / '));
const conflicted = await Promise.all([
  human.evaluate(()=>SYNC.conflict), ai.evaluate(()=>SYNC.conflict) ]);
console.log('競合を検出:', conflicted.some(Boolean) ? 'はい（片方が 409 を受けた）' : 'いいえ');
const dlg = await Promise.all([
  human.evaluate(()=>{const m=document.getElementById('conflict-modal');return !!m && !m.hidden;}),
  ai.evaluate(()=>{const m=document.getElementById('conflict-modal');return !!m && !m.hidden;}) ]);
console.log('選択ダイアログが出た画面:', dlg[0]?'human ':'', dlg[1]?'ai':'', dlg.some(Boolean)?'':'なし');
// 競合した側の編集が消えていないこと
const kept = await Promise.all([
  human.evaluate(()=>Studio.state.objects.map(o=>o.text)),
  ai.evaluate(()=>Studio.state.objects.map(o=>o.text)) ]);
console.log('human の画面:', JSON.stringify(kept[0]));
console.log('ai    の画面:', JSON.stringify(kept[1]));

// --- 競合を解決：相手の内容を取り込む ---
const loser = dlg[0] ? human : ai;
await loser.locator('#cf-take').click();
await loser.waitForTimeout(1200);
console.log('取り込み後:', await pill(loser), '| 版:', await rev(loser), 'サーバー版:', srv.rev);

// --- サーバーがセッションファイルにも書いているか ---
console.log('\nセッションファイル:', fs.existsSync(SESSION) ? `${fs.statSync(SESSION).size} bytes` : 'なし');
// --- S1-R4: 復元中は push しない／完了後に新内容を取り込む ---
console.log('\n--- S1-R4: 復元中は push しない ---');
{
  const pctx = await b.newContext({ viewport:{ width:1200, height:800 } });
  await pctx.addInitScript(()=>{ window.EventSource=function(){ return { close(){} }; }; });   // 自動pullを止めて手動で観測
  const p = await pctx.newPage();
  p.on('pageerror', e => console.log('  [r4] PAGEERROR', e.message));
  await p.goto(`${URL}/?as=r4&token=${srv.token}`);
  await p.waitForFunction(()=>typeof window.KomaAPI!=='undefined');
  await p.waitForTimeout(900);
  await p.evaluate(()=>window.KOMA_READY);
  await call(p,'applyTemplate',{ templateId:'one' });
  await call(p,'balloon',{ action:'add', type:'text', text:'OLD' });
  await p.evaluate(()=>syncPush()); await p.waitForTimeout(600);
  const revOld = await rev(p);

  // 別クライアントで NEW（画像入り）をサーバーへ
  const q = await open('r4-other');
  await q.evaluate(()=>window.KOMA_READY);
  await call(q,'applyTemplate',{ templateId:'one' });
  await call(q,'balloon',{ action:'add', type:'text', text:'NEW' });
  const red = await q.evaluate(()=>{ const cv=document.createElement('canvas'); cv.width=cv.height=16;
    const x=cv.getContext('2d'); x.fillStyle='#ff0000'; x.fillRect(0,0,16,16); return cv.toDataURL('image/png'); });
  await q.evaluate(async (red)=>{ const pid=(await KomaAPI.call('state')).panels[0].id; await KomaAPI.call('setPanel',{ panelId:pid, imageDataUrl:red }); }, red);
  await q.evaluate(()=>syncPush()); await q.waitForTimeout(600);
  const revNew = await rev(q);

  // p の復元を遅延させ、その途中で push を試みる
  const r = await p.evaluate(async ()=>{
    const Real=window.buildRestoreCandidate;
    window.buildRestoreCandidate=j=>new Promise((res,rej)=>setTimeout(()=>Real(j).then(res,rej),700));
    let pull;
    try{
      pull=syncPull(true);
      await new Promise(r=>setTimeout(r,200));
    }catch(e){ window.buildRestoreCandidate=Real; throw e; }
    const mid={ applying: SYNC.applying, rev: SYNC.rev,
                oldStill: Studio.state.objects.some(o=>o.text==='OLD'),
                newYet: Studio.state.objects.some(o=>o.text==='NEW') };
    await syncPush();                 // 復元中なので送られないはず
    await pull;
    window.buildRestoreCandidate=Real;
    return { mid, applyingAfter: SYNC.applying, revAfter: SYNC.rev,
             newAfter: Studio.state.objects.some(o=>o.text==='NEW') };
  });
  console.log('  復元中の状態:', JSON.stringify(r.mid), '| 完了後 rev:', r.revAfter, '新を取り込み:', r.newAfter);
  if (!(r.mid.applying===true && r.mid.oldStill && !r.mid.newYet && r.applyingAfter===false && r.newAfter && r.revAfter===revNew)) {
    console.log('FAIL: 復元中に push できた／新しい内容を取り込めていない'); process.exitCode = 1;
  }
  if (srv.rev !== revNew) { console.log('FAIL: 復元中にサーバーが更新された'); process.exitCode = 1; }

  // 復元失敗（壊れた doc）では rev / lastSent / 表示を進めない
  const f = await p.evaluate(async (tok)=>{
    const revNow=SYNC.rev, sent=SYNC.lastSent;
    const cur = await (await fetch('/api/rev')).json();
    await fetch('/api/doc?token='+tok,{ method:'PUT', headers:{'content-type':'application/json'},
      body: JSON.stringify({ rev:cur.rev, doc: JSON.stringify({ v:2, pages:[{ panels:[null], objects:[] }] }), by:'bad' }) });
    const r = await syncPull(true);
    return { r, revKept: SYNC.rev===revNow, sentKept: SYNC.lastSent===sent, applying: SYNC.applying };
  }, srv.token);
  console.log('  復元失敗:', JSON.stringify(f));
  if (!(f.r===false && f.revKept && f.sentKept && f.applying===false)) {
    console.log('FAIL: 復元失敗時に rev/lastSent/表示を進めた'); process.exitCode = 1;
  }
  console.log('  （revOld=' + revOld + '）');
}

await b.close(); await srv.close();
console.log('DONE');
