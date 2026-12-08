# Long Tail Index

CoinGeckoの価格で、暗号資産・トークン化株式・ETFを組み合わせた自作インデックスをSolana Devnetで取引するMVP。プールは0 USDCから始まり、トレーダーが確定した損失が先着順の利益支払いと報酬トークンの発行につながります。

[要件定義](docs/requirements.md) · [ローカル検証とDevnetデプロイの進捗](https://github.com/deltaforesight/long-tail-index/issues/1)

## Devnetで起動

準備するのはNode.js 22、Anza Solana CLI、Rustとcargo-build-sbf、DevnetのテストSOLです。Devnet用バイナリはplatform-tools v1.57でsBPF v3にビルドします。公開Devnetへの送信にはsBPF v3対応のCLIを使用します。今回のデプロイはAnza Solana CLI 4.5.0-rc.1で確認しました。[Solanaのインストール手順](https://solana.com/developers/docs/intro/installation/dependencies)

```sh
npm ci
npm test
npm run build
npm run build:program
npm run test:chain
npm run build:program:devnet

mkdir -p .local
solana-keygen new --no-bip39-passphrase -o .local/authority.json
solana-keygen new --no-bip39-passphrase -o .local/oracle.json
solana-keygen new --no-bip39-passphrase -o .local/program.json
solana-keygen pubkey .local/authority.json
solana-keygen pubkey .local/oracle.json
solana-keygen pubkey .local/program.json
```

このAuthorityとOracleに[DevnetのテストSOL](https://solana.com/developers/cookbook/development/airdrops-and-faucets)を入れます。Authorityはプログラムのデプロイと初回セットアップ、Oracleは価格・決済の送信に使います。取引を試すウォレットには少額のテストSOLと、Circleの[Solana Devnet用USDC](https://faucet.circle.com/)を入れます。プールのUSDCは0のまま始めます。

```sh
solana program deploy --url devnet --keypair .local/authority.json \
  --program-id .local/program.json program/target/devnet/index_pool.so
cp .env.example .env
```

`.env`の`PROGRAM_ID`と`POOL_AUTHORITY`に、対応する公開鍵を入れます。CoinGecko APIのプランを使う場合は`COINGECKO_DEMO_API_KEY`または`COINGECKO_PRO_API_KEY`の一方を設定します。価格取得は公開エンドポイントでも動作し、APIキーはブラウザに送信されません。

```sh
npm run initialize
npm start
```

ブラウザで http://127.0.0.1:4328 を開きます。PhantomまたはSolflareでテストウォレットを接続します。最初はHYPE、BTC、NVDAX、SPCXX、SPYXが入力済みです。銘柄と配分を編集し、ロング・ショート、倍率、担保を指定して署名します。建玉確定後、**Positions**の**Close**で決済を申し込めます。約定、保留、担保の返還、利益の支払済み・未払い、発行トークンは画面から確認できます。

公開Devnetの稼働先は[プログラム](https://explorer.solana.com/address/G7vU3BzqF5PeTmtyNuS6RFb7yn6X2jZpzaaK7cvLHtUs?cluster=devnet)と[取引プール](https://explorer.solana.com/address/7B81GkBhsvuPa1WsnaL6JiTUBForSc49emg3ejBDM29Y?cluster=devnet)です。デプロイと取引検証の記録は[進捗Issue](https://github.com/deltaforesight/long-tail-index/issues/1)にまとめます。

## How CoinGecko API is used

`/search` discovers listed assets by name or symbol. `/simple/price` supplies USD prices, source timestamps, and 24-hour reported volume for the selected IDs. The browser displays the latest quote. If a quote predates its round, the keeper checks CoinGecko's `/coins/markets` endpoint for a newer observation. It still publishes only prices whose source timestamps qualify for that round. A position uses the same immutable on-chain observation as every other position with that asset in the round.

Only prices updated during the round can be published. New entries require every asset to report at least $100,000 in 24-hour volume. An existing position can close when prices are available even if volume falls. Tokenized stocks use their own quoted market price.

## How Solana is used

A program-owned SPL account holds each position's test USDC. User signatures authorize deposits and close requests. The program computes capped PnL, returns the residual margin, creates FIFO profit claims, pays the oldest claim when cash is available, and mints loss rewards. Pool cash, claims, position records, quote times, and the rewards mint can be inspected in Solana Explorer.

Only the configured oracle can publish prices. Trading uses a demo profit multiplier of 90%, 1× or 2× leverage and a 1,000 USDC limit on new unfunded exposure. The keeper does not hold user signing keys. If a timely price is missing, an unused entry is refunded or an existing close request moves to the next round. If the pool receives no new USDC, a queued profit can remain unpaid. The MVP is for test assets.

## Verification

- `npm test` checks instruction encoding and transaction size, CoinGecko parsing, and request deduplication.
- `npm run test:chain` executes the compiled program in LiteSVM with explicitly synthetic prices and test tokens. It covers zero-seed trading, two profitable closes, partial FIFO payments, a second losing close, reward minting, staking and USDC distribution, error recovery, and replay protection.
- CI builds the frontend and SBF binary, then runs a signed two-trader FIFO and reward-token scenario against a local Solana validator. It publishes the verified local artifact and a separate sBPF v3 build for Devnet deployments.

### Local live-price tests

The validator fixture writes throwaway test wallets and a mint account inside `.local/validator`. It places a test-only USDC mint at the Devnet USDC address on the local ledger and uses the same program and market keeper.

```sh
node scripts/local-fixture.mjs
solana-test-validator --ledger .local/validator/ledger \
  --account 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU .local/validator/usdc-account.json \
  --bpf-program "$(solana-keygen pubkey .local/validator/program.json)" program/target/deploy/index_pool.so
```

In another terminal, fund the fixture's fee payers, then run the keeper.

```sh
solana airdrop 2 "$(solana-keygen pubkey .local/validator/authority.json)" --url localhost
solana airdrop 2 "$(solana-keygen pubkey .local/validator/oracle.json)" --url localhost
node --env-file=.local/validator/local.env scripts/initialize.mjs
npm run build
node --env-file=.local/validator/local.env server.mjs
```

Google Chromeをインストールしている環境では、サーバーの起動後に `npm run test:browser` を実行できます。別のChromiumを使う場合は、その実行ファイルを `BROWSER_EXECUTABLE` で指定できます。テストは使い捨てウォレットで実際に署名し、銘柄検索・配分変更・建玉・決済・残高表示をブラウザー上で確認します。CoinGeckoの価格更新間隔によっては完了まで数分かかります。

With that server running, execute `node --env-file=.local/validator/local.env scripts/smoke.mjs` in a third terminal. It submits a five-asset order with live CoinGecko prices, requests a close, and checks the resulting token balance. On Devnet the same script can use an isolated `SMOKE_KEYPAIR` and draw a small amount of test USDC from the funded authority wallet.
