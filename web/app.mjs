import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { claimRewardsIx, closeIx, ensureAta, fixedUnits, openIx, positionKey, PRESET,
  PRICE_UNIT, rewardKey, stakeIx, SUPPLY_UNIT } from '../chain.mjs';

const $ = id => document.getElementById(id);
const config = { program: null, pool: null, mint: null, local: false };
const connection = new Connection(new URL('/rpc', location.origin).href, 'confirmed');
let legs = PRESET.map(x => ({...x}));
const names = new Map(PRESET.map(x => [x.id, x]));
let quote = {};
let wallet = null;
let provider = null;
let state = null;
let busy = false;
let refreshing = false;
let lastPriceFetch = 0;

const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
const usd = n => number.format(Number(BigInt(n)) / Number(SUPPLY_UNIT)) + ' USDC';
const units = n => number.format(Number(BigInt(n)) / Number(SUPPLY_UNIT));
const stamp = n => new Date(n * 1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'});
const date = n => new Date(n * 1000).toLocaleString();
const element = (tag, text = '', klass = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = klass;
  return node;
};
const talk = message => { $('feedback').textContent = message; };
function explorer(kind, value) {
  return config.local ? '' : 'https://explorer.solana.com/' + kind + '/' + value + '?cluster=devnet';
}
async function api(path, params = {}) {
  const res = await fetch(path + '?' + new URLSearchParams(params));
  const payload = await res.json();
  if (!res.ok) throw Error(payload.error || 'Request failed.');
  return payload;
}
const totalWeight = () => legs.reduce((total, x) => total + x.weight, 0);

function updateSummary() {
  const total = totalWeight();
  $('weight-total').textContent = number.format(total / 100) + '%';
  $('weight-total').classList.toggle('warning', total !== 10000);
  const stake = Math.max(0, Number($('margin').value) || 0);
  $('max-loss').textContent = number.format(stake) + ' USDC';
  $('max-profit').textContent = number.format(stake * .9) + ' USDC';
  const ready = legs.every(x => quote[x.id]?.liquid && Date.now() / 1000 - quote[x.id].updated <= 300);
  $('open').disabled = busy || !config.program || !wallet || total !== 10000 || legs.length < 2 || !ready;
}

async function updateQuotes(force = false) {
  const ids = legs.map(x => x.id).join(',');
  if (!ids || (!force && Date.now() - lastPriceFetch < 18_000)) return;
  lastPriceFetch = Date.now();
  try {
    const data = await api('/api/prices', {ids});
    if (legs.map(x => x.id).join(',') !== ids) return;
    quote = data;
    const times = legs.map(x => data[x.id]?.updated).filter(Boolean);
    $('price-status').textContent = times.length === legs.length
      ? 'CoinGecko · oldest price ' + stamp(Math.min(...times))
      : 'Waiting for prices for every asset';
  } catch {
    quote = {};
    $('price-status').textContent = 'CoinGecko prices are temporarily unavailable.';
  }
  for (const row of $('assets').children) {
    const current = quote[row.dataset.id];
    row.children[1].textContent = current ? number.format(current.usd) : '—';
    row.children[1].title = current ? 'Updated ' + date(current.updated) : '';
  }
  updateSummary();
}

function renderAssets() {
  $('assets').replaceChildren(...legs.map(leg => {
    const row = element('tr');
    row.dataset.id = leg.id;
    const asset = element('td');
    asset.append(element('strong', leg.symbol), element('small', leg.name));
    const price = element('td', quote[leg.id] ? number.format(quote[leg.id].usd) : '—');
    const weight = element('input');
    weight.type = 'number';
    weight.min = '.01'; weight.max = '100'; weight.step = '.01';
    weight.value = String(leg.weight / 100);
    weight.setAttribute('aria-label', leg.symbol + ' weight');
    weight.oninput = () => { leg.weight = Math.round(Number(weight.value) * 100); updateSummary(); };
    const weightCell = element('td');
    weightCell.append(weight);
    const remove = element('button', 'Remove', 'quiet');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + leg.symbol);
    remove.onclick = () => {
      legs = legs.filter(x => x.id !== leg.id);
      renderAssets();
      void updateQuotes(true);
    };
    const removeCell = element('td');
    removeCell.append(remove);
    row.append(asset, price, weightCell, removeCell);
    return row;
  }));
  updateSummary();
}

