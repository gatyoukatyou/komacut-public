/**
 * 仮人形（core の fig3dMannequin）を、Python の別の実装（glb_ref.py）で GLB に書き出す（試験用）。
 * 部品の原点は骨格の関節（受け入れ規約）。アタリは line_head_face、胴の組は seamless_*、アンカーは attach_*、体型の表は extras.komacut.body で入れる。
 * edit(job) で書き出す前の中身を変えられる（規約から外れたモデルを作る）
 */
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const core = await import(path.join(HERE, '../../../src/core.mjs'));

export function mannequinJob(body = 'watari'){
  const m = core.fig3dMannequin(body), S = m.skeleton;
  const parts = m.parts.map(p => ({ name:'part_' + p.bone, origin:S.rest[p.bone], pos:Array.from(p.pos), idx:Array.from(p.idx) }));
  const head = m.parts.find(p => p.bone === 'head');
  const lines = [{ name:'line_head_face', origin:S.rest.head, pos:head.marks.flatMap(k => Array.from(k.pos)), nrm:head.marks.flatMap(k => Array.from(k.nrm)) }];
  const empties = [...m.seamless.map(([a, b]) => ({ name:`seamless_${a}_${b}` })),
    { name:'attach_headTop', translation:S.tips.headTop }, { name:'attach_leftWrist', translation:S.rest.leftHand },
    { name:'attach_rightWrist', translation:S.rest.rightHand }, { name:'attach_neck', translation:S.rest.neck }];
  return { parts, lines, empties, opt:{ parents:Object.fromEntries(core.FIG3D_BONES), body:m.build } };
}
/** GLB のバイト列（Buffer）。Python が無ければ null */
export function writeGlb(job){
  try { return execFileSync(process.env.KOMA_PDF_PYTHON || 'python3', ['-I', path.join(HERE, 'glb_ref.py')], { input:JSON.stringify(job), maxBuffer:64 << 20 }); }
  catch (e){ if (e.code === 'ENOENT') return null; throw e; }
}
export function mannequinGlb(body = 'watari', edit = j => j){ return writeGlb(edit(mannequinJob(body))); }
