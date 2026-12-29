/** 本番の12関節の線。表示切替・隠線・陰影への混入を検査する。 */
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {chromium} from 'playwright';
import {collectPageErrors} from './lib/page-errors.mjs';
import * as C from '../../src/core.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
let failures=0;
const check=(ok,label,info='')=>{console.log(`${ok?'PASS':'FAIL'} ${label}${ok?'':' '+info}`);if(!ok)failures++;};
const files=Object.fromEntries(['watari','dora'].map(n=>[n,fs.readFileSync(path.join(root,`docs/figure3d/models/${n}.glb`))]));
for(const [name,bytes] of Object.entries(files)){
 const r=C.fig3dModelFromGlb(bytes),m=r.model;
 check(r.ok&&!r.errors.length&&!r.warnings.length,`${name}: 規約の誤り・警告0`,JSON.stringify([...r.errors,...r.warnings]));
 if(!m)continue;
 const joints=m.parts.flatMap(p=>p.marks.filter(m=>m.tag.startsWith('joint')).map(m=>`${p.bone}_${m.tag}`));
 check(joints.length===12&&new Set(joints).size===12&&!joints.some(n=>/UpperArm|chest/.test(n)),`${name}: 専用線は指定の12関節だけ`,JSON.stringify(joints));
 check(m.hairs.length===(name==='dora'?1:0),`${name}: 採用した髪だけを格納`);
 const p=C.poseDefault();p.camera={yaw:0,pitch:0,fov:30};
 const a=C.figure3dDrawParts(m,p,m.skeleton),b=C.figure3dDrawParts(m,p,m.skeleton,{jointLines:false});
 check(a.reduce((n,p)=>n+p.joint.length,0)>0&&b.every(p=>!p.joint.length),`${name}: 区切り線は既定ON、OFFで全て消える`);
 check(a.every((p,i)=>['fill','line','mark'].every(k=>Buffer.from(p[k].buffer).equals(Buffer.from(b[i][k].buffer)))),`${name}: ON/OFFで形・通常の輪郭・胸の線は変わらない`);
 // 体の手前へ独立した大きな面を置く。向きだけで判定している実装では線が透ける。
 const wall={bone:'hips',pos:new Float32Array([-2,0,1,2,0,1,2,2,1,-2,2,1]),idx:new Uint16Array([0,1,2,0,2,3]),edges:new Int32Array(),nrm:new Float32Array(12),marks:[]};
 check(C.figure3dDrawParts({...m,parts:[...m.parts,wall]},p,m.skeleton).every(p=>!p.joint.length),`${name}: 手前の面に隠れた区切り線は出ない`);
}
const browser=await chromium.launch({executablePath:process.env.KOMA_CHROMIUM||undefined});
try{
 const p=await browser.newPage();const errs=[];collectPageErrors(p,errs);
 await p.goto(pathToFileURL(path.join(root,'studio.html')).href);await p.waitForFunction(()=>window.KOMA_READY);
 for(const [name,bytes] of Object.entries(files)){
  const r=await p.evaluate(({b64})=>{
   const m=fig3dModelFromGlb(Uint8Array.from(atob(b64),c=>c.charCodeAt(0))).model;
   const c=Object.assign(document.createElement('canvas'),{width:600,height:800}),x=c.getContext('2d');
   const render=(mode,jointLines,mesh=m)=>{x.clearRect(0,0,600,800);const out=paintFigure3d(x,mesh,poseDefault(),mesh.skeleton,{mode,W:600,H:800,jointLines});if(out.mode!==mode)throw Error(JSON.stringify(out));return c.toDataURL();};
   const noData={...m,parts:m.parts.map(p=>({...p,marks:p.marks.filter(m=>!m.tag.startsWith('joint'))}))};
   const parts=figure3dDrawParts(m,poseDefault(),m.skeleton),images=[];
   for(const triangles of [false,true]){x.clearRect(0,0,600,800);drawFigure3d(x,parts.map(p=>triangles?{...p,paths:undefined}:p),{k:800/2.2,ox:300,oy:400,mode:'silhouette'});images.push(x.getImageData(0,0,600,800).data);}
   // 道筋で塗るのと三角形で塗るのとで、縁のぼかしの画素だけが違う。違いの数は OS で変わる（Mac で0.01%未満・Linux の CI で 0.017%）ので 0.05% まで
   let changed=0;for(let i=0;i<images[0].length;i+=4)if(Math.abs(images[0][i+3]-images[1][i+3])>8)changed++;
   return {fillChangedPixels:changed,fillEquivalent:changed/(600*800)<.0005,line:render('line',true)!==render('line',false),shaded:render('shaded',true)===render('shaded',false),removed:render('shaded',true)===render('shaded',true,noData),silhouette:render('silhouette',true)===render('silhouette',false)};
  },{b64:bytes.toString('base64')});
  check(r.fillEquivalent&&r.line&&r.shaded&&r.removed&&r.silhouette,`${name}: 線画だけで切り替わり、陰影・シルエットには描かない`,JSON.stringify(r));
 }
 const fallback=await p.evaluate(b64=>{
  const model=fig3dModelFromGlb(Uint8Array.from(atob(b64),c=>c.charCodeAt(0))).model,c=Object.assign(document.createElement('canvas'),{width:600,height:800}),x=c.getContext('2d'),old=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...a){return type==='webgl'?null:old.call(this,type,...a);};FIG3D_GL.gl=null;FIG3D_GL.none=false;
  const results=[];let out;for(const jointLines of [true,false]){x.clearRect(0,0,600,800);out=paintFigure3d(x,model,poseDefault(),model.skeleton,{mode:'shaded',W:600,H:800,jointLines});results.push(c.toDataURL());}
  HTMLCanvasElement.prototype.getContext=old;return out.fallback==='NO_WEBGL'&&results[0]===results[1];
 },files.dora.toString('base64'));
 check(fallback,'陰影から代替の線画へ切り替わっても、区切り線を混ぜない');
 check(!errs.length,'画面の例外・警告0',JSON.stringify(errs));
}finally{await browser.close();}
process.exitCode=failures?1:0;
