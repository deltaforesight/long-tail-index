import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { claimRewardsIx, closeIx, ensureAta, fixedUnits, openIx, positionKey, PRESET,
  PRICE_UNIT, rewardKey, stakeIx, SUPPLY_UNIT } from '../chain.mjs';

const $ = id => document.getElementById(id);
const config = { program: null, pool: null, local: false };
const connection = new Connection(new URL('/rpc', location.origin).href, 'confirmed');
const names = new Map(PRESET.map(asset => [asset.id, asset]));
const colors = ['#bc9bff', '#ffc085', '#8be9bb', '#8fb6ff', '#f8a5d0'];
const presetColors = new Map(PRESET.map((asset, i) => [asset.id, colors[i]]));
const assetDialog = $('asset-dialog');
const walletDialog = $('wallet-dialog');
const maxMargin = 100n * SUPPLY_UNIT;
const number = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
const displayUnits = value => number.format(Number(BigInt(value)) / Number(SUPPLY_UNIT));
const usd = value => displayUnits(value) + ' USDC';
const priceText = value => '$' + number.format(value);
const stamp = value => new Date(value * 1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'});
const el = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};
const pick = name => new FormData($('ticket')).get(name);
let legs = PRESET.map(asset => ({...asset}));
let quotes = {};
let state = null;
let wallet = null;
let provider = null;
let walletConnecting = false;
let busy = false;
let refreshing = false;
const walletListeners = new WeakSet();
let priceRequest = 0;
let quoteStatus = 'Loading prices';
let searchRequest = 0;
let searchTimer;
let feedbackTimer;
let positionsKey;

