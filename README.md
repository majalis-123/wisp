# wisp

**いまだけ話せて、ふわっと消える** — 合言葉だけでつながる、2人専用のエンドツーエンド暗号化（E2EE）エフェメラルチャット PWA。

アカウント登録や電話番号は不要です。メッセージ・写真・手描きキャンバスはすべて端末側で暗号化され、相手が閲覧したあと（または最大24時間後）にサーバから物理削除されます。

## 主な機能

- **ゼロアカウント E2EE 2人専用チャット**: 合言葉のみから暗号鍵を導出し、最大2端末にロックして1対1で会話できます。
- **スワイプ返信／引用**: メッセージをスワイプまたは選択して引用返信できます（引用内容も E2EE で暗号化）。
- **E2EE エフェメラル写真送信**: 送信前に端末内でリサイズ＆JPEG再描画（Exif メタデータ自動除去）し、写真ごとの使い捨て鍵で暗号化。受信側はライトボックスで閲覧できます。
- **オンライン／オフライン両対応＋自動消滅**: オンライン時は WebSocket でリアルタイム配信、オフライン時は暗号化ボックスへ一時退避。相手がロック解除＆前面表示で **1.5 秒以上閲覧** すると ACK でサーバから即物理削除され、未読のままでも **24 時間後** に Alarm で強制削除されます。
- **共有リアルタイムキャンバス**: オンライン中の相手とライブプレビュー付きで手描き共有（色・太さ変更、Undo 対応）。写真をキャンバスに貼って、その上から落書きできます。写真は端末側で圧縮・Exif 除去したうえで写真ごとの使い捨て鍵で暗号化します。
- **YouTube 同時視聴**: アプリ内に YouTube を埋め込み、再生・一時停止・シークをふたりで同期します。動画の下（横長の画面では横）にチャットが並び、見ながらそのまま話せます。動画本体は YouTube 側で再生され、操作イベントだけを E2EE で送ります。
- **純正 Web Crypto Web Push 通知**: ノック通知・新着通知・通知テストに対応（Push 本文に会話内容は含めません）。
- **アプリロック（PIN＋生体認証）**: ソルト付き PBKDF2-SHA-256（10万回）の PIN と WebAuthn 生体認証で画面を保護。バックグラウンド遷移時に自動ロックし、写真ピッカー起動時のみ一時的にロックを抑止します。
- **テーマ切り替え & PWA 対応**: ライト／ダーク／自動（OS 追従）テーマを切り替え可能。ホーム画面に追加してネイティブアプリのように利用できます。

## システム構成図

```mermaid
flowchart TB
    subgraph Client["Client PWA (Browser)"]
        UI["React / TypeScript App<br/>Web Crypto E2EE / App Lock / IndexedDB"]
        SW["Service Worker (sw.js)<br/>Push 受信・通知表示"]
    end

    subgraph Edge["Cloudflare Workers"]
        Worker["Worker Router (worker/index.ts)<br/>Origin検証 / Rate Limit / Stream上限 / Security Headers"]
        Assets["Static Assets (dist/)"]
        Room["RoomObject (Durable Object)<br/>WebSocket Relay / Hibernation"]
        Pair["PairObject (SQLite Durable Object)<br/>KV (端末・招待・暗号化メッセージ)<br/>SQLite media_blobs (暗号化写真)<br/>Alarm (24h TTL 強制削除)"]
    end

    Push["External Push Services<br/>Apple / FCM / Mozilla / Windows"]

    UI -- "HTTPS (静的配信)" --> Assets
    UI -- "WSS /ws?room=..." --> Worker
    UI -- "HTTPS /api/pair/*, /api/push/*" --> Worker
    Worker --> Room
    Worker --> Pair
    Room -- "端末・入室検証 (verify-device)" --> Pair
    Pair -- "RFC 8291/8292 Web Push<br/>(Web Crypto ES256 + aes128gcm)" --> Push
    Push -- "Push Event" --> SW
```

## 技術スタック

