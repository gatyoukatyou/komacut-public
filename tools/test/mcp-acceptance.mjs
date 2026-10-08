/** Issue #72: real stdio client, both supported runtimes, static-site boundary. */
import { VERB_COUNT } from './lib/verbs.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {createServer} from '../src/server.mjs';
import {findServer} from '../src/driver.mjs';
import {APP_VERSION} from '../../src/core.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'koma-acceptance-'));
const env={...process.env};
for(const key of Object.keys(env)) if(key.startsWith('KOMA_') && key!=='KOMA_CHROMIUM') delete env[key];
const srv=createServer({sessionFile:path.join(tmp,'served.json')});
let browser,staticServer;
async function connect(extra){
 const client=new Client({name:'issue72',version:'1.0'});
 await client.connect(new StdioClientTransport({command:process.execPath,args:[path.join(root,'tools/src/mcp.mjs')],env:{...env,...extra}}));
 return client;
}
async function call(client,name,args={}){
 const response=await client.callTool({name,arguments:args});
 const value=JSON.parse(response.content.find(x=>x.type==='text').text);
 assert.equal(value.ok,true,JSON.stringify(value));return value;
}
try{
 const addr=await srv.listen(0);
 browser=await chromium.launch({executablePath:env.KOMA_CHROMIUM});
 for(const runtime of ['local','served']){
  const extra={KOMA_SESSION:path.join(tmp,'local.json'),...(runtime==='served'?{KOMA_SERVER:`http://127.0.0.1:${addr.port}`,KOMA_SYNC_TOKEN:srv.token}:{})};
  let client=await connect(extra);
  try{
   assert.equal((await client.listTools()).tools.length,VERB_COUNT);
   const desc=await call(client,'describe');assert.equal(desc.runtime,runtime);assert.equal(desc.appVersion,APP_VERSION);
   await call(client,'applyTemplate',{templateId:'v4ochi'});
   const panelId=(await call(client,'state')).panels[0].id;
   const asset=await call(client,'assets',{action:'paint',requestId:`acceptance-${runtime}`,image:{w:16,h:16},ops:[{tool:'fill',at:[0,0],color:'#e02040'}]});
   await call(client,'setPanel',{panelId,assetId:asset.id});
   const before=(await call(client,'project',{action:'save'})).data;
   await call(client,'balloon',{action:'add',panelId,type:'bubble',text:'MCP acceptance'});
   const saved=(await call(client,'project',{action:'save'})).data;
   const undoBefore=(await call(client,'state')).undo;
   await call(client,'describe');
   assert.equal((await call(client,'project',{action:'save'})).data,saved);
   assert.deepEqual((await call(client,'state')).undo,undoBefore);
   const outPath=path.join(tmp,`${runtime}.png`);
   await call(client,'export',{what:'png',outPath});
   // Browser PNG decoder verifies real image data, not just a file signature.
   const page=await browser.newPage();
   const decoded=await page.evaluate(async data=>{const im=new Image();im.src=data;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);const px=ctx.getImageData(0,0,c.width,c.height).data;let red=0;for(let i=0;i<px.length;i+=4)if(px[i]>180&&px[i+1]<80&&px[i+2]<110)red++;return {w:im.width,h:im.height,red};},'data:image/png;base64,'+fs.readFileSync(outPath).toString('base64'));
   assert(decoded.w>16&&decoded.h>16&&decoded.red>100);await page.close();
   await call(client,'undo');assert.equal((await call(client,'project',{action:'save'})).data,before);
   await call(client,'undo',{redo:true});assert.equal((await call(client,'project',{action:'save'})).data,saved);
   await client.close();client=await connect(extra);
   assert.equal((await call(client,'project',{action:'save'})).data,saved);
   console.log(`PASS ${runtime}: MCP creation, PNG pixels, describe purity, undo/redo, restart persistence`);
  }finally{await client.close();}
 }
 const html=fs.readFileSync(path.join(root,'studio.html'));
 staticServer=http.createServer((req,res)=>{if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end(html);}else{res.statusCode=404;res.end();}});
 await new Promise(r=>staticServer.listen(0,'127.0.0.1',r));
 const site=`http://127.0.0.1:${staticServer.address().port}`;
 const page=await browser.newPage();await page.goto(site);await page.evaluate(()=>window.KOMA_READY);
 assert.equal((await page.evaluate(()=>KomaAPI.call('describe'))).runtime,'web');
 await assert.rejects(findServer(site));
 for(const endpoint of ['/mcp','/sse']) assert.equal((await fetch(site+endpoint)).status,404);
 console.log('PASS web: runtime classification; static site rejected as MCP sync target, no MCP endpoints');
}finally{
 await browser?.close();await srv.close();if(staticServer)await new Promise(r=>staticServer.close(r));fs.rmSync(tmp,{recursive:true,force:true});
}
