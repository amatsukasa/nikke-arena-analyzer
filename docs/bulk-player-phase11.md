# 指揮官一括登録 Phase 1.1 ローカル検証（履歴）

この文書はコミット c9d9005813064f586c90ac87f46df08a3ff790ee 時点の記録です。記載のOCR画面と検証コードはPhase 1.2で廃止しました。過去の実装は当該コミットから参照できます。

## 画面での確認

既存のローカル大会を使用します。ログイン後に http://localhost:3017/tournament/1?tab=8 または http://localhost:3017/tournament/2 を開き、「指揮官一括登録」から画像を読み取ります。

1. 初戦8枠の位置と割当先を確認します。
2. 名前が欠けている場合は「名前を切り出し直す」を押し、ドラッグまたは4辺の数値入力で名前1行を囲みます。
3. プレビューを確認し、言語を選んで「この枠だけ再読み取り」を押します。候補は言語・PSM・前処理を表示し、それぞれ採用・コピーできます。採用後は入力欄で編集できます。
4. 同じ向きの位置ずれが複数枠で起きた場合は「未補正枠にも位置の移動を適用」を使います。移動量をカードの高さに合わせ、未補正枠にだけ適用します。移動先のプレビューと各枠の割当を再確認します。
5. 非公開ネームは空欄で確定できます。確定操作は既存の8人一括保存を呼び出します。

ローカルで全言語を試す際は、基底Composeに C:/tmp/nikke-bulk-phase11/compose.local-models.yml を追加して起動します。この上書きはローカルに取得したtessdata_fastを読み取り専用でマウントします。既存のテスト大会と画像ボリュームを利用します。

~~~powershell
docker compose -f compose.bulk-player.local.yml -f C:/tmp/nikke-bulk-phase11/compose.local-models.yml up -d --no-build
~~~

## 切り出し

従来は左右のカード列の平均を取り、各人のアイコン・名前の境界を画面比率による固定オフセットで決めていました。新しい処理では初戦の枠順と大まかな位置を引き継ぎ、各枠内だけを調べます。外向きの円弧に複数方向から輪郭が乗る位置でアイコンを合わせ、カードの横方向に小さな明るい字形が連なる行から名前の縦幅を決めます。輪郭や行の根拠が不足した枠は従来の矩形をプレビューし、画面に要確認を表示します。ゲーム内の画像素材や特定選手を含むテンプレートは不要です。

デバッグ画像と比較一覧は C:/tmp/nikke-bulk-phase11/private/index.html です。水色は検出した枠とカードの推定領域、赤はアイコン、緑は名前です。ページはローカルのPNGだけを参照します。

## 正解を採点する方法

比較一覧の隣にある reference-template.json を、同じリポジトリ外ディレクトリ内の reference.json にコピーします。ファイル名ごとの配列で、各オブジェクトに position、name、name_box、icon_box を入力します。矩形は元画像の左上を原点とする [左, 上, 右, 下] のピクセル座標で、右と下は矩形に含みません。正解が分からない項目は null を使用できます。正解の矩形は表示された予測矩形を転記せず、元画像から決めてください。

同じ画像リストと正解を指定して A〜E を比較できます。

- A は従来の矩形＋従来のTesseract。
- B は改善後の矩形＋従来のTesseract。
- C は正解JSONの name_box＋従来のTesseract。矩形のない枠は除きます。
- D は改善後の矩形＋新しい候補生成。PSMや前処理単独での比較もできます。
- E は改善後の矩形＋PP-OCRv5 mobileの文字認識専用ONNXモデルです。CPUセッションはモデルごとに1回読み込み、全画像で再利用します。

~~~powershell
$source = (Resolve-Path backend).Path
$root = 'C:/tmp/nikke-bulk-phase11'
docker run --rm --network none --cpus 1 --mount "type=bind,source=$source,target=/src,readonly" --mount 'type=bind,source=C:/tmp/261128_t,target=/samples,readonly' --mount "type=bind,source=$root/private,target=/review" -w /src -e PYTHONDONTWRITEBYTECODE=1 nikke-bulk-player-local-backend python -m scripts.benchmark_bulk_player_ocr /samples /review/labeled-C.json --profile C --reference /review/reference.json
~~~

Eの実行には、上と同じコマンドに models と runtime の読み取り専用マウント、PYTHONPATH=/src:/runtime を指定し、--profile E --paddle /models/PP-OCRv5_mobile_rec を使います。韓国語とLatin文字用に korean_PP-OCRv5_mobile_rec と latin_PP-OCRv5_mobile_rec を選べます。モデルとONNX Runtimeはローカル検証対象で、アプリのDockerfileや依存一覧からは参照しません。

集計の完全一致はNFC正規化と前後空白除去の後で判定します。CERは先頭候補の編集距離の合計を正解文字数で割ったものです。複数候補での完全一致は候補集合内の一致も計測します。集計ファイルに名前の文字列や画像は書きません。公開ログには候補・正解を含めません。

## 実行制御

画像アップロードは既存の解析セマフォを共用します。個別再OCRはPNGのみ、1 MiB、最大辺1,600 px、最大14万画素です。フル画像と切り出しプレビューはブラウザの作業画面とメモリで扱います。一括OCRは共有13秒の残り時間を枠単位で配分し、個別OCRは5秒枠の中で最大3試行です。1試行の上限は1.25秒です。OCR候補は認識器のスコアで確定せず、入力欄に反映する操作を利用者が選びます。