| レイヤー | 採用技術 |
| --- | --- |
| フロントエンド | React 19 / TypeScript / Vite / PWA（Service Worker + Web App Manifest） |
| バックエンド | Cloudflare Workers + Static Assets / SQLite Durable Objects（`RoomObject`, `PairObject`） |
| リアルタイム通信 | WebSocket（Durable Objects Hibernation API）＋ HTTPS 非同期メッセージ配送 |
| 暗号・認証 | ブラウザ＆Workers 標準 **Web Crypto API**（PBKDF2-SHA-256 / HKDF-SHA-256 / AES-256-GCM / WebAuthn） |
| Web Push | RFC 8291（`aes128gcm`）・RFC 8292（VAPID ES256）を Web Crypto で自前実装（**外部 Push ライブラリ依存ゼロ**） |
| テスト | Vitest |

## セキュリティ & プライバシー設計（保証範囲）

- **サーバが中身を見られない境界**: 合言葉はサーバへ送信しません。ブラウザ内で PBKDF2-SHA-256（31万回）＋HKDF-SHA-256 により `roomLocator`・`admissionVerifier`・`contentEncryptionKey` を導出し、メッセージ本文・引用・描画ストローク・写真メタデータはすべて AES-256-GCM で E2EE 暗号化します。Web Push にも会話本文は含めず、定型文のみ通知します。
- **リンクプレビューは任意（初期オフ）**: プレビューを作るには、サーバがそのページを取得する必要があります。送信者がメッセージごとにオンにしたときだけ、そのリンクの URL が E2EE の外（Worker）へ送られます。オフのままなら URL もサーバには見えません。
- **端末トークン**: 各端末は端末内だけに保存した乱数からルームごとのトークンを作り、サーバには SHA-256 ハッシュのみを登録します。すべての API と WebSocket 参加でトークンを検証するため、相手の `participantId` を知っているだけでは、その端末になりすませません。トークン導入前にペアリングした端末は、更新後に初めて接続したときのトークンで固定されます。
- **写真ごとの使い捨て 256-bit 鍵**: 写真は端末側で最大 1440px にリサイズ＆JPEG 再エンコードして Exif を除去したうえ、写真ごとにランダム生成した 256-bit AES-GCM 鍵で暗号化して SQLite（`media_blobs`）へ一時保存します。鍵と IV は E2EE メッセージ内のみで相手へ渡されます。
- **既読 ACK 即物理削除 & 24 時間 TTL Alarm**: 受信端末がロック解除かつ前面表示で 1.5 秒以上閲覧したメッセージは ACK 送信と同時に `PairObject` の KV および `media_blobs` から物理削除されます。未読のまま残ったデータも 24 時間で Durable Object Alarm により強制削除されます。
- **非抽出 `CryptoKey` によるセッション復元**: アクティブなセッションの暗号鍵は `extractable: false` の `CryptoKey` としてブラウザの IndexedDB に保持し、リロードや PWA 再起動時に合言葉の再入力なしで復元します。合言葉の生文字列は保存せず、設定から「チャットから出る」を実行すると即時消去されます。
- **Web / Worker の多層防御**:
  - **セキュリティヘッダ**: 厳格な CSP・`X-Frame-Options: DENY`・`Referrer-Policy: strict-origin-when-cross-origin`・HSTS を静的アセット配信に付与。YouTube 埋め込みは Referer なしだと再生できないため、クロスオリジンにはオリジンだけを送ります。
  - **SSRF 対策**: Web Push 送信先を主要ブラウザ Push サービス（Apple / FCM / Mozilla / Windows）の HTTPS ホスト許可リストに限定し、HTTP リダイレクトを禁止。
  - **ストリーム上限読み取り**: JSON（最大 128 KB）および暗号化写真（最大 1.5 MB）をチャンク単位で上限計測しながら読み取り、OOM DoS を防止。
  - **`RoomObject` の Hibernation & ルーム拘束**: 接続状態は WebSocket Attachment に保存して Hibernation に対応し、接続 URL の `roomLocator` と参加フレームの一致および `PairObject` 側の端末登録を毎回検証。
  - **総当たり・乱用対策**: 招待／付け替えコード検証とアプリ PIN（PBKDF2 10万回）に定数時間比較と段階的ロックアウトを適用。さらに IP・ルーム単位のレート制限を実装。ルームの新規作成と写真の保存量には、全体で共有する1日単位の上限（`worker/quota.ts`）もあります。この集計のため、IP アドレス（IPv6 は /64）のハッシュを UTC の日付が変わるまで保存します。

