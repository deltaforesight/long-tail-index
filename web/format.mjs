import { SUPPLY_UNIT } from '../chain.mjs';

const unit = Number(SUPPLY_UNIT);
const plain = new Intl.NumberFormat('en-US', {maximumFractionDigits: 6});
const short = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2});
// Compact dollars ($805.7M) and four significant digits ($0.008185) are written out: Intl's compact
// notation and significant-digit options differ between engines, and Hermes, which runs the phone
// app, ignores them.
const scales = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K'], [1, '']];
function compactUsd(value) {
  let at = scales.findIndex(([size]) => value >= size);
  if (at < 0) at = scales.length - 1;
  const scaled = () => Math.round(value / scales[at][0] * 10) / 10;
  if (scaled() >= 1000 && at > 0) at--;
  return '$' + scaled() + scales[at][1];
}
function fourDigits(value) {
  if (!(value > 0)) return '0';
  const rounded = Number(value.toPrecision(4));
  return rounded.toFixed(Math.min(20, Math.max(0, 3 - Math.floor(Math.log10(rounded))))).replace(/\.?0+$/, '');
}
const MINUS = '−';

export const number = value => plain.format(value);
export const units = value => plain.format(Number(BigInt(value)) / unit);
export const usdc = value => units(value) + ' USDC';
// Amounts in a sentence or a small label: two decimals are enough to compare, unless that would hide the amount.
export function roughUsdc(value) {
  const text = short.format(Number(BigInt(value)) / unit);
  return (Number(text) === 0 && BigInt(value) !== 0n ? units(value) : text) + ' USDC';
}
export function signedUsdc(value) {
  const amount = BigInt(value);
  return (amount > 0n ? '+' : amount < 0n ? MINUS : '') + units(amount < 0n ? -amount : amount) + ' USDC';
}
// Headline PnL: cents once it reaches a dollar, four decimals below that. Exact amounts stay in the details.
export function headlineUsdc(value) {
  const amount = Number(BigInt(value)) / unit;
  const size = Math.abs(amount);
  const text = size.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: size >= 1 ? 2 : 4});
  return (amount > 0 ? '+' : amount < 0 && Number(text) !== 0 ? MINUS : '') + text + ' USDC';
}
export function signedAmount(value, digits = 2) {
  const fixed = Math.abs(value).toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  return (value > 0 ? '+' : value < 0 ? MINUS : '') + fixed;
}
export function price(value) {
  if (!Number.isFinite(value)) return '—';
  if (value < 1) return '$' + fourDigits(value);
  const digits = value >= 1000 ? 0 : 2;
  return '$' + value.toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
}
export function percent(ratio, digits = 2) {
  if (!Number.isFinite(ratio)) return '—';
  const value = ratio * 100;
  const text = Math.abs(value).toLocaleString('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits});
  return (value > 0 ? '+' : value < 0 && Number(text) !== 0 ? MINUS : '') + text + '%';
}
export const volume = value => Number.isFinite(value) && value > 0 ? compactUsd(value) : '—';
export const tone = value => value > 0 ? 'positive' : value < 0 ? 'negative' : '';
export const clock = seconds => new Date(seconds * 1000).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false});
export function countdown(seconds) {
  const left = Math.max(0, Math.ceil(seconds));
  return Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
}
export const shortKey = key => key.slice(0, 4) + '…' + key.slice(-4);
