import { Connection, Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { claimRewardsIx, closeIx, coinIdValid, ensureAta, fixedUnits, maxProfit, maxOrderMargin, MARGIN_MAX, MARGIN_MIN, MAX_EXPOSURE, MAJORS_INDEX, LEVERAGE_OPTIONS, STANDARD_LEVERAGE, eligibleLeverage, firstExitRound, lossMove, profitMove,
  nextRound, openIx, positionKey, PRESET, PRICE_UNIT, quoteDeadline, rawPrice, rewardKey, settlePnl, stakeIx,
  SUPPLY_UNIT } from '../chain.mjs';
import { equalIndexWeights, indexFromTheme, indexSeries, isIndexReady, parseWeightPercent, payoff,
  proportionalWeights, RANGES, SEEKER_INDEX, seriesStats, totalWeight } from '../index-math.mjs';
import { lineChart, payoffChart, sparkline } from './chart.mjs';
import { clock, countdown, headlineUsdc, number, percent, price, roughUsdc, shortKey, signedAmount, signedUsdc, tone, units, usdc,
  volume } from './format.mjs';

const $ = id => document.getElementById(id);
const config = { program: null, pool: null, mint: null, local: false, themes: [], faucet: null };
const connection = new Connection(new URL('/rpc', location.origin).href, 'confirmed');
const colors = ['#b79cff', '#ffc27a', '#6fe3ae', '#7fb2ff', '#ff9ecb'];
const assetDialog = $('asset-dialog');
const walletDialog = $('wallet-dialog');
// Lamports an order needs: rent for the position (4,788,480) and its escrow (2,039,280), the fee,
// and the minimum the wallet itself must keep (890,880).
const RENT_PER_ORDER = 7_750_000;
const el = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
};
const pick = name => new FormData($('ticket')).get(name);
const stored = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private mode keeps working without it. */ } };

const meta = new Map(PRESET.map(asset => [asset.id, {...asset}]));
let legs = startingIndex();
let quotes = {};
let histories = {};          // id → [[seconds, usd], …] | 'loading' | 'failed'
const historyRetries = {};
let hiddenLines = new Set();
let range = stored('lti.range', '30d');
let state = null;
let clockOffset = 0;         // server seconds minus browser seconds
let wallet = null;
let provider = null;
let walletConnecting = false;
let busy = false;
let funding = false;
let refreshing = false;
let refreshAgain = false;
const walletListeners = new WeakSet();
let priceRequest = 0;
let quoteStatus = 'Loading prices';
let searchRequest = 0;
let searchTimer;
let positionsKey;
const SEEKER_THEME = 'seeker-index';
const MAJORS_THEME = 'majors-index';
let pickerTheme = '';
let searchAssets = [];
let searchNotice = '';
let selected = [];
let weightInputs = new Map();
let weightMode = 'equal';
let chartFrame = 0;

const now = () => Date.now() / 1000 + clockOffset;

function startingIndex() {
  const shared = new URLSearchParams(location.search).get('i');
  const parsed = shared ? shared.split(',').map(part => {
    const [id, weight] = part.split('~');
    return { id, symbol: meta.get(id)?.symbol ?? id.toUpperCase(), name: meta.get(id)?.name ?? id, weight: Number(weight) };
  }) : stored('lti.index', null);
  const valid = Array.isArray(parsed) && parsed.length >= 1 && parsed.length <= 5
    && parsed.every(leg => coinIdValid(leg.id) && Number.isInteger(leg.weight) && leg.weight >= 0 && leg.weight <= 10000
      && typeof leg.symbol === 'string' && typeof leg.name === 'string')
    && new Set(parsed.map(leg => leg.id)).size === parsed.length;
  return valid ? parsed.map(({ id, symbol, name, weight }) => ({ id, symbol, name, weight })) : PRESET.map(asset => ({...asset}));
}
function setLegs(next) {
  legs = next;
  for (const leg of legs) if (!meta.has(leg.id)) meta.set(leg.id, { id: leg.id, symbol: leg.symbol, name: leg.name });
  store('lti.index', legs);
  // A shared link seeds the index. Once an edit is applied, reload the saved allocation.
  const url = new URL(location.href);
  if (url.searchParams.has('i')) {
    url.searchParams.delete('i');
    history.replaceState(history.state, '', url);
  }
  renderAssets();
  void updateQuotes();
  void loadDetails();
}

