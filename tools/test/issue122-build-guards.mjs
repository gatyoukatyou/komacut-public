/** Build guards: reject broken inputs and preserve the previous artifact. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStudio, renderStudio, studioModels, writeStudioAtomically } from '../build.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'komacut-build-'));
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const corePath = path.join(root, 'src/core.mjs');
const templatePath = path.join(root, 'src/studio.template.html');
const lightPath = path.join(root, 'assets/brand/logo/komacut-logo-light.svg');
const darkPath = path.join(root, 'assets/brand/logo/komacut-logo-dark.svg');
const outputPath = path.join(root, 'studio.html');
const marker = '/* === KOMA-CORE === */';
const lightToken = '@@KOMACUT_LOGO_LIGHT@@';
const darkToken = '@@KOMACUT_LOGO_DARK@@';
const core = 'export const CORE_SENTINEL=1;\n';
const template = `<!doctype html><script>\n  ${marker}\n  // note: core goes here\n</script>\n${lightToken}\n${darkToken}`;

function fixture({ source = template, sourceCore = core } = {}){
  fs.mkdirSync(path.dirname(corePath), { recursive:true });
  fs.mkdirSync(path.dirname(lightPath), { recursive:true });
  const modelDir = path.join(root, 'docs/figure3d/models');
  fs.mkdirSync(modelDir, { recursive:true });
  for (const k of ['sword', 'flower', 'book', 'bag', 'shield'])
    fs.copyFileSync(path.join(repoRoot, 'docs/figure3d/models', `prop-${k}.glb`), path.join(modelDir, `prop-${k}.glb`));
  fs.writeFileSync(corePath, sourceCore);
  fs.writeFileSync(templatePath, source);
  fs.writeFileSync(lightPath, '<svg>light</svg>');
  fs.writeFileSync(darkPath, '<svg>dark</svg>');
}

function failsWithoutReplacing(name, invalidTemplate){
  fs.writeFileSync(outputPath, 'previous studio artifact');
  fs.writeFileSync(templatePath, invalidTemplate);
  assert.throws(() => buildStudio(root), undefined, name);
  assert.equal(fs.readFileSync(outputPath, 'utf8'), 'previous studio artifact', `${name}: old artifact remains`);
  console.log(`PASS ${name}; prior studio.html remains intact`);
}

function failsOnExistingTempFile(){
  const originalDateNow = Date.now;
  Date.now = () => 123456789;
  const tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
  const oldStudio = 'previous studio artifact';
  const oldTemp = 'pre-existing temporary file';
  try{
    fs.writeFileSync(outputPath, oldStudio);
    fs.writeFileSync(tempPath, oldTemp);
    assert.throws(() => writeStudioAtomically(outputPath, 'new studio artifact'), /EEXIST/);
    assert.equal(fs.readFileSync(tempPath, 'utf8'), oldTemp, 'pre-existing temp file remains intact');
    assert.equal(fs.readFileSync(outputPath, 'utf8'), oldStudio, 'studio.html remains intact');
    console.log('PASS EEXIST preserves the pre-existing temp file and studio.html');
  }finally{
    Date.now = originalDateNow;
  }
}

function failsAfterTempCreation(name, operation){
  const originalDateNow = Date.now;
  const originalOperation = fs[operation];
  Date.now = () => 987654321;
  const tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
  const oldStudio = 'previous studio artifact';
  try{
    fs.writeFileSync(outputPath, oldStudio);
    fs[operation] = () => { throw new Error(`${operation} fixture failure`); };
    assert.throws(() => writeStudioAtomically(outputPath, 'new studio artifact'), /fixture failure/);
  }finally{
    fs[operation] = originalOperation;
    Date.now = originalDateNow;
  }
  assert.equal(fs.readFileSync(outputPath, 'utf8'), oldStudio, `${name}: old artifact remains`);
  assert.equal(fs.existsSync(tempPath), false, `${name}: created temp file is removed`);
  console.log(`PASS ${name} preserves studio.html and removes its created temp file`);
}

