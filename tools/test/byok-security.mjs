import assert from 'node:assert/strict';import {chromium} from 'playwright';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM});
try{
 const p=await browser.newPage();await p.goto(pathToFileURL(path.join(root,'studio.html')).href);await p.evaluate(()=>KOMA_READY);
 const requests=[];await p.route(/^https?:/,r=>{requests.push(r.request().url());return r.fulfill({json:{data:[]}});});
 await p.evaluate(async()=>{await KomaAPI.call('aiStatus',{action:'set',which:'text',provider:'openai',apiKey:'AUDIT-FAKE-KEY'});$('ai-t-prov').value='google';$('ai-t-prov').dispatchEvent(new Event('change'));});
 await p.waitForTimeout(100);assert.equal(requests.length,0);
 assert.equal(await p.evaluate(()=>AI.cfg.text.key),'');
 const atomic=await p.evaluate(async()=>{const before=JSON.stringify(AI.cfg),saved=localStorage.getItem('koma-ai');const r=await KomaAPI.call('aiStatus',{action:'set',which:'text',provider:'xai',stockFmt:'invalid'});return {ok:r.ok,unchanged:before===JSON.stringify(AI.cfg),savedUnchanged:saved===localStorage.getItem('koma-ai')};});
 assert.deepEqual(atomic,{ok:false,unchanged:true,savedUnchanged:true});
 const inherited=await p.evaluate(()=>KomaAPI.call('aiStatus',{action:'set',which:'text',provider:'__proto__'}));assert.equal(inherited.ok,false);
 const copied=await p.evaluate(async()=>{
  await KomaAPI.call('aiStatus',{action:'set',which:'text',provider:'openai',apiKey:'AUDIT-SHARED-KEY',model:'text-model'});
  const res=await KomaAPI.call('aiStatus',{action:'set',which:'image',copyFrom:'text'});
  const copy={ok:res.ok,provider:AI.cfg.image.prov,matching:AI.cfg.image.key===AI.cfg.text.key,model:AI.cfg.image.model};
  await KomaAPI.call('aiStatus',{action:'set',which:'image',provider:'google'});
  return {...copy,cleared:AI.cfg.image.key==='',textKept:AI.cfg.text.key==='AUDIT-SHARED-KEY'};
 });assert.deepEqual(copied,{ok:true,provider:'openai',matching:true,model:'',cleared:true,textKept:true});assert.equal(requests.length,0);
 const invalidBase=await p.evaluate(async()=>{const before=JSON.stringify(AI.cfg);const r=await KomaAPI.call('aiStatus',{action:'set',which:'text',base:'http://example.invalid/v1',apiKey:'TEST-KEY'});return {ok:r.ok,same:before===JSON.stringify(AI.cfg)};});assert.deepEqual(invalidBase,{ok:false,same:true});
 const safe=await p.evaluate(async()=>{
  await KomaAPI.call('aiStatus',{action:'set',which:'image',provider:'google',apiKey:'AUDIT-FAKE-KEY'});
  const results=await Promise.all([KomaAPI.call('aiStatus'),KomaAPI.call('log'),KomaAPI.call('project',{action:'save'}),KomaAPI.call('state',{detail:true})]);
  return !JSON.stringify(results).includes('AUDIT-FAKE-KEY');
 });assert(safe);
 console.log('PASS BYOK: provider switch sends no request, clears key, rejected settings are atomic, keys absent from work/state/log');
}finally{await browser.close();}