const stages = ['Entry requested', 'Open', 'Close requested', 'Settled', 'Entry refunded'];
function renderPositions() {
  const list = $('positions');
  if (!wallet || !state?.positions?.length) {
    list.replaceChildren(element('p', wallet ? 'No positions yet.' : 'Connect a wallet to see your positions.', 'fine'));
    return;
  }
  list.replaceChildren(...state.positions.map(position => {
    const box = element('article', '', 'position');
    const header = element('div','', 'row position-top');
    const symbols = position.assets.map(id => names.get(id)?.symbol ?? id).join(' / ');
    header.append(element('strong', (position.long ? 'Long' : 'Short') + ' ' + position.leverage + '× · ' + symbols),
      element('span', stages[position.status]));
    box.append(header);
    const link = explorer('address', position.key);
    if (link) {
      const details = element('a', 'On-chain position', 'fine');
      details.href = link;
      details.target = '_blank';
      details.rel = 'noopener';
      box.append(details);
    }
    box.append(element('p', 'Collateral ' + usd(position.margin), 'fine'));
    if (position.status === 0 || position.status === 2) {
      box.append(element('p', 'Price round ' + date(position.status === 0 ? position.openRound : position.closeRound), 'fine'));
    }
    if (position.status === 3 || position.status === 4) {
      const paid = position.claim?.paid ?? '0';
      const awaiting = position.claim?.remaining ?? '0';
      let note = 'Returned ' + usd(position.returned) + ' · Profit paid ' + usd(paid) + ' · Waiting ' + usd(awaiting);
      if (BigInt(position.reward) > 0n) note += ' · Rewards minted ' + units(position.reward);
      box.append(element('p', note, 'fine'));
    }
    if (position.status === 1) {
      const close = element('button','Request close','quiet'); close.type = 'button';
      close.disabled = busy;
      close.onclick = () => void transact(() => [closeIx(config.program, config.pool, wallet, new PublicKey(position.key))], 'Close requested. Watch the next price round.');
      box.append(close);
    }
    if (position.status !== 0 && position.status !== 4) {
      let html = position.assets.map((id, i) => (names.get(id)?.symbol ?? id) + ' entry $'
        + number.format(Number(position.entry[i]) / PRICE_UNIT)
        + (position.exit[i] === '0' ? '' : ' → $' + number.format(Number(position.exit[i]) / PRICE_UNIT)));
      box.append(element('p',html.join(' · '),'fine'));
    }
    return box;
  }));
}

function renderState() {
  if (!state) return;
  $('cash').textContent = usd(state.cash);
  $('queued').textContent = usd(state.pool.owed);
  $('exposure').textContent = usd(state.pool.commitment);
  $('balance').textContent = wallet ? usd(state.units) : '—';
  $('reward').textContent = wallet ? units(state.rewardUnits) : '—';
  $('staked').textContent = wallet ? units(state.staked) : '—';
  $('available').textContent = wallet ? usd(state.available) : '—';
  $('stake').disabled = busy || !wallet || BigInt(state.rewardUnits) === 0n;
  $('unstake').disabled = busy || !wallet || BigInt(state.staked) === 0n;
  $('claim').disabled = busy || !wallet || BigInt(state.available) === 0n;
  renderPositions();
  updateSummary();
}

async function refresh() {
  if (refreshing || !config.program) return;
  refreshing = true;
  const owner = wallet?.toBase58();
  try {
    const next = await api('/api/view', owner ? {wallet:owner} : {});
    if (owner === wallet?.toBase58()) {
      state = next;
      renderState();
    }
    await updateQuotes();
  } catch (error) { talk(error.message); }
  finally { refreshing = false; }
}

