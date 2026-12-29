# Komacut への参加 / Contributing

[English](#english)

Komacut に関心を持っていただき、ありがとうございます。不具合の報告・要望と、直しの提案（pull request）を受け付けています。

**Komacut は個人で開発しています。** 返事や取り込みに時間がかかることがあります。方針に合わない提案は、取り込めないこともあります。

## 先に Issue で相談してほしいもの

- 新しい機能・画面の大きな変更・作品ファイルの形の変更は、pull request を作る前に Issue で相談してください。
- 誤字や、明らかな不具合の直しは、そのまま pull request を送ってかまいません。

## pull request の送り方

1. このリポジトリを fork し、`main` から枝を作ります。
2. 1つの pull request には、1つの目的だけを入れてください。
3. [`AGENTS.md`](AGENTS.md) の決まりに沿って直します。とくに次の点に気をつけてください。
   - `studio.html` は直接直しません。`src/` を直し、`node tools/build.mjs` で作り直して、両方を含めます。
   - 外部のライブラリを増やさないでください。
   - 画面に機能を足すときは、操作層（`KomaAPI`）にも同じ口を用意します。
4. 試験を回します。回し方は [`AGENTS.md`](AGENTS.md) の「試験の回し方」にあります。機械の速さや OS・書体の違いで揺れる厳しい確かめ（描画時間の目安や、特定の環境で書き出した見本との画素比較）は、既定では `NOTE` や `SKIP` として記録されるだけで失敗しません（`KOMACUT_STRICT=1` を付けたときだけ合否になります）。
5. pull request のひな形の欄（何を直したか・試験の結果）を埋めて送ります。

pull request を送ると CI が動きます。初めての方の pull request は、管理者が中身を見てから CI を動かすので、動き出すまで待つことがあります。

## 取り込み方

このリポジトリは、別の場所で開発している本体から、公開する版ごとに書き写して作っています。そのため、**pull request をこのリポジトリで直接マージすることはしません。**

1. 内容を確かめ、取り込むと決めたら、変更を本体に移します。手直しして取り込むことがあります。
2. 次に公開する版で、このリポジトリに反映します。
3. 反映したら、そのコミットを示して、pull request を「取り込み済み」として閉じます。GitHub の表示は「Closed」になりますが、取り込まれています。

提案者の名前は、反映するコミットの `Co-authored-by` に、GitHub のユーザー名と noreply アドレス（`ID+username@users.noreply.github.com` の形）で残します。個人のメールアドレスは載せません。

## ライセンス

送っていただいた変更は、このリポジトリと同じ [Apache License 2.0](LICENSE) の条件で取り込みます（第5条）。自分で書いたもの、または Apache License 2.0 で出してよいものだけを送ってください。

## AI エージェントで作った変更

AI エージェントを使って作った pull request も受け付けます。AI エージェントには [`AGENTS.md`](AGENTS.md) を読ませてください。送る前に、中身を自分で読んで確かめ、試験を回してください。

## 送らないでほしいもの

本物の API キー・パスワード・ほかの人の個人情報・公開していない作品のデータは、Issue・pull request・コミットに書かないでください。pull request とコミットの文も公開されます。

## 脆弱性

脆弱性は Issue や pull request に書かず、[`SECURITY.md`](SECURITY.md) の方法で知らせてください。

---

## English

Thank you for your interest in Komacut. We welcome bug reports, feature requests, and pull requests.

**Komacut is developed by an individual.** Responses and reviews may take time, and proposals that do not fit the project's direction may not be accepted.

### Discuss first in an issue

- Please open an issue before starting work on a new feature, a large UI change, or a change to the work file format.
- Typo fixes and obvious bug fixes can be sent as pull requests directly.

### Sending a pull request

1. Fork this repository and create a branch from `main`.
2. Keep each pull request to a single purpose.
3. Follow the rules in [`AGENTS.md`](AGENTS.md). In particular:
   - Do not edit `studio.html` directly. Edit `src/`, run `node tools/build.mjs`, and include both.
   - Do not add external libraries.
   - When you add a feature to the UI, add the same entry point to the operation layer (`KomaAPI`).
4. Run the tests as described in "試験の回し方" in [`AGENTS.md`](AGENTS.md) (see its English summary). Strict checks that depend on machine speed or OS/font rendering (timing thresholds and pixel-exact fixture comparisons) are recorded as `NOTE` or `SKIP` by default so they do not fail across different environments (they are enforced as pass/fail only when `KOMACUT_STRICT=1` is set).
5. Fill in the pull request template (what you changed and the test results).

CI runs on pull requests. For first-time contributors, a maintainer reviews the pull request before CI runs, so it may take a while to start.

### How changes are merged

This repository is copied from the main development repository for each published version. For this reason, **pull requests are not merged directly in this repository.**

1. If we decide to accept your change, we apply it to the development repository, sometimes with adjustments.
2. The change appears in this repository with the next published version.
3. We then close your pull request as accepted, with a link to the commit. GitHub shows it as "Closed", but your change has been included.

You are credited in that commit with a `Co-authored-by` trailer using your GitHub username and noreply address (in the form `ID+username@users.noreply.github.com`). We do not publish personal email addresses.

### License

Contributions are accepted under the same [Apache License 2.0](LICENSE) as this repository (Section 5). Please submit only work that you wrote yourself or that may be released under the Apache License 2.0.

### Changes made with AI agents

Pull requests made with AI agents are welcome. Have your agent read [`AGENTS.md`](AGENTS.md). Before submitting, read the changes yourself and run the tests.

### What not to send

Do not include real API keys, passwords, other people's personal information, or unpublished work data in issues, pull requests, or commits. Pull requests and commit messages are public.

### Security vulnerabilities

Do not report security vulnerabilities in issues or pull requests. Follow [`SECURITY.md`](SECURITY.md) instead.
