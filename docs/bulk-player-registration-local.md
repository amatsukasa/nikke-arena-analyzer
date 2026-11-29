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
3. 「指揮官一括登録」を開きます。ゲーム画面のスクリーンショット1枚を選び、アイコンを読み取ります。
4. 元画像上に表示した8枠と大会タブを確認し、必要なら割当先を変更します。非公開ネームは任意で手入力できます。既存の名前は編集しなければ維持されます。切り出しは元画像の近傍から再調整できます。
5. 確認欄にチェックして確定し、大会画面へ戻ります。既存の個別登録から同じ指揮官を確認できます。

フロントエンドは起動したPowerShellで Ctrl+C、バックエンドとDBはworktreeルートで次を実行して停止します。専用ボリュームの内容は次回起動時に使えます。

~~~powershell
docker compose -f compose.bulk-player.local.yml down
~~~

OCR試験の履歴は Phase 1.1 の文書とコミット c9d9005 を参照してください。

## 編成一括登録（試作）

64人大会はタブ08、8人大会は対抗戦の「編成一括登録（試作）」を開きます。対象8人の登録が必要です。別タブを試す場合は、先に指揮官一括登録でそのタブの8人を登録してください。

1. 編成画像を40枚選択します。自動割当ができなかった画像も「未割当の画像」に残ります。
2. 各行の登録先と画像を照合します。登録先の横にある▲▼を押すと、編成画像5枚を上下の枠と入れ替えられます。個々の画像はドラッグ&ドロップまたは2回のタップで交換できます。
3. 必要に応じて元スクリーンショットを拡大し、画像単位で差し替えます。ROUNDが読めなかった場合は目視で確認してその画像のROUNDを選べます。
4. 不足・重複・ROUNDの不一致を解消し、登録先と要確認箇所にチェックします。「AIで解析する」でこの画面内に確定割当を表示します。

試作はトーナメント位置への画像割当で完了します。画像の送信、キャラクター認識、編成保存への接続はPhase 2.2の作業です。別レイアウトの画像は自動分類できない場合があります。画面を閉じるとドラフトは破棄されます。

Phase 2.0の検証方法と実画像の計測は bulk-deck-experiment.md を参照してください。

## 編成解析に残る既存課題

- 旧64人編成解析は、エンドポイント内に大会所有者の照合と実読込バイト上限が見当たりません。Phase 1の新APIでは認可後にボディを読み、実バイト数と解像度を制限しています。
- 既存の定期削除は uploads 直下の tour_ と match_ を対象とします。8人編成解析の作業ファイル champion_t は通常 finally で削除されますが、強制停止後に残る可能性があります。
