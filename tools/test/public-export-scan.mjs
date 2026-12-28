/** 公開用の書き出し（publish/make-public.py）の検査が 0 件であることの試験。
 * 公開リポジトリに持っていくファイルに、手元のパス・内部のリンク・このリポジトリの PR の番号・内部の呼び名・秘密情報の形式・個人のメールなどが入ったら、PR を出す前の全試験で落ちる。
 * A. 今の作業コピー（コミットしていない変更・新しいファイルも含む）を一時のコミットにして書き出し、検査が全部 0 件。人形の GLB（NOTICE が指すもの）を持っていく。
 *    開発の記録（変更の記録・設計書・証跡・実装のメモ）と開発用の道具は持っていかず、試験が読む見本（tools/test/fixtures/）は持っていく。
 *    持っていく Markdown が、持っていかない開発の記録を指していない（private の区間は書き出しで外れる）。
 *    利用者向けの変更の記録（publish/public/CHANGELOG.md）を持っていき、今の版（APP_VERSION）の項が日本語と英語の両方にある。内部の番号を書いていない。
 *    AGENTS.md・CLAUDE.md は publish/public/ の公開用（外から参加する人向け）を使い、開発用は持っていかない
 *    外からの pull request の受け付け（CONTRIBUTING.md・PR のひな形・README からのリンク）を持っていく。公開用の CI は、外の人の PR に秘密の情報と書き込みの鍵を渡さない
 * B. 試験が空振りしていない：検査に当たる文を書いたファイルを足した写しで、どの検査も見つける。ライセンスの名前（CC BY・CC-BY-4.0・CC0）と、
 *    Markdown のコードの区間の中の番号は見つけない
 * C. publish/public/ の追加ファイルは、作業コピーではなく指定した版から読む：作業コピーと中身の違う版（README を変え、版にだけあるファイルを足し、
 *    作業コピーにある SECURITY.md を外した版）を書き出して、版の中身が出る。publish/public/ の無い版は、書き出さずに止まる
 * D. 本名・住所の語のファイルが空（注記の行だけ）・無いときは、何も書き出さずに終了コード 1 で止まる（検査をしないまま成功で終わらない）。
 *    予行の印（--allow-unscanned）を付けたときだけ書き出し、その検査を「未実施」と表示し、一覧（manifest）にも empty・missing と書く。
 *    0 件とは書かない（検査をしたことにしない）。語があるときは checked。空・無い × 印の有無の4通り
 * 本名・住所の語（~/.config/komacut-public/scan-words.txt）は読まない（その検査は公開の前に手元で回す）。書き出しはホームフォルダを一時フォルダに向けて動かし、試験の語だけを渡す
 * 一時のコミットは、別の索引（GIT_INDEX_FILE）で作る。作業コピー・索引・枝は変えない
 * publish/ が無い所（公開リポジトリ）では SKIP
 * 使い方: node tools/test/public-export-scan.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../../src/core.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(root, 'publish', 'make-public.py');
if (!fs.existsSync(script)) { console.log('SKIP（publish/make-public.py が無い。公開リポジトリでは書き出さない）'); process.exit(0); }

let failures = 0;
const check = (ok, name, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  → ' + String(detail).slice(0, 1500)}`); if (!ok) failures++; };
const J = v => JSON.stringify(v);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'koma-public-scan-'));
const home = path.join(TMP, 'home');
// 検査に当たる文は、この試験のファイル自体が書き出しの検査に当たらないよう、動かすときに組み立てる
const glue = (...a) => a.join('');
const WORD = glue('こまかっと', 'しけんのご');   // 本名・住所の検査に渡す試験の語
fs.mkdirSync(path.join(home, '.config', 'komacut-public'), { recursive: true });
fs.writeFileSync(path.join(home, '.config', 'komacut-public', 'scan-words.txt'), `# 試験の語\n${WORD}\n`);
const env = { ...process.env, HOME: home, GIT_INDEX_FILE: path.join(TMP, 'index'),
  GIT_AUTHOR_NAME: 'scan', GIT_AUTHOR_EMAIL: 'scan@example.com', GIT_COMMITTER_NAME: 'scan', GIT_COMMITTER_EMAIL: 'scan@example.com' };
const git = (args, input) => execFileSync('git', ['-C', root, ...args], { env, input, encoding: 'utf8' }).trim();

/** 今の作業コピーを一時のコミットにする（extra のファイルを足せる・remove のパスを外せる） */
function snapshot(extra = {}, remove = []) {
  git(['read-tree', 'HEAD']);
  git(['add', '-A']);
  for (const [p, body] of Object.entries(extra)) git(['update-index', '--add', '--cacheinfo', `100644,${git(['hash-object', '-w', '--stdin'], body)},${p}`]);
  for (const p of remove) git(['rm', '--cached', '-r', '-q', '--', p]);
  return git(['commit-tree', git(['write-tree']), '-p', 'HEAD', '-m', 'public-export-scan']);
}
/** 書き出して検査する。終了コード・表示・一覧（manifest）を返す */
function exportScan(commit, name, extraEnv = {}, extraArgs = []) {
  const out = path.join(TMP, name);
  const r = spawnSync('python3', [script, commit, out, ...extraArgs], { cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf8' });
  const mf = out + '.manifest.json';
  return { code: r.status, text: (r.stdout || '') + (r.stderr || ''), m: fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : null };
}
const total = m => Object.values(m.scan).reduce((a, v) => a + v.length, 0);

try {
  console.log('--- A. 今の作業コピーの書き出しで、検査が全部 0 件 ---');
  {
    const r = exportScan(snapshot(), 'out-a');
    check(!!r.m && r.m.included.length > 200 && r.m.scan_words_count === 1 && r.m.scan_words_status === 'checked' && r.m.allow_unscanned === false, `書き出せて、検査が動いている（${r.m?.included.length} ファイル・試験の語 ${r.m?.scan_words_count} 語・${r.m?.scan_words_status}・予行の印なし）`, r.text.slice(-800));
    check(r.code === 0 && r.m && total(r.m) === 0, '検査がどれも 0 件（終了コード 0）',
      r.m ? J(Object.fromEntries(Object.entries(r.m.scan).filter(([, v]) => v.length))) : r.text.slice(-800));
    const inc = new Set(r.m?.included || []);
    check(['docs/workflow/recipes/agents.md', 'docs/workflow/recipes/sample-pose-pack.json', 'tools/test/workflow-recipes.mjs'].every(f => inc.has(f)) && !inc.has('docs/workflow/design.md') && !inc.has('publish/make-public.py'),
      '手順書と見本のポーズパック（手順書の試験が読むもの）を持っていき、設計書と publish/ は持っていかない');
    const glb = ['watari', 'watari-body', 'dora', 'dora-body', 'dora-hair'].map(n => `docs/figure3d/models/${n}.glb`);
    check(glb.every(f => inc.has(f)) && inc.has('docs/figure3d/models/watari-stats.json') && !inc.has('docs/figure3d/design.md') && !inc.has('docs/figure3d/budget.md'),
      '人形の GLB と部品の一覧（NOTICE が指し、tools/build.mjs が埋め込むもの）を持っていき、人形の設計書は持っていかない', J(glb.filter(f => !inc.has(f))));
    const DEV_DOCS = ['docs/versioning.md', 'docs/UI設計書.md', 'docs/design/motion-record.md', 'docs/creation-mode.md', 'docs/canva-import-guide.md',
      'docs/step-by-step-guide.md', 'docs/brand-identity.md', 'tools/test/make-evidence.mjs'];
    const devIn = [...inc].filter(f => DEV_DOCS.includes(f) || f.startsWith('docs/evidence/') || f.startsWith('tools/figure3d/') || f.startsWith('tools/deploy/'));
    check(devIn.length === 0, '開発の記録（変更の記録・設計書・証跡・実装のメモ）と開発用の道具（人形を作る道具・配置の予行と確かめ・証跡を作り直す道具）は持っていかない', J(devIn.slice(0, 10)));
    const deploy = ['tools/deploy/verify.mjs', 'tools/deploy/verify-lp.mjs', 'tools/deploy/siwc-reach.mjs', 'tools/deploy/expect.mjs'];
    check(deploy.every(f => fs.existsSync(path.join(root, f))) && r.m.excluded.filter(f => deploy.includes(f)).length === deploy.length,
      '前提：配置の予行と確かめ（tools/deploy/）は作業コピーにあり、書き出しでは「含めなかった」に入る', J(deploy.filter(f => !r.m.excluded.includes(f))));
    const FIX = ['straight', 'double', 'dotted', 'wavy', 'jagged', 'rounded', 'cloud', 'none', 'fade-on-black-tone', 'dashed-r0'].map(k => `tools/test/fixtures/frame-styles/export-${k}.png`);
    check(FIX.every(f => inc.has(f)) && ['docs/ai-native-principles.md', 'docs/image-limits.md'].every(f => inc.has(f)),
      '試験が読む見本の画像（tools/test/fixtures/）と、設計の考え方・画像の上限の文書は持っていく', J(FIX.filter(f => !inc.has(f))));
    const outA = path.join(TMP, 'out-a');
    const devRefs = [...inc].filter(f => f.endsWith('.md')).flatMap(f => {
      const body = fs.readFileSync(path.join(outA, f), 'utf8');
      return [...DEV_DOCS, 'docs/evidence/', 'tools/figure3d/', 'tools/deploy/'].filter(d => body.includes(d)).map(d => `${f} → ${d}`);
    });
    check(devRefs.length === 0, '持っていく Markdown は、持っていかない開発の記録を指していない（指す所は private の区間に入れる）', J(devRefs));
    const pub = f => fs.readFileSync(path.join(root, 'publish', 'public', f), 'utf8');
    const own = ['AGENTS.md', 'CLAUDE.md'].filter(f => !(r.m.added_from_publish_public.includes(f) && fs.readFileSync(path.join(outA, f), 'utf8') === pub(f)));
    check(own.length === 0 && pub('AGENTS.md') !== fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'),
      'AGENTS.md・CLAUDE.md は publish/public/ の公開用（外から参加する人向け）を持っていき、開発用は持っていかない', J(own));
    // 外からの pull request の受け付け：送り方の文書とひな形を publish/public/ から持っていき、README から張る
    const contrib = ['CONTRIBUTING.md', '.github/pull_request_template.md'].filter(f => !(r.m.added_from_publish_public.includes(f) && fs.readFileSync(path.join(outA, f), 'utf8') === pub(f)));
    const readme = fs.readFileSync(path.join(outA, 'README.md'), 'utf8');
    const links = (readme.match(/\]\(CONTRIBUTING\.md\)/g) || []).length;
    check(contrib.length === 0 && /^## English$/m.test(pub('CONTRIBUTING.md')) && links >= 2,
      'CONTRIBUTING.md（日英）と PR のひな形を publish/public/ から持っていき、README の日英の両方から CONTRIBUTING.md へ張っている', J({ contrib, links }));
    // 外の人の pull request で動く CI に、秘密の情報と書き込みの鍵が渡らない
    const ci = fs.readFileSync(path.join(outA, '.github/workflows/test.yml'), 'utf8');
    const ciBad = [
      [/pull_request_target|workflow_run/.test(ci), '外の PR に秘密を渡す引き金（pull_request_target・workflow_run）がある'],
      [/secrets\./.test(ci), '秘密の情報（secrets.）を使っている'],
      [!/^permissions:\n  contents: read\n/m.test(ci), '一番上の permissions が contents: read だけではない'],
      [!/persist-credentials: false/.test(ci), 'checkout が鍵を作業コピーに残す（persist-credentials: false が無い）'],
      [!/^  push:\n    branches: \[main\]\n  pull_request:\n/m.test(ci), 'push を main に絞り、pull_request で動く形になっていない'],
    ].filter(([bad]) => bad).map(([, why]) => why);
    check(ciBad.length === 0, '公開用の CI は、外の人の pull request に秘密の情報と書き込みの鍵を渡さない（pull_request で動く・鍵は読むだけ・作業コピーに残さない・push は main だけ）', J(ciBad));
    const log = inc.has('CHANGELOG.md') ? fs.readFileSync(path.join(outA, 'CHANGELOG.md'), 'utf8') : '';
    const heads = log.split('\n').filter(l => l.startsWith(`## ${APP_VERSION}`));
    const nums = log.replace(/`[^`\n]*`/g, '').match(/(?<![\w&/#])#\d+/g) || [];
    check(!!log && heads.length === 2 && nums.length === 0,
      `利用者向けの変更の記録（CHANGELOG.md）を持っていき、今の版（${APP_VERSION}）の項が日本語と英語の両方にある。内部の番号（#と数字）を書いていない`, J({ heads, nums }));
  }

  console.log('--- B. 検査に当たる文を足した写しで、どの検査も見つける（試験が空振りしていない） ---');
  {
    const probe = 'tools/zz-public-scan-probe.md';
    const lines = [
      glue('/Us', 'ers/someone/work'),                         // 手元のパス
      glue('tas', 'ks#1'),                                     // 内部のリンク
      glue('P', 'R #1 と P', 'R#2'),                            // このリポジトリの PR の番号（空白あり・なし）。「#1」は Markdown の番号にも当たる
      glue('番号 #', '12 と、コードの中の `#', '34`'),              // Markdown の番号（コードの区間の中は見つけない）
      glue('作業した', ' C', 'C です'), glue('HU', 'MAN が決める'),  // 内部の呼び名
      'ライセンス：CC BY 4.0・CC-BY-4.0・CC BY-SA 4.0・CC-BY-SA-4.0・CC0-1.0',   // ライセンスの名前（見つけない）
      glue('gh', 'p_', 'a'.repeat(36)),                        // 秘密情報の形式
      glue('〒', '123-4567'),                                  // 個人の住所
      glue('someone', '@', 'mail.test.jp'),                    // メールアドレス
      glue('名前は', WORD, 'です'),                             // 本名・住所の語
    ];
    const r = exportScan(snapshot({ [probe]: lines.join('\n') + '\n' }), 'out-b');
    const got = r.m ? Object.fromEntries(Object.entries(r.m.scan).map(([k, v]) => [k, v.filter(h => h.startsWith(probe + ':')).map(h => h.slice(probe.length + 2))])) : {};
    check(r.code === 1, '当たりがあれば終了コード 1', r.code);
    const want = {
      '手元のパス': [glue('/Us', 'ers/')], '内部のリンク': [glue('tas', 'ks#1')], '内部の PR 番号': [glue('P', 'R #1'), glue('P', 'R#2')], [glue('AI の愛称・HU', 'MAN')]: [glue('C', 'C'), glue('HU', 'MAN')],
      '秘密情報の形式': [glue('gh', 'p_', 'a'.repeat(36))], '個人のメール・電話・住所': [glue('〒', '123-4567')],
      'Markdown の番号': [glue('#', '1'), glue('#', '12')],
      'メールアドレス': [glue('someone', '@', 'mail.test.jp')], '手元の語（scan-words.txt）': [`（${WORD.length}文字の語）`],
    };
    check(J(got) === J(want), 'どの検査も見つける。PR の番号は空白の有無によらず見つける。Markdown の番号は見つけ、コードの区間の中は見つけない。2文字の内部の呼び名は見つけ、ライセンスの名前（CC BY・CC-BY-4.0・CC BY-SA・CC0）は見つけない', J(got));
    check(!r.text.includes(WORD) && !JSON.stringify(r.m || {}).includes(WORD), '本名・住所の語そのものは、表示にも一覧にも出さない');
  }

  console.log('--- C. publish/public/ の追加ファイルは、作業コピーではなく指定した版から読む ---');
  {
    const PUB = 'publish/public/', readme = PUB + 'README.md', only = PUB + 'zz-only-in-commit.md', gone = PUB + 'SECURITY.md';
    const body = '# 版にだけある README\n\n作業コピーの README とは違う中身。\n';
    const commit = snapshot({ [readme]: body, [only]: '版にだけあるファイル\n' }, [gone]);
    check(fs.existsSync(path.join(root, gone)) && fs.readFileSync(path.join(root, readme), 'utf8') !== body && !fs.existsSync(path.join(root, only)),
      '前提：作業コピーの publish/public/ は、書き出す版と中身が違う（README の中身・SECURITY.md の有無・版にだけあるファイル）');
    const r = exportScan(commit, 'out-c'), outC = path.join(TMP, 'out-c'), has = f => fs.existsSync(path.join(outC, f));
    check(r.code === 0 && has('README.md') && fs.readFileSync(path.join(outC, 'README.md'), 'utf8') === body, 'README.md は書き出す版の中身（作業コピーの中身ではない）', r.text.slice(-800));
    check(has('zz-only-in-commit.md') && !has('SECURITY.md'), '版にだけあるファイルは入り、作業コピーにだけあるファイルは入らない');
    const want = git(['ls-tree', '-r', '--name-only', commit, '--', PUB]).split('\n').filter(Boolean).map(f => f.slice(PUB.length)).sort();
    check(!!r.m && J(r.m.added_from_publish_public) === J(want) && want.includes('zz-only-in-commit.md') && r.m.source_commit === commit,
      'manifest の added_from_publish_public は書き出す版の publish/public/ の一覧どおりで、source_commit は書き出す版', J({ got: r.m?.added_from_publish_public, want }));
    const r2 = exportScan(snapshot({}, ['publish/public']), 'out-c2');
    check(r2.code === 1 && r2.text.includes('publish/public/ がありません') && !fs.existsSync(path.join(TMP, 'out-c2')) && !r2.m,
      'publish/public/ の無い版は、書き出さずに止まる（公開用の README の無い中身を作らない）', r2.text.slice(-400));
  }

  console.log('--- D. 本名・住所の語のファイルが空・無いときは止まる。予行の印があれば「未実施」として書き出し、0 件と書かない ---');
  {
    const commit = snapshot(), KEY = '手元の語（scan-words.txt）';
    const cases = [
      ['empty', '# 注記の行だけ\n\n', 'scan-words.txt が空（0語。本名・住所の検査は未実施）', '空・0語', 'scan-words.txt が空（0語）なので'],
      ['missing', null, 'scan-words.txt が無い（本名・住所の検査は未実施）', 'ファイルが無い', 'scan-words.txt が無いので'],
    ];
    for (const [kind, body, label, why, stopText] of cases) {
      const h = path.join(TMP, 'home-' + kind), dir = path.join(h, '.config', 'komacut-public');
      fs.mkdirSync(dir, { recursive: true });
      if (body !== null) fs.writeFileSync(path.join(dir, 'scan-words.txt'), body);
      // 印なし：何も書き出さずに止まる
      const stop = exportScan(commit, 'out-d-stop-' + kind, { HOME: h });
      check(stop.code === 1 && stop.text.includes(stopText) && stop.text.includes('書き出さずに止めます') && stop.text.includes('--allow-unscanned')
        && !fs.existsSync(path.join(TMP, 'out-d-stop-' + kind)) && !stop.m,
        `${why}・印なし：本名・住所の検査ができないので、何も書き出さず（出力先も一覧も作らない）に終了コード 1 で止まり、予行の印を案内する`, J({ code: stop.code, text: stop.text.slice(-400) }));
      // 印あり（予行）：書き出し、「未実施」と表示し、0 件と書かない
      const r = exportScan(commit, 'out-d-allow-' + kind, { HOME: h }, ['--allow-unscanned']);
      const got = r.m ? { status: r.m.scan_words_status, count: r.m.scan_words_count, file: r.m.scan_words_file, allow: r.m.allow_unscanned, keyInScan: KEY in r.m.scan } : null;
      check(r.code === 0 && !!got && got.status === kind && got.count === 0 && got.file === (body !== null) && got.allow === true && !got.keyInScan,
        `${why}・印あり：一覧（manifest）の scan_words_status は ${kind}・allow_unscanned は true。scan に本名・住所の検査の欄を作らない（0 件と書かない）。ほかの検査は 0 件で終了コード 0`, J({ code: r.code, got }));
      check(r.text.includes('手元の語: ' + label) && r.text.includes(`検査 ${KEY}: 未実施（${why}）`) && !r.text.includes(`検査 ${KEY}: 0 件`) && r.text.includes('注意: 本名・住所の検査をしていません（--allow-unscanned'),
        `${why}・印あり：表示は「${label}」と「未実施」・最後の注意（予行の書き出し）。「0 件」とは出さない`, r.text.slice(-600));
    }
    // 語があるときは、印があってもなくても検査する（印は何も変えない）
    const r = exportScan(commit, 'out-d-words-allow', {}, ['--allow-unscanned']);
    check(r.code === 0 && r.m && r.m.scan_words_status === 'checked' && r.m.scan_words_count === 1 && KEY in r.m.scan && r.m.allow_unscanned === true,
      '語があるときは、予行の印を付けても本名・住所の検査をする（checked・scan にこの検査の欄がある）', J(r.m && { status: r.m.scan_words_status, keys: Object.keys(r.m.scan) }));
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failures ? `\nFAIL ${failures} 件` : '\nすべて PASS');
process.exit(failures ? 1 : 0);
