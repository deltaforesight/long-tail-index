#!/usr/bin/env bash
# Starts the whole backend on this machine for the Android end-to-end run: a local validator with the
# program loaded, an empty pool with 60-second rounds, and server.mjs (keeper, API, RPC proxy, faucet).
# Run from the repository root after `npm ci`, `npm run build` and `npm run build:program`.
set -euo pipefail
logs="${1:-.local/e2e-logs}"
mkdir -p "$logs"
node scripts/local-fixture.mjs
nohup solana-test-validator --ledger .local/validator/ledger --reset --bind-address 127.0.0.1 --quiet \
  --account 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU .local/validator/usdc-account.json \
  --bpf-program "$(solana-keygen pubkey .local/validator/program.json)" program/target/deploy/index_pool.so \
  > "$logs/validator.log" 2>&1 &
for attempt in $(seq 1 60); do
  if solana cluster-version --url localhost > /dev/null 2>&1; then break; fi
  sleep 1
done
solana airdrop 5 "$(solana-keygen pubkey .local/validator/authority.json)" --url localhost
solana airdrop 5 "$(solana-keygen pubkey .local/validator/oracle.json)" --url localhost
# A round must leave the keeper time to see an observation made after the round began and publish it
# for five assets before the round's deadline; 30 seconds is too short on a busy runner.
ROUND_SECONDS=60 node --env-file=.local/validator/local.env scripts/initialize.mjs
# MARKET=synthetic (the default) replaces CoinGecko with mobile/e2e/fake-coingecko.mjs, so the run needs
# no API key and no public rate limit. MARKET=live keeps the real API (a key in the environment is used).
if [ "${MARKET:-synthetic}" = live ]; then
  nohup node --env-file=.local/validator/local.env server.mjs > "$logs/server.log" 2>&1 &
else
  COINGECKO_DEMO_API_KEY=synthetic nohup node --import ./mobile/e2e/fake-coingecko.mjs \
    --env-file=.local/validator/local.env server.mjs > "$logs/server.log" 2>&1 &
fi
for attempt in $(seq 1 30); do
  if curl --silent --fail http://127.0.0.1:4328/healthz > /dev/null; then
    curl --silent http://127.0.0.1:4328/api/config
    echo
    exit 0
  fi
  sleep 1
done
echo 'The server did not start.' >&2
cat "$logs/server.log" >&2
exit 1
