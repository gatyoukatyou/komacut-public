# 変更の記録 / Changelog

Komacut の利用者に届けた版の記録です。新しい版が上にあります。

[English](#english)

## 1.10.0（公開日：2027年1月2日）

### 直したこと

- **人形を置いたコマで絵を作ると、人形のポーズと構図が画像AIに伝わるようになりました**。これまでは文章だけを送っていたため、人形と関係のない絵ができて、人形を隠していました。できた絵は、人形と位置が合うように入ります。「このコマの絵を作る」と「まとめて生成」の両方で効きます。
  - 使えるのは、画像AIに Google（Gemini画像）を選んだときだけです。参照できる画像（3枚まで）の1枚に数えます。送れないときは、画像AIを呼ぶ前に止めて理由を出します。
  - コマごとに「人形を下絵にする」をオフにすると、これまでどおり文章だけで作れます。
  - 人物を分けて作るコマと「今の絵を元に描き直す」では、下絵は使われません。

## 1.9.0（公開日：2027年1月2日）

### 新しくできること

- **椅子**：座っている人形に、椅子を描けます。座る高さに合わせて脚の長さが変わり、体やスカートとの前後も正しく描かれます。これまでの点線の「椅子の目安」も残っていて、どちらかを選べます。AI（MCP・CLI）からも使えます。

椅子を使うには、アプリの `studio.html` と同じフォルダに `figures` フォルダが要ります。無いときは、点線の目安で表示します。
椅子を使った作品は、1.8.0 までの Komacut では開けません。点線の目安の作品は、これまでどおりです。

## 1.8.0（公開日：2027年1月2日）

### 新しくできること

- **服を着た人形**：メイド服・セーラー服・ナース服・パーカー・スーツ・ジャージの6体から選べます。襟やポケット、ひだの線も描かれます。スカートは布で、座ると腿に乗り、風でなびきます。AI（MCP・CLI）からも使えます。

服を着た人形を使うには、アプリの `studio.html` と同じフォルダに `figures` フォルダが要ります。
服を着た人形を使った作品は、1.7.0 までの Komacut では開けません。

## 1.7.0（公開日：2027年1月1日）

### 新しくできること

- **風でなびく服と小物**：人形の「なびき」に、ミニスカート・スカート・ロングスカート・コートのすそ・マフラー・はちまき・帯を足しました。座ると布が腿に乗り、走ると後ろへ流れます。
- **布の調整**：長さ、広がり（マフラー・はちまき・帯では幅）、布の種類（絹・綿・毛・革）を、付けた物ごとに変えられます。AI（MCP・CLI）からも使えます。

新しい服や小物を使った作品は、1.6.0 までの Komacut では開けません。

## 1.6.0（公開日：2027年1月1日）

### 新しくできること

- **風でなびくポニーテールとマント**：人形を選んで「なびき」から付けます。風の強さ・向き・吹き上げを変えると、ポーズに合わせて垂れ方と流れ方が決まります。「波の形を変える」で、同じ風のまま形だけを選び直せます。コマ撮りでは波も動きます。AI（MCP・CLI）からも使えます。

なびきを使った作品は、1.5.0 までの Komacut では開けません。

## 1.5.0（1.6.0 と同時に公開：2027年1月1日）

### 新しくできること

- **からんだ2人を、正しい前後で描く**：抱き合う・つかむ・首を絞めるなど、2人の体が重なる場面で、腕は手前・胴は奥のように、部分ごとの前後を自動で決めて描きます。コマに人形を2体置き、「もう1体と組にする」を押します。組にした2体は一緒に動き、「この1体だけ動かす」「この1体を手前へ」「この1体を奥へ」で間合いを直せます。
- **二人組のポーズを、さがして置く**：[Booca All Sports](https://booca.org/)（CC BY 4.0）の動きから選んだ233ポーズを、名前や分類でさがせます。うち102は、投げる・組み合う・打つ・踊るなど2人が組んだポーズで、見本を押すと2体が組んだ形で置かれます。AI（MCP・CLI）からも使えます。

### 直したこと

- 陰影・トゥーン・青鉛筆の人形で、大きく伸ばした手足や剣の先が切れることがあったのを直しました。

ポーズをさがすには、アプリの `studio.html` と同じフォルダに `karada-poses.js` と `booca-poses.js` が要ります。
組にした2体が入った作品は、1.4.0 までの Komacut では開けません。

## 1.4.0（公開日：2026年12月30日）

### 新しくできること

- **Karada Pose のポーズを、Komacut の中でさがす**：無料の3Dポーズ人形 [Karada Pose](https://hanageruge.github.io/karada-pose/)（はなげるげさん作・CC0）の1,824ポーズを、「スマッシュ」「座る」などの言葉や分類でさがし、見本を押すだけで人形に当てられます。AI（MCP・CLI）からも名前でさがせます。
- **ポーズのファイルをコマに落とす**：Karada Pose で保存したファイルをコマへドラッグすると、そのポーズの人形が置かれます。人形の上に落とすと、その人形に当たります。
- **Karada Pose 用に保存**：Komacut の人形のポーズを、Karada Pose で開けるファイルにできます。Karada Pose で直して、また戻せます。

ポーズをさがすには、アプリの `studio.html` と同じフォルダに `karada-poses.js` が要ります。

## 1.3.0（公開日：2026年12月30日）

### 新しくできること

- **ポーズファイルを当てる**：無料の3Dポーズ人形 [Karada Pose](https://hanageruge.github.io/karada-pose/)（はなげるげさん作）で保存したポーズ（JSON）を、Komacut の人形に当てられます。指の曲がりなど、人形に無い動きは移りません。

### 変わったこと

- **2本指で紙面を拡大・縮小**：iPad やスマホで、2本の指を広げる・すぼめると紙面が拡大・縮小し、そのまま動かすと移動します。コマや画像の上でも同じです。「画面に合わせる」で元の見え方に戻ります。
- 画像の上の2本指で画像の大きさが変わる動きはなくなりました。画像の大きさは「画像」の欄の「拡大」で変えられます。

## 1.2.0（公開日：2026年12月30日）

Komacut 1.2.0 を公開しました。これまでの β 版（0.1.0-beta.27）の次の版で、ここから正式版になります（画面の「β」の札は出なくなります）。

### 新しくできること

- **3D デッサン人形**：Watari と Dora の2体の 3D の人形をコマに置けます。手足や頭をつまんで動かす「かんたん」と、関節ごとに決める「くわしい」でポーズを作り、カメラの角度や体型も変えられます。
- **シナリオ**：1話のストーリーを見出し付きの文章で書き、ページごとの要約とコマ数の表（ページ割り表）にまとめられます。AI を設定してあれば、ストーリーから表の案を作り、表からページを組み立てられます。
- **演出意図**：コマごとに、種別・ショットの大きさ・アングル・登場人物・注記を書き残せます。
- **注記つきの書き出し**：演出意図を添えたページの画像（PNG）、全ページの注記（Markdown）、注記つきの PDF を書き出せます。ふだんの書き出し（PNG・PDF など）には、演出意図は入りません。
- **台詞の話し手**：吹き出しごとに、誰の台詞かを設定できます。
- **彩色の往復**：線画とコマの形を「彩色用の一式」として書き出し、ほかのツールや画像AIで塗った絵を、同じコマの同じ位置に戻せます。
- **ポーズパック**：名前・出典・ライセンスを付けたポーズの一覧を1つのファイルで読み込み、ポーズの棚から選べます。
- **コマ枠の種類**：実線・二重線・破線・点線・波線・ギザギザ・角丸・ぼかし・雲形・枠なしの10種類から、コマごとに選べます。ページごとに、コマの外（ページの地）を黒にもできます。
- **白黒の描き文字**：描き文字に、白抜き（白い字に黒い縁）と筆書きの2種類を足しました。どちらも黒と白だけで描き、字を少し前に傾けます。
- **書体「アンチゴチ」**：仮名は明朝、漢字・英数字・記号はゴシックで描く、漫画の台詞によく使う組み方です。お使いの端末の明朝とゴシックで描くので、外部へは接続しません（明朝が無い端末では、仮名もゴシックになります）。
- **極細の網点**：トーンの網点に「ドット極細」を足しました。「ドット細」より粒が小さく、間隔も狭い網点です。
- **人形の表示「トゥーン」「青鉛筆」**：3D の人形の表示に2つ足しました。トゥーンは、はっきりした2段の陰影に黒い線を重ねます。青鉛筆は、淡い青の陰影に青い線を重ね、下描きのように描きます。WebGL が使えない環境では線画で描きます（青鉛筆は青い線画）。
- **人形の床のグリッドと地平線**：人形の欄の「床と地平線」で、人形のカメラに合わせた床のグリッドと地平線を、薄い青で描けます。床は人形の後ろに描き、そのコマのほかの人形にも重なりません。「書き出さない」を選ぶと、画面だけに出して書き出しには出しません。カメラが床より下（下から見上げる）ときは、グリッドは出ません。
- **段間と多段のテンプレート**：ページ設定の「段間を広くする」で、段と段のあいだ（横向きのミゾ）を、コマのあいだより広くできます（初めはコマ間の2倍で、「段間」で変えられます）。外枠の余白は変わりません。多段のテンプレート「3段 斜め断ち切り」「3段 大小5コマ」「4段 大小6コマ」を足しました。これらを選ぶと、段間を決めていない作品では段間がコマ間の2倍になります。今のテンプレートと今の作品の見た目は変わりません。
- **見出しの揃え**：ページの情報の「横の揃え」で、見出しを左・中央・右に寄せられます。作者名は、見出しが左なら左、中央・右なら右に出ます。今の作品の見た目は変わりません（中央のまま）。
- **ChatGPT のプランで構成AI**：`koma serve`（CLI・MCP と一緒に公開リポジトリで配る道具）で開いたときは、構成AIを ChatGPT のプラン（Plus・Pro）の利用枠で動かせます。API キーは要りません。**`koma serve` は、リポジトリの公開後に使えます。**

AI を使う機能（シナリオの表の案と組み立て、構成AI、画像AI）は、ダウンロード版で使えます。ダウンロード版は、komacut.ink の「ファイルを保存」で保存した HTML ファイルを、ブラウザで開いたものです（AI の提供元の API キーは自分で用意します）。公開サイト版（komacut.ink/app/）には AI 機能はありません。リポジトリの公開後は、`koma serve` でも使えます。

### 使いやすさと速さ

- GIF の書き出しが速くなりました（写真調の動くコマ1ページで約7倍）。
- 線をたくさん描き込んでも、手描きが重くならないようにしました。画像のドラッグも軽くなりました。
- 英語などの画面で日本語のまま残っていた文字を訳しました（7言語）。
- 縦長のタブレット（幅 761〜1100px）でネーム列を開くと、紙面とネーム列を上下に分けて出します。
- コマや画像を選んだときに、メニューバーが2段に折り返して紙面が動くことがあったのを直しました。
- 吹き出しのしっぽを、本体の枠と1本の線でつながる形で描くようにしました。これまでは、四角い吹き出しでは枠がしっぽの付け根を横切っていました。線種が手描き・もくもく・Gペンのときは、丸い吹き出しでも、しっぽが本体と別の形に見えていました。β 版で作った作品も、開くとこの形で描きます。
- 心の声の吹き出しを、外まわりだけの1本の線の雲の形で描き、中を紙の色で塗るようにしました。これまでは、小さな円の重なりの線と短い線が中に残り、中から背景が透けていました。β 版で作った作品も、開くとこの形で描きます。
- 縦書きの約物を、縦書きの決まりどおりに置くようにしました。括弧・「ー」・「…」・「〜」・ダッシュは縦の向きに回し、「、」「。」は字の右上に、小書きの仮名（「っ」「ゃ」など）は少し右上に置きます。縦に並ぶ描き文字も同じです。これまでは、横書きと同じ向きと位置のままでした。β 版で作った作品も、開くとこの形で描きます。
- トゲの吹き出し（爆発）のトゲに長さの強弱を付け、向きも少し揺らしました。文字の周りには余白を取ります。トゲの形は吹き出しごとに決まり、保存して開き直しても変わりません。β 版で作った作品も、開くとこの形で描きます（吹き出しの大きさは変わりません）。
- 集中線を、同じコマの人形・吹き出し・描き文字より下に描くようにしました。層の一覧の集中線の行には、そのことを添えます。人形と集中線の間に画像を置いたときは、人形は画像の下のままです。これまでは、集中線を絵の上に重ねると、吹き出しや描き文字の上にも線が引かれました。画像の無いコマでは、吹き出しや描き文字が白で隠れていました。β 版で作った作品も、開くとこの形で描きます（作品の中の層の並びは変わりません）。
- 断ち切りのコマや斜めの大ゴマが、紙面の見出し・作者名・クレジットに重なるときは、その文字を紙の色で縁取って、コマの上に描くようにしました。これまでは、コマの下に隠れて見えませんでした。β 版で作った作品も、開くとこの形で描きます（コマに重ならない文字は、今のままです）。
- 人形の持ち物のうち、剣・花・本・カバン・盾を 3D の形で描くようにしました（銃はこれまでの 2D の絵のままです）。人形の表示（線画・陰影・トゥーン・青鉛筆・シルエット）やカメラの角度に合わせて描かれ、体の陰に入ると隠れます。花はバラの花びらに差し色が付き、カバンは真下に垂れます。保存した作品の中身は変わらず、これまでの作品も開くと 3D の持ち物で描きます。
- 紙面の見出しと作者名の間が詰まりすぎる・重なることがあったのを直しました。大きな字で間隔を狭くした場合は、紙面の帯に収まるよう字を少し小さく描きます。β 版で作った作品も、開くとこの形で描きます（コマの位置は変わりません）。
- 動画（WebM）の書き出しで、描くのに時間がかかる端末だと、中身の無い動画ができても「保存しました」と出ることがあったのを直しました。動画にコマが入らなかったときは、保存せずにお知らせします。
- 画像AIで「Google（Gemini画像）」を選んだときの既定のモデルを `gemini-nano-banana-3` に変えました（モデル名を自分で入力している設定は変わりません）。

### 作品ファイル

- 作品ファイルに、保存した Komacut の版を書くようにしました。
- この版より新しい版で保存された作品を開くと、「この版で上書きすると、一部が消えるかもしれません」と知らせます。
- 作品ファイルの一番上の段の項目のうち、この版が知らない項目（新しい版が足した項目）は、消さずにそのまま保存し直します。

### β 版（0.1.0-beta.27）から移るときの注意

- β 版で作った作品は、1.2.0 でそのまま開けます。
- **1.2.0 で保存した作品の原本を、β 版で上書き保存しないでください。** β 版は新しい作品の形を知らないため、上書きすると、シナリオ（ストーリーとページ割り表）・ポーズパック・ページの地の黒が消えます。
- 3D デッサン人形を置いた作品と、作品全体のコマ枠を実線以外にした作品は、β 版では開けません。
- ダウンロード版（保存した HTML ファイル）は、自動では新しくなりません。β 版を保存して使っている方は、komacut.ink の「ファイルを保存」から新しい版を保存し直してください。公開サイト版は、開けば 1.2.0 になります。

## 0.1.0-beta（β 版）

2026-09-28 から、komacut.ink で β 版として公開していた版です（最後の版は 0.1.0-beta.27）。コマ割り・画像・吹き出し・手描き・人形（マネキン）を1枚の紙面で組み、PNG・PDF・GIF・動画・動くコマの HTML に書き出せました。AI 機能（自分の API キーで使う方式）も、この期間に入りました。

---

## English

A record of the versions delivered to Komacut users. The newest version is at the top.

## 1.10.0 (release date: January 2, 2027)

### Fixed

- **Generating art for a panel with a mannequin now sends its pose and composition to the image AI.** Before, only the text was sent, so the result ignored the mannequin and covered it. The new art is placed so that it lines up with the mannequin. This works for both single panels and batch generation.
  - It works only when the image AI is Google (Gemini image), and it counts as one of the three reference images. If the guide cannot be sent, Komacut stops before calling the image AI and tells you why.
  - Turn off “Use mannequin as guide” for a panel to generate from the text only, as before.
  - The guide is not used for panels that generate characters separately, or for “Redraw from the current art”.

## 1.9.0 (release date: January 2, 2027)

### New

- **Chair**: draw a chair under a seated figure. Its legs adjust to the height of the seat, and it is drawn correctly in front of and behind the body and skirts. The dashed chair guide is still there, and you can choose either. AI agents can use it too (MCP and CLI).

The chair needs the `figures` folder in the same folder as `studio.html`. Without it, the dashed guide is shown.
Works that use the chair cannot be opened in Komacut 1.8.0 or earlier. Works that use the dashed guide are unchanged.

## 1.8.0 (release date: January 2, 2027)

### New

- **Dressed figures**: choose from six figures wearing a maid outfit, a sailor uniform, a nurse uniform, a hoodie, a suit or a tracksuit. Collars, pockets and pleats are drawn as lines. Skirts are cloth: they rest on the legs when the figure sits and move in the wind. AI agents can use them too (MCP and CLI).

Dressed figures need the `figures` folder in the same folder as `studio.html`.
Works that use dressed figures cannot be opened in Komacut 1.7.0 or earlier.

## 1.7.0 (release date: January 1, 2027)

### New

- **Clothes and accessories in the wind:** “Hair and clothes in the wind” now has a miniskirt, skirt, long skirt, coat tails, scarf, headband and sash. The cloth rests on the thighs when the figure sits and streams behind when it runs.
- **Adjust the cloth:** Change the length, flare (or width, for the scarf, headband and sash) and fabric (silk, cotton, wool or leather) of each item. Also available to AI through MCP and the CLI.

Works that use the new items cannot be opened in Komacut 1.6.0 or earlier.

## 1.6.0 (release date: January 1, 2027)

### New

- **Ponytail and cape in the wind:** Select a figure and add them under “Hair and cape in the wind”. Set the wind strength, direction and updraft, and the way they hang and stream follows the pose. “Change the wave” picks another shape in the same wind. In stop motion, the waves move too. Also available to AI through MCP and the CLI.

Works that use this cannot be opened in Komacut 1.5.0 or earlier.

## 1.5.0 (released together with 1.6.0: January 1, 2027)

### What's new

- **Tangled figures drawn in the right order:** When two bodies overlap, as in a hug, a grab or a choke hold, Komacut now decides front and back for each part, so an arm can be in front while the torso stays behind. Place two figures in a panel and click "Pair with another figure". Paired figures move together, and "Move only this one", "Closer" and "Farther" adjust the distance between them.
- **Find and place two-person poses:** Search 233 poses selected from the motions of [Booca All Sports](https://booca.org/) (CC BY 4.0) by name or category. 102 of them are two-person poses such as throws, grapples, strikes and dances; click a thumbnail to place both figures already locked together. AI tools can use them too (MCP and CLI).

### Fixed

- Outstretched limbs and sword tips could be cut off on shaded, toon and blue-pencil figures.

Searching poses needs `karada-poses.js` and `booca-poses.js` in the same folder as `studio.html`.
Work that contains paired figures cannot be opened in Komacut 1.4.0 or earlier.

## 1.4.0 (release date: December 30, 2026)

### What's new

- **Search Karada Pose from inside Komacut:** Find any of the 1,824 poses from [Karada Pose](https://hanageruge.github.io/karada-pose/) (by hanageruge, CC0) by word or category, and click a thumbnail to apply it to a figure. AI tools can search by name too (MCP and CLI).
- **Drop a pose file on a panel:** Drag a file saved in Karada Pose onto a panel to add a figure in that pose. Drop it on a figure to apply it to that figure.
- **Save for Karada Pose:** Save a Komacut figure's pose as a file Karada Pose can open, edit it there, and bring it back.

Searching poses needs `karada-poses.js` in the same folder as `studio.html`.

## 1.3.0 (release date: December 30, 2026)

### What's new

- **Apply a pose file:** Poses saved (as JSON) in [Karada Pose](https://hanageruge.github.io/karada-pose/), a free 3D posing figure by hanageruge, can be applied to a Komacut figure. Movements the figure does not have, such as finger curls, are not carried over.

### What's changed

- **Zoom the page with two fingers:** On iPad and phones, pinch or spread two fingers to zoom the page view, and move them to pan. This works over panels and images too. "Fit to screen" restores the original view.
- Pinching on an image no longer resizes the image. Use the "Zoom" slider in the "Image" palette instead.

## 1.2.0 (release date: December 30, 2026)

Komacut 1.2.0 is here. It follows the beta (0.1.0-beta.27) and is the first official release (the "β" badge no longer appears).

### What's new

- **3D mannequins:** Place two 3D mannequins, Watari and Dora, in your panels. Pose them in "Easy" mode by dragging hands, feet, and the head, or set each joint in "Detailed" mode. You can also change the camera angle and build.
- **Scenario:** Write an episode's story as a document with headings and organize it into a page breakdown (a summary and panel count for each page). With AI set up, you can draft the breakdown from the story and build pages from it.
- **Staging:** Record each panel's type, shot size, angle, characters, and notes.
- **Annotated exports:** Export a page image with its staging notes (PNG), notes for all pages (Markdown), or an annotated PDF. Regular exports (PNG, PDF, and so on) do not include staging.
- **Speakers:** Set who says each speech bubble.
- **Coloring round trip:** Export the line art and panel shapes as a "coloring kit", color them in another tool or an image AI, and bring the colored art back to the same position in the same panel.
- **Pose packs:** Load a list of named poses, with source and license, from a single file and pick them from the pose shelf.
- **Panel frame styles:** Choose from ten styles for each panel: solid, double, dashed, dotted, wavy, jagged, rounded, soft fade, cloud, and none. You can also make the background outside the panels black, page by page.
- **Black-and-white sound effects:** Two new sound-effect text styles: Outlined (white letters with a black border) and Brush strokes. Both use only black and white, with the letters leaning slightly forward.
- **Manga dialogue typeface:** A new typeface that sets Japanese kana in Mincho and kanji, Latin letters, digits and symbols in Gothic, as is common in manga dialogue. It uses the Mincho and Gothic fonts on your device, so it does not connect to external servers (on devices without a Mincho font, kana are also drawn in Gothic).
- **Extra-fine dots:** A new dot tone, “Dots extra fine”, with smaller dots set closer together than “Dots fine”.
- **Toon and Blue pencil figure styles:** Two new display styles for 3D figures. Toon draws two-tone shading with black lines on top. Blue pencil draws pale blue shading with blue lines, like an underdrawing. Where WebGL is not available, they are drawn as line art (blue line art for Blue pencil).
- **Floor grid and horizon for figures:** Turn on "Floor and horizon" in the figure panel to draw a pale blue floor grid and horizon that match the figure's camera. The floor is drawn behind the figure and does not overlap other figures in the panel. Choose "Don't export" to show it on screen only. When the camera is below the floor (looking up), no grid is drawn.
- **Tier gaps and multi-tier templates:** Turn on "Wider tier gaps" in the page settings to make the gaps between tiers (the horizontal gutters) wider than the gaps between panels (twice the panel gutter at first; adjust it with "Tier gap"). The outer margins stay the same. New multi-tier templates: "3 tiers, diagonal bleed", "3 tiers, 5 mixed panels" and "4 tiers, 6 mixed panels". Choosing one of them sets the tier gap to twice the panel gutter if the work has no tier gap yet. Existing templates and existing works look the same as before.
- **Title alignment:** Use "Horizontal align" in the page info to place the page title on the left, center, or right. The author name goes on the left when the title is on the left, and on the right otherwise. Existing works look the same as before (centered).
- **Story AI with a ChatGPT plan:** When opened through `koma serve` (a tool distributed with the CLI and MCP in the public repository), the Story AI can run on your ChatGPT plan (Plus or Pro). No API key is needed. **`koma serve` will be available once the repository is published.**

Features that use AI (drafting the breakdown and building pages, the Story AI, and the Image AI) are available in the downloaded app: the HTML file saved with "Save the file" on komacut.ink and opened in your browser (bring your own AI provider API key). The hosted app (komacut.ink/app/) has no AI features. Once the repository is published, they also work through `koma serve`.

### Usability and speed

- GIF export is faster (about 7 times faster for one page of photo-like moving panels).
- Drawing by hand no longer slows down as you add more strokes. Dragging images is lighter too.
- Text that remained in Japanese on English and other language screens is now translated (7 languages).
- On portrait tablets (761–1100 px wide), opening the storyboard column splits the screen into the page above and the storyboard below.
- Fixed the menu bar sometimes wrapping to two rows and moving the page when you selected a panel or an image.
- Speech bubble tails are now drawn as one continuous outline with the bubble. Previously, the border of rectangular bubbles crossed the base of the tail, and with the Hand-drawn, Cloud, and G-pen line styles the tail looked like a separate shape even on round bubbles. Works made in the beta are drawn this way too when you open them.
- Thought bubbles are now drawn as a cloud with a single outer outline, filled with the paper color. Previously, the overlapping lines of the small circles and short stray lines showed inside, and the background showed through the middle. Works made in the beta are drawn this way too when you open them.
- Punctuation in vertical text now follows vertical typesetting rules. Brackets, the long vowel mark (ー), ellipses (…), wave dashes (〜), and dashes are rotated to run vertically; the Japanese comma and period (、。) sit at the upper right of their space; and small kana (such as っ and ゃ) shift slightly toward the upper right. Sound effects stacked vertically follow the same rules. Previously, these kept the same orientation and position as in horizontal text. Works made in the beta are drawn this way too when you open them.
- Burst bubbles now have spikes of varying length with slightly varied directions, and leave more room around the text. Each bubble keeps its own spike shape, which stays the same when you save and reopen the work. Works made in the beta are drawn this way too when you open them (bubble sizes do not change).
- Focus lines are now drawn below the 3D figures, speech bubbles, and sound effects in the same panel, and the layer list notes this on the focus lines row. If you place an image between a figure and the focus lines, the figure stays under the image. Previously, focus lines placed over the art were also drawn over bubbles and sound effects, and in panels without an image, bubbles and sound effects were hidden under white. Works made in the beta are drawn this way too when you open them (the layer order saved in the work does not change).
- When a bleed panel or a large diagonal panel overlaps the page title, author name, or credit, that text is now drawn on top of the panel with a paper-colored outline. Previously it was hidden under the panel. Works made in the beta are drawn this way too when you open them (text that does not overlap a panel stays as before).
- Five held props for figures—the sword, flower, book, bag, and shield—are now drawn as 3D shapes (the gun stays as its 2D drawing). They follow the figure's display style (line art, shaded, toon, blue pencil, or silhouette) and camera angle, and are hidden when they pass behind the body; the flower is drawn as a rose with accent-colored petals, and the bag hangs straight down. Saved work data does not change, and existing works are drawn with the 3D props when you open them.
- Fixed the page title and author name sometimes sitting too close together or overlapping. When large text sizes are combined with a narrow gap, the text is drawn slightly smaller so it fits within the title band. Works made in the beta are drawn this way too when you open them (panel positions do not change).
- Fixed video (WebM) export sometimes reporting success with an empty video on devices that take a long time to draw each frame. If no frames were captured, the video is not saved and a notice is shown.
- Changed the default model for "Google (Gemini image)" in the Image AI settings to `gemini-nano-banana-3` (any model name you entered yourself stays as it is).

### Work files

- Work files now record the Komacut version that saved them.
- Opening a work saved by a newer version shows a notice that saving over it with this version may lose some content.
- Top-level items in a work file that this version does not know (items added by newer versions) are kept and written back when you save.

### Moving from the beta (0.1.0-beta.27)

- Works made in the beta open in 1.2.0 as they are.
- **Do not save over an original work saved in 1.2.0 with the beta.** The beta does not know the new work format, so saving over it removes the scenario (story and page breakdown), pose packs, and black backgrounds outside the panels.
- Works with a 3D mannequin, or with a non-solid frame style set for the whole work, cannot be opened in the beta.
- The downloaded app (a saved HTML file) does not update itself. If you saved the beta, save the new version again with "Save the file" on komacut.ink. The hosted app becomes 1.2.0 when you open it.

## 0.1.0-beta (beta)

The versions published as a beta on komacut.ink from 2026-09-28 (the last was 0.1.0-beta.27). You could lay out panels, images, speech bubbles, hand-drawn art, and a mannequin on one page and export to PNG, PDF, GIF, video, and HTML with moving panels. AI features (with your own API key) arrived during this period.
