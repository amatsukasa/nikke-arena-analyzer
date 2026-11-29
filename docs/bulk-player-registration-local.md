# 指揮官一括登録のローカル検証

専用worktreeのルートで起動します。Composeは専用のPostgreSQLとアイコン用ボリュームを作成します。公開ポートはループバック限定です。

~~~powershell
docker compose -f compose.bulk-player.local.yml up -d --build
docker compose -f compose.bulk-player.local.yml logs --tail 40 backend
~~~

編成の実認識を試すには、既存のキャラクター認識テンプレートが専用環境から読める必要があります。今回のローカル検証では元の作業ディレクトリから読み取り専用でマウントしています。このマウントを使って再起動する場合は、専用worktreeルートで次を実行します。

~~~powershell
docker compose -f compose.bulk-player.local.yml -f C:/tmp/nikke-bulk-phase20/compose.phase22-local.yml up -d --no-build backend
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
4. 不足・重複・ROUNDの不一致を解消し、登録先と要確認箇所にチェックします。自動ROUNDを手動で変更した場合も、自動判定値と重複撮影の警告を確認できます。
5. 「AIで解析する」で確定した割当の元画像を、個別登録と同じ前処理で1枚ずつ解析します。セルの「5枠の認識結果」を開くと、位置順のキャラクターとコレクションを確認できます。失敗した画像だけの再解析、キャンセル後の未処理画像の再開ができます。

Phase 2.2は認識結果の確認までです。編成の確定保存と認識結果の補正はPhase 2.3で扱います。未対応レイアウトや切り出し失敗の画像は差し替えてください。画面を閉じるとドラフトは破棄されます。

Phase 2.0の検証方法と実画像の計測は bulk-deck-experiment.md を参照してください。

## 編成解析に残る既存課題

- 64人・8人の個別解析では、大会の編集権限と公開状態、multipartの実読込バイト数、画像形式・解像度を検証します。個別解析の補正用キャラクター切り出しは従来どおり保存操作または期限で掃除します。
- 一括解析はメモリ内で処理し、認識用の一時ファイルやキャラクター切り出しをディスクに作成しません。個別解析の入力用一時ファイルは通常終了時に削除し、強制停止後は定期掃除が専用のファイル名を対象にします。
