import assert from 'node:assert/strict';
import { createMintToInstruction } from '@solana/spl-token';
import { Keypair, SystemProgram, Transaction } from '@solana/web3.js';
import { chromium } from 'playwright-core';
import { ata, ensureAta, fixedUnits, poolKey, readPool, USDC } from '../chain.mjs';
import { chainConfig, readKeypair, sendFrom } from '../runtime.mjs';

const { connection, program, authority, local } = await chainConfig();
assert.ok(local, 'This browser test only supports a local validator.');
const origin = `http://127.0.0.1:${Number(process.env.PORT || 4328)}`;
const config = await fetch(`${origin}/api/config`).then(r => r.json());
const pool = poolKey(program, authority);
assert.deepEqual([config.local, config.program, config.pool], [true, program.toBase58(), pool.toBase58()]);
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
try {
  const page = await browser.newPage({ viewport: {width: 1280, height: 900} });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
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

  const waitText = (selector, expected, timeout = 20000) => page.waitForFunction(
    ({selector, expected}) => document.querySelector(selector)?.textContent.trim() === expected,
    {selector, expected}, {timeout});
  const getView = async () => {
    const response = await fetch(`${origin}/api/view?wallet=${owner}`);
    assert.ok(response.ok);
    return response.json();
  };

  await page.goto(origin);
  await waitText('#network', 'Local validator');
  await waitText('#order-label', 'Connect wallet');
  await page.locator('#open').click();
  await waitText('#balance', '5 USDC');
  await page.getByRole('button', {name: 'Replace asset', exact: true}).click();
  assert.equal(await page.getByLabel('Replace', {exact: true}).inputValue(), 'sp500-xstock');
  await page.getByLabel('Find CoinGecko assets').fill('solana');
  await page.getByRole('button', {name: 'SOL · Solana', exact: true}).click();
  assert.equal(await page.getByLabel('SOL weight', {exact: true}).inputValue(), '15');
  await waitText('#weight-total', '100%');
  await page.getByRole('button', {name: 'Remove SOL', exact: true}).click();
  await waitText('#asset-count', '4 assets');
  await waitText('#weight-total', '100%');
  await page.getByRole('button', {name: 'Add asset', exact: true}).click();
  await page.getByRole('button', {name: /^SPYX ·/}).click();
  await page.getByRole('button', {name: 'Equal weight', exact: true}).click();
  assert.equal(await page.getByLabel('BTC weight', {exact:true}).inputValue(), '20');
  await page.getByRole('button', {name: 'Reset demo index', exact: true}).click();
  await page.getByLabel('HYPE weight', {exact:true}).fill('21');
  await waitText('#weight-total', '101%');
  await waitText('#order-label', 'Set weights to 100%');
  assert.equal(await page.locator('#open').isEnabled(), false);
  await page.getByLabel('BTC weight', {exact:true}).fill('29');
  await waitText('#weight-total', '100%');
  await page.getByRole('radio', {name: 'Short', exact: true}).check();
  await page.getByRole('radio', {name: '2×', exact: true}).check();
  await page.getByRole('button', {name: 'Max', exact: true}).click();
  assert.equal(await page.getByLabel('Collateral', {exact: true}).inputValue(), '5');
  await page.locator('[data-margin="1"]').click();
  await waitText('#size', '2 USDC');
  await waitText('#order-label', 'Open short');

  await page.locator('#open').click({timeout: 45000});
  try {
    await waitText('#balance', '4 USDC');
  } catch (error) {
    const feedback = await page.locator('#feedback').textContent();
    throw new Error(`Collateral was not locked. ${feedback || 'No message in the trade ticket.'}`, {cause: error});
  }
  await page.getByRole('button', {name: 'Close', exact: true}).waitFor({timeout: roundMs * 2 + 45000});
  const entry = (await getView()).positions[0];
  assert.equal(entry.status, 1);
  assert.equal(entry.long, false);
  assert.equal(entry.leverage, 2);
  assert.deepEqual(entry.weights, [2100, 2900, 2000, 1500, 1500]);
  assert.equal(BigInt(entry.margin), margin);
  await page.getByRole('button', {name: 'Close', exact: true}).click();
  await page.getByText('Settled', {exact: true}).waitFor({timeout: roundMs * 4 + 45000});
  const settled = await getView();
  const position = settled.positions[0];
  assert.equal(position.status, 3);
  assert.ok(position.exit.every(price => BigInt(price) > 0n));
  assert.equal(signedCount, 2);
  const remaining = collateral - margin + BigInt(position.returned) + BigInt(position.claim?.paid ?? 0);
  assert.equal(BigInt(settled.units), remaining);
  const format = value => new Intl.NumberFormat('en-US', {maximumFractionDigits:6}).format(Number(value) / 1_000_000) + ' USDC';
  await waitText('#balance', format(remaining));
  assert.ok(await page.getByText(`Returned ${format(position.returned)}`, {exact:true}).isVisible());

  await page.setViewportSize({width: 390, height: 844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  assert.ok(await page.getByRole('heading', {name: 'Positions'}).isVisible());
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({owner, position: position.key, before: String(collateral),
    afterDebit: String(collateral - margin), returned: position.returned, afterSettlement: settled.units,
    queuedProfit: position.claim?.remaining ?? '0', rewardTokens: position.reward, signedCount}));
} finally {
  await browser.close();
}