async function confirm(signature, height) {
  for (let count = 0; count < 45; count++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw Error('Transaction failed on Solana.');
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return;
    if (count % 5 === 0 && await connection.getBlockHeight() > height) throw Error('Transaction expired.');
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  throw Error('Confirmation is still pending. Check your latest transaction before retrying.');
}

async function transact(make, complete) {
  if (busy || !wallet || !provider) return;
  busy = true; renderState();
  try {
    const instructions = make();
    const latest = await connection.getLatestBlockhash();
    const tx = new Transaction({ feePayer: wallet, blockhash: latest.blockhash,
      lastValidBlockHeight: latest.lastValidBlockHeight }).add(...instructions);
    talk('Confirm the transaction in your wallet.');
    const signed = await provider.signTransaction(tx);
    const signature = await connection.sendRawTransaction(signed.serialize(), {maxRetries:3});
    const link = explorer('tx', signature);
    if (link) { $('last-transaction').href = link; $('last-transaction').hidden = false; }
    talk('Waiting for Solana confirmation.');
    await confirm(signature, latest.lastValidBlockHeight);
    talk(complete);
  } catch (error) { talk(String(error.message).split('\n')[0]); }
  finally { busy = false; renderState(); void refresh(); }
}

$('connect').onclick = async () => {
  if (wallet) return;
  try {
    provider = window.phantom?.solana ?? window.solflare ?? window.solana;
    if (!provider?.connect || !provider?.signTransaction) throw Error('Open this page with Phantom or Solflare installed.');
    const result = await provider.connect();
    wallet = new PublicKey((result.publicKey ?? provider.publicKey).toString());
    $('connect').textContent = wallet.toBase58().slice(0, 5) + '…' + wallet.toBase58().slice(-4);
    void refresh();
  } catch (error) { talk(error.message); }
};
$('preset').onclick = () => {
  legs = PRESET.map(x => ({...x}));
  $('search-results').replaceChildren();
  renderAssets();
  void updateQuotes(true);
};
$('search').onsubmit = async event => {
  event.preventDefault();
  try {
    const list = await api('/api/search', {q:$('query').value});
    $('search-results').replaceChildren(...list.map(coin => {
      names.set(coin.id, coin);
      const button = element('button', coin.symbol + ' · ' + coin.name, 'quiet');
      button.type = 'button';
      button.onclick = () => {
        if (legs.length >= 5) { talk('An index can contain five assets. Remove one before adding another.'); return; }
        if (legs.some(x => x.id === coin.id)) return;
        legs.push({...coin, weight: 0});
        renderAssets(); void updateQuotes(true);
      };
      return button;
    }));
  } catch (error) { talk(error.message); }
};
$('margin').oninput = updateSummary;
$('ticket').onsubmit = event => {
  event.preventDefault();
  void transact(() => {
    const margin = fixedUnits($('margin').value);
    if (margin < SUPPLY_UNIT || margin > 100n * SUPPLY_UNIT) throw Error('Enter 1–100 test USDC.');
    if (BigInt(state?.units ?? '0') < margin) throw Error(config.local ? 'Add local test USDC to this wallet.' : 'Add test USDC to this wallet on Devnet.');
    let nonce = crypto.getRandomValues(new BigUint64Array(1))[0];
    const position = positionKey(config.program, config.pool, wallet, nonce);
    const long = new FormData($('ticket')).get('side') === 'long';
    return [ensureAta(wallet, position), openIx(config.program, config.pool, wallet,
      {nonce, margin, leverage:Number($('leverage').value), long, legs})];
  }, 'Collateral locked. Waiting for the next entry round.');
};
for (const action of ['stake','unstake']) {
  $(action).onclick = () => void transact(() => {
    const amount = fixedUnits($('stake-amount').value);
    if (amount === 0n) throw Error('Enter a positive token amount.');
    return [ensureAta(wallet, wallet, rewardKey(config.program, config.pool)),
      stakeIx(config.program, config.pool, wallet, amount, action === 'unstake')];
  }, action === 'stake' ? 'Rewards staked.' : 'Rewards returned to wallet.');
}
$('claim').onclick = () => void transact(() => [ensureAta(wallet, wallet),
  claimRewardsIx(config.program, config.pool, wallet)], 'Distributed USDC received.');

renderAssets();
try {
  const settings = await api('/api/config');
  Object.assign(config,{ program:new PublicKey(settings.program), pool:new PublicKey(settings.pool),
    mint:new PublicKey(settings.mint), local:settings.local });
  if (config.local) {
    $('network').textContent = 'Local validator';
    $('settlement-asset').textContent = 'local test USDC';
  }
  const link = explorer('address', config.pool.toBase58());
  if (link) { $('pool-link').href = link; $('pool-link').hidden = false; }
  await refresh();
  setInterval(refresh, 7000);
} catch (error) { talk(error.message); }
