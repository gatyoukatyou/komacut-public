// H-6: large, poorly compressible frames must not become function arguments.
// Pillow independently decodes every pixel, timing, loop and transparency.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
// Pillow が無い環境では全体を skip する（page-title.mjs と同じ方針）。
// 黙って減らさないよう SKIP と出す。集計は tools/README.md「全部まとめて回す」参照
try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' }); }
catch (_) { console.log('SKIP (Pillowなし)'); process.exit(0); }
const root=fileURLToPath(new URL('../../',import.meta.url));
const {encodeGIF}=await import(pathToFileURL(process.env.KOMA_CORE || path.join(root,'src/core.mjs')));
const out=process.env.KOMA_GIF_TEST_OUT || fs.mkdtempSync(path.join(os.tmpdir(),'koma-gif-large-'));
fs.mkdirSync(out,{recursive:true});
// Missing Pillow is a failure, not a silently skipped independent check.
execFileSync('python3',['-c','from PIL import Image']);
let failures=0;
const check=(ok,name,detail='')=>{console.log(`${ok?'PASS':'FAIL'} ${name}${detail?' '+detail:''}`);if(!ok) failures++;};
function makeFrame(w,h,seed,transparent,solid){
 const data=new Uint8ClampedArray(w*h*4);
 let n=seed;
 for(let i=0;i<w*h;i++){
  n^=n<<13;n^=n>>>17;n^=n<<5;
  const c=solid?seed%3:(n>>>0)% (transparent?4:3),p=i*4;
  data[p]=c===0?255:0;data[p+1]=c===1?255:0;data[p+2]=c===2?255:0;
  data[p+3]=c===3?0:255;
 }
 return {data};
}
const cases=[
 {name:'small',w:32,h:24},
 {name:'large-solid',w:1080,h:1920,solid:true},
 {name:'large-noise',w:1080,h:1920},
 {name:'large-transparent',w:1080,h:1920,transparent:true}
];
const python=String.raw`
import sys,json
from PIL import Image
filename,w,h,*raw=sys.argv[1:]
w,h=int(w),int(h)
im=Image.open(filename)
assert im.size==(w,h),im.size
assert im.n_frames==len(raw),im.n_frames
assert im.info.get('loop')==0,im.info
for i,f in enumerate(raw):
 im.seek(i)
 assert im.info.get('duration')==70,im.info
 actual=im.convert('RGBA').tobytes()
 expected=open(f,'rb').read()
 assert actual==expected,('pixel mismatch',i)
print(json.dumps({'frames':im.n_frames,'width':w,'height':h,'pixels':'exact','delayMs':70,'loop':0}))
`;
let browser;
try {
 browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM || chromium.executablePath()});
 const page=await browser.newPage({locale:'ja-JP'});
 await page.route(/^https?:/,r=>r.abort());
 await page.goto(pathToFileURL(process.env.KOMA_STUDIO || path.join(root,'studio.html')).href);
 await page.evaluate(()=>window.KOMA_READY);
 await page.addScriptTag({content:'window.makeGifTestFrame='+makeFrame.toString()});
 for(const c of cases){
  const frames=[1,2].map(seed=>makeFrame(c.w,c.h,seed,!!c.transparent,!!c.solid));
  const raws=frames.map((f,i)=>{
   const name=path.join(out,`${c.name}-${i}.rgba`);fs.writeFileSync(name,f.data);return name;
  });
  let nodeBytes;
  for(const runtime of ['node','browser']){
   try {
    let bytes;
    if(runtime==='node'){
     bytes=Buffer.from(await encodeGIF(frames,c.w,c.h,7,{transparent:!!c.transparent}).arrayBuffer());nodeBytes=bytes;
    } else {
     const encoded=await page.evaluate(async c=>{
      const frames=[1,2].map(seed=>window.makeGifTestFrame(c.w,c.h,seed,!!c.transparent,!!c.solid));
      const blob=window.Studio.encodeGIF(frames,c.w,c.h,7,{transparent:!!c.transparent});
      return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
     },c);
     bytes=Buffer.from(encoded,'base64');
    }
    const filename=path.join(out,`${c.name}-${runtime}.gif`);fs.writeFileSync(filename,bytes);
    const decoded=execFileSync('python3',['-c',python,filename,String(c.w),String(c.h),...raws],{encoding:'utf8'}).trim();
    const dec=JSON.parse(decoded);   // Python 側は不一致なら止まる。通ったときの中身も確かめる
    check(dec.pixels==='exact'&&dec.width===c.w&&dec.height===c.h&&dec.frames===raws.length,`${c.name}/${runtime}: independent decode`,decoded);
    if(!c.solid && c.w===1080) check(bytes.length>262144,`${c.name}/${runtime}: compressed payload exceeds 256 KiB`,String(bytes.length));
    if(runtime==='browser' && nodeBytes) check(bytes.equals(nodeBytes),`${c.name}: Node/browser bytes identical`);
   } catch(e){check(false,`${c.name}/${runtime}`,e.message);}
  }
 }
} finally {
 if(browser) await browser.close();
 if(!process.env.KOMA_GIF_TEST_OUT) fs.rmSync(out,{recursive:true,force:true});
}
console.log(`GIF large: ${failures} failures`);process.exitCode=failures?1:0;
