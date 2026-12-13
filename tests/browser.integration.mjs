// Drives the real page in Chrome against a local validator: an extension-style wallet opens,
// closes and settles a custom index, then a fresh visitor tries the demo wallet and the faucet.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createMintToInstruction } from '@solana/spl-token';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { chromium } from 'playwright-core';
import { ata, ensureAta, fixedUnits, poolKey, readPool, settlePnl, USDC } from '../chain.mjs';
import { chainConfig, readKeypair, sendFrom } from '../runtime.mjs';

const { connection, program, authority, local } = await chainConfig();
assert.ok(local, 'This browser test only supports a local validator.');
const origin = `http://127.0.0.1:${Number(process.env.PORT || 4328)}`;
const config = await fetch(`${origin}/api/config`).then(r => r.json());
const pool = poolKey(program, authority);
assert.deepEqual([config.local, config.program, config.pool], [true, program.toBase58(), pool.toBase58()]);
assert.ok(config.faucet, 'The local server should offer the demo faucet.');
const roundMs = readPool((await connection.getAccountInfo(pool)).data).interval * 1000;
const sponsor = await readKeypair(process.env.AUTHORITY_KEYPAIR);
const trader = Keypair.generate();
const owner = trader.publicKey.toBase58();
const collateral = fixedUnits('5');
const margin = fixedUnits('1');
await sendFrom(connection, sponsor, SystemProgram.transfer({
  fromPubkey: authority, toPubkey: trader.publicKey, lamports: 20_000_000,
}), ensureAta(authority, trader.publicKey), createMintToInstruction(USDC, ata(trader.publicKey), authority, collateral));

const launch = process.env.BROWSER_EXECUTABLE
  ? { executablePath: process.env.BROWSER_EXECUTABLE }
  : { channel: 'chrome' };
const browser = await chromium.launch(launch);
const format = value => new Intl.NumberFormat('en-US', {maximumFractionDigits:6}).format(Number(value) / 1_000_000) + ' USDC';
const watch = page => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  return errors;
};
const waiter = page => (selector, expected, timeout = 20000) => page.waitForFunction(
  ({selector, expected}) => document.querySelector(selector)?.textContent.trim() === expected,
  {selector, expected}, {timeout});