function toast(text, { error = false, link = '' } = {}) {
  const node = el('div', '', 'toast');
  node.toggleAttribute('data-error', error);
  node.append(el('span', text));
  if (link) {
    const anchor = el('a', 'View ↗');
    anchor.href = link; anchor.target = '_blank'; anchor.rel = 'noopener';
    node.append(anchor);
  }
  $('toasts').append(node);
  while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  setTimeout(() => node.remove(), error ? 9000 : 6500);
}
const programErrors = {
  1: 'Not enough test USDC in this wallet',
  7: 'Order rejected: check collateral, leverage and weights',
  8: 'The pool is at its exposure cap. Try a smaller order',
  9: 'This position already moved on. Refreshing',
  11: 'Nothing to claim yet',
  12: 'Staking request rejected: check the amount'
};
function actionError(error) {
  const message = String(error.message).split('\n')[0];
  const detail = [message, ...(error.logs ?? [])].join(' ');
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(detail);
  if (error.code === 4001 || /user rejected|declined/i.test(message)) return 'Signature cancelled';
  if (/insufficient lamports|insufficient funds for (fee|rent)|no record of a prior credit/i.test(detail)) return 'This wallet needs test SOL for fees';
  if (code && programErrors[parseInt(code[1], 16)]) return programErrors[parseInt(code[1], 16)];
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
const colorOf = id => colors[Math.max(0, legs.findIndex(leg => leg.id === id)) % colors.length];
function assetMark(asset, color) {
  const mark = el('span', '', 'asset-mark');
  mark.setAttribute('aria-hidden', 'true');
  mark.dataset.markAsset = asset.id;
  mark.style.setProperty('--asset-color', color);
  const letters = () => { mark.textContent = asset.symbol.slice(0, 2); };
  const image = meta.get(asset.id)?.image ?? asset.image;
  if (image) {
    const picture = el('img');
    picture.src = image; picture.alt = ''; picture.loading = 'lazy'; picture.width = 32; picture.height = 32;
    picture.onerror = letters;
    mark.append(picture);
  } else letters();
  return mark;
}
function assetIdentity(asset, container, color = colorOf(asset.id)) {
  const name = el('span', '', 'asset-name');
  name.append(el('strong', asset.symbol, 'asset-symbol'), el('small', asset.name));
  container.append(assetMark(asset, color), name);
  return container;
}
const sumWeights = () => totalWeight(legs);
const freshQuote = quote => Boolean(quote) && now() - quote.updated <= 300;
const readyQuote = quote => freshQuote(quote) && quote.liquid;

/* ── Index builder ─────────────────────────────────────────────────────── */

function renderAllocation() {
  const total = sumWeights();
  $('weight-total').textContent = number(total / 100) + '%';
  $('weight-total').classList.toggle('warning', total !== 10000);
  $('asset-count').textContent = `${legs.length} ${legs.length === 1 ? 'asset' : 'assets'}`;
  $('share').disabled = !isIndexReady(legs);
  const segments = [];
  const displayTotal = Math.max(10000, total);
  for (const asset of legs.filter(asset => asset.weight > 0)) {
    const share = asset.weight * 100 / displayTotal;
    const segment = el('span', share >= 9 ? asset.symbol : '', 'allocation-segment');
    if (share >= 9) segment.append(el('span', ` ${number(Math.round(asset.weight / 10) / 10)}%`, 'allocation-share'));
    segment.title = `${asset.symbol} · ${number(asset.weight / 100)}%`;
    segment.style.setProperty('--asset-color', colorOf(asset.id));
    segment.style.flex = String(asset.weight);
    segments.push(segment);
  }
  if (total < 10000) {
    const unallocated = el('span', '', 'allocation-gap');
    unallocated.style.flex = String(10000 - total);
    segments.push(unallocated);
  }
  $('allocation-bar').replaceChildren(...segments);
  scheduleChart();
}

function renderPrices() {
  const live = legs.length > 0 && legs.every(leg => readyQuote(quotes[leg.id]));
  $('price-status').textContent = live ? 'CoinGecko live' : quoteStatus;
  $('feed-dot').toggleAttribute('data-live', live);
  for (const row of $('assets').rows) {
    const quote = quotes[row.dataset.id];
    const [, spark, cell, change, liquidity] = row.cells;
    const value = cell.querySelector('.price-value');
    value.textContent = quote ? price(quote.usd) : '—';
    cell.title = quote ? 'CoinGecko · updated ' + new Date(quote.updated * 1000).toLocaleTimeString() : '';
    cell.toggleAttribute('data-stale', !freshQuote(quote));
    const move = quote?.change == null ? '—' : percent(quote.change / 100);
    const direction = tone(quote?.change ?? 0);
    cell.querySelector('.price-change').textContent = move;
    cell.querySelector('.price-change').className = 'price-change ' + direction;
    change.textContent = move;
    change.className = 'col-change ' + direction;
    liquidity.replaceChildren();
    if (quote) {
      const gate = el('span', quote.liquid ? '✓' : '!', 'gate');
      gate.toggleAttribute('data-low', !quote.liquid);
      gate.setAttribute('aria-label', quote.liquid ? 'Meets the $100K volume minimum' : 'Below the $100K volume minimum');
      liquidity.append(gate, volume(quote.volume));
      liquidity.title = quote.liquid ? 'Meets the $100K 24-hour volume minimum for new positions'
        : 'Below the $100K 24-hour volume minimum: positions with this asset cannot open';
    } else liquidity.textContent = '—';
    const series = histories[row.dataset.id];
    if (Array.isArray(series) && spark.dataset.points !== String(series.length)) {
      const week = series.slice(-168).map(point => point[1]);
      spark.dataset.points = String(series.length);
      spark.replaceChildren(sparkline(week, week.at(-1) >= week[0]));
    }
  }
  renderOrder();
  renderPositions();
}
async function updateQuotes() {
  const request = ++priceRequest;
  const held = (wallet ? state?.positions ?? [] : []).filter(position => position.status < 3).flatMap(position => position.assets);
  const ids = [...new Set([...legs.map(asset => asset.id), ...held])].slice(0, 100).join(',');
  if (!ids) { quoteStatus = 'CoinGecko'; renderPrices(); return; }
  try {
    const result = await api('/api/prices', {ids});
    if (request !== priceRequest) return;
    quotes = result;
    quoteStatus = 'Waiting for fresh prices';
  } catch {
    if (request !== priceRequest) return;
    quoteStatus = 'Prices unavailable';
  }
  renderPrices();
  scheduleChart();
}
function loadAssetDetails(ids) {
  const unknown = [...new Set(ids)].filter(id => !meta.get(id)?.loaded).slice(0, 50);
  if (!unknown.length) return;
  for (const id of unknown) meta.set(id, {...meta.get(id), id, loaded: true});
  api('/api/assets', {ids: unknown.join(',')}).then(list => {
    for (const asset of list) meta.set(asset.id, {...meta.get(asset.id), ...asset, loaded: true});
    legs = legs.map(leg => meta.get(leg.id)?.symbol ? {...leg, symbol: meta.get(leg.id).symbol, name: meta.get(leg.id).name} : leg);
    positionsKey = null;
    renderAssets();
    // Replace the placeholders without replacing focused controls or the draft.
    for (const mark of assetDialog.querySelectorAll('[data-mark-asset]')) {
      const asset = meta.get(mark.dataset.markAsset);
      if (asset?.image && !mark.querySelector('img')) {
        mark.replaceWith(assetMark(asset, mark.style.getPropertyValue('--asset-color')));
      }
    }
  }).catch(() => setTimeout(() => {
    for (const id of unknown) meta.set(id, {...meta.get(id), loaded: false});
    void loadDetails();
  }, 30_000));
}

// Logos, market caps and price history arrive after the first paint and fill in as they land.
async function loadDetails() {
  const held = (state?.positions ?? []).flatMap(position => position.assets);
  loadAssetDetails([...legs.map(leg => leg.id), ...held]);
  for (const { id } of legs) {
    if (histories[id] && histories[id] !== 'failed') continue;
    histories[id] = 'loading';
    api('/api/history', {id}).then(rows => { histories[id] = rows.length > 1 ? rows : 'failed'; }, () => {
      histories[id] = 'failed';
      // The public CoinGecko allowance refills within a minute, so a failed chart tries again by itself.
      historyRetries[id] = (historyRetries[id] ?? 0) + 1;
      if (historyRetries[id] <= 3) setTimeout(() => { if (legs.some(leg => leg.id === id)) void loadDetails(); }, 20_000 * historyRetries[id]);
    }).then(() => { renderPrices(); scheduleChart(); });
  }
  scheduleChart();
}

function renderAssets() {
  $('assets').replaceChildren(...legs.map(asset => {
    const row = el('tr');
    row.dataset.id = asset.id;
    const idCell = el('td');
    idCell.append(assetIdentity(asset, el('span', '', 'asset-identity')));
    const priceCell = el('td', '', 'asset-price');
    priceCell.append(el('span', '—', 'price-value'), el('small', '', 'price-change'));
    const weight = el('span', number(asset.weight / 100) + '%', 'index-weight');
    weight.style.setProperty('--asset-color', colorOf(asset.id));
    const weightCell = el('td');
    weightCell.append(weight);
    row.append(idCell, el('td', '', 'col-spark'), priceCell, el('td', '—', 'col-change'), el('td', '—', 'col-volume'), weightCell);
    return row;
  }));
  $('basket-empty').hidden = legs.length >= 2;
  renderAllocation();
  renderPrices();
}

/* ── Guided index builder ──────────────────────────────────────────────── */

const weightMap = entries => new Map(entries.map(leg => [leg.id, String(leg.weight / 100)]));
const hasEqualWeights = entries => equalIndexWeights(entries).every((leg, i) => leg.weight === entries[i].weight);
const draftLegs = () => weightMode === 'equal' ? equalIndexWeights(selected)
  : selected.map(({id, symbol, name}) => ({id, symbol, name, weight: parseWeightPercent(weightInputs.get(id) ?? '')}));
const presetIndex = () => pickerTheme === SEEKER_THEME ? SEEKER_INDEX : pickerTheme === MAJORS_THEME ? MAJORS_INDEX : PRESET;
const suggestedIndex = () => pickerTheme && pickerTheme !== SEEKER_THEME && pickerTheme !== MAJORS_THEME ? indexFromTheme(searchAssets) : presetIndex();

function renderSelected() {
  const ids = new Set(selected.map(asset => asset.id));
  const full = selected.length === 5;
  $('builder-selected-count').textContent = `${selected.length} selected`;
  $('builder-next').disabled = selected.length < 2;
  $('use-preset').hidden = $('query').value.trim().length >= 2 || Boolean(searchNotice) || !isIndexReady(suggestedIndex());
  for (const [i, button] of [...$('search-results').querySelectorAll('button')].entries()) {
    const asset = searchAssets[i];
    const checked = ids.has(asset.id);
    const low = asset.volume != null && asset.liquid === false;
    button.setAttribute('aria-checked', String(checked));
    button.disabled = !checked && (full || low);
  }
  $('selected-assets').replaceChildren(...selected.map((asset, i) => {
    const chip = el('button', asset.symbol + ' ×', 'chip selected-asset');
    chip.type = 'button';
    chip.setAttribute('aria-label', 'Remove ' + asset.symbol);
    chip.onclick = () => {
      toggleSelection(asset);
      ($('selected-assets').children[i] ?? $('selected-assets').lastElementChild ?? $('query')).focus();
    };
    return chip;
  }));
}

function toggleSelection(asset) {
  if (selected.some(entry => entry.id === asset.id)) selected = selected.filter(entry => entry.id !== asset.id);
  else if (selected.length < 5) selected = [...selected, asset];
  renderSelected();
}

function renderSearch(list, message = '') {
  searchAssets = list;
  searchNotice = message;
  $('search-results').replaceChildren(...(message ? [el('p', message, 'search-message')] : list.map(asset => {
    const button = assetIdentity(asset, el('button', '', 'search-option'), colors[0]);
    button.type = 'button';
    button.setAttribute('role', 'checkbox');
    button.setAttribute('aria-label', `${asset.symbol} · ${asset.name}`);
    if (asset.volume != null && asset.liquid === false) button.append(el('span', 'Low volume', 'option-volume'));
    const mark = el('span', '', 'builder-checkbox');
    mark.setAttribute('aria-hidden', 'true');
    button.append(mark);
    button.onclick = () => toggleSelection(asset);
    return button;
  })));
  renderSelected();
}

function setBuilderStage(weights) {
  $('asset-dialog-title').textContent = weights ? 'Set weights' : 'Choose assets';
  $('builder-step').textContent = weights ? 'Step 2 of 2' : 'Step 1 of 2';
  $('builder-choose').hidden = $('builder-selected-count').hidden = $('builder-next').hidden = weights;
  $('builder-weights').hidden = $('builder-back').hidden = $('builder-apply').hidden = !weights;
  if (weights) renderBuilderWeights();
  $('asset-dialog-title').focus();
}

async function showTheme(id) {
  pickerTheme = id;
  const request = ++searchRequest;
  for (const chip of $('picker-themes').children) chip.setAttribute('aria-pressed', String(chip.dataset.theme === id));
  if (!id || id === SEEKER_THEME || id === MAJORS_THEME) {
    const preset = presetIndex();
    renderSearch(preset.map(asset => ({...asset, ...meta.get(asset.id)})));
    loadAssetDetails(preset.map(asset => asset.id));
    return;
  }
  renderSearch([], 'Loading from CoinGecko…');
  try {
    const list = await api('/api/theme', {id});
    if (assetDialog.open && request === searchRequest) renderSearch(list, list.length ? '' : 'No assets in this theme right now');
  } catch (error) {
    if (assetDialog.open && request === searchRequest) renderSearch([], error.message);
  }
}

function openIndexBuilder(edit = false) {
  const initial = edit ? legs : [];
  selected = initial.map(leg => ({...meta.get(leg.id), ...leg}));
  weightInputs = weightMap(initial);
  weightMode = hasEqualWeights(initial) ? 'equal' : 'custom';
  $('query').value = '';
  renderPickerThemes();
  assetDialog.showModal();
  setBuilderStage(false);
  void showTheme('');
}

async function lookup() {
  const query = $('query').value.trim();
  if (query.length < 2) { void showTheme(pickerTheme); return; }
  const request = ++searchRequest;
  for (const chip of $('picker-themes').children) chip.setAttribute('aria-pressed', 'false');
  renderSearch([], 'Searching CoinGecko…');
  try {
    const list = await api('/api/search', {q:query});
    if (assetDialog.open && request === searchRequest) renderSearch(list, list.length ? '' : 'No results');
  } catch {
    if (assetDialog.open && request === searchRequest) renderSearch([], 'Search unavailable');
  }
}

function renderPickerThemes() {
  $('picker-themes').replaceChildren(...[{ id: '', label: 'Example' }, { id: SEEKER_THEME, label: 'Seeker' }, { id: MAJORS_THEME, label: 'BTC + ETH' }, ...config.themes].map(theme => {
    const chip = el('button', theme.label, 'chip theme-chip');
    chip.type = 'button';
    chip.dataset.theme = theme.id;
    chip.setAttribute('aria-pressed', String($('query').value.trim().length < 2 && pickerTheme === theme.id));
    chip.onclick = () => { clearTimeout(searchTimer); $('query').value = ''; void showTheme(theme.id); };
    return chip;
  }));
}

function renderBuilderWeights() {
  const custom = weightMode === 'custom';
  $('builder-equal').setAttribute('aria-pressed', String(!custom));
  $('builder-custom').setAttribute('aria-pressed', String(custom));
  $('builder-weight-list').replaceChildren(...draftLegs().map((leg, i) => {
    const row = assetIdentity(leg, el('div', '', 'asset-identity builder-weight-row'), colors[i]);
    const weight = el('span', '', 'builder-weight-field');
    if (custom) {
      const input = el('input');
      Object.assign(input, {type:'text', inputMode:'decimal', maxLength:6, value:weightInputs.get(leg.id) ?? ''});
      input.setAttribute('aria-label', leg.symbol + ' weight');
      input.oninput = () => { weightInputs.set(leg.id, input.value); renderBuilderWeightSummary(); };
      weight.append(input, el('span', '%'));
    } else {
      weight.textContent = number(leg.weight / 100) + '%';
    }
    row.append(weight);
    return row;
  }));
  renderBuilderWeightSummary();
}

function renderBuilderWeightSummary() {
  const entries = draftLegs();
  const total = totalWeight(entries);
  const ready = isIndexReady(entries);
  const missing = entries.some(leg => !leg.weight);
  const custom = weightMode === 'custom';
  const segments = entries.flatMap((leg, i) => {
    if (!leg.weight) return [];
    const fill = el('span', '', 'allocation-segment');
    fill.style.background = colors[i];
    fill.style.flex = String(leg.weight);
    return [fill];
  });
  if (total < 10000) {
    const gap = el('span', '', 'allocation-gap');
    gap.style.flex = String(10000 - total);
    segments.push(gap);
  }
  $('builder-allocation').replaceChildren(...segments);
  $('builder-total').textContent = number(total / 100) + '%';
  $('builder-total').classList.toggle('warning', !ready);
  $('builder-error').hidden = ready;
  $('builder-error').textContent = ready ? '' : missing
    ? 'Enter a weight from 0.01% to 100% for each asset.'
    : 'Your weights must add up to 100%.';
  $('builder-fit').hidden = !custom || ready || missing;
  $('builder-cap').hidden = !custom || selected.some(asset => !((asset.cap ?? meta.get(asset.id)?.cap) > 0));
  $('builder-weight-actions').hidden = $('builder-fit').hidden && $('builder-cap').hidden;
  $('builder-apply').disabled = !ready;
}

function setDraftWeights(amounts) {
  const weights = proportionalWeights(amounts);
  weightInputs = weightMap(selected.map((asset, i) => ({...asset, weight:weights[i]})));
  renderBuilderWeights();
}

/* ── Backtest ──────────────────────────────────────────────────────────── */

function scheduleChart() {
  cancelAnimationFrame(chartFrame);
  chartFrame = requestAnimationFrame(renderChart);
}
function chartMessage(text, retry = false) {
  const message = el('p', text, 'chart-message');
  if (retry) {
    const again = el('button', 'Retry', 'text-button');
    again.type = 'button';
    again.onclick = () => void loadDetails();
    message.append(' ', again);
  }
  $('chart').replaceChildren(message);
  $('chart-legend').replaceChildren();
  $('replay').hidden = true;
  for (const id of ['stat-return', 'stat-drawdown', 'stat-volatility', 'stat-range']) { $(id).textContent = '—'; $(id).className = ''; }
}
function renderChart() {
  const weighted = legs.filter(leg => leg.weight > 0);
  if (!weighted.length) { chartMessage('Add assets to see how the index has moved.'); return; }
  const failed = weighted.filter(leg => histories[leg.id] === 'failed');
  if (failed.length) { chartMessage(`CoinGecko history is unavailable for ${failed.map(leg => leg.symbol).join(', ')}.`, true); return; }
  const loaded = weighted.filter(leg => Array.isArray(histories[leg.id])).length;
  if (loaded < weighted.length) { chartMessage(`Loading price history… ${loaded} of ${weighted.length}`); return; }
  const total = weighted.reduce((sum, leg) => sum + leg.weight, 0);
  const rows = Object.fromEntries(weighted.map(leg => {
    const quote = quotes[leg.id];
    const row = histories[leg.id];
    return [leg.id, quote && quote.updated > row.at(-1)[0] ? [...row, [quote.updated, quote.usd]] : row];
  }));
  const window = RANGES.find(item => item.key === range) ?? RANGES[2];
  const series = indexSeries(rows, weighted.map(leg => ({ id: leg.id, weight: leg.weight * 10000 / total })), window.hours, Math.floor(now()));
  if (!series) { chartMessage('Not enough price history for this window yet.'); return; }
  const stats = seriesStats(series.points);
  const set = (id, text, className = '') => { $(id).textContent = text; $(id).className = className; };
  set('stat-return', percent(stats.change), tone(stats.change));
  set('stat-drawdown', percent(stats.drawdown), stats.drawdown < 0 ? 'negative' : '');
  set('stat-volatility', percent(stats.dailyVolatility).replace('+', ''));
  set('stat-range', `${percent(stats.low, 1)} to ${percent(stats.high, 1)}`);
  $('performance-note').textContent = series.shortened
    ? 'Since ' + new Date(series.start * 1000).toLocaleDateString([], {month:'short', day:'numeric'}) + ' · newest asset'
    : 'Hourly CoinGecko prices';
  const lines = weighted.map(leg => ({ color: colorOf(leg.id), label: leg.symbol, hidden: hiddenLines.has(leg.id) }));
  lineChart($('chart'), { points: series.points, lines, hours: window.hours });
  $('chart-legend').replaceChildren(...weighted.map((leg, i) => {
    const item = el('button', '', 'legend-item');
    item.type = 'button';
    item.style.setProperty('--asset-color', colorOf(leg.id));
    item.setAttribute('aria-pressed', String(!hiddenLines.has(leg.id)));
    item.title = 'Show or hide ' + leg.symbol;
    const move = series.points.at(-1).legs[i];
    item.append(el('i'), el('span', leg.symbol), el('b', percent(move, 1), tone(move)));
    item.onclick = () => { hiddenLines.has(leg.id) ? hiddenLines.delete(leg.id) : hiddenLines.add(leg.id); renderChart(); };
    return item;
  }));
  // The same ticket, opened at the start of the window and closed now.
  const ticket = { long: pick('side') === 'long', leverage: Number(pick('leverage')), margin: Number(amount($('margin').value)) / Number(SUPPLY_UNIT) };
  const replay = $('replay');
  replay.hidden = ticket.margin <= 0 || ticket.leverage > STANDARD_LEVERAGE;
  if (!replay.hidden) {
    const result = payoff(stats.change, ticket);
    const worst = Math.min(...series.points.map(point => payoff(point.value, ticket)));
    const outcome = el('b', signedAmount(result) + ' USDC', tone(result));
    const trough = el('b', signedAmount(worst) + ' USDC', tone(worst));
    const opened = series.shortened ? new Date(series.start * 1000).toLocaleDateString([], {month:'short', day:'numeric'}) : window.label + ' ago';
    replay.replaceChildren(`${ticket.long ? 'Long' : 'Short'} ${ticket.leverage}× with ${number(ticket.margin)} USDC, opened ${opened}: `,
      outcome, ' today', ...(worst < Math.min(result, 0) ? [' · worst point ', trough] : []), '.');
  }
}

/* ── Order ticket ──────────────────────────────────────────────────────── */

function orderIssue(margin, available, leverage) {
  if (legs.length < 2) return 'Add at least 2 assets';
  if (sumWeights() !== 10000 || legs.some(leg => leg.weight < 1)) return 'Set weights to 100%';
  const thin = legs.find(leg => quotes[leg.id] && !quotes[leg.id].liquid);
  if (thin) return `${thin.symbol} is under $100K volume`;
  if (!legs.every(leg => readyQuote(quotes[leg.id]))) return 'Waiting for CoinGecko prices';
  if (margin < MARGIN_MIN || margin > MARGIN_MAX) return 'Enter 1–100 USDC';
  if (!eligibleLeverage(leverage, legs)) return 'Use a BTC, ETH or SOL basket above 10×';
  if (!state || !wallet) return '';
  if (BigInt(state.pool.owed) + BigInt(state.pool.commitment) + maxProfit(margin, leverage) - BigInt(state.cash) > MAX_EXPOSURE) return 'Pool is at its exposure cap';
  if (available < margin) return 'Not enough test USDC';
  if (state.lamports < RENT_PER_ORDER) return 'Wallet needs test SOL';
  return '';
}
function renderOrder() {
  const margin = amount($('margin').value);
  const leverage = Number(pick('leverage'));
  const long = pick('side') === 'long';
  const available = BigInt(state?.units ?? 0);
  $('size').textContent = usdc(margin * BigInt(leverage));
  $('max-loss').textContent = signedUsdc(-margin);
  $('max-profit').textContent = signedUsdc(maxProfit(margin, leverage));
  const direction = long ? 'falls' : 'rises';
  $('max-loss-at').textContent = `if the index ${direction} ${number(lossMove(leverage) * 100, 3)}%`;
  $('max-profit-at').textContent = `if it ${long ? 'rises' : 'falls'} ${number(profitMove(leverage) * 100, 3)}% · after 10% profit share`;
  $('max-loss-label').textContent = leverage > STANDARD_LEVERAGE ? 'Loss at liquidation' : 'Max loss';
  $('balance').textContent = wallet && state ? usdc(available) : '—';
  const limit = state ? maxOrderMargin(available, leverage, state.cash, state.pool.owed, state.pool.commitment) : 0n;
  document.querySelector('[data-margin="max"]').disabled = !wallet || limit < SUPPLY_UNIT;
  if (state) {
    const spare = BigInt(state.cash) - BigInt(state.pool.owed);
    const waiting = spare < 0n;
    $('payout-state').textContent = waiting ? roughUsdc(-spare) + ' queued ahead' : spare > 0n ? roughUsdc(spare) + ' ready now' : 'Pool is empty';
    $('payout-state').className = waiting ? 'warning' : '';
    $('payout-note').textContent = spare > 0n ? 'Paid from pool cash, first in, first out' : 'Profit waits for later realized losses, first in, first out';
  }
  const issue = orderIssue(margin, available, leverage);
  const action = `Open ${long ? 'long' : 'short'}`;
  $('order-label').textContent = busy ? 'Confirming…' : walletConnecting ? 'Connecting…'
    : !wallet ? 'Connect wallet' : !state ? 'Loading balance…' : issue || action;
  $('open').disabled = busy || walletConnecting || !config.program || Boolean(wallet && (!state || issue));
  $('open').dataset.side = wallet && state && !issue ? (long ? 'long' : 'short') : '';
  $('connect').disabled = busy || walletConnecting;
  const needsFunds = Boolean(wallet && state) && (available < MARGIN_MIN || state.lamports < RENT_PER_ORDER);
  $('fund').hidden = !needsFunds || !config.faucet;
  $('fund').disabled = funding;
  $('fund').textContent = funding ? 'Sending test funds…' : 'Get test funds';
  const hint = $('order-hint');
  hint.hidden = !needsFunds || Boolean(config.faucet) || config.local;
  if (!hint.hidden && !hint.childElementCount) {
    const link = (text, href) => { const a = el('a', text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; };
    hint.append('This wallet needs Devnet funds: ', link('test USDC ↗', 'https://faucet.circle.com/'), ' and ', link('test SOL ↗', 'https://faucet.solana.com/'), '.');
  }
  const signature = `${long}/${leverage}/${$('payoff').clientWidth}`;
  if ($('payoff').dataset.drawn !== signature) {
    $('payoff').dataset.drawn = signature;
    payoffChart($('payoff'), { long, leverage });
  }
  tick();
}

/* ── Positions ─────────────────────────────────────────────────────────── */

const stages = ['Opening', 'Open', 'Close queued', 'Settled', 'Refunded', 'Liquidated'];
const symbolOf = id => meta.get(id)?.symbol ?? id;
function timer(until, before, after) {
  const node = el('span', '', 'position-timer');
  node.dataset.until = String(until);
  node.dataset.before = before;
  node.dataset.after = after;
  return node;
}
// Live value of an active position from the latest CoinGecko quotes, in the program's own integer math.
function estimate(position) {
  if (position.status !== 1 && position.status !== 2) return null;
  const current = position.assets.map(id => quotes[id] ? rawPrice(quotes[id].usd) : 0n);
  if (current.some(value => value === 0n)) return null;
  return settlePnl({ entry: position.entry, exit: current, weights: position.weights, margin: position.margin,
    leverage: position.leverage, long: position.long, extended: position.extended });
}
function positionLegs(position) {
  const table = el('table', '', 'leg-table');
  const head = el('tr');
  const settled = position.status >= 3;
  for (const title of ['Asset', 'Weight', 'Entry', settled ? 'Exit' : 'Now', 'Change', 'Contribution']) head.append(el('th', title));
  let total = 0, complete = true;
  const body = el('tbody');
  for (const [i, id] of position.assets.entries()) {
    const entry = Number(BigInt(position.entry[i])) / PRICE_UNIT;
    const exit = Number(BigInt(position.exit[i])) / PRICE_UNIT;
    const latest = exit || (position.status === 1 || position.status === 2 ? quotes[id]?.usd : 0) || 0;
    const change = entry && latest ? latest / entry - 1 : null;
    if (change == null) complete = false;
    else total += change * position.weights[i] / 10000;
    const row = el('tr');
    const name = el('td');
    const mark = el('i', '', 'leg-dot');
    mark.style.setProperty('--asset-color', colors[i % colors.length]);
    name.append(mark, symbolOf(id));
    row.append(name, el('td', number(position.weights[i] / 100) + '%'), el('td', entry ? price(entry) : '—'),
      el('td', latest ? price(latest) : '—'), el('td', change == null ? '—' : percent(change), tone(change ?? 0)),
      el('td', change == null ? '—' : percent(change * position.weights[i] / 10000, 3), tone(change ?? 0)));
    body.append(row);
  }
  const header = el('thead');
  header.append(head);
  table.append(header, body);
  if (complete) {
    // The index move is the sum of the contributions; PnL is that move × leverage × side, inside the caps.
    const sum = el('tr');
    const label = el('td', 'Index move');
    label.colSpan = 5;
    sum.append(label, el('td', percent(total, 3), tone(total)));
    const foot = el('tfoot');
    foot.append(sum);
    table.append(foot);
  }
  return table;
}
function positionDetails(position, expanded) {
  const details = el('details', '', 'position-details');
  details.dataset.position = position.key;
  details.open = expanded.has(position.key);
  details.append(el('summary', 'Prices and settlement'));
  const wrap = el('div', '', 'leg-scroll');
  wrap.append(positionLegs(position));
  details.append(wrap);
  if (position.status === 3 || position.status === 5) {
    const stats = el('dl', '', 'settlement');
    const metric = (title, value, note = '') => {
      const group = el('div');
      group.append(el('dt', title), el('dd', value));
      if (note) group.append(el('small', note));
      stats.append(group);
    };
    metric('Realized PnL', signedUsdc(BigInt(position.returned) - BigInt(position.margin) + BigInt(position.profit)));
    metric('Collateral returned', usdc(position.returned));
    if (BigInt(position.profit) > 0n) {
      metric('Profit paid', usdc(position.claim?.paid ?? position.profit));
      const remaining = BigInt(position.claim?.remaining ?? 0);
      if (remaining > 0n) {
        const ahead = position.claim.ahead;
        metric('Profit queued', usdc(remaining), ahead == null ? 'Paid from later losses, in order'
          : BigInt(ahead) > 0n ? `${roughUsdc(ahead)} of earlier claims ahead` : 'Next in line for pool cash');
      }
    }
    if (BigInt(position.reward) > 0n) metric('Reward tokens minted', units(position.reward));
    details.append(stats);
  }
  const link = el('a', 'Position account on Explorer ↗', 'text-button');
  link.target = '_blank'; link.rel = 'noopener';
  explorerLink(link, 'address', position.key);
  details.append(link);
  return details;
}
function positionCard(position, expanded) {
  const box = el('article', '', 'position');
  box.dataset.status = position.status;
  const row = el('div', '', 'position-row');
  const heading = el('div', '', 'position-heading');
  const side = el('strong', `${position.long ? 'Long' : 'Short'} ${position.leverage}×`, 'side-tag ' + (position.long ? 'long' : 'short'));
  const basket = el('small', position.assets.map((id, i) => `${symbolOf(id)} ${number(Math.round(position.weights[i] / 100))}%`).join(' · '));
  heading.append(side, basket);
  const collateral = el('div', '', 'position-metric');
  collateral.append(el('span', 'Collateral'), el('strong', usdc(position.margin)));
  const result = el('div', '', 'position-metric');
  const interval = state.pool.interval;
  if (position.status === 3 || position.status === 5) {
    const realized = BigInt(position.returned) - BigInt(position.margin) + BigInt(position.profit);
    result.append(el('span', 'Realized PnL'), el('strong', headlineUsdc(realized), tone(Number(realized))),
      el('small', percent(Number(realized) / Number(BigInt(position.margin))) + ' on collateral'));
  } else if (position.status === 4) {
    result.append(el('span', 'Result'), el('strong', 'No fill'), el('small', 'Returned ' + usdc(position.returned)));
  } else if (position.status === 0) {
    result.append(el('span', 'Entry price'), el('strong', 'Round ' + clock(position.openRound)));
  } else {
    const value = estimate(position);
    result.append(el('span', 'Est. PnL'), el('strong', value == null ? '—' : headlineUsdc(value), tone(Number(value ?? 0))),
      el('small', value == null ? 'Waiting for prices' : percent(Number(value) / Number(BigInt(position.margin))) + ' on collateral'));
  }
  const stateGroup = el('div', '', 'position-state');
  const badge = el('span', stages[position.status], 'status-badge');
  badge.dataset.status = position.status;
  stateGroup.append(badge);
  if (position.status === 0) {
    stateGroup.append(timer(position.openRound, 'Entry locks in ', now() > quoteDeadline(position.openRound, interval)
      ? 'Waiting for collateral refund' : 'Publishing CoinGecko prices'));
  } else if (position.status === 2) {
    stateGroup.append(timer(position.closeRound, 'Exit locks in ', 'Publishing CoinGecko prices'));
  } else if (position.status === 1) {
    stateGroup.append(el('span', 'Next eligible exit ' + clock(firstExitRound(now(), interval, position.activatedAt)), 'position-timer'));
  } else if (position.status === 3 || position.status === 5) {
    stateGroup.append(el('span', 'Exit round ' + clock(position.closeRound), 'position-timer'));
  } else if (position.status === 4) {
    stateGroup.append(el('span', 'Prices did not meet the entry requirements', 'position-timer'));
  }
  const action = el('div', '', 'position-action');
  if (position.status === 1) {
    const close = el('button', 'Queue close', 'button outline');
    close.type = 'button'; close.disabled = busy;
    close.setAttribute('aria-label', 'Queue close');
    close.onclick = () => void transact(owner => [closeIx(config.program, config.pool, owner, new PublicKey(position.key))],
      () => 'Close requested: exit locks at ' + clock(firstExitRound(now(), interval, position.activatedAt)));
    action.append(close);
  }
  row.append(heading, collateral, result, stateGroup, action);
  box.append(row, positionDetails(position, expanded));
  return box;
}
function renderPositions() {
  const positions = wallet ? state?.positions ?? [] : [];
  const involved = positions.filter(position => position.status === 1 || position.status === 2)
    .flatMap(position => position.assets.map(id => quotes[id]?.usd));
  const key = JSON.stringify([wallet?.toBase58(), busy, positions, involved, Boolean(state)]);
  if (key === positionsKey) return;
  positionsKey = key;
  const list = $('positions');
  const active = positions.filter(position => position.status < 3).length;
  $('position-count').hidden = !positions.length;
  $('position-count').textContent = active ? `${active} active` : `${positions.length} closed`;
  $('nav-positions').hidden = !active;
  $('nav-positions').textContent = String(active);
  if (!positions.length) {
    list.replaceChildren(el('p', !wallet ? 'Connect a wallet to see your positions.'
      : !state ? 'Loading positions…' : 'No positions yet. Open one from the order ticket.', 'empty'));
    return;
  }
  const expanded = new Set([...list.querySelectorAll('details[open]')].map(node => node.dataset.position));
  list.replaceChildren(...positions.map(position => positionCard(position, expanded)));
  tick();
}

/* ── Pool, rewards and the round clock ─────────────────────────────────── */

function renderState() {
  const connected = Boolean(wallet && state);
  $('cash').textContent = state ? usdc(state.cash) : '—';
  $('queued').textContent = state ? usdc(state.pool.owed) : '—';
  $('exposure').textContent = state ? usdc(state.pool.commitment) : '—';
  if (state) {
    const unfunded = BigInt(state.pool.owed) + BigInt(state.pool.commitment) - BigInt(state.cash);
    const used = unfunded > 0n ? unfunded : 0n;
    const share = Math.min(100, Number(used * 10000n / MAX_EXPOSURE) / 100);
    $('capacity-text').textContent = `${roughUsdc(used)} of ${units(MAX_EXPOSURE)}`;
    $('capacity-meter').setAttribute('aria-valuenow', String(share));
    $('capacity-meter').firstElementChild.style.width = share + '%';
    $('queue-note').textContent = state.waiting ? `${state.waiting} ${state.waiting === 1 ? 'claim' : 'claims'} waiting, oldest first` : 'No claims waiting';
    const queue = $('queue');
    queue.hidden = !state.queue.length;
    if (state.queue.length) {
      const title = el('h3', 'Payout queue');
      const rows = state.queue.map((claim, i) => {
        const row = el('div', '', 'queue-row');
        const mine = wallet?.toBase58() === claim.owner;
        row.append(el('span', i === 0 ? 'Next' : '#' + (i + 1), 'queue-rank'), el('span', mine ? 'You' : shortKey(claim.owner), mine ? 'queue-owner mine' : 'queue-owner'),
          el('b', usdc(claim.remaining)), el('small', BigInt(claim.paid) > 0n ? usdc(claim.paid) + ' paid' : 'waiting'));
        return row;
      });
      queue.replaceChildren(title, ...rows);
    }
    $('reward-supply').hidden = false;
    $('reward-supply').textContent = `${units(state.rewardSupply)} minted`;
  }
  $('reward').textContent = connected ? units(state.rewardUnits) : '—';
  $('staked').textContent = connected ? units(state.staked) : '—';
  $('available').textContent = connected ? usdc(state.available) : '—';
  const stakeable = BigInt(state?.rewardUnits ?? 0), staked = BigInt(state?.staked ?? 0);
  $('stake').disabled = busy || !wallet || stakeable === 0n;
  $('unstake').disabled = busy || !wallet || staked === 0n;
  $('stake-max').disabled = !wallet || (stakeable === 0n && staked === 0n);
  $('claim').disabled = busy || !wallet || BigInt(state?.available ?? 0) === 0n;
  renderPositions();
  renderOrder();
}
function tick() {
  const interval = state?.pool.interval;
  if (interval) {
    const current = now();
    const next = nextRound(current, interval);
    $('round-countdown').textContent = countdown(next - current);
    $('round-ring').style.setProperty('--progress', String(1 - (next - current) / interval));
    $('entry-round').textContent = `Round ${clock(next)}`;
  }
  for (const node of document.querySelectorAll('[data-until]')) {
    const left = Number(node.dataset.until) - now();
    node.textContent = left > 0 ? node.dataset.before + countdown(left) : node.dataset.after;
  }
}
async function refresh() {
  if (!config.program) return;
  // A call made while one is in flight (after a transaction, say) runs right after it instead of being dropped.
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  refreshAgain = false;
  const owner = wallet?.toBase58();
  try {
    const next = await api('/api/view', owner ? {wallet:owner} : {});
    if (owner === wallet?.toBase58()) {
      const first = !state;
      clockOffset = next.now - Date.now() / 1000;
      state = next;
      renderState();
      if (first || next.positions.some(position => position.assets.some(id => !meta.get(id)?.loaded))) { void updateQuotes(); void loadDetails(); }
      if (provider?.demo && first && BigInt(next.units) < MARGIN_MIN) void requestFunds(true);
    }
  } catch { if (!state) toast('Connection unavailable', {error: true}); }
  finally {
    refreshing = false;
    if (refreshAgain || owner !== wallet?.toBase58()) void refresh();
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
    if (!signer.demo) toast('Approve in your wallet');
    const signed = await signer.signTransaction(tx);
    const signature = await connection.sendRawTransaction(signed.serialize(), {maxRetries:3});
    if (wallet?.equals(owner)) explorerLink($('last-transaction'), 'tx', signature);
    await confirm(signature, latest.lastValidBlockHeight);
    toast(typeof complete === 'function' ? complete() : complete, {link: explorer('tx', signature)});
    if (goToPositions) $('positions-panel').scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest'});
  } catch (error) { toast(actionError(error), {error: true}); }
  finally { busy = false; renderState(); void refresh(); }
}
// `quiet` is the automatic request for a demo wallet: a refusal (funded within the hour) is not the visitor's error.
async function requestFunds(quiet = false) {
  if (!wallet || funding || !config.faucet) return;
  funding = true;
  renderOrder();
  try {
    const res = await fetch('/api/faucet', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({wallet:wallet.toBase58()})});
    const payload = await res.json();
    if (!res.ok) throw Error(payload.error || 'The faucet is unavailable');
    const parts = [BigInt(payload.usdc) > 0n ? usdc(payload.usdc) : '', payload.sol ? number(payload.sol / 1e9) + ' SOL' : ''].filter(Boolean);
    toast(`Test funds received: ${parts.join(' and ')}`, {link: explorer('tx', payload.signature)});
  } catch (error) { if (!quiet) toast(error.message, {error: true}); }
  finally { funding = false; renderOrder(); void refresh(); }
}

/* ── Wallets ───────────────────────────────────────────────────────────── */

function setWallet(key) {
  const next = key ? new PublicKey(key.toString()) : null;
  if (next && wallet?.equals(next)) return;
  wallet = next;
  state = state ? {...state, positions: [], units: '0', lamports: 0, rewardUnits: '0', staked: '0', available: '0'} : null;
  const label = wallet?.toBase58();
  $('connect').textContent = label ? (provider?.demo ? 'Demo · ' : '') + shortKey(label) : 'Connect wallet';
  $('connect').setAttribute('aria-label', label ? 'Wallet ' + label : 'Connect wallet');
  $('connect').toggleAttribute('data-connected', Boolean(wallet));
  $('last-transaction').hidden = true;
  if (wallet) state = null;
  renderState(); void refresh();
}
// A burner key kept in this browser, so the app can be tried without an extension. Devnet test assets only.
function demoProvider() {
  let secret = stored('lti.demo', null);
  let keypair;
  try { keypair = Keypair.fromSecretKey(Uint8Array.from(secret)); }
  catch {
    keypair = Keypair.generate();
    store('lti.demo', [...keypair.secretKey]);
  }
  return {
    demo: true, publicKey: keypair.publicKey,
    async connect() { return {publicKey: keypair.publicKey}; },
    async signTransaction(tx) { tx.partialSign(keypair); return tx; },
  };
}
function walletOptions() {
  let phantom = window.phantom?.solana ?? window.solana;
  if (phantom === window.solflare) phantom = null;
  return [
    {name:'Phantom', adapter:phantom, url:'https://phantom.com/download'},
    {name:'Solflare', adapter:window.solflare, url:'https://solflare.com/download'},
    {name:'Backpack', adapter:window.backpack?.solana ?? window.backpack, url:'https://backpack.app/download'},
  ].map(option => ({...option, adapter:option.adapter?.connect && option.adapter?.signTransaction ? option.adapter : null}));
}
async function connect(adapter) {
  walletConnecting = true;
  renderOrder();
  try {
    const result = await adapter.connect();
    provider = adapter;
    setWallet(result?.publicKey ?? adapter.publicKey);
    if (!adapter.demo) store('lti.wallet', '');
    else store('lti.wallet', 'demo');
    if (!walletListeners.has(adapter)) {
      walletListeners.add(adapter);
      adapter.on?.('accountChanged', key => { if (provider === adapter) setWallet(key); });
      adapter.on?.('disconnect', () => { if (provider === adapter && wallet) setWallet(null); });
    }
  } catch (error) { toast(actionError(error), {error: true}); }
  finally { walletConnecting = false; renderOrder(); }
}
function chooseWallet() {
  if (busy || walletConnecting) return;
  const choices = [];
  if (wallet) {
    const address = wallet.toBase58();
    const copy = el('button', shortKey(address), 'wallet-option');
    copy.append(el('span', 'Copy address', 'option-action'));
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(address); toast('Address copied'); } catch { toast(address); }
      walletDialog.close();
    };
    const disconnect = el('button', 'Disconnect', 'wallet-option');
    disconnect.onclick = async () => {
      walletDialog.close();
      const previous = provider;
      provider = null;
      store('lti.wallet', '');
      setWallet(null);
      try { await previous?.disconnect?.(); } catch { /* The app is already disconnected. */ }
    };
    $('wallet-title').textContent = provider?.demo ? 'Demo wallet' : 'Wallet';
    choices.push(copy);
    if (config.faucet) {
      const fund = el('button', 'Get test funds', 'wallet-option');
      fund.append(el('span', `${units(config.faucet.usdc)} USDC`, 'option-action'));
      fund.onclick = () => { walletDialog.close(); void requestFunds(); };
      choices.push(fund);
    }
    choices.push(disconnect);
    if (provider?.demo) choices.push(el('p', 'This burner key lives in your browser and only ever holds Devnet test assets.', 'wallet-note'));
  } else {
    $('wallet-title').textContent = 'Connect wallet';
    if (config.faucet) {
      const demo = el('button', 'Demo wallet', 'wallet-option featured');
      demo.append(el('small', 'No extension needed. Funded with test USDC.'), el('span', 'Try it', 'option-action'));
      demo.onclick = () => { walletDialog.close(); void connect(demoProvider()); };
      choices.push(demo);
    }
    choices.push(...walletOptions().map(({name, adapter, url}) => {
      const option = el(adapter ? 'button' : 'a', name, 'wallet-option');
      option.append(el('span', adapter ? 'Connect' : 'Install ↗', 'option-action'));
      if (adapter) option.onclick = () => { walletDialog.close(); void connect(adapter); };
      else { option.href = url; option.target = '_blank'; option.rel = 'noopener'; }
      return option;
    }));
    choices.push(el('p', config.local ? 'Connected to a local validator.' : 'Set your wallet to Solana Devnet. Positions use test USDC only.', 'wallet-note'));
  }
  $('wallet-options').replaceChildren(...choices);
  walletDialog.showModal();
}

