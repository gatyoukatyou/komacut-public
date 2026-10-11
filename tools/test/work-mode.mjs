/** ネーム列の開け閉め（#158 入口の統合。以前の「手動／AI」の制作モードの代わり）：実画面・API・保存と、DOM を使わない命令の検査。
 * node tools/test/work-mode.mjs --node-only
 * KOMA_CHROMIUM=... node tools/test/work-mode.mjs
 */
import { VERB_COUNT } from './lib/verbs.mjs';
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { collectPageErrors } from './lib/page-errors.mjs';
const studio=process.env.KOMA_STUDIO || fileURLToPath(new URL('../../studio.html',import.meta.url));
const source=fs.readFileSync(studio,'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
let passed=0;
function check(ok,name){ assert.ok(ok,name); console.log('PASS '+name); passed++; }

// ---- 本物の関数（namesOpen/syncNames/setNamesOpen と project ui）を、観察できる仮の DOM と保存先で動かす ----
const bodyClasses=new Set();
const btn={classes:new Set(),classList:{toggle(c,on){ on?btn.classes.add(c):btn.classes.delete(c); }},setAttribute(k,v){this[k]=v},focus(){}};
let writes=0;
const ctx=vm.createContext({UIPREF:{},state:{sel:null},KomaAPI:{call(){}},PHONE_MQ:null,
 document:{body:{classList:{toggle(c,on){ on?bodyClasses.add(c):bodyClasses.delete(c); }}},activeElement:null,
   querySelector:()=>null,getElementById:()=>null},
 $:id=>id==='btn-names'?btn:null,saveUI(){writes++},ok:x=>({ok:true,...x}),err:(code)=>({ok:false,error:{code}}),
 syncAIThemeFold(){},updateDocInfo(){},syncAINamelist(){},syncAILinks(){},
 // この仮の環境には画面の部品が無いので、部品の更新は softWarn に流れる。ここでは数えない（実画面の試験が警告0を確かめる）
 softWarn(){}});
vm.runInContext(part('function namesOpen(){','// 保存と書き出しは節の中に埋めず'),ctx);
vm.runInContext(part('function layoutPref(){','function phoneRestore(){'),ctx);   // #194：project ui は画面の組み方も返す
const command=part("if (a.action==='ui'){","if (a.action==='save')").trim();
const call=a=>{ctx.a=a;return vm.runInContext('(function(){'+command+'})()',ctx)};
{ const r=call({action:'ui'}); check(r.names===false && r.mode==='hand' && r.layout==='auto' && r.phone===false && writes===0,'既定は閉じていて、読むだけでは保存しない（画面の組み方は auto）'); }
{ const r=call({action:'ui',names:true}); check(r.names===true && bodyClasses.has('names-open') && btn['aria-pressed']==='true' && btn.classes.has('on'),'API の names で開き、画面とボタンの押し下げが追う'); }
{ const w=writes; const r=call({action:'ui',names:'yes'}); check(!r.ok && r.error.code==='BAD_UI_OPTION' && writes===w && ctx.UIPREF.names===true,'names が真偽値でなければ断り、設定を変えない'); }
{ const r=call({action:'ui',mode:'hand'}); check(r.names===false && r.mode==='hand' && !bodyClasses.has('names-open'),'旧 mode:hand は names:false に読み替える（互換）'); }
{ const r=call({action:'ui',mode:'ai'}); check(r.names===true && r.mode==='ai','旧 mode:ai は names:true に読み替える（互換）'); }
{ const w=writes; const r=call({action:'ui',names:false,mode:'ai'}); check(!r.ok && r.error.code==='BAD_UI_OPTION' && writes===w && ctx.UIPREF.names===true,'names と mode が食い違えば断る'); }
{ const r=call({action:'ui',mode:'robot'}); check(!r.ok && r.error.code==='BAD_MODE','不明な mode は BAD_MODE'); }
{ ctx.UIPREF={entry:'ai'}; check(vm.runInContext('namesOpen()',ctx)===true,'以前の「AIモード」の好みは、ネーム列が開いた状態として引き継ぐ');
  call({action:'ui',names:false}); check(ctx.UIPREF.names===false && !('entry' in ctx.UIPREF),'開け閉めを保存したら、古い entry は消す'); }
if(process.argv.includes('--node-only')){console.log('ALL PASS (Node only): '+passed);process.exit(0);}

const executablePath=process.env.KOMA_CHROMIUM || chromium.executablePath();
const browser=await chromium.launch({executablePath});
try{
 const context=await browser.newContext({locale:'ja-JP',viewport:{width:1440,height:1000}});
 const page=await context.newPage();
 // 書体は表示の検査に関係しない。外への要求を出さない
 await page.route(/^https?:/,route=>route.abort());
 const errors=[];collectPageErrors(page, errors);
 const open=async()=>{await page.goto('file://'+studio);await page.evaluate(()=>window.KOMA_READY);};
 await open();await page.evaluate(()=>localStorage.clear());await open();
 const api=(extra)=>page.evaluate(extra=>KomaAPI.call('project',{action:'ui',...(extra||{})}),extra);
 const shown=sel=>page.evaluate(sel=>{ const e=document.querySelector(sel); if(!e) return false; const r=e.getBoundingClientRect(); return r.width>0 && r.height>0 && getComputedStyle(e).visibility!=='hidden'; },sel);
 check((await api()).names===false && await page.locator('#ai-namelist').isHidden(),'はじめはネーム列を閉じている');
 check(await page.locator('#mode-seg').count()===0 && await page.locator('#btn-names').isVisible(),'「手動／AI」の切り替えはなく、「ネーム」ボタンがある');
 await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();});
 check(await shown('#pal-layer') && await shown('#pal-adjust') && await shown('#pal-text') && await shown('#pal-tone'),'右の列のコマ・画像・文字・トーンは常に出る');
 check(await page.locator('#btn-img').isVisible() && await page.locator('#btn-ai-cfg').isVisible(),'画像の取り込みと AI設定が同じ画面に出る（file:// は AI を使える版）');
 check(await page.evaluate(()=>{ const c=document.getElementById('p-gen')?.closest('[data-ai-only]'); return !!c && getComputedStyle(c).display!=='none'; }),'画像パレットの「AIで描く・描き直す」も隠れない');
 await page.evaluate(()=>openPalette('pal-stock'));
 check(await page.locator('#stock-use').isVisible() && await page.evaluate(()=>getComputedStyle(document.getElementById('asset-gen')).display!=='none'),'素材ストックに、素材の配置と AI での素材づくりが並ぶ');
 check(await page.locator('#pal-style').count()===0 && await page.locator('#pal-order').count()===0,'「画風」「生成の順番」のパレットはなくなった（ネーム列の上へ移した）');
 const capture=()=>page.evaluate(()=>({snapshot:snapshot(),sel:JSON.stringify(state.sel),layer:state.selLayer,undo:undoStack.length}));
 const initial=await capture();
 // file:// は作品をブラウザに保存しない（#258）。保存の印は「未保存の変更」と作品の版（WORK_EPOCH）で見る
 const saveMark=()=>page.evaluate(async()=>JSON.stringify({ epoch:WORK_EPOCH, unsaved:(await KomaAPI.call('project',{action:'status'})).unsaved, stored:localStorage.getItem('koma-studio') }));
 const saved=await saveMark();
 await page.click('#btn-names');
 check(JSON.stringify(await capture())===JSON.stringify(initial) && await saveMark()===saved,'開いても作品・選択・undo・保存の印（未保存の変更・作品の版）は変わらない');
 check(await page.locator('#ai-namelist').isVisible() && await page.locator('#btn-names').getAttribute('aria-pressed')==='true','ボタンで紙面の左にネーム列が開く');
 const order=await page.evaluate(()=>['dock-left','ai-namelist','ai-connector','stage-col','dock-right'].map(id=>{ const e=id==='stage-col'?document.querySelector('.stagecol'):document.getElementById(id); return Math.round(e.getBoundingClientRect().left); }));
 check(order.every((x,i)=>i===0 || x>order[i-1]),'並びは 左の列｜ネーム｜連結帯｜紙面｜右の列 '+JSON.stringify(order));
 check(await page.locator('#ai-theme').isVisible(),'作品が空なら「テーマから全部組み立てる」が開いて始まる');
 await page.locator('#ai-style-fold > summary').click();
 await page.locator('#ai-batch-fold > summary').click();
 check(await page.locator('#g-style').isVisible() && await page.locator('#batch-start').isVisible(),'「画風」「各コマの絵をまとめて生成」はネーム列の上の欄にある');
 // 線は main の下の方まで届く（以前は SVG の高さが縦横比で決まり、下の線が切れていた）
 const links=await page.evaluate(()=>{ const s=document.getElementById('ai-links').getBoundingClientRect(), m=document.querySelector('main').getBoundingClientRect(); return {s:Math.round(s.height), m:Math.round(m.height), n:document.querySelectorAll('#ai-links path').length}; });
 check(links.n>0 && Math.abs(links.s-links.m)<=1,'カードとコマを結ぶ線の描き場所は main と同じ高さ '+JSON.stringify(links));
 // 下書きは開け閉めで消えない
 await page.fill('#ai-theme','途中の構成');
 await page.evaluate(()=>{ state.sel={kind:'panel',i:0}; state.selLayer=null; syncInspector(); render(); });
 const cardSel='#ai-cards .aicard[data-page="0"][data-panel="0"] .ai-towrite';
 await page.fill(cardSel,'途中の作画指示');
 await page.locator(cardSel).focus();
 await api({names:false});
 check(await page.locator('#ai-namelist').isHidden() && await page.locator('#btn-names').evaluate(e=>e===document.activeElement),'閉じると、隠れた欄のフォーカスを「ネーム」ボタンへ移す');
 await page.click('#btn-names');
 check(await page.inputValue(cardSel)==='途中の作画指示' && await page.inputValue('#ai-theme')==='途中の構成','開け閉めしても書きかけのト書き・テーマは残る');
 const baseline=await capture();
 for(let i=0;i<3;i++){await api({names:false});await api({names:true});}
 check(JSON.stringify(await capture())===JSON.stringify(baseline),'何度開け閉めしても作品・選択・undo は変わらない');
 check((await api({names:1})).error.code==='BAD_UI_OPTION' && (await api({mode:'x'})).error.code==='BAD_MODE' && (await api()).names===true,'不正な値は画面の API でも断る');
 check((await api({mode:'hand'})).names===false && (await api({mode:'ai'})).names===true,'旧 mode も画面の API で読み替える');
 await open();
 check((await api()).names===true && await page.locator('#ai-namelist').isVisible(),'開き直すと、前回の開いた状態に戻る');
 await api({names:false});await open();
 check((await api()).names===false,'閉じた状態も保存される');
 await page.evaluate(()=>{state.sel={kind:'panel',i:0};syncInspector();setLang('en');});
 check((await page.locator('#btn-names').innerText()).includes('Storyboard') && !/[぀-ヿ]/.test(await page.locator('#btn-names').getAttribute('title')),'英語では「Storyboard」と訳す（説明にも日本語が残らない）');
 await page.click('#btn-names');
 check(await page.locator('#ai-cards .aicard.on [data-act="gen"]').isVisible(),'言語を変えても開け閉めでき、カードから生成できる');
 await page.evaluate(()=>{GEN.panel=true;GEN.active=1;document.getElementById('gen-pill').hidden=false;});
 await api({names:false});
 check(await page.locator('#gen-pill').isVisible() && await page.evaluate(()=>GEN.panel),'閉じても生成中の表示と処理は止まらない');
 await page.evaluate(()=>{GEN.panel=false;GEN.active=0;});
 await page.click('#hd-export');
 check(await page.locator('#ex-png').isVisible(),'上部の書き出しが使える');
 check(await page.evaluate(()=>KomaAPI.verbs.length)=== VERB_COUNT,'verb count matches lib/verbs.mjs');
 check(errors.length===0,'no browser exceptions: '+errors.join('; '));
 await context.close();

 // 配布サイト版（中継なし）：ネーム列は AI がなくても使える。上の AI の欄だけ隠す
 const web=await browser.newContext({locale:'ja-JP',viewport:{width:1440,height:1000}});
 const wp=await web.newPage();
 const werr=[];collectPageErrors(wp, werr);
 await wp.route('https://komacut.test/**',route=>route.request().url().includes('/app/')
   ? route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:source}) : route.fulfill({status:404,body:''}));
 await wp.goto('https://komacut.test/app/');await wp.evaluate(()=>window.KOMA_READY);
 await wp.click('#btn-names');
 check(await wp.evaluate(()=>document.body.classList.contains('no-relay')) && await wp.locator('#ai-namelist').isVisible() && await wp.locator('#ai-cards .aicard .ai-towrite').first().isVisible(),'配布サイト版でもネーム列を開いてト書きを書ける');
 check(await wp.locator('#ai-theme-fold').isHidden() && await wp.locator('#ai-style-fold').isHidden() && await wp.locator('#ai-batch-fold').isHidden() && await wp.locator('#btn-ai-cfg').isHidden(),'配布サイト版では AI の欄と AI設定を出さない');
 check(werr.length===0,'配布サイト版：ページの例外・警告なし '+werr.join('; '));
 await web.close();
} finally {await browser.close();}
console.log('ALL PASS: '+passed);
