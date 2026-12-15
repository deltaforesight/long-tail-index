# Long Tail Index

Build your own index from two to five CoinGecko assets — crypto, tokenized stocks, tokenized ETFs — and trade the whole basket long or short in one position on Solana Devnet. The BTC + ETH preset supports up to 1,000× with test USDC.

**Live demo: <https://d357o3dngyshg1.cloudfront.net>** — open it, choose Demo wallet, and trade with test USDC. Nothing to install.

**Android app:** [Install the published APK](https://github.com/deltaforesight/long-tail-index/releases/latest/download/long-tail-index.apk) on a Solana Seeker or an Android phone with a Mobile Wallet Adapter wallet.

It is for a trader with a view on a theme rather than a single coin: tokenized chip stocks against Bitcoin, today's top gainers reverting, an AI basket. Most of those assets have no perpetual market. Here an asset needs only a CoinGecko price and $100K of daily volume, because one pool takes the other side of every index and settlement uses CoinGecko's price.

Program [`G7vU3Bzq…LHtUs`](https://explorer.solana.com/address/G7vU3BzqF5PeTmtyNuS6RFb7yn6X2jZpzaaK7cvLHtUs?cluster=devnet) and pool [`7B81GkBh…M29Y`](https://explorer.solana.com/address/7B81GkBhsvuPa1WsnaL6JiTUBForSc49emg3ejBDM29Y?cluster=devnet) are live on Solana Devnet. Everything uses test assets.

## What a trader does

1. **Build.** Select **Build new index**, choose two to five assets, then select **Next: Set weights**. New selections start with **Equal** weights. Choose **Custom** to enter percentages or **By market cap** when caps are available. Select **Use this index** when the total is 100%.
2. **Check.** The backtest shows how this exact basket moved over 24 hours to 90 days: return, deepest drawdown, daily volatility, each asset's line, and the assets that contributed to the move.
3. **Open.** Choose a direction, collateral and leverage. Use **BTC + ETH** to try 1,000×. The ticket shows the position size, maximum loss, maximum profit and the next entry round. One signature locks the collateral in an escrow account that belongs to the position.
4. **Close.** Queue a close once the position opens. The keeper settles it in the first valid two-minute round at or after 15 minutes of holding. Positions above 10× can liquidate before then. **Positions** shows the exit round, realized PnL and any unpaid profit.

A visitor without a wallet extension can use the demo wallet: a burner key kept in the browser and funded with test USDC and SOL by the server's faucet.

Search by name or symbol, or preview an **Example**, **Seeker**, **BTC + ETH**, or CoinGecko preset from **Choose assets**. To revise the active allocation, select **Edit** in **Your index**. Closing a draft keeps the active allocation. Share it with **Copy link** on Web or the share button on Android.

## The Android app

`mobile/` is a native Android app for the Solana Seeker and for any Android phone with a Mobile Wallet Adapter wallet. It does what the web app does (build an index, backtest it, open and close positions, follow the pool, stake rewards) and signs with the wallet on the phone.

[Download the signed APK](https://github.com/deltaforesight/long-tail-index/releases/latest/download/long-tail-index.apk) for Android 7.0 or later. It includes arm64 for phones and x86_64 for emulators.

1. Set up a Mobile Wallet Adapter wallet that supports Solana Devnet. For a judging setup on an emulator or Android phone, install [Solana Mobile’s Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases), a separate test app.
2. Open Long Tail Index, choose **Wallet → Connect wallet**, and approve the connection in the wallet. Use **Get test funds** for Devnet SOL and test USDC.
3. On **Trade**, use **Build new index** to set your allocation and **Long** or **Short** to open a position. Use **Positions** to close it.

| Set weights | Backtest | 1,000× order | Settlement |
| --- | --- | --- | --- |
| ![Two assets with equal weights and a total allocation of 100 percent](docs/screenshots/android-weights.png) | ![Historical performance and drawdown of the user's index](docs/screenshots/android-backtest.png) | ![The 1,000× ticket with liquidation threshold, profit cap and minimum hold](docs/screenshots/android-order.png) | ![A settled position with entry and exit prices, realized PnL and collateral returned](docs/screenshots/android-settled.png) |

[Watch the pitch and Android demo (2:58)](https://youtu.be/OORInvzzZhk). Follow a five-asset trade from wallet approval to settlement on Solana Devnet, then see a separate 1,000× liquidation test with controlled prices.

## Run it

### The whole stack on your machine

Needs Node.js 22 and the [Solana CLI with Rust](https://solana.com/developers/docs/intro/installation/dependencies). `npm run build:program` compiles the Solana program. `npm run local` starts a fresh local validator with it loaded, an empty pool, the keeper, the app and the faucet.

```sh
npm ci
npm run build:program
npm run local
```

Open http://127.0.0.1:4328, choose **Connect wallet → Demo wallet**, and open a position. Prices come from CoinGecko on two-minute rounds. A voluntary close settles in the first eligible round after the 15-minute hold. To use a CoinGecko API key, put it in `.env` first (see `.env.example`).

### The app only, against the Devnet pool

Needs Node.js 22. `.env.example` already points at the deployment above.

```sh
npm ci
cp .env.example .env
npm start
```

Connect Phantom, Solflare or Backpack set to Devnet. The wallet needs [Devnet SOL](https://faucet.solana.com/) and [Circle's Devnet USDC](https://faucet.circle.com/). Without the pool's oracle key this process serves the app and leaves price rounds and settlement to the pool's own keeper.

### Your own Devnet pool

```sh
npm run build:program:devnet
mkdir -p .local
solana-keygen new --no-bip39-passphrase -o .local/authority.json
solana-keygen new --no-bip39-passphrase -o .local/oracle.json
solana-keygen new --no-bip39-passphrase -o .local/program.json
solana program deploy --url devnet --keypair .local/authority.json \
  --program-id .local/program.json program/target/devnet/index_pool.so
```

Fund the authority and the oracle with Devnet SOL. Set `PROGRAM_ID` and `POOL_AUTHORITY` in `.env` to the public keys of `program.json` and `authority.json`, then:

```sh
npm run initialize
npm start
```

The Devnet binary is sBPF v3, built with platform-tools v1.57; deploying it needs a CLI that supports sBPF v3 (Anza Solana CLI 4.5.0-rc.1 was used). The pool starts with zero USDC.

To host it, the `Dockerfile` runs the same process. `deploy/aws/` holds the setup behind the live demo: one small EC2 instance that builds the `Dockerfile`, with CloudFront for HTTPS. Give it the variables from `.env.example`; a keypair variable accepts the key file's JSON array in place of a path. Setting `FAUCET_KEYPAIR` to a wallet that holds Devnet SOL and USDC turns on the demo wallet. The server batches its reads and confirms transactions by polling, so the public Devnet endpoint carries a demo; point `RPC_URL` at a dedicated endpoint for more traffic. Behind a reverse proxy, set `TRUST_PROXY` to the number of proxies so the request and faucet limits count each visitor.

### The Android app

Needs Node.js 22, JDK 17, the Android SDK and an emulator or a phone. The app talks to the server above, so start `npm run local` (or `npm start`) first.

```sh
cd mobile
npm ci
cp .env.example .env                                  # the server's address; an emulator reaches this machine at 10.0.2.2
npx solana-mobile@latest device install fakewallet    # the Mobile Wallet Adapter test wallet, for an emulator
npx expo run:android
```

On a phone, set `EXPO_PUBLIC_API_URL` in `mobile/.env` to an address the phone can reach. `npx expo run:android --variant release` builds the standalone APK.

### Android end-to-end test

Use a fresh checkout and a dedicated, booted Android emulator. Install Maestro, put `adb` and the Solana CLI on your path, and make sure the local server and validator ports (4328 and 8899) are free. The test stack resets the checkout's local validator ledger and uses synthetic prices.

From the repository root:

```sh
(
  set -e
  npm ci
  npm run build:program
  npm run build
  cd mobile
  npm ci
  export EXPO_PUBLIC_API_URL=http://10.0.2.2:4328
  npx expo prebuild --platform android --no-install
  cd android
  ./gradlew assembleRelease -PreactNativeArchitectures="$(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
  cd ../..
  bash mobile/e2e/stack.sh
  APK="$PWD/mobile/android/app/build/outputs/apk/release/app-release.apk" \
    OUT="$PWD/.local/android-e2e" bash mobile/e2e/run.sh
)
```

The test installs the Mobile Wallet Adapter test wallet and covers building and cancelling a draft, restoring an applied allocation after restart, connecting the wallet, funding, opening and closing a position, settlement, deep links and staking. Set `FLOW=high-leverage` for the same command to test signing a 1,000× order and liquidating it on the local fixture. Find the Maestro report, screenshots and logs in `.local/android-e2e`. Stop the local server and validator started by `stack.sh` after the run.

PRs that change Android code run TypeScript, ESLint and Prettier checks. For a release, run [Android release](https://github.com/deltaforesight/long-tail-index/actions/workflows/android-release.yml) manually. It repeats the emulator trade and builds and tests the phone APK when `api_url` or `MOBILE_API_URL` supplies a public server URL. With the release key configured, it also signs the APK and checks that the wallet recognizes the signature. Enable `live_trade` only when you need a Devnet trade, which uses the server's faucet funds.

## How Coingecko API is used

Every price, chart and list in the app comes from CoinGecko. The API key stays on the server.

| Endpoint | Use |
| --- | --- |
| `/simple/price` | Live quotes for the index and open positions, with the source timestamp, 24h volume and 24h change. The keeper reads the same endpoint for each price round. |
| `/coins/markets` | Names, logos, market cap and volume of chosen assets; the most traded assets of a category; a second observation when a quote is older than its round. |
| `/coins/{id}/market_chart` | 90 days of hourly prices per asset for the backtest, its statistics and the 7-day sparklines. |
| `/search` | Finding any listed asset by name or symbol. |
| `/search/trending` | The Trending starting point. |
| `/coins/top_gainers_losers` | The Top gainers and Top losers starting points (paid plans). |

Rounds use only prices CoinGecko updated at or after the round time, and the program rejects anything older. A new position needs every asset to report at least $100,000 of 24h volume; a close also needs a complete price set. Above 10× the timestamps in a set must fall within 15 seconds of one another. Tokenized stocks trade at their own token's market price.

Requests are cached, shared between visitors and limited per visitor. Discovery calls queue behind the keeper's price calls, and a rate-limited refresh serves the last good data. Without a key the app works within the public rate limit, more slowly.

## How Solana is used

A native Rust program (`program/src/lib.rs`) holds all funds and does all the accounting.

- **Escrow per position.** The opening signature moves test USDC into a token account owned by the position. Only a realized loss ever reaches the pool.
- **Prices on-chain.** The pool's oracle key writes one account per asset and round. It cannot be overwritten, and every position in that round reads the same account.
- **Settlement.** The program computes the result from those accounts, returns collateral, and records a winner's profit as a claim in a first-in, first-out queue. Anyone can submit the settle and pay instructions; the keeper does it as a convenience and holds no user key.
- **Zero-seed pool.** The pool starts empty. Losses pay the oldest claim first, and a loss mints reward tokens to the trader who took it: one per USDC, two for the part that repays waiting winners. Stakers share up to 20% of realized losses in USDC, paid out when no claim is waiting and the pool still covers the maximum profit of open positions.

Positions, claims, price accounts, pool cash and the reward mint are all readable in Solana Explorer.

## How Solana Mobile is used

- **Official template, native screens.** `mobile/` was scaffolded with `npx solana-mobile@latest create` (the `expo-web3js-wallet` template; its untouched output is the first commit under `mobile/`). Every screen, chart and gesture after that is React Native written for this app. There is no WebView.
- **Mobile Wallet Adapter.** Connecting and every signature (open, close, stake, unstake, claim) go through Mobile Wallet Adapter: Seed Vault Wallet on a Seeker, any MWA wallet on another phone. The wallet signs and the app submits through the server's RPC proxy, so the phone needs no RPC endpoint of its own.
- **The same transactions as the web app.** `mobile/shared` re-exports `chain.mjs`, `index-math.mjs` and `web/format.mjs`, so instructions, the profit-and-loss estimate and number formatting are one implementation for the web app, the server and the phone.
- **Seeker.** The Wallet tab shows the wallet's `.skr` name and whether it holds a Seeker Genesis Token. The server reads both from Solana mainnet with `@solana-mobile/skr-domain` and `@solana-mobile/skr-genesis-token` (`seeker.mjs`). The **Seeker** starting point builds an index around SKR.
- **What a phone adds.** A notification when the price round of an order or a close arrives, haptics on fills and settlements, dragging across the backtest to read any hour, sharing an index as a QR code and scanning one with the camera, and `longtail://` links that open the app on an index.
- **No key in the APK.** The app holds one setting, the server's address. The CoinGecko key and the RPC endpoint stay on the server.
- **dApp Store.** The release APK is signed with a key used for nothing else, and the listing (name, descriptions, icon, banner, previews) is in `mobile/store/`.

## Numbers and risk

```
index move = Σ weightᵢ × (exitᵢ ÷ entryᵢ − 1), bounded to ±100%
raw PnL    = collateral × leverage × side × index move
profit cap = 90% × max(collateral, 10% of position size)
profit     = min(90% of positive raw PnL, profit cap)
```

- Collateral is 1–100 test USDC. Every eligible basket supports up to 10×. Above 10×, every leg must be BTC, ETH or SOL.
- With 10 test USDC at 1,000×, a 1% favorable move earns 90 test USDC before the payout queue. The maximum profit is 900 test USDC and the maximum loss is 10. The pool reserves the full 900 before accepting the order.
- Above 10×, the first valid two-minute mark with a raw loss of at least half the collateral liquidates the position and transfers its collateral to the pool. At 1,000×, that mark is a 0.05% adverse index move. Liquidation can occur during the 15-minute hold. The program processes marks in order, and skips a missing or unsynchronized round after its deadline.
- The pool starts without cash. It pays profits in settlement order as losing trades add funds. New orders stop if unpaid profit plus reserved maximum payouts exceeds pool cash by more than 1,000 test USDC. Close and repayment remain available.
- The Devnet oracle uses a trusted signer and CoinGecko observations. A move between two valid rounds can go unobserved. The ticket's live estimate uses the same integer arithmetic as settlement and historical charts show the index's performance.

## Verification

| Command | What it checks |
| --- | --- |
| `npm test` | Instruction encoding and size, CoinGecko parsing, caching and rate-limit handling, index and payoff math, faucet and request limits. |
| `npm run test:chain` | The compiled program in LiteSVM with synthetic prices: zero-seed trading, FIFO partial payments, reward minting, staking, refunds, replay protection, the 15-minute hold, 1,000× settlement and liquidation, and the estimate matching settlement. |
| `npm run test:browser` | With `npm run local` running: Chrome builds an index, opens and closes a position with a wallet adapter, then tries the demo wallet and a CoinGecko ranking. Allow about 20 minutes to exercise the full holding period. |
| `node --env-file=.local/validator/local.env scripts/smoke.mjs` | With `npm run local` running: a five-asset order through open, close and settlement at live prices. |

CI runs the unit tests, builds the app and both program binaries, and replays a two-trader FIFO scenario on a local validator, where it also compares the estimate with the settled amounts. `npm run test:chain` runs on macOS and arm64 Linux; LiteSVM aborts at startup on x86-64 Linux, which is why CI uses the validator instead.

## Built during the hackathon

Everything in this repository was written for [Long Tail: Seeker Mobile Apps with Coingecko Data](https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data); the first commit is dated 8 December 2026. The original requirements are in [docs/requirements.md](docs/requirements.md) (Japanese), and the Devnet deployment log is in [issue #1](https://github.com/deltaforesight/long-tail-index/issues/1).
