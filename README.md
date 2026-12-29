# Komacut

ブラウザで動く、漫画のコマ割り・ネームづくりのアプリです。コマ割り・画像・吹き出し・手描き・3D デッサン人形を1枚の紙面で組み、PNG・PDF などに書き出せます。1話のシナリオからページを組み立て、コマごとの演出意図も書き残せます。画面でできる操作は、CLI や MCP を通して AI エージェントからも行えます。

[English](#english)

- 1つの HTML ファイル（`studio.html`）で動きます。インストールも登録も要りません
- 画面の言語：日本語 / English / 繁體中文 / 简体中文 / 한국어 / Français / Español / Português
- 書き出し：PNG・PDF（全ページ）・ZIP（全ページの PNG）・GIF・WebM・動くコマの HTML・注記つきの PNG／Markdown／PDF など
- 版ごとの変更は [`CHANGELOG.md`](CHANGELOG.md) にあります

## できること

- **コマ割りと紙面**：コマ割り・画像・吹き出し（台詞の話し手つき）・手描き・トーン。コマ枠は10種類（実線・二重線・破線・点線・波線・ギザギザ・角丸・ぼかし・雲形・枠なし）から、コマごとに選べます。
- **3D デッサン人形**：Watari と Dora の2体。「かんたん」「くわしい」でポーズを作り、カメラの角度や体型を変えられます。名前・出典・ライセンスを付けたポーズの一覧（ポーズパック）を読み込んで、ポーズの棚から選べます。
- **シナリオ**：1話のストーリーを見出し付きの文章で書き、ページ割り表にまとめます。AI 機能を使える開き方なら、ストーリーから表の案を作り、表からページを組み立てられます。
- **演出意図**：コマごとに、種別・ショットの大きさ・アングル・登場人物・注記を書き残し、注記つきの PNG・Markdown・PDF に書き出せます。ふだんの書き出しには入りません。
- **彩色の往復**：線画とコマの形を「彩色用の一式」として書き出し、ほかのツールや画像AIで塗った絵を、同じコマの同じ位置に戻せます。
- **AI エージェントから**：画面でできる操作を、CLI・MCP から行えます。1話を組み立てる流れと、背景・ポーズ・彩色の手順書は [`docs/workflow/recipes/`](docs/workflow/recipes/) にあります。

## 使い方

開き方は3つあります。ふだん使うなら、公開サイト版かダウンロード版を選んでください。

| 開き方 | 向いている使い方 | AI 機能 |
| :--- | :--- | :--- |
| 公開サイト版（[komacut.ink/app/](https://komacut.ink/app/)） | まず試す・登録なしで使う | 使えません（AI の画面を出さず、API キーを扱いません） |
| ダウンロード版（`studio.html` を保存して開く） | 自分の端末で使う・AI 機能を使う | 使えます（ブラウザから AI の提供元へ直接） |
| `koma serve`（開発者向けの道具） | CLI・MCP から操作する・AI エージェントと同じ作品を編集する | 使えます（手元のサーバーが中継） |

### 公開サイト版

[https://komacut.ink/app/](https://komacut.ink/app/) を開くだけで使えます。作品はブラウザの中に自動で保存され（次に開くと続きから始まります）、運営者のサーバーへは送りません。ブラウザのデータを消すと作品も消えるので、続きを作る作品は「作業ファイルを保存（画像込み）」でファイルにしておいてください。

### ダウンロード版

このリポジトリの [`studio.html`](studio.html) を保存して、ブラウザで開きます。[komacut.ink](https://komacut.ink/) の「ファイルを保存」でも保存できます。公開サイト版と同じアプリです。

パソコンでファイルとして直接開いたとき（`file://`）は、作品をブラウザに自動保存しません。同じブラウザで開いたほかの HTML ファイルから、ブラウザの保存場所を読まれたり書き換えられたりするためです。「作業ファイルを保存」でファイルに保存してください。Chrome・Edge では、最初に選んだファイルへ以後の変更を自動で上書きします。そのほかのブラウザ（Safari・Firefox など）ではダウンロードで保存します。未保存の変更は画面に出し、保存しないまま閉じようとすると確認します。

AI 機能（構成・台詞の生成、シナリオの表の案とページの組み立て、絵の生成）は BYOK です。自分で用意した AI の提供元の API キーを「AI設定」に入れて使います。

- API キーと生成の依頼は、ブラウザから自分で選んだ AI 提供元へ直接送ります。
- パソコンでファイルとして直接開いたとき（`file://`）は、API キーと接続先を保存せず、その画面を開いている間（閉じるか読み込み直すまで）だけ使います。キーを保存して使いたいときは `koma serve` を使ってください。
- `file://` では、AI 設定のうち提供元・モデルなどは保存するので、同じブラウザで開いたほかの HTML ファイルから読まれたり書き換えられたりすることがあります。
- 共用のパソコンでは使わないでください。
- 使い終わったら「キーを消去」で消せます。

### `koma serve`（開発者向けの道具）

`tools/` には、コマンドライン（CLI）・MCP サーバー・同期サーバーがあります。AI エージェントにアプリを操作させたり、画面と AI で同じ作品を同時に編集したりするための、開発者向けの道具です。Node.js 20 以上が要ります。

```bash
cd tools
npm ci
node src/cli.mjs serve      # 手元で同期サーバーを起動する（127.0.0.1 の 4711 番）
```

表示される JSON の `howto.human` の URL をブラウザで開きます。`koma serve` は 127.0.0.1 でだけ待ち受け、AI の提供元への通信を中継します（中継先は決まった提供元の `https` だけ）。構成AIに限り、API キーの代わりに ChatGPT のプラン（Plus・Pro）の利用枠も使えます。CLI と MCP の使い方は [`tools/README.md`](tools/README.md) にあります（日本語）。

## 通信について

- 起動後、AI 機能を使わず、端末の書体（ゴシック・明朝・アンチゴチ）だけを使っている間は、外部に接続しません。
- Google Fonts の書体（丸ゴシック・ポップなど10種）を使うと、その書体を表示するときや書き出すときに、利用者の端末が Google Fonts から読み込みます。
- AI 機能は、自分で設定して使ったときだけ動きます。API キーと生成の依頼（文や画像）は、選んだ提供元にだけ送ります。
- 提供元が、作った画像を URL で返したときは、その URL（画像の配信先。提供元とは別の場所のこともあります）から画像を取り込みます。このとき API キーは送りません。取りに行くのは `https` の宛先だけで、手元や内部のアドレスには取りに行きません。

詳しくは[プライバシーポリシー](https://komacut.ink/privacy.html)をご覧ください。

## 作品の権利

Komacut で作った作品（書き出した画像・動画・作品ファイル）の権利は、作った利用者に帰属します。下の Apache License 2.0 の条件は、作品にはかかりません。作品の内容と使い方の責任は利用者にあります。ほかの人の権利を侵害しないよう、ご自身で確かめてください。

[利用条件](https://komacut.ink/terms.html)もご覧ください。

## 開発

- `studio.html` は生成物です。`src/core.mjs` と `src/studio.template.html` を直し、`node tools/build.mjs` で作り直します。
- 試験の回し方は [`tools/README.md`](tools/README.md) の「動作確認」にあります（Playwright の Chromium と `LANG=ja_JP.UTF-8` を使います）。
- AI エージェントで開発するときの約束は [`AGENTS.md`](AGENTS.md) にあります。
- 直しの提案（pull request）の送り方と取り込み方は [`CONTRIBUTING.md`](CONTRIBUTING.md) にあります。
- 不具合の報告と要望は Issue で受け付けます。脆弱性は Issue に書かず、[`SECURITY.md`](SECURITY.md) の方法で知らせてください。

## ライセンス

[Apache License 2.0](LICENSE) です。

- 名称「Komacut」とロゴの使用は許諾しません（Apache License 2.0 第6条）。
- Google Fonts の書体はこのリポジトリに含めていません。使うときに Google Fonts から読み込み、それぞれの書体のライセンスに従います。

---

## English

Komacut is a browser-based app for laying out manga panels and storyboards. You can arrange panels, images, speech bubbles, hand-drawn art, and 3D mannequins on a page, then export to PNG, PDF, and more. You can also build pages from an episode's scenario and record the staging of each panel. AI agents can perform the same operations through the CLI or MCP.

- **Interface languages:** Japanese, English, Traditional Chinese, Simplified Chinese, Korean, French, Spanish, and Portuguese.
- **Exports:** PNG, a PDF of all pages, a ZIP of all pages as PNGs, GIF, WebM, HTML for animated panels, and annotated PNG, Markdown, and PDF files.

### Features

- **Panels and pages:** Panels, images, speech bubbles (with speakers), hand-drawn art, and tones. Choose from ten frame styles for each panel (solid, double, dashed, dotted, wavy, jagged, rounded, soft fade, cloud, and none).
- **3D mannequins:** Watari and Dora. Pose them in "Easy" or "Detailed" mode and change the camera angle and build. Load pose packs (named poses with source and license) and pick them from the pose shelf.
- **Scenario:** Write an episode's story as a document with headings and organize it into a page breakdown. Where AI features are available, draft the breakdown from the story and build pages from it.
- **Staging:** Record each panel's type, shot size, angle, characters, and notes, and export them as annotated PNG, Markdown, or PDF. Regular exports do not include staging.
- **Coloring round trip:** Export the line art and panel shapes as a "coloring kit", color them in another tool or an image AI, and bring the colored art back to the same position in the same panel.
- **From AI agents:** Perform the same operations from the CLI or MCP. Guides for building an episode and for backgrounds, poses, and coloring are in [`docs/workflow/recipes/`](docs/workflow/recipes/) (Japanese).

### How to use

| Option | Best for | AI features |
| :--- | :--- | :--- |
| Hosted app ([komacut.ink/app/](https://komacut.ink/app/)) | Trying it out without signing up | Not available (no AI screens, no API keys) |
| Downloaded app (save `studio.html` and open it) | Using it on your own device, using AI features | Available (your browser connects to the AI provider directly) |
| `koma serve` (developer tool) | Driving it from the CLI or MCP, editing together with AI agents | Available (relayed by a local server) |

- **Hosted app:** Works in your browser. Your work is autosaved in the browser and is not sent to our servers. Save a work file to keep your work safe.
- **Downloaded app:** The same app as a single file. Save [`studio.html`](studio.html) from this repository, or use "Save the file" on [komacut.ink](https://komacut.ink/). AI features are bring-your-own-key: enter your own provider API key in the AI settings. When the file is opened directly via `file://`, API keys and endpoints are never saved and are used only while the page is open (until you close or reload it). To keep your keys saved, use `koma serve`. Opened via `file://`, the app does not autosave your work in the browser, because other HTML files opened in the same browser can read or change browser storage. Save your work with "Save editable work file": in Chrome and Edge, later changes are then saved automatically to the file you chose; in other browsers (such as Safari and Firefox), the file is downloaded. Unsaved changes are shown on screen, and closing the page with unsaved changes asks for confirmation. Other HTML files may still read or change your AI settings (such as the provider and model). Do not use it on shared computers, and use "Clear key" when you are done.
- **`koma serve`:** A developer tool in `tools/` (CLI, MCP server, sync server). Requires Node.js 20 or later. Run `cd tools && npm ci && node src/cli.mjs serve`, then open the `howto.human` URL it prints. It listens on 127.0.0.1 only and relays AI requests to a fixed set of HTTPS providers. For Story AI only, you can also use your ChatGPT Plus or Pro plan without an API key. See [`tools/README.md`](tools/README.md) (Japanese).

### Network connections

The app does not connect to external servers when you edit using only fonts on your device and leave AI features unused. Using one of the ten Google Fonts typefaces makes your device load it from Google Fonts when it is displayed or exported. AI features run only when you set them up and use them. Your API key and generation requests (text and images) are sent only to the provider you choose. When a provider returns a generated image as a URL, the app downloads the image from that URL (the image host, which may differ from the provider) without sending your API key. It downloads only from `https` URLs, never from local or internal addresses. See the [Privacy Policy](https://komacut.ink/privacy.html).

### Your work

You own the rights to the works you create with Komacut (exported images, videos, and work files). The Apache License 2.0 terms below do not apply to your works. You are responsible for their content and use. See the [Terms of Use](https://komacut.ink/terms.html).

### Development

See [`CHANGELOG.md`](CHANGELOG.md) for the changes in each version. `studio.html` is generated: edit `src/core.mjs` and `src/studio.template.html`, then run `node tools/build.mjs`. Test instructions are in [`tools/README.md`](tools/README.md). To propose changes with a pull request, see [`CONTRIBUTING.md`](CONTRIBUTING.md). Please report bugs and requests through Issues, and report security vulnerabilities as described in [`SECURITY.md`](SECURITY.md), not in public issues.

### License

[Apache License 2.0](LICENSE). The license does not grant permission to use the Komacut name or logo (Section 6). Google Fonts typefaces are not included in this repository; they are loaded from Google Fonts under their own licenses.
