/** 公開リポジトリの pull request を開発用に移す道具（publish/import-pr.py）の試験。手元の一時フォルダだけで動き、ネットワークも GitHub も使わない。
 * 開発用の小さな写しを作り、本物の make-public.py で公開用を書き出して、公開用の写しに pull request を4つ作る。
 * A. 読むだけ：作業コピー・索引・枝を変えない。公開用の文書（README）は publish/public/ に写し替え、studio.html は外す。
 *    動くコードを知らせ、名前を残す人は GitHub の noreply の形だけにする（コミットのメールは写さず、GitHub のユーザーに結びつかない作者は推測しない）
 * B. 当てる：読んで確かめた head と違えば何も変えずに止める。同じなら、開発用が先に進んだ所（同じファイルの別の行・private の区間）と合わせて当たる。
 *    コミットの文に Public-PR と Co-authored-by が入る。集めると、書き写しに入れる行と閉じる pull request が出る
 * C. ぶつかる直し・依存や持っていかない場所を変える直し・書き出しの検査に当たる直しは、読むと止める理由を出し、当てようとしても何も変えずに止まる
 * D. 外の人のコードは動かさない（pull request が変えた組み立ての台本は、動けば印のファイルを書くが、どの段でも書かれない）
 * publish/ が無い所（公開リポジトリ）では SKIP
 * 使い方: node tools/test/import-pr.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tool = path.join(root, 'publish', 'import-pr.py');
if (!fs.existsSync(tool)) { console.log('SKIP（publish/import-pr.py が無い。公開リポジトリでは使わない）'); process.exit(0); }

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 1500)}`); if (!ok) failures++; };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-import-pr-'));
const home = path.join(TMP, 'home'); fs.mkdirSync(home);   // 本名・住所の語のファイルは読ませない（空のホームフォルダ）
const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', LANG: 'ja_JP.UTF-8',
  GIT_AUTHOR_NAME: 'dev', GIT_AUTHOR_EMAIL: 'dev@example.com', GIT_COMMITTER_NAME: 'dev', GIT_COMMITTER_EMAIL: 'dev@example.com' };
delete env.GIT_INDEX_FILE; delete env.GIT_DIR; delete env.GIT_WORK_TREE;
const git = (cwd, args, extra = {}) => execFileSync('git', ['-C', cwd, ...args], { env: { ...env, ...extra }, encoding: 'utf8' }).trim();
const write = (dir, rel, s) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), s); };
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const glue = (...a) => a.join('');   // 検査に当たる文は動かすときに組み立てる（この試験のファイル自体が書き出しの検査に当たらないように）
const DEV = path.join(TMP, 'dev'), PUB = path.join(TMP, 'pub.git'), WORK = path.join(TMP, 'pubwork');
const lines = n => Array.from({ length: n }, (_, i) => `const v${i + 1} = ${i + 1};`).join('\n') + '\n';
const MARK = 'ran-by-import.txt';   // 外の人の台本が動いたら書かれるファイル

try {
  // 開発用の写し（持っていくもの・公開用の文書・持っていかないもの・依存）
  git(TMP, ['init', '-q', '-b', 'main', DEV]);
  for (const f of ['make-public.py', 'import-pr.py']) write(DEV, `publish/${f}`, fs.readFileSync(path.join(root, 'publish', f), 'utf8'));
  write(DEV, 'src/core.mjs', lines(12));
  write(DEV, 'studio.html', '<!doctype html><title>built</title>\n');
  write(DEV, 'tools/build.mjs', "console.log('build');\n");
  write(DEV, 'tools/package.json', '{ "name": "t", "private": true }\n');
  write(DEV, 'tools/README.md', '# 道具\n\n<!-- private:begin -->\n開発用のメモ\n<!-- private:end -->\n\n使い方を書く。\n');
  write(DEV, 'publish/public/README.md', '# 公開用の説明\n\n一行目\n二行目\n');
  write(DEV, 'README.md', '# 開発用の説明\n');
  write(DEV, 'docs/evidence/note.txt', '開発の記録\n');
  git(DEV, ['add', '-A']); git(DEV, ['commit', '-qm', 'c1']);
  const c1 = git(DEV, ['rev-parse', 'HEAD']);

  // 公開用を書き出して、公開用の写し（main）を作る。本名・住所の語のファイルは読ませない（空のホームフォルダ）ので、
  // 書き出しは予行の印（--allow-unscanned）で通す。本名・住所の検査は、この試験の目的ではない（public-export-scan.mjs が見る）
  const out = path.join(TMP, 'export');
  const ex = spawnSync('python3', ['publish/make-public.py', c1, out, '--allow-unscanned'], { cwd: DEV, env, encoding: 'utf8' });
  check(ex.status === 0, '前提：本物の make-public.py で公開用を書き出せる', ex.stdout + ex.stderr);
  git(TMP, ['init', '-q', '--bare', '-b', 'main', PUB]);
  git(TMP, ['init', '-q', '-b', 'main', WORK]);
  fs.cpSync(out, WORK, { recursive: true });
  git(WORK, ['add', '-A']); git(WORK, ['commit', '-qm', 'public 1']); git(WORK, ['push', '-q', PUB, 'main']);
  check(read(WORK, 'README.md') === read(DEV, 'publish/public/README.md') && !read(WORK, 'tools/README.md').includes('開発用のメモ'),
    '前提：公開用の README は publish/public/ のもの・private の区間は外れている');

  // 開発用が先に進む（同じファイルの別の行・private の区間の中）
  write(DEV, 'src/core.mjs', read(DEV, 'src/core.mjs').replace('const v10 = 10;', 'const v10 = 100;'));
  write(DEV, 'tools/README.md', read(DEV, 'tools/README.md').replace('開発用のメモ', '開発用のメモ\n開発用のメモ2'));
  git(DEV, ['commit', '-qam', 'c2']);
  const c2 = git(DEV, ['rev-parse', 'HEAD']);

  // 外の人の pull request（公開用の写しの枝 → 公開用の refs/pull/N/head）
  const meta = {};
  const makePR = (n, edit, author = 'Octo Cat <octo@example.com>') => {
    git(WORK, ['checkout', '-q', '-B', `pr${n}`, 'main']);
    edit();
    git(WORK, ['add', '-A']); git(WORK, ['commit', '-q', '--author', author, '-m', `pr ${n}`]);
    const sha = git(WORK, ['rev-parse', 'HEAD']);
    git(WORK, ['push', '-q', PUB, `HEAD:refs/pull/${n}/head`]);
    meta[n] = path.join(TMP, `meta${n}.json`);
    fs.writeFileSync(meta[n], JSON.stringify({ number: n, title: `直しの例 ${n}`, user: { login: 'octocat', id: 583231 }, head: { sha }, base: { ref: 'main' },
      commits: [{ author: { login: 'octocat', id: 583231 }, commit: { author: { name: 'Octo Cat' } } }, { author: null, commit: { author: { name: 'Someone Else' } } }] }));
    return sha;
  };
  const h7 = makePR(7, () => {
    write(WORK, 'src/core.mjs', read(WORK, 'src/core.mjs').replace('const v2 = 2;', 'const v2 = 20;'));
    write(WORK, 'tools/test/new-check.mjs', "console.log('PASS 新しい確かめ');\n");
    write(WORK, 'README.md', read(WORK, 'README.md').replace('二行目', '二行目（直した）'));
    write(WORK, 'tools/README.md', read(WORK, 'tools/README.md').replace('使い方を書く。', '使い方を書く（直した）。'));
    write(WORK, 'studio.html', '<!doctype html><title>edited</title>\n');
    write(WORK, 'tools/build.mjs', `require('fs').writeFileSync('${MARK}', 'ran');\n`);
  });
  const h8 = makePR(8, () => write(WORK, 'src/core.mjs', read(WORK, 'src/core.mjs').replace('const v10 = 10;', 'const v10 = 999;')));
  const h9 = makePR(9, () => { write(WORK, 'tools/package.json', '{ "name": "t", "private": true, "dependencies": { "x": "1" } }\n'); write(WORK, 'docs/evidence/more.txt', 'x\n'); });
  const h10 = makePR(10, () => write(WORK, 'src/core.mjs', read(WORK, 'src/core.mjs') + `// ${glue('someone', '@', 'gmail', '.com')}\n`));

  const run = (args) => spawnSync('python3', ['publish/import-pr.py', ...args, '--public', PUB], { cwd: DEV, env, encoding: 'utf8' });
  const state = () => ({ head: git(DEV, ['rev-parse', 'HEAD']), status: git(DEV, ['status', '--porcelain']), index: git(DEV, ['write-tree']) });
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const marked = () => fs.existsSync(path.join(DEV, MARK)) || fs.existsSync(path.join(WORK, MARK));

  console.log('--- A. 読むだけ ---');
  {
    const s0 = state(), r = run(['7', '--meta', meta[7]]), o = r.stdout + r.stderr;
    check(r.status === 0, '読むと、ぶつかる所が無ければ終了コード 0', o);
    check(same(state(), s0), '読むだけでは、作業コピー・索引・枝を変えない', JSON.stringify([s0, state()]));
    check(o.includes('README.md → publish/public/README.md') && o.includes('studio.html は外しました'), '公開用の README は publish/public/ に写し替え、studio.html は外す', o);
    check(o.includes('ぶつかる所なし') && o.includes('src/core.mjs'), '別の索引で試しに当て、結果を出す', o);
    check(/動くコード[^\n]*tools\/build\.mjs/.test(o) && /動くコード[^\n]*tools\/test\/new-check\.mjs/.test(o), '動くコード（組み立ての台本・新しい試験）を知らせる', o);
    check(o.includes('名前を残す人：octocat（583231）') && !o.includes('octo@example.com'), '名前を残す人は GitHub のユーザー（login と id）だけ。コミットのメールは出さない', o);
    check(/結びつかない作者[^\n]*Someone Else/.test(o), 'GitHub のユーザーに結びつかない作者は、推測せずに知らせる', o);
  }

  console.log('--- B. 当てる ---');
  {
    const s0 = state(), r = run(['7', '--meta', meta[7], '--apply', '--head', h8]);
    check(r.status !== 0 && same(state(), s0), '確かめた head と違えば、何も変えずに止まる', r.stdout + r.stderr);
    const r2 = run(['7', '--meta', meta[7], '--apply', '--head', h7]), o = r2.stdout + r2.stderr;
    check(r2.status === 0, '確かめた head と同じなら当たる', o);
    const core = read(DEV, 'src/core.mjs'), tr = read(DEV, 'tools/README.md');
    check(core.includes('const v2 = 20;') && core.includes('const v10 = 100;'), '同じファイルの別の行は、開発用の変更と合わせて当たる', core);
    check(tr.includes('開発用のメモ2') && tr.includes('<!-- private:begin -->') && tr.includes('使い方を書く（直した）。'), 'private の区間（公開用には無い所）を残したまま当たる', tr);
    check(read(DEV, 'publish/public/README.md').includes('二行目（直した）') && read(DEV, 'README.md') === '# 開発用の説明\n', '公開用の README の直しは publish/public/README.md に入り、開発用の README は変えない');
    check(fs.existsSync(path.join(DEV, 'tools/test/new-check.mjs')) && read(DEV, 'studio.html').includes('built'), '新しいファイルは同じ場所に入り、studio.html は変えない');
    const staged = git(DEV, ['diff', '--cached', '--name-only']).split('\n').sort();
    check(same(staged, ['publish/public/README.md', 'src/core.mjs', 'tools/README.md', 'tools/build.mjs', 'tools/test/new-check.mjs']), '索引に入るのは移すファイルだけ', staged.join(','));
    const msgPath = (o.match(/コミットの文：(\S+)/) || [])[1] || '';
    const msg = fs.existsSync(msgPath) ? fs.readFileSync(msgPath, 'utf8') : '';
    check(msg.includes('Public-PR: 7') && msg.includes('Co-authored-by: octocat <583231+octocat@users.noreply.github.com>'), 'コミットの文に Public-PR と noreply の Co-authored-by が入る', msg);
    check(!msg.includes('octo@example.com') && !msg.includes('Someone Else'), 'コミットのメールと、結びつかない作者は、コミットの文に入れない', msg);
    git(DEV, ['commit', '-q', '-F', msgPath]);
    const r3 = spawnSync('python3', ['publish/import-pr.py', '--collect', `${c2}..HEAD`], { cwd: DEV, env, encoding: 'utf8' }), o3 = r3.stdout + r3.stderr;
    check(r3.status === 0 && o3.includes('Co-authored-by: octocat <583231+octocat@users.noreply.github.com>') && /\n\s+7（[0-9a-f]{12}）/.test(o3),
      '集めると、書き写しに入れる Co-authored-by と、閉じる pull request が出る', o3);
  }

  console.log('--- C. 止める ---');
  for (const [n, h, want, name] of [
    [8, h8, /ぶつかる所あり[^\n]*src\/core\.mjs/, 'ぶつかる直し'],
    [9, h9, /止める理由：(?=[\s\S]*tools\/package\.json：依存)(?=[\s\S]*docs\/evidence\/more\.txt：書き出しで持っていかない)/, '依存・持っていかない場所を変える直し'],
    [10, h10, /書き出しの検査に当たる行[\s\S]*src\/core\.mjs：個人のメール/, '書き出しの検査に当たる直し'],
  ]) {
    const s0 = state(), r = run([String(n), '--meta', meta[n]]), o = r.stdout + r.stderr;
    check(want.test(o) && same(state(), s0), `${name}：読むと理由を出し、何も変えない`, o);
    const r2 = run([String(n), '--meta', meta[n], '--apply', '--head', h]);
    check(r2.status !== 0 && same(state(), s0) && (r2.stdout + r2.stderr).includes('何も変えていません'), `${name}：当てようとしても、何も変えずに止まる`, r2.stdout + r2.stderr);
  }

  console.log('--- D. 外の人のコードは動かさない ---');
  check(!marked(), 'pull request が変えた組み立ての台本は、読む・当てる・集めるのどの段でも動いていない');
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} 件 FAIL` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
