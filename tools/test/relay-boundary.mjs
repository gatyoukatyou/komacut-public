import assert from 'node:assert/strict';import http from 'node:http';import {createServer} from '../src/server.mjs';
let redirected=0;const end=http.createServer((q,s)=>{redirected++;s.end('{}');});await new Promise(r=>end.listen(0,'127.0.0.1',r));
const from=http.createServer((q,s)=>{s.writeHead(307,{location:`http://localhost:${end.address().port}/`});s.end();});await new Promise(r=>from.listen(0,'127.0.0.1',r));
const relay=createServer({extraHosts:['127.0.0.1']});const addr=await relay.listen(0);const url=`http://127.0.0.1:${addr.port}`;
try{
 for(const payload of [null,[],{url:'http://localhost',headers:[]}]){
  const r=await fetch(url+'/api/ai',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload)});assert.equal(r.status,400);
 }
 const bad=await fetch(url+'/api/doc?token='+relay.token,{method:'PUT',headers:{'content-type':'application/json'},body:'null'});assert.equal(bad.status,400);assert.equal(relay.rev,0);
 const r=await fetch(url+'/api/ai',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:`http://127.0.0.1:${from.address().port}/`,method:'GET',headers:{'x-api-key':'AUDIT-FAKE'}})});assert.equal(r.status,502);assert.equal(redirected,0);
 assert.equal((await fetch(url+'/api/rev')).status,200);
 console.log('PASS relay rejects malformed JSON shapes and redirects without sending credentials to second host');
}finally{await relay.close();await new Promise(r=>from.close(r));await new Promise(r=>end.close(r));}