/* ── Wiring ────────────────────────────────────────────────────────────── */

$('connect').onclick = chooseWallet;
$('build-index').onclick = () => openIndexBuilder();
$('edit-index').onclick = () => openIndexBuilder(true);
$('builder-next').onclick = () => {
  if (selected.length < 2 || selected.length > 5) return;
  if (selected.length !== weightInputs.size || selected.some(asset => !weightInputs.has(asset.id))) {
    weightMode = 'equal';
    weightInputs = weightMap(equalIndexWeights(selected));
  }
  setBuilderStage(true);
};
$('use-preset').onclick = () => {
  const preset = suggestedIndex();
  if (!isIndexReady(preset) || searchNotice || $('query').value.trim().length >= 2) return;
  selected = preset.map(leg => ({...meta.get(leg.id), ...searchAssets.find(asset => asset.id === leg.id), ...leg}));
  weightMode = hasEqualWeights(preset) ? 'equal' : 'custom';
  weightInputs = weightMap(preset);
  setBuilderStage(true);
};
$('builder-back').onclick = () => setBuilderStage(false);
$('builder-equal').onclick = () => {
  weightMode = 'equal';
  renderBuilderWeights();
};
$('builder-custom').onclick = () => {
  if (weightMode === 'custom') return;
  weightInputs = weightMap(equalIndexWeights(selected));
  weightMode = 'custom';
  renderBuilderWeights();
};
$('builder-fit').onclick = () => setDraftWeights(draftLegs().map(leg => leg.weight));
$('builder-cap').onclick = () => setDraftWeights(selected.map(asset => asset.cap ?? meta.get(asset.id)?.cap ?? 0));
$('builder-apply').onclick = () => {
  const entries = draftLegs();
  if (!isIndexReady(entries)) return;
  for (const asset of selected) meta.set(asset.id, {...meta.get(asset.id), ...asset});
  setLegs(entries);
  assetDialog.close();
};
$('share').onclick = async () => {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('i', legs.map(leg => leg.id + '~' + leg.weight).join(','));
  try { await navigator.clipboard.writeText(url.href); toast('Link to this index copied'); }
  catch { toast(url.href); }
};
for (const dialog of [assetDialog, walletDialog]) {
  dialog.querySelector('.dialog-close').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) {
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  } };
}
assetDialog.onclose = () => { if (!assetDialog.open) { clearTimeout(searchTimer); searchRequest++; } };
$('query').oninput = () => {
  clearTimeout(searchTimer);
  searchRequest++;
  if ($('query').value.trim().length >= 2) renderSearch([], 'Searching CoinGecko…');
  searchTimer = setTimeout(lookup, 250);
};
$('search').onsubmit = event => { event.preventDefault(); clearTimeout(searchTimer); void lookup(); };
$('leverage-options').replaceChildren(...LEVERAGE_OPTIONS.map(value => {
  const label = el('label');
  const radio = el('input');
  Object.assign(radio, { type:'radio', name:'leverage', value:String(value), checked:value === 1 });
  label.append(radio, el('span', value.toLocaleString('en-US') + '×'));
  return label;
}));
$('ticket').oninput = () => { renderOrder(); scheduleChart(); };
for (const chip of document.querySelectorAll('[data-margin]')) {
  chip.onclick = () => {
    const max = state ? maxOrderMargin(state.units, Number(pick('leverage')), state.cash, state.pool.owed, state.pool.commitment) : 0n;
    $('margin').value = chip.dataset.margin === 'max' ? String(Number(max) / Number(SUPPLY_UNIT)) : chip.dataset.margin;
    renderOrder(); scheduleChart();
  };
}
$('ticket').noValidate = true;
$('ticket').onsubmit = event => {
  event.preventDefault();
  if (!wallet) { chooseWallet(); return; }
  if ($('open').disabled) return;
  const long = pick('side') === 'long';
  void transact(owner => {
    const nonce = crypto.getRandomValues(new BigUint64Array(1))[0];
    const position = positionKey(config.program, config.pool, owner, nonce);
    return [ensureAta(owner, position), openIx(config.program, config.pool, owner,
      {nonce, margin:amount($('margin').value), leverage:Number(pick('leverage')), long,
        legs:legs.map(({id, weight}) => ({id, weight}))})];
  }, () => `Order submitted: entry locks at ${clock(nextRound(now(), state.pool.interval))}`, true);
};
$('fund').onclick = () => void requestFunds();
$('stake-max').onclick = () => {
  const wanted = BigInt(state?.rewardUnits ?? 0) > 0n ? state.rewardUnits : state?.staked ?? 0;
  $('stake-amount').value = String(Number(BigInt(wanted)) / Number(SUPPLY_UNIT));
};
for (const action of ['stake','unstake']) {
  $(action).onclick = () => void transact(owner => {
    const value = amount($('stake-amount').value);
    if (value === 0n) throw Error('Enter a token amount');
    if (value > BigInt(action === 'stake' ? state?.rewardUnits ?? 0 : state?.staked ?? 0)) {
      throw Error(action === 'stake' ? 'More than the reward tokens in this wallet' : 'More than the staked amount');
    }
    return [ensureAta(owner, owner, rewardKey(config.program, config.pool)),
      stakeIx(config.program, config.pool, owner, value, action === 'unstake')];
  }, action === 'stake' ? 'Staked' : 'Unstaked');
}
$('claim').onclick = () => void transact(owner => [ensureAta(owner, owner),
  claimRewardsIx(config.program, config.pool, owner)], 'USDC claimed');