function talk(text, error = false) {
  clearTimeout(feedbackTimer);
  $('feedback').textContent = text;
  $('feedback').toggleAttribute('data-error', error);
  if (text) feedbackTimer = setTimeout(() => { $('feedback').textContent = ''; }, 6500);
}
function actionError(error) {
  const message = String(error.message).split('\n')[0];
  if (error.code === 4001 || /user rejected|declined/i.test(message)) return 'Signature cancelled';
  if (/insufficient lamports|insufficient funds for fee|no record of a prior credit/i.test(message)) return 'Add test SOL';
  if (/simulation failed|failed to send transaction/i.test(message)) return 'Transaction failed';
  return message;
}
function explorer(kind, value) {
  return config.local ? '' : 'https://explorer.solana.com/' + kind + '/' + value + '?cluster=devnet';
}
function explorerLink(node, kind, value) {
  const url = explorer(kind, value);
  node.hidden = !url;
  if (url) node.href = url;
}
async function api(path, params = {}) {
  const query = new URLSearchParams(params).toString();
  const res = await fetch(path + (query ? '?' + query : ''));
  const payload = await res.json();
  if (!res.ok) throw Error(payload.error || 'Connection unavailable');
  return payload;
}
function amount(value) {
  try { return fixedUnits(value); } catch { return 0n; }
}
function assetColor(id) {
  return presetColors.get(id) ?? colors[[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % colors.length];
}
function assetIdentity(asset, container) {
  const mark = el('span', asset.symbol === 'BTC' ? '₿' : asset.symbol.slice(0, 2), 'asset-mark');
  mark.setAttribute('aria-hidden','true');
  mark.style.setProperty('--asset-color', assetColor(asset.id));
  const name = el('span', '', 'asset-name');
  name.append(el('strong', asset.symbol, 'asset-symbol'), el('small', asset.name));
  container.append(mark, name);
  return container;
}
const sumWeights = () => legs.reduce((sum, asset) => sum + asset.weight, 0);
const readyQuote = quote => quote?.liquid && Date.now() / 1000 - quote.updated <= 300;

function renderAllocation() {
  const total = sumWeights();
  $('weight-total').textContent = number.format(total / 100) + '%';
  $('weight-total').classList.toggle('warning', total !== 10000);
  $('asset-count').textContent = `${legs.length} ${legs.length === 1 ? 'asset' : 'assets'}`;
  $('add-asset-label').textContent = legs.length === 5 ? 'Replace asset' : 'Add asset';
  $('add-asset-icon').textContent = legs.length === 5 ? '↔' : '+';
  $('equal-weight').disabled = !legs.length;
  let angle = 0;
  const stops = [];
  const segments = [];
  const displayTotal = Math.max(10000, total);
  for (const asset of legs.filter(asset => asset.weight > 0)) {
    const next = angle + asset.weight * 100 / displayTotal;
    const color = assetColor(asset.id);
    stops.push(`${color} ${angle}% ${next}%`);
    angle = next;
    const segment = el('button', asset.weight * 100 / displayTotal >= 10 ? asset.symbol : '', 'allocation-segment');
    segment.type = 'button';
    segment.title = `${asset.symbol} · ${number.format(asset.weight / 100)}%`;
    segment.setAttribute('aria-label', `Edit ${segment.title}`);
    segment.style.setProperty('--asset-color', color);
    segment.style.flex = String(asset.weight);
    segment.onclick = () => document.getElementById('weight-' + asset.id)?.focus();
    segments.push(segment);
  }
  if (total < 10000) {
    stops.push(`var(--track) ${angle}% 100%`);
    const unallocated = el('span');
    unallocated.style.flex = String(10000 - total);
    segments.push(unallocated);
  }
  $('allocation-ring').style.backgroundImage = `conic-gradient(${stops.join(', ')})`;
  $('allocation-bar').replaceChildren(...segments);
}

function renderOrder() {
  const margin = amount($('margin').value);
  $('size').textContent = usd(margin * BigInt(pick('leverage')));
  const available = BigInt(state?.units ?? 0);
  $('balance').textContent = wallet && state ? usd(available) : '—';
  document.querySelector('[data-margin="max"]').disabled = !wallet || available < SUPPLY_UNIT;
  const issue = legs.length < 2 ? 'Add at least 2 assets'
    : sumWeights() !== 10000 || legs.some(leg => leg.weight < 1) ? 'Set weights to 100%'
    : !legs.every(leg => readyQuote(quotes[leg.id])) ? 'Prices unavailable'
    : margin < SUPPLY_UNIT || margin > maxMargin ? 'Enter 1–100 USDC'
    : state && available < margin ? 'Insufficient USDC' : '';
  const action = pick('side') === 'long' ? 'Open long' : 'Open short';
  $('order-label').textContent = busy ? 'Confirming…' : walletConnecting ? 'Connecting…'
    : !wallet ? 'Connect wallet' : !state ? 'Loading balance…' : issue || action;
  $('open').disabled = busy || walletConnecting || !config.program || Boolean(wallet && (!state || issue));
  $('connect').disabled = busy || walletConnecting;
  const round = $('order-round');
  const interval = state?.pool.interval;
  round.hidden = !interval || Boolean(issue);
  if (interval) round.textContent = 'Next round · ' + stamp((Math.floor(Date.now() / 1000 / interval) + 1) * interval);
}

function renderPrices() {
  const live = legs.length > 0 && legs.every(leg => readyQuote(quotes[leg.id]));
  $('price-status').textContent = live ? 'CoinGecko live' : quoteStatus;
  $('feed-dot').toggleAttribute('data-live', live);
  for (const row of $('assets').rows) {
    const quote = quotes[row.dataset.id];
    const cell = row.cells[1];
    cell.textContent = quote ? priceText(quote.usd) : '—';
    cell.title = quote ? 'CoinGecko · ' + new Date(quote.updated * 1000).toLocaleString() : '';
    cell.toggleAttribute('data-stale', !readyQuote(quote));
  }
  renderOrder();
}
async function updateQuotes() {
  const request = ++priceRequest;
  const ids = legs.map(asset => asset.id).join(',');
  if (!ids) { quoteStatus = 'CoinGecko'; renderPrices(); return; }
  try {
    const result = await api('/api/prices', {ids});
    if (request !== priceRequest) return;
    quotes = result;
    quoteStatus = 'Prices unavailable';
  } catch {
    if (request !== priceRequest) return;
    quotes = {};
    quoteStatus = 'Prices unavailable';
  }
  renderPrices();
}

function renderAssets() {
  $('assets').replaceChildren(...legs.map(asset => {
    const row = el('tr');
    row.dataset.id = asset.id;
    const identity = assetIdentity(asset, el('button', '', 'asset-identity'));
    identity.type = 'button';
    identity.setAttribute('aria-label', 'Replace ' + asset.symbol);
    identity.onclick = () => openAssetPicker(asset.id);
    const idCell = el('td');
    idCell.append(identity);
    const price = el('td', '—', 'asset-price');
    const input = el('input');
    Object.assign(input, {id:'weight-' + asset.id, type:'number', inputMode:'decimal', min:'0.01', max:'100', step:'0.01', value:String(asset.weight / 100)});
    input.setAttribute('aria-label', asset.symbol + ' weight');
    input.oninput = () => {
      asset.weight = Math.max(0, Math.min(10000, Math.round(Number(input.value) * 100)));
      renderAllocation(); renderOrder();
    };
    input.onchange = () => { input.value = String(asset.weight / 100); };
    const weightBox = el('span', '', 'weight-box');
    const suffix = el('span','%');
    suffix.setAttribute('aria-hidden','true');
    weightBox.append(input, suffix);
    const weightCell = el('td');
    weightCell.append(weightBox);
    const remove = el('button', '×', 'icon-button');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Remove ' + asset.symbol);
    remove.onclick = () => {
      legs = redistribute(legs.filter(leg => leg.id !== asset.id));
      renderAssets(); void updateQuotes();
      $('add-asset').focus();
    };
    const removeCell = el('td');
    removeCell.append(remove);
    row.append(idCell, price, weightCell, removeCell);
    return row;
  }));
  $('basket-empty').hidden = Boolean(legs.length);
  renderAllocation();
  renderPrices();
}

function redistribute(assets, budget = 10000) {
  const weights = assets.reduce((sum, asset) => sum + asset.weight, 0);
  let allocated = 0;
  let seen = 0;
  return assets.map((asset, i) => {
    seen += asset.weight;
    const cumulative = Math.floor((budget - assets.length) * (weights ? seen / weights : (i + 1) / assets.length));
    const weight = 1 + cumulative - allocated;
    allocated = cumulative;
    return {...asset, weight};
  });
}
function renderSearch(list) {
  const current = new Set(legs.map(asset => asset.id));
  $('search-results').replaceChildren(...list.map(asset => {
    const button = assetIdentity(asset, el('button', '', 'search-option'));
    button.type = 'button';
    button.setAttribute('aria-label', `${asset.symbol} · ${asset.name}`);
    button.disabled = current.has(asset.id);
    button.append(el('span', button.disabled ? 'In index' : '+', 'option-action'));
    button.onclick = () => {
      names.set(asset.id, asset);
      const replacing = $('replace-row').hidden ? '' : $('replace-asset').value;
      if (replacing) {
        legs = legs.map(leg => leg.id === replacing ? {...asset, weight:leg.weight} : leg);
      } else {
        const weight = Math.floor(10000 / (legs.length + 1));
        legs = [...redistribute(legs, 10000 - weight), {...asset, weight}];
      }
      assetDialog.close();
      renderAssets(); void updateQuotes();
      document.getElementById('weight-' + asset.id)?.focus();
    };
    return button;
  }));
}
function openAssetPicker(replaceId = '') {
  const replacement = replaceId || (legs.length === 5 ? legs.at(-1).id : '');
  $('asset-dialog-title').textContent = replacement ? 'Replace asset' : 'Add asset';
  $('replace-row').hidden = !replacement;
  $('replace-asset').replaceChildren(...legs.map(asset => new Option(asset.symbol, asset.id)));
  if (replacement) $('replace-asset').value = replacement;
  $('query').value = '';
  renderSearch(PRESET.filter(asset => !legs.some(leg => leg.id === asset.id)));
  assetDialog.showModal();
  $('query').focus();
}
async function lookup() {
  const query = $('query').value.trim();
  const request = ++searchRequest;
  if (query.length < 2) { renderSearch(PRESET.filter(asset => !legs.some(leg => leg.id === asset.id))); return; }
  $('search-results').replaceChildren(el('p','Searching…','search-message'));
  try {
    const list = await api('/api/search', {q:query});
    if (!assetDialog.open || request !== searchRequest) return;
    if (list.length) renderSearch(list);
    else $('search-results').replaceChildren(el('p','No results','search-message'));
  } catch {
    if (assetDialog.open && request === searchRequest) $('search-results').replaceChildren(el('p','Search unavailable','search-message'));
  }
}

const stages = ['Opening', 'Open', 'Closing', 'Settled', 'Refunded'];
function positionDetails(position, expanded) {
  const details = el('details', '', 'position-details');
  details.dataset.position = position.key;
  details.open = expanded.has(position.key);
  details.append(el('summary', 'Details'));
  const stats = el('dl');
  const metric = (title, value) => {
    const group = el('div');
    group.append(el('dt', title), el('dd', value));
    stats.append(group);
  };
  metric('Collateral', usd(position.margin));
  if (position.status >= 3) {
    metric('Profit paid', usd(position.claim?.paid ?? 0));
    metric('Queued', usd(position.claim?.remaining ?? 0));
    if (BigInt(position.reward) > 0n) metric('Rewards', displayUnits(position.reward));
  }
  details.append(stats);
  const prices = el('div', '', 'position-prices');
  for (const [i, asset] of position.assets.entries()) {
    const name = names.get(asset)?.symbol ?? asset;
    const entry = BigInt(position.entry[i]);
    const exit = BigInt(position.exit[i]);
    const entryText = entry > 0n ? ' · ' + priceText(Number(entry) / PRICE_UNIT) : '';
    const exitText = exit > 0n ? ' → ' + priceText(Number(exit) / PRICE_UNIT) : '';
    prices.append(el('span', `${name} ${number.format(position.weights[i] / 100)}%${entryText}${exitText}`));
  }
  details.append(prices);
  const link = el('a', 'Explorer ↗', 'text-button');
  link.target = '_blank'; link.rel = 'noopener';
  explorerLink(link, 'address', position.key);
  details.append(link);
  return details;
}
function renderPositions() {
  const positions = wallet ? state?.positions ?? [] : [];
  const key = JSON.stringify([wallet?.toBase58(), busy, positions]);
  if (key === positionsKey) return;
  positionsKey = key;
  const list = $('positions');
  $('position-count').hidden = !positions.length;
  $('position-count').textContent = String(positions.length);
  if (!positions.length) { list.replaceChildren(el('p', wallet ? 'No positions' : 'Wallet disconnected', 'empty')); return; }
  const expanded = new Set([...list.querySelectorAll('details[open]')].map(node => node.dataset.position));
  list.replaceChildren(...positions.map(position => {
    const box = el('article', '', 'position');
    const row = el('div', '', 'position-row');
    const heading = el('div', '', 'position-heading');
    heading.append(el('strong', `${position.long ? 'Long' : 'Short'} ${position.leverage}×`),
      el('small', position.assets.map(id => names.get(id)?.symbol ?? id).join(' / ')));
    const stateGroup = el('div', '', 'position-state');
    const badge = el('span', stages[position.status], 'status-badge');
    badge.dataset.status = position.status;
    stateGroup.append(badge);
    if (position.status === 0 || position.status === 2) {
      const round = position.status === 0 ? position.openRound : position.closeRound;
      const time = el('time', stamp(round));
      time.dateTime = new Date(round * 1000).toISOString();
      time.title = 'Price round';
      stateGroup.append(time);
    }
    row.append(heading, stateGroup);
    if (position.status === 1) {
      const close = el('button', 'Close', 'button outline');
      close.type = 'button'; close.disabled = busy;
      close.onclick = () => void transact(owner => [closeIx(config.program, config.pool, owner, new PublicKey(position.key))], 'Close requested');
      const action = el('div', '', 'position-action');
      action.append(el('span', usd(position.margin), 'position-amount'), close);
      row.append(action);
    } else {
      const value = position.status >= 3 ? 'Returned ' + usd(position.returned) : usd(position.margin);
      row.append(el('strong', value, 'position-amount'));
    }
    box.append(row, positionDetails(position, expanded));
    return box;
  }));
}

function renderState() {
  $('cash').textContent = state ? usd(state.cash) : '—';
  $('queued').textContent = state ? usd(state.pool.owed) : '—';
  $('exposure').textContent = state ? usd(state.pool.commitment) : '—';
  $('reward').textContent = wallet && state ? displayUnits(state.rewardUnits) : '—';
  $('staked').textContent = wallet && state ? displayUnits(state.staked) : '—';
  $('available').textContent = wallet && state ? usd(state.available) : '—';
  $('stake').disabled = busy || !wallet || BigInt(state?.rewardUnits ?? 0) === 0n;
  $('unstake').disabled = busy || !wallet || BigInt(state?.staked ?? 0) === 0n;
  $('claim').disabled = busy || !wallet || BigInt(state?.available ?? 0) === 0n;
  renderPositions();
  renderOrder();
}
async function refresh() {
  if (!config.program || refreshing) return;
  refreshing = true;
  const owner = wallet?.toBase58();
  try {
    const next = await api('/api/view', owner ? {wallet:owner} : {});
    if (owner === wallet?.toBase58()) { state = next; renderState(); }
  } catch { talk('Connection unavailable', true); }
  finally {
    refreshing = false;
    if (owner !== wallet?.toBase58()) void refresh();
  }
}
async function confirm(signature, height) {
  for (let i = 0; i < 45; i++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw Error('Transaction failed');
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return;
    if (i % 5 === 0 && await connection.getBlockHeight() > height) throw Error('Transaction expired');
    await new Promise(resolve => setTimeout(resolve, 700));
  }
  throw Error('Confirmation pending');
}
async function transact(make, complete, goToPositions = false) {
  if (busy || !wallet || !provider) return;
  const owner = wallet;
  const signer = provider;
  busy = true;
  renderState();
  try {
    const instructions = make(owner);
    const latest = await connection.getLatestBlockhash();
    const tx = new Transaction({feePayer:owner, blockhash:latest.blockhash, lastValidBlockHeight:latest.lastValidBlockHeight}).add(...instructions);
    talk('Approve in wallet');
    const signed = await signer.signTransaction(tx);
    const signature = await connection.sendRawTransaction(signed.serialize(), {maxRetries:3});
    if (wallet?.equals(owner)) explorerLink($('last-transaction'), 'tx', signature);
    talk('Confirming…');
    await confirm(signature, latest.lastValidBlockHeight);
    talk(complete);
    if (goToPositions && matchMedia('(max-width: 665px)').matches) location.hash = '#positions-panel';
  } catch (error) { talk(actionError(error), true); }
  finally { busy = false; renderState(); void refresh(); }
}

function setWallet(key) {
  const next = key ? new PublicKey(key.toString()) : null;
  if (next && wallet?.equals(next)) return;
  wallet = next;
  state = null;
  const label = wallet?.toBase58();
  $('connect').textContent = label ? label.slice(0, 5) + '…' + label.slice(-4) : 'Connect wallet';
  $('connect').setAttribute('aria-label', label ? 'Wallet ' + label : 'Connect wallet');
  $('connect').toggleAttribute('data-connected', Boolean(wallet));
  $('last-transaction').hidden = true;
  renderState(); void refresh();
}
function walletOptions() {
  let phantom = window.phantom?.solana ?? window.solana;
  if (phantom === window.solflare) phantom = null;
  return [
    {name:'Phantom', adapter:phantom, url:'https://phantom.com/download'},
    {name:'Solflare', adapter:window.solflare, url:'https://solflare.com/download'},
  ].map(option => ({...option, adapter:option.adapter?.connect && option.adapter?.signTransaction ? option.adapter : null}));
}
async function connect(adapter) {
  walletConnecting = true;
  renderOrder();
  try {
    const result = await adapter.connect();
    provider = adapter;
    setWallet(result.publicKey ?? adapter.publicKey);
    if (!walletListeners.has(adapter)) {
      walletListeners.add(adapter);
      adapter.on?.('accountChanged', key => { if (provider === adapter) setWallet(key); });
      adapter.on?.('disconnect', () => { if (provider === adapter && wallet) setWallet(null); });
    }
  } catch (error) { talk(actionError(error), true); }
  finally { walletConnecting = false; renderOrder(); }
}
function chooseWallet() {
  if (busy || walletConnecting) return;
  if (wallet) {
    const disconnect = el('button','Disconnect','wallet-option');
    disconnect.onclick = async () => {
      walletDialog.close();
      const previous = provider;
      provider = null;
      setWallet(null);
      try { await previous?.disconnect?.(); } catch { /* The app is already disconnected. */ }
    };
    $('wallet-title').textContent = 'Wallet';
    $('wallet-options').replaceChildren(disconnect);
    walletDialog.showModal();
    return;
  }
  const options = walletOptions();
  const installed = options.filter(option => option.adapter);
  if (installed.length === 1) { void connect(installed[0].adapter); return; }
  $('wallet-title').textContent = 'Connect wallet';
  $('wallet-options').replaceChildren(...options.map(({name, adapter, url}) => {
    const option = el(adapter ? 'button' : 'a', name, 'wallet-option');
    option.append(el('span', adapter ? 'Connect' : 'Install ↗', 'option-action'));
    if (adapter) option.onclick = () => { walletDialog.close(); void connect(adapter); };
    else { option.href = url; option.target = '_blank'; option.rel = 'noopener'; }
    return option;
  }));
  walletDialog.showModal();
}

$('connect').onclick = chooseWallet;
$('add-asset').onclick = () => openAssetPicker();
$('equal-weight').onclick = () => { legs = redistribute(legs.map(asset => ({...asset, weight:0}))); renderAssets(); };
$('preset').onclick = () => { legs = PRESET.map(asset => ({...asset})); renderAssets(); void updateQuotes(); };
for (const dialog of [assetDialog, walletDialog]) {
  dialog.querySelector('.dialog-close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  } };
}
assetDialog.onclose = () => { clearTimeout(searchTimer); searchRequest++; };
$('query').oninput = () => {
  clearTimeout(searchTimer);
  searchRequest++;
  searchTimer = setTimeout(lookup, 250);
};
$('search').onsubmit = event => { event.preventDefault(); clearTimeout(searchTimer); void lookup(); };
$('ticket').oninput = renderOrder;
for (const chip of document.querySelectorAll('[data-margin]')) {
  chip.onclick = () => {
    const max = BigInt(state?.units ?? 0);
    $('margin').value = chip.dataset.margin === 'max' ? String(Number(max < maxMargin ? max : maxMargin) / Number(SUPPLY_UNIT)) : chip.dataset.margin;
    renderOrder();
  };
}
$('ticket').noValidate = true;
$('ticket').onsubmit = event => {
  event.preventDefault();
  if (!wallet) { chooseWallet(); return; }
  if ($('open').disabled) return;
  void transact(owner => {
    const nonce = crypto.getRandomValues(new BigUint64Array(1))[0];
    const position = positionKey(config.program, config.pool, owner, nonce);
    return [ensureAta(owner, position), openIx(config.program, config.pool, owner,
      {nonce, margin:amount($('margin').value), leverage:Number(pick('leverage')), long:pick('side') === 'long', legs})];
  }, 'Order submitted', true);
};
for (const action of ['stake','unstake']) {
  $(action).onclick = () => void transact(owner => {
    const value = amount($('stake-amount').value);
    if (value === 0n) throw Error('Enter a token amount');
    return [ensureAta(owner, owner, rewardKey(config.program, config.pool)),
      stakeIx(config.program, config.pool, owner, value, action === 'unstake')];
  }, action === 'stake' ? 'Staked' : 'Unstaked');
}
$('claim').onclick = () => void transact(owner => [ensureAta(owner, owner),
  claimRewardsIx(config.program, config.pool, owner)], 'USDC claimed');
function highlightNavigation() {
  for (const link of document.querySelectorAll('.navigation a')) {
    if (link.hash === (location.hash || '#trade')) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', highlightNavigation);
highlightNavigation();
renderAssets();
try {
  const settings = await api('/api/config');
  Object.assign(config, {program:new PublicKey(settings.program), pool:new PublicKey(settings.pool), local:settings.local});
  if (config.local) $('network').textContent = 'Local validator';
  explorerLink($('pool-link'), 'address', config.pool.toBase58());
  await Promise.all([refresh(), updateQuotes()]);
  setInterval(refresh, 7000);
  setInterval(updateQuotes, 18000);
} catch { talk('Connection unavailable', true); }
