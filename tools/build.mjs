#!/usr/bin/env node
/**
 * studio.html を組み立てる。
 *
 *   src/core.mjs            … 中核（DOM非依存）。Node からも import できる
 *   src/studio.template.html … 画面と操作層
 *          ↓  ここで core を展開
 *   studio.html             … 配布物（1ファイルで完結。file:// で直接開ける）
 *
 * file:// で開いた HTML は ES モジュールを import できない（CORS で拒否される）ため、
 * core を展開して単一ファイルにする。
 * すべての検証が通るまで既存の studio.html に触れず、最後は同一ディレクトリの
 * 一時ファイルから rename して置き換える。
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const MARK = '/* === KOMA-CORE === */';
const MODEL_TOKEN = '/* @@KOMACUT_FIG3D_MODEL_DATA@@ */';
const LOGO_TOKENS = {
  light: '@@KOMACUT_LOGO_LIGHT@@',
  dark: '@@KOMACUT_LOGO_DARK@@'
};

function countOf(text, needle){
  return needle ? text.split(needle).length - 1 : 0;
}

function requireOnce(text, token, label){
  const count = countOf(text, token);
  if(count !== 1) throw new Error(`${label} はテンプレートに1個必要です（現在 ${count} 個）`);
}

export function renderStudio({ core, template, logos, models }){
  if(typeof core !== 'string' || !core.trim()) throw new Error('core が空です');
  if(typeof template !== 'string') throw new Error('テンプレートを読み込めません');
  requireOnce(template, MARK, 'core差し込みマーカー');
  for(const [theme, token] of Object.entries(LOGO_TOKENS)){
    requireOnce(template, token, `${theme}ロゴのトークン`);
    const bytes=logos?.[theme];
    if(!bytes || !bytes.length) throw new Error(`${theme}ロゴが空です`);
  }

  // テンプレートの一番外側で core と同じ名前を宣言すると、埋め込んだ core の定義を黙って上書きする
  // （templatesForShape で実際に起きた。#139）。関数の中の同名の変数は別物なので見ない（行頭の宣言だけを見る）
  const declared = (src, re) => [...src.matchAll(re)].map(m => m[1]);
  const coreNames = new Set(declared(core, /^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm));
  const clash = [...new Set(declared(template, /^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm))]
    .filter(name => coreNames.has(name));
  if(clash.length) throw new Error(`テンプレートが core と同じ名前を宣言しています（core の定義を上書きします）: ${clash.join(', ')}`);

  // export を外してそのまま埋め込む。関数名は core と同じなので呼び出し側は変更不要
  const inlined = core
    .replace(/^export\s+/gm, '')
    .split('\n').map(line => line ? '  ' + line : line).join('\n');
  const banner =
`  /* ==========================================================================
     ここから src/core.mjs の内容（tools/build.mjs が展開）。直接編集しないこと。
     編集は src/core.mjs に対して行い、node tools/build.mjs で作り直す。
     ========================================================================== */`;

  let out = template.replace(MARK, banner + '\n' + inlined + '\n  /* ====== core ここまで ====== */');
  if(countOf(out, MODEL_TOKEN) > 1) throw new Error('3D人形のモデルの差し込みマーカーが複数あります');
  if(out.includes(MODEL_TOKEN)){
    const data = models || {};
    const block = '/* MODEL_DATA_BEGIN */\nconst FIG3D_MODEL_DATA = ' + JSON.stringify(data) + ';\n/* MODEL_DATA_END */';
    out = out.replace(MODEL_TOKEN, block);
  }
  for(const [theme, token] of Object.entries(LOGO_TOKENS)){
    const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(logos[theme]).toString('base64');
    out = out.replace(token, dataUrl);
  }

  if(out.includes(MARK) || out.includes(MODEL_TOKEN)) throw new Error('展開後に差し込みマーカーが残っています');
  if(/@@KOMACUT_LOGO_[A-Z]+@@/.test(out)) throw new Error('展開後に未置換のロゴトークンが残っています');
  if(countOf(out, inlined) !== 1) throw new Error('展開後の core 本体が1個ではありません');

  // テンプレートは複数の <script> を持ちうる（テーマ初期化など）
  const scripts = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  if(scripts.some(script => /^\s*export\s/m.test(script)))
    throw new Error('展開後に export が残っています');

  return out;
}

export function writeStudioAtomically(outputPath, contents){
  const tempPath = `${outputPath}.tmp-${process.pid}-${Date.now()}`;
  let fd = null;
  let tempCreated = false;
  try{
    fd = fs.openSync(tempPath, 'wx', 0o666);
    tempCreated = true;
    fs.writeFileSync(fd, contents, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = null;
    fs.renameSync(tempPath, outputPath);
  }catch(error){
    // 後始末の失敗は捨てて、元の失敗を伝える
    if(fd !== null){ try{ fs.closeSync(fd); }catch(_){ /* 上の理由で捨てる */ } }
    if(tempCreated){ try{ fs.unlinkSync(tempPath); }catch(_){ /* 上の理由で捨てる */ } }
    throw new Error(`studio.html を安全に置き換えられません: ${error.message}`);
  }
}

/** studio.html に埋め込む 3D のデータ（人形の GLB と、持ち物の 3D の形。base64） */
export function studioModels(root = ROOT){
  const models = {};
  for (const body of ['watari', 'dora']){
    const file = path.join(root, 'docs/figure3d/models', body + '.glb');
    if (fs.existsSync(file)) models[body] = fs.readFileSync(file).toString('base64');
  }
  // 持ち物の 3D の形（E。tools/figure3d/build_props.py が作る）。5種すべて必須（銃は 2D の絵のまま）
  const props = {};
  for (const k of ['sword', 'flower', 'book', 'bag', 'shield']){
    const file = path.join(root, 'docs/figure3d/models', `prop-${k}.glb`);
    if (!fs.existsSync(file)) throw new Error(`持ち物の GLB がありません: ${file}`);
    const buf = fs.readFileSync(file);
    if (!buf.length) throw new Error(`持ち物の GLB が空です: ${file}`);
    props[k] = buf.toString('base64');
  }
  models.props = props;
  return models;
}

export function buildStudio(root = ROOT){
  const core = fs.readFileSync(path.join(root, 'src/core.mjs'), 'utf8');
  const template = fs.readFileSync(path.join(root, 'src/studio.template.html'), 'utf8');
  const logos = {
    light: fs.readFileSync(path.join(root, 'assets/brand/logo/komacut-logo-light.svg')),
    dark: fs.readFileSync(path.join(root, 'assets/brand/logo/komacut-logo-dark.svg'))
  };
  const models = studioModels(root);
  const out = renderStudio({ core, template, logos, models });
  const outputPath = path.join(root, 'studio.html');
  writeStudioAtomically(outputPath, out);
  return { outputPath, lines:out.split('\n').length, coreLines:core.split('\n').length,
    templateLines:template.split('\n').length };
}

const invokedDirectly = process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(url.fileURLToPath(import.meta.url));
if(invokedDirectly){
  try{
    const result = buildStudio();
    console.log(`studio.html を生成: ${result.lines} 行 (core ${result.coreLines} 行 + テンプレート ${result.templateLines} 行)`);
  }catch(error){
    console.error(`ビルドを中止: ${error.message}`);
    process.exitCode = 1;
  }
}