$('range-tabs').replaceChildren(...RANGES.map(item => {
  const tab = el('button', item.label, 'range-tab');
  tab.type = 'button';
  tab.setAttribute('aria-pressed', String(item.key === range));
  tab.onclick = () => {
    range = item.key;
    store('lti.range', range);
    for (const other of $('range-tabs').children) other.setAttribute('aria-pressed', String(other === tab));
    renderChart();
  };
  return tab;
}));
$('steps').hidden = stored('lti.steps', '') === 'hidden';
$('steps-dismiss').onclick = () => { $('steps').hidden = true; store('lti.steps', 'hidden'); };
function highlightNavigation() {
  for (const link of document.querySelectorAll('.navigation a')) {
    if (link.hash === (location.hash || '#trade')) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', highlightNavigation);
new ResizeObserver(() => { scheduleChart(); renderOrder(); }).observe($('chart'));
highlightNavigation();
renderAssets();
setInterval(tick, 1000);
try {
  const settings = await api('/api/config');
  Object.assign(config, {program:new PublicKey(settings.program), pool:new PublicKey(settings.pool), mint:settings.mint,
    local:settings.local, themes:settings.themes, faucet:settings.faucet});
  if (config.local) $('network').textContent = 'Local validator';
  // A demo wallet should afford one long and one short at the default size.
  if (config.faucet && BigInt(config.faucet.usdc) < 2n * amount($('margin').value)) {
    const half = BigInt(config.faucet.usdc) / 2n;
    $('margin').value = String(Number(half > MARGIN_MIN ? half : MARGIN_MIN) / Number(SUPPLY_UNIT));
  }
  explorerLink($('pool-link'), 'address', config.pool.toBase58());
  explorerLink($('mint-link'), 'address', config.mint);
  const program = explorer('address', config.program.toBase58());
  if (program) $('program-link').href = program;
  renderPickerThemes();
  void loadDetails();
  if (stored('lti.wallet', '') === 'demo' && config.faucet) void connect(demoProvider());
  await Promise.all([refresh(), updateQuotes()]);
  setInterval(refresh, 7000);
  setInterval(updateQuotes, 18000);
} catch { toast('Connection unavailable', {error: true}); }
