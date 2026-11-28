# 指揮官一括登録のローカル検証

専用worktreeのルートで起動します。Composeは専用のPostgreSQLとアイコン用ボリュームを作成します。公開ポートはループバック限定です。

~~~powershell
docker compose -f compose.bulk-player.local.yml up -d --build
docker compose -f compose.bulk-player.local.yml logs --tail 40 backend
~~~

別のPowerShellで、同じworktreeの frontend に移動して起動します。依存関係をまだ復元していない場合は、先に npm.cmd ci を実行します。

~~~powershell
Set-Location frontend
$env:NEXT_PUBLIC_API_URL = 'http://localhost:8017'
$env:API_URL = 'http://127.0.0.1:8017'
$env:NEXT_PUBLIC_SITE_URL = 'http://localhost:3017'
$env:NIKKE_LOCAL_BULK_TEST = '1'
$env:NEXT_TELEMETRY_DISABLED = '1'
npm.cmd run dev -- --hostname 127.0.0.1 --port 3017
~~~

1. http://localhost:3017/secret-login で bulk-admin@example.test と bulk-local-admin を使用します。
2. http://localhost:3017/tournament/1 で64人のタブを選びます。http://localhost:3017/tournament/2 は8人の対抗戦です。既存ボリュームで大会番号が異なる場合は、起動ログに出るURLを使います。
3. 「指揮官一括登録」を開きます。ゲーム画面のスクリーンショット1枚を選び、候補を読み取ります。
4. 元画像上に表示した8枠と大会タブを確認し、必要なら割当先を変更します。非公開ネームは候補の採用・編集・空欄を選べます。切り出しは元画像の近傍から再調整できます。
5. 確認欄にチェックして確定し、大会画面へ戻ります。既存の個別登録から同じ指揮官を確認できます。

フロントエンドは起動したPowerShellで Ctrl+C、バックエンドとDBはworktreeルートで次を実行して停止します。専用ボリュームの内容は次回起動時に使えます。

~~~powershell
docker compose -f compose.bulk-player.local.yml down
~~~

## 実画像のローカル計測

専用worktreeのルートで実行します。サンプルは読み取り専用で参照し、出力は数値に限ります。名前の正誤を測る場合は、サンプルディレクトリ内に任意の正解JSONを用意し、末尾に --reference /samples/reference.json を付けます。JSONのキーはファイル名、値は「左上2枠、右上2枠、左下2枠、右下2枠」の順に並べた8つの名前です。

~~~powershell
$source = (Resolve-Path backend).Path
docker run --rm --network none --mount "type=bind,source=$source,target=/src,readonly" --mount 'type=bind,source=C:/tmp/261128_t,target=/samples,readonly' -w /src -e PYTHONDONTWRITEBYTECODE=1 nikke-bulk-player-local-backend python -m scripts.measure_bulk_player_ocr /samples
~~~

日本語・英語は既存Tesseractモデルを使います。簡体字・繁体字・韓国語・フランス語の切り替えは、対応するTesseract言語データがインストール済みの場合に使用できます。実装は追加モデルを同梱しません。既知レイアウトでも、ゲーム上のタブと枠番号は確認画面で照合します。

## 編成解析に残る既存課題

- 旧64人編成解析は、エンドポイント内に大会所有者の照合と実読込バイト上限が見当たりません。Phase 1の新APIでは認可後にボディを読み、実バイト数と解像度を制限しています。
- 既存の定期削除は uploads 直下の tour_ と match_ を対象とします。8人編成解析の作業ファイル champion_t は通常 finally で削除されますが、強制停止後に残る可能性があります。
