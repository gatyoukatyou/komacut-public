# AI に任せるときの全体の流れ（手順書）

AI（Claude などのエージェント）が MCP・CLI で Komacut を動かして、1話を組み立てるときの流れと命令の順番の例です。
**シナリオ → コマ割り → 台詞と演出意図 → 背景 → ポーズ → 彩色 → 書き出し** の順に進めます。

- MCP・CLI のつなぎ方は `tools/README.md` にあります。命令と引数の全部は `describe`（MCP なら各ツールの説明）で読めます。
- ここに載せた命令の順番は、本物の MCP のクライアントで頭から流して確かめたものです（2026-12-03）。
- 工程ごとの詳しい手順は、ほかの手順書にあります：彩色＝`coloring.md`、ポーズ＝`poses.md`、背景＝`backgrounds.md`、コマごとの見せ方（演出）＝`direction.md`。

## 1. シナリオとページ割り（AI を使わない命令）

```text
applyPlan {action:"scenario",
           story:"# 第1話 はじめまして\n## 朝\n駅で転校生と出会う。\n## 放課後\n帰り道でもう一度会う。",
           pages:[{summary:"朝、駅で転校生と出会う", panels:4},
                  {summary:"放課後、帰り道でもう一度会う", panels:3}]}
applyPlan {action:"layout"}            … 表の行ごとにページを作る（空のページは行に結び、足りないページは足す）
state {detail:true}                    … 開いているページのコマの id（p1…）・テンプレート（template）・シナリオの行の状態
```

- `story` は見出し（行頭の `#`・`##`・`###`）つきの1本の文書です。`pages` はページ割りの表で、1行が1ページ・`panels` はコマ数（1〜9）です。
- 中身のあるページは `layout` で変わりません。
- 構成AIを設定してあれば、`applyPlan` の `outline`（表の案）・`plan`（行のページの案）・`build`（まとめて組み立て）も使えます。この手順書では扱いません（`describe` を見てください）。

## 2. 台詞と演出意図（1ページずつ）

```text
applyPlan {action:"apply", template:"v4", panels:[
  {prompt:"朝の駅のホーム", lines:[{kind:"narration", text:"春。今日から二年生。"}], intent:{kind:"establish", size:"wide"}},
  {prompt:"", lines:[{kind:"bubble", text:"おはよう！", speaker:"ミナ"}], intent:{kind:"talk", size:"waist-up", who:["ミナ"]}},
  {prompt:"", lines:[{kind:"bubble", text:"……だれ？", speaker:"ソラ"}], intent:{kind:"feel", size:"face", who:["ソラ"]}},
  {prompt:"", lines:[{kind:"bubble", text:"転校生のミナです", speaker:"ミナ"}], intent:{kind:"punch"}}]}
```

- `template` は `state` が返す今のページのテンプレートにし、`panels` の数をコマ数にそろえます。
- `lines` は吹き出し（`bubble`）・ナレーション（`narration`）など。`speaker` は話し手の名前で、吹き出しには描きません。
- `intent` は演出意図（種別・ショットの大きさ・アングル・登場人物・注記）。値の一覧は `describe` の `setPanel` の `intent` にあります。
- 演出意図を書いても、人形の見え方は変わりません。寄り・アングルの選び方と、人形の大きさ・カメラへの移し方は `direction.md` にあります。
- ほかのページは `pages {action:"goto", index:2}` で開いてから、同じように流し込みます。

## 3. 背景

```text
setPanel {panelId:"p1", imagePath:"bg.png"}     … 背景のファイルをコマ1に入れる
assets {action:"add", panelId:"p1"}             … ストックに入れる → id（例 "a14"）
setPanel {panelId:"p2", assetId:"a14"}          … 同じ背景をコマ2にも置く
```

- **背景は人形より先に入れます。** 画像はそのコマの絵の層のいちばん上に入るので、人形のあとに入れると人形にかぶさります（そのときは `layerAction:"move"`・`to:0` で奥へ。`backgrounds.md` §4）。

## 4. ポーズ

```text
figure {action:"packs", op:"add", packPath:"docs/workflow/recipes/sample-pose-pack.json"}   … ポーズパックを読む（任意）
figure {action:"add", panelId:"p2", packPose:{packId:"pk1", poseId:"wave"}}                 … パックのポーズで置く
figure {action:"add", panelId:"p1", preset:"stand", scale:60}                                 … 棚のポーズで置く
figure {action:"set", layerId:"l16", pose:{camera:{preset:"threeQuarter"}}}                   … 斜めから見る
```

- 人形は吹き出しの下に入ります。位置は `x`・`y`（腰の位置。コマの中心からのずれ・px）、大きさは `scale`（%）。
- 骨ごとの回転（`pose.bones`）・位置で付ける（`ik`）など、ほかの付け方は `describe` の `figure` にあります。
- 表示の義務があるパックのポーズを当てると、返り値の `credit` にクレジットの文の案が入ります。書くときは `setPage {credit:"…"}`。

## 5. 彩色（ほかのツール・画像AIに任せる）

```text
export {what:"colorkit", panelId:"p2", aspect:"1:1", outPath:"kit.zip"}      … 返り値の guide を覚えておく
（kit.zip の line.png を、彩色のツール・画像AIで塗る → painted.png）
setPanel {colorKit:{guide:<上の guide>, imagePath:"painted.png", blend:"multiply"}}
```

詳しくは `coloring.md`。

## 6. 確かめる・書き出す

```text
export {what:"png", outPath:"page1.png"}        … 今のページを PNG で見て確かめる
export {what:"pdf", outPath:"all.pdf"}          … 全ページの PDF
export {what:"notesmd", outPath:"notes.md"}     … 演出意図とト書き・台詞の打ち合わせ用メモ（Markdown）
setPage {credit:"@作者　ポーズ：…"}              … 紙面の左下のクレジット
```

- 書き出しは、同じ名前のファイルがあると断ります（`overwrite:true` で上書き）。
- やり直すときは `undo`（`undo {redo:true}` で進める）。
- 作品の保存は `project {action:"save", outPath:"work.json"}`、開くのは `project {action:"load", imagePath:"work.json"}`。

## 7. 進め方のこつ

- 1つ命令を出したら、返り値の `ok` と `warnings` を見ます。断られたときは `error.code`・`error.message`・`error.hint` に直し方があります。
- 大きなデータ（画像・作品・ポーズパック）は、data URL や中身を会話に載せず、ファイルのパス（`imagePath`・`packPath`・`outPath`）で渡します。
- 迷ったら `state {detail:true}` で今の作品の中身（ページ・コマ・層・演出意図・シナリオの行の状態）を見ます。