> **補足**: E2EE は通信経路とサーバからの秘匿性を保護します。端末本体のマルウェア感染やスクリーンショット、合言葉の強度不足はアプリケーション層では防げないため、十分に推測されにくい合言葉（12文字以上推奨）とアプリロックの併用をおすすめします。

## 開発・テスト・デプロイ手順

### 前提条件

- Node.js 20+ / npm
- Cloudflare アカウント（デプロイ時）

### ローカル開発

```bash
cp wrangler.toml.example wrangler.toml
cp .dev.vars.example .dev.vars
npm install
npm run dev
```

- フロントエンド: `http://localhost:5173`
- Worker: `http://localhost:8787`
- ローカルで `localhost` オリジンを許可する場合は、`wrangler.toml` の `[env.dev.vars]` コメント例を参考に設定してください。

### テスト

```bash
npm test
```

### デプロイ

```bash
npm run deploy
```

> `npm run deploy` には `npm run build`（型チェック＋Vite ビルド）が含まれているため、事前に別途ビルドする必要はありません。

## 本番設定

`wrangler.toml` と `.dev.vars` は `.gitignore` 対象です。秘密鍵や本番固有の値はリポジトリに含めないでください。

### 1. VAPID 鍵ペアの生成と登録

Web Push 用の P-256 鍵ペアを生成します（アプリのランタイムには `web-push` を含めていないため、鍵生成時のみ一時実行します）。

```bash
npx --yes web-push generate-vapid-keys
```

- **Public Key**: `wrangler.toml` の `VAPID_PUBLIC_KEY` に設定
- **Private Key**: Cloudflare の Secret に登録（ローカル開発時は `.dev.vars` の `VAPID_PRIVATE_KEY` に設定）

```bash
wrangler secret put VAPID_PRIVATE_KEY
```

### 2. `ALLOWED_ORIGINS`（本番限定）

`wrangler.toml` の `[vars]` には本番の HTTPS オリジンのみを設定し、`localhost` は含めないでください（複数指定はカンマ区切り）。

```toml
ALLOWED_ORIGINS = "https://your-worker.your-subdomain.workers.dev"
```

### 3. `VAPID_SUBJECT`

連絡先メールアドレスを `mailto:` 形式で設定します。

```toml
VAPID_SUBJECT = "mailto:you@example.com"
```

### 4. iOS で利用する際の注意点

- iOS では **Safari の共有メニュー →「ホーム画面に追加」** した PWA から起動した場合のみ Web Push が動作します。
- 初回入室後、ルーム内「設定 → 通知を有効にする」から通知許可をオンにしてください。あわせて iOS の「設定 → 通知」で対象 PWA の通知が許可されていることを確認してください。

## 使い方

### 初回ペアリング（招待コード方式）

1. **ホスト（1人目）**: トップ画面で2人だけの合言葉（8〜100文字）を入力して「チャットをひらく」を押します。ルーム上部に **招待コード（24時間有効）** が表示されます。
2. **ゲスト（2人目）**: トップ画面の「招待コードで参加」から、ホストと同じ合言葉と招待コードを入力して参加します。
3. 2端末が登録されるとペアリングが確定し、それ以外の端末からは参加できなくなります。2回目以降は招待コード不要です。

### 機種変更・端末の付け替え

1. ペアリング済みの端末でルーム内「設定」を開き、**「自分の端末を付け替え」** または **「相手の端末を付け替え」** を押して付け替えコード（24時間有効）を発行します。
2. 新しい端末で「招待コードで参加」を開き、同じ合言葉と付け替えコードを入力して参加します。
3. 付け替えが完了すると旧端末は即座に切断され、以後のアクセスも拒否されます。サーバ上に残っていた未読メッセージ・暗号化メディアも自動的に消去されます。

> 付け替えても、合言葉から作る暗号鍵は変わりません。端末の紛失や盗難が理由のときは、付け替えではなく、新しい合言葉でルームを作り直してください。