try {
  const page = await browser.newPage({ viewport: {width: 1280, height: 900} });
  const pageErrors = watch(page);
  let signedCount = 0;
  await page.exposeFunction('signLocalTestTransaction', bytes => {
    const tx = Transaction.from(Buffer.from(bytes));
    assert.ok(tx.feePayer.equals(trader.publicKey), 'Unexpected fee payer for browser transaction.');
    assert.ok(tx.instructions.some(ix => ix.programId.equals(program)), 'Expected the index program instruction.');
    tx.partialSign(trader);
    signedCount++;
    return [...tx.signature];
  });
  // The browser sees a wallet adapter, while Node keeps the disposable signing key.
  await page.addInitScript(publicKey => {
    window.phantom = {solana: {
      async connect() { return {publicKey}; },
      async signTransaction(tx) {
        const bytes = tx.serialize({requireAllSignatures: false, verifySignatures: false});
        const signature = await window.signLocalTestTransaction([...bytes]);
        tx.addSignature(tx.feePayer, new Uint8Array(signature));
        return tx;
      },
    }};
  }, owner);
  const waitText = waiter(page);
  const getView = async () => {
    const response = await fetch(`${origin}/api/view?wallet=${owner}`);
    assert.ok(response.ok);
    return response.json();
  };

  await page.goto(origin);
  await waitText('#network', 'Local validator');
  await waitText('#order-label', 'Connect wallet');
  await page.locator('#open').click();
  await page.locator('#wallet-options button', {hasText: 'Phantom'}).click();
  await waitText('#balance', '5 USDC');

  // The Seeker preset loads its logos before the user applies it.
  await page.route(/^https:\/\/(?:coin-images|assets)\.coingecko\.com\//, route =>
    route.fulfill({path: fileURLToPath(new URL('../web/icon.png', import.meta.url)), contentType: 'image/png'}));
  await page.locator('#build-index').click();
  await page.getByRole('button', {name: 'Seeker', exact: true}).click();
  await page.waitForFunction(() => document.querySelectorAll('#search-results .asset-mark img').length === 4);
  await page.locator('#use-preset').click();
  assert.equal(await page.locator('#builder-weight-list .asset-mark img').count(), 4);
  await page.getByRole('button', {name: 'Cancel index editing'}).click();

  // Walk through creation, cancel the draft, then edit the active index.
  await page.locator('#build-index').click();
  assert.equal(await page.locator('#builder-next').isEnabled(), false);
  await page.getByRole('checkbox', {name: 'BTC · Bitcoin', exact: true}).click();
  assert.equal(await page.locator('#builder-next').isEnabled(), false);
  await page.getByRole('searchbox', {name: 'Search assets'}).fill('solana');
  await page.getByRole('checkbox', {name: 'SOL · Solana', exact: true}).click();
  await waitText('#builder-selected-count', '2 selected');
  await page.locator('#builder-next').click();
  assert.deepEqual(await page.locator('.builder-weight-field').allTextContents(), ['50%', '50%']);
  await page.locator('#builder-custom').click();
  await page.getByLabel('BTC weight', {exact:true}).fill('60');
  await waitText('#builder-total', '110%');
  assert.equal(await page.locator('#builder-apply').isEnabled(), false);
  await page.getByLabel('SOL weight', {exact:true}).fill('40');
  await page.locator('#builder-back').click();
  await page.locator('#builder-next').click();
  assert.equal(await page.getByLabel('SOL weight', {exact:true}).inputValue(), '40');
  await page.getByRole('button', {name: 'Cancel index editing'}).click();
  await waitText('#asset-count', '5 assets');

  await page.locator('#edit-index').click();
  await page.locator('#builder-next').click();
  await page.getByLabel('HYPE weight', {exact:true}).fill('21');
  await waitText('#builder-total', '101%');
  assert.equal(await page.locator('#builder-apply').isEnabled(), false);
  await waitText('#weight-total', '100%');
  await page.getByLabel('BTC weight', {exact:true}).fill('29');
  await page.locator('#builder-apply').click();
  await waitText('#weight-total', '100%');

  // The backtest follows the index, and the risk box states the caps before anything is signed.
  await page.waitForFunction(() => /%$/.test(document.querySelector('#stat-return')?.textContent ?? '')
    && document.querySelectorAll('#chart svg path').length > 2, null, {timeout: 120000});
  await page.getByRole('radio', {name: 'Short', exact: true}).check();
  await page.getByRole('radio', {name: '2×', exact: true}).check();
  await page.getByRole('button', {name: 'Max collateral', exact: true}).click();
  assert.equal(await page.getByLabel('Collateral', {exact: true}).inputValue(), '5');
  await page.locator('[data-margin="1"]').click();
  await waitText('#size', '2 USDC');
  await waitText('#max-loss', '−1 USDC');
  await waitText('#max-profit', '+0.9 USDC');
  await waitText('#max-loss-at', 'if the index rises 50%');
  await waitText('#order-label', 'Open short');

  await page.locator('#open').click({timeout: 45000});
  try {
    await waitText('#balance', '4 USDC');
  } catch (error) {
    const feedback = await page.locator('#toasts').textContent();
    throw new Error(`Collateral was not locked. ${feedback || 'No message on the page.'}`, {cause: error});
  }
  await page.getByRole('button', {name: 'Queue close', exact: true}).waitFor({timeout: roundMs * 2 + 45000});
  const entry = (await getView()).positions[0];
  assert.ok(entry.activatedAt >= entry.openRound);
  assert.equal(entry.status, 1);
  assert.equal(entry.long, false);
  assert.equal(entry.leverage, 2);
  assert.deepEqual(entry.weights, [2100, 2900, 2000, 1500, 1500]);
  assert.equal(BigInt(entry.margin), margin);

  // Editing the next index must leave the open position's original allocation intact.
  await page.locator('#build-index').click();
  await page.getByRole('checkbox', {name: 'BTC · Bitcoin', exact: true}).click();
  await page.getByRole('checkbox', {name: 'HYPE · Hyperliquid', exact: true}).click();
  await page.locator('#builder-next').click();
  await page.locator('#builder-apply').click();
  await waitText('#asset-count', '2 assets');
  assert.deepEqual((await getView()).positions[0].weights, entry.weights);
  await page.getByRole('button', {name: 'Queue close', exact: true}).click();
  await page.locator('.status-badge', {hasText: 'Close queued'}).waitFor();
  const queued = (await getView()).positions[0];
  assert.ok(queued.closeRound >= entry.activatedAt + 900);
  await page.locator('.status-badge', {hasText: 'Settled'}).waitFor({timeout: 900000 + roundMs * 4 + 45000});
  const settled = await getView();
  const position = settled.positions[0];
  assert.equal(position.status, 3);
  assert.ok(position.exit.every(price => BigInt(price) > 0n));
  assert.equal(signedCount, 2);
  const realized = BigInt(position.returned) - margin + BigInt(position.profit);
  assert.equal(realized, settlePnl(position), 'The settled amount should equal the estimate from the published prices.');
  const remaining = collateral - margin + BigInt(position.returned) + BigInt(position.claim?.paid ?? 0);
  assert.equal(BigInt(settled.units), remaining);
  await waitText('#balance', format(remaining));
  await page.locator('.position-details summary').first().click();
  assert.ok(await page.locator('.settlement dd', {hasText: format(position.returned)}).first().isVisible());
  assert.ok(await page.locator('.leg-table tfoot', {hasText: 'Index move'}).isVisible());

  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  assert.ok(await page.getByRole('heading', {name: 'Positions'}).isVisible());
  assert.deepEqual(pageErrors, []);

  // A visitor without an extension: the demo wallet is funded by the faucet and can start from a CoinGecko ranking.
  const visitor = await (await browser.newContext({ viewport: {width: 1280, height: 900} })).newPage();
  const visitorErrors = watch(visitor);
  const visitorText = waiter(visitor);
  await visitor.goto(origin);
  await visitor.locator('#connect').click();
  await visitor.locator('#wallet-options button', {hasText: 'Demo wallet'}).click();
  await visitorText('#balance', format(config.faucet.usdc), 45000);
  await visitorText('#order-label', 'Open long', 60000);
  const demo = (await visitor.locator('#connect').getAttribute('aria-label')).replace('Wallet ', '');
  assert.ok(await connection.getBalance(new PublicKey(demo)) >= config.faucet.sol);
  await visitor.locator('#build-index').click();
  await visitor.locator('#picker-themes .chip', {hasText: 'Trending'}).click();
  await visitor.locator('#use-preset').click({timeout: 45000});
  await visitor.locator('#builder-apply').click();
  await visitorText('#weight-total', '100%');
  const count = Number((await visitor.locator('#asset-count').textContent()).split(' ')[0]);
  assert.ok(count >= 2 && count <= 5);
  assert.deepEqual(visitorErrors, []);

  // Applying changes to a linked index makes the edited allocation survive a reload.
  const shared = await browser.newPage();
  const sharedErrors = watch(shared);
  const linked = new URL(origin);
  linked.searchParams.set('i', 'bitcoin~6000,solana~4000');
  linked.searchParams.set('source', 'test');
  linked.hash = 'trade';
  await shared.goto(linked.href);
  const linkedText = waiter(shared);
  await linkedText('[data-id="bitcoin"] .index-weight', '60%');
  await shared.locator('#edit-index').click();
  await shared.locator('#builder-next').click();
  await shared.getByLabel('BTC weight', {exact:true}).fill('45');
  await shared.getByLabel('SOL weight', {exact:true}).fill('55');
  await shared.locator('#builder-apply').click();
  const applied = new URL(shared.url());
  assert.equal(applied.searchParams.has('i'), false);
  assert.equal(applied.searchParams.get('source'), 'test');
  assert.equal(applied.hash, '#trade');
  await shared.reload();
  await linkedText('[data-id="bitcoin"] .index-weight', '45%');
  await linkedText('[data-id="solana"] .index-weight', '55%');
  await shared.setViewportSize({width: 320, height: 700});
  assert.equal(await shared.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  assert.deepEqual(sharedErrors, []);

  console.log(JSON.stringify({owner, position: position.key, before: String(collateral),
    afterDebit: String(collateral - margin), returned: position.returned, realized: String(realized),
    afterSettlement: settled.units, queuedProfit: position.claim?.remaining ?? '0', rewardTokens: position.reward,
    signedCount, demoWallet: demo, trendingAssets: count}));
} finally {
  await browser.close();
}