try{
  fixture();
  const first = buildStudio(root);
  const firstContents = fs.readFileSync(outputPath, 'utf8');
  assert.equal((firstContents.match(/CORE_SENTINEL/g) || []).length, 1, 'core appears exactly once');
  assert.ok(!firstContents.includes(marker), 'core marker is removed');
  assert.ok(!firstContents.includes(lightToken) && !firstContents.includes(darkToken), 'logo tokens are removed');
  assert.ok(!firstContents.includes('export const CORE_SENTINEL'), 'export is stripped from bundled core');
  assert.ok(first.outputPath.endsWith('/studio.html'));
  const second = buildStudio(root);
  assert.equal(fs.readFileSync(outputPath, 'utf8'), firstContents, 'normal rebuild is deterministic');
  assert.equal(second.lines, first.lines);
  console.log('PASS valid build is deterministic and embeds core and both logos');

  const currentBuild = renderStudio({
    core:fs.readFileSync(path.join(repoRoot, 'src/core.mjs'), 'utf8'),
    template:fs.readFileSync(path.join(repoRoot, 'src/studio.template.html'), 'utf8'),
    models:studioModels(repoRoot),
    logos:{
      light:fs.readFileSync(path.join(repoRoot, 'assets/brand/logo/komacut-logo-light.svg')),
      dark:fs.readFileSync(path.join(repoRoot, 'assets/brand/logo/komacut-logo-dark.svg'))
    }
  });
  assert.equal(fs.readFileSync(path.join(repoRoot, 'studio.html'), 'utf8'), currentBuild,
    'checked-in distribution matches its sources');
  console.log('PASS checked-in studio.html matches the current sources');

  failsOnExistingTempFile();
  failsAfterTempCreation('write failure', 'writeFileSync');
  failsAfterTempCreation('rename failure', 'renameSync');

  // The explanatory prose can change freely; the standalone marker is the contract.
  fixture({ source: template.replace('note: core goes here', 'note edited independently') });
  buildStudio(root);
  assert.ok(fs.readFileSync(outputPath, 'utf8').includes('note edited independently'));
  console.log('PASS edited marker explanation does not block replacement');

  failsWithoutReplacing('missing core marker', template.replace(marker, ''));
  failsWithoutReplacing('duplicate core marker', template.replace(marker, marker + '\n  ' + marker));
  for(const token of [lightToken, darkToken]){
    failsWithoutReplacing(`missing ${token}`, template.replace(token, ''));
    failsWithoutReplacing(`duplicate ${token}`, template.replace(token, token + '\n' + token));
  }
  failsWithoutReplacing('unknown logo placeholder remains', template + '\n@@KOMACUT_LOGO_EXTRA@@');
  failsWithoutReplacing('core body would appear twice', template.replace('</script>', '  const CORE_SENTINEL=1;\n</script>'));
  // #139: テンプレートの一番外側で core と同じ名前を宣言すると、core の定義を黙って上書きする
  failsWithoutReplacing('template redeclares a core name at top level', template.replace('</script>', 'function CORE_SENTINEL(){ return 2; }\n</script>'));
  fixture({ source: template.replace('</script>', 'function local(){\n  const CORE_SENTINEL=2; return CORE_SENTINEL;\n}\n</script>') });
  buildStudio(root);
  console.log('PASS a same-named local variable inside a function does not block the build');

  // 持ち物の5種 GLB が1つでも欠けていたり空だったりしたら、ビルドを失敗させて前の studio.html を壊さない
  for (const [label, breakFn] of [
    ['missing prop GLB', f => fs.unlinkSync(f)],
    ['empty prop GLB', f => fs.writeFileSync(f, '')],
  ]){
    fixture();
    fs.writeFileSync(outputPath, 'previous studio artifact');
    breakFn(path.join(root, 'docs/figure3d/models/prop-shield.glb'));
    assert.throws(() => buildStudio(root), /持ち物の GLB/, label);
    assert.equal(fs.readFileSync(outputPath, 'utf8'), 'previous studio artifact', `${label}: old artifact remains`);
    console.log(`PASS ${label}; prior studio.html remains intact`);
  }

  console.log('PASS invalid fixtures never replace the existing artifact');
} finally {
  fs.rmSync(root, { recursive:true, force:true });
}
