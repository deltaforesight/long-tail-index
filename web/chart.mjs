import { lossMove, profitMove } from '../chain.mjs';
// Small SVG charts drawn with DOM calls only, so the page keeps a strict content-security policy.
import { payoff } from '../index-math.mjs';
import { percent } from './format.mjs';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attributes = {}, children = []) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
const round = value => Math.round(value * 10) / 10;
const path = (xs, ys) => xs.map((x, i) => (i ? 'L' : 'M') + round(x) + ' ' + round(ys[i])).join('');

function niceStep(span, target) {
  const raw = span / target;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * power).find(step => step >= raw);
}

// series: { points: [{ time, value, legs: [] }] }; lines: [{ color, label, hidden }] per leg.
export function lineChart(host, { points, lines, hours }) {
  const width = Math.max(280, host.clientWidth);
  const height = width < 520 ? 210 : 260;
  const pad = { top: 14, right: 52, bottom: 24, left: 4 };
  const shown = lines.map((line, i) => ({ ...line, index: i })).filter(line => !line.hidden);
  let low = 0, high = 0;
  for (const point of points) {
    low = Math.min(low, point.value, ...shown.map(line => point.legs[line.index]));
    high = Math.max(high, point.value, ...shown.map(line => point.legs[line.index]));
  }
  const span = Math.max(high - low, 0.004);
  low -= span * 0.08; high += span * 0.08;
  const first = points[0].time, last = points.at(-1).time;
  const x = time => pad.left + (time - first) / (last - first) * (width - pad.left - pad.right);
  const y = value => pad.top + (high - value) / (high - low) * (height - pad.top - pad.bottom);
  const xs = points.map(point => x(point.time));
  const up = points.at(-1).value >= 0;
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'chart-svg ' + (up ? 'up' : 'down'), role: 'img',
    'aria-label': `Index return ${percent(points.at(-1).value)} over the selected window` });

  const step = niceStep(high - low, 4);
  // As many decimals as the step needs: a 2.5% grid must not read +3%, +5%, +8%.
  const decimals = [0, 1, 2].find(digits => Number.isInteger(Math.round(step * 100 * 10 ** digits * 1000) / 1000)) ?? 2;
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) {
    const zero = Math.abs(tick) < step / 1000;
    root.append(svg('line', { x1: pad.left, x2: width - pad.right, y1: round(y(tick)), y2: round(y(tick)), class: zero ? 'grid zero' : 'grid' }));
    const label = svg('text', { x: width - pad.right + 8, y: round(y(tick)) + 4, class: 'axis' });
    label.textContent = percent(zero ? 0 : tick, decimals);
    root.append(label);
  }
  const format = hours <= 48 ? { hour: '2-digit', minute: '2-digit', hour12: false } : { month: 'short', day: 'numeric' };
  const labels = width < 520 ? 3 : 5;
  for (let i = 0; i < labels; i++) {
    const time = first + (last - first) * (i + 0.5) / labels;
    const label = svg('text', { x: round(x(time)), y: height - 6, class: 'axis', 'text-anchor': 'middle' });
    label.textContent = new Date(time * 1000).toLocaleString([], format);
    root.append(label);
  }

  for (const line of shown) {
    root.append(svg('path', { d: path(xs, points.map(point => y(point.legs[line.index]))), class: 'leg-line', stroke: line.color }));
  }
  const main = points.map(point => y(point.value));
  const gradient = 'fill-' + (up ? 'up' : 'down');
  root.append(svg('defs', {}, [svg('linearGradient', { id: gradient, x1: 0, x2: 0, y1: 0, y2: 1 }, [
    svg('stop', { offset: '0%', class: 'area-start' }), svg('stop', { offset: '100%', class: 'area-end' })])]));
  root.append(svg('path', { d: path(xs, main) + `L${round(xs.at(-1))} ${round(y(0))}L${round(xs[0])} ${round(y(0))}Z`, fill: `url(#${gradient})`, class: 'area' }));
  root.append(svg('path', { d: path(xs, main), class: 'index-line' }));
  root.append(svg('circle', { cx: round(xs.at(-1)), cy: round(main.at(-1)), r: 3.5, class: 'index-dot' }));

  const rule = svg('line', { y1: pad.top, y2: height - pad.bottom, class: 'rule', visibility: 'hidden' });
  const dot = svg('circle', { r: 4, class: 'index-dot hover', visibility: 'hidden' });
  root.append(rule, dot);
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.replaceChildren(root, tip);

  function show(event) {
    const bounds = root.getBoundingClientRect();
    const at = (event.clientX - bounds.left) / bounds.width * width;
    let nearest = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - at) < Math.abs(xs[nearest] - at)) nearest = i;
    const point = points[nearest];
    rule.setAttribute('x1', round(xs[nearest])); rule.setAttribute('x2', round(xs[nearest]));
    dot.setAttribute('cx', round(xs[nearest])); dot.setAttribute('cy', round(main[nearest]));
    rule.setAttribute('visibility', 'visible'); dot.setAttribute('visibility', 'visible');
    const when = document.createElement('time');
    when.textContent = new Date(point.time * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    const rows = [['Index', point.value, null], ...shown.map(line => [line.label, point.legs[line.index], line.color])].map(([name, value, color]) => {
      const row = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = name;
      if (color) label.style.setProperty('--asset-color', color); else label.className = 'tip-index';
      const amount = document.createElement('b');
      amount.textContent = percent(value);
      amount.className = value > 0 ? 'positive' : value < 0 ? 'negative' : '';
      row.append(label, amount);
      return row;
    });
    tip.replaceChildren(when, ...rows);
    tip.hidden = false;
    const left = xs[nearest] / width * bounds.width;
    tip.style.left = Math.min(Math.max(left + 14, 0), bounds.width - tip.offsetWidth - 4) + 'px';
    if (left + 14 + tip.offsetWidth > bounds.width) tip.style.left = Math.max(0, left - tip.offsetWidth - 14) + 'px';
  }
  function hide() {
    rule.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden');
    tip.hidden = true;
  }
  root.addEventListener('pointermove', show);
  root.addEventListener('pointerdown', show);
  root.addEventListener('pointerleave', hide);
}

export function sparkline(values, positive) {
  const width = 72, height = 24;
  const low = Math.min(...values), high = Math.max(...values);
  const span = high - low || 1;
  const xs = values.map((_, i) => 1 + i / (values.length - 1) * (width - 2));
  const ys = values.map(value => 2 + (high - value) / span * (height - 4));
  return svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'spark ' + (positive ? 'up' : 'down'), 'aria-hidden': 'true' },
    [svg('path', { d: path(xs, ys) })]);
}

// Profit and loss against the index move for the current ticket, with both caps visible.
export function payoffChart(host, { long, leverage }) {
  const width = Math.max(240, host.clientWidth), height = 112;
  const pad = { top: 8, right: 4, bottom: 20, left: 4 };
  const span = Math.min(1, profitMove(leverage) * 1.15);
  const raw = [-span, -(long ? lossMove(leverage) : profitMove(leverage)), 0,
    long ? profitMove(leverage) : lossMove(leverage), span];
  const values = raw.map(move => payoff(move, { long, leverage, margin: 1 }));
  const cap = Math.max(...values);
  const x = move => pad.left + (move + span) / (2 * span) * (width - pad.left - pad.right);
  const y = value => pad.top + (cap - value) / (cap + 1) * (height - pad.top - pad.bottom);
  const moves = raw;
  const xs = moves.map(x), ys = values.map(y);
  const zero = y(0), middle = x(0);
  const gain = long ? [2, 3, 4] : [0, 1, 2];
  const loss = long ? [0, 1, 2] : [2, 3, 4];
  const region = indexes => path(indexes.map(i => xs[i]), indexes.map(i => ys[i]))
    + `L${round(xs[indexes.at(-1)])} ${round(zero)}L${round(xs[indexes[0]])} ${round(zero)}Z`;
  const text = (content, attributes) => { const node = svg('text', attributes); node.textContent = content; return node; };
  const across = (value, name) => svg('line', { x1: pad.left, x2: width - pad.right, y1: round(y(value)), y2: round(y(value)), class: name });
  // Each cap is labelled in the corner the payoff line does not pass through.
  const left = { x: pad.left + 2, 'text-anchor': 'start' }, right = { x: width - pad.right - 2, 'text-anchor': 'end' };
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, class: 'payoff-svg', 'aria-hidden': 'true' }, [
    svg('path', { d: region(gain), class: 'gain' }),
    svg('path', { d: region(loss), class: 'loss' }),
    across(values[long ? 4 : 0], 'cap gain-cap'),
    across(-1, 'cap loss-cap'),
    across(0, 'grid zero'),
    svg('line', { x1: round(middle), x2: round(middle), y1: pad.top, y2: height - pad.bottom, class: 'grid' }),
    svg('path', { d: path(xs, ys), class: 'payoff-line' }),
    ...[1, 3].map(i => svg('circle', { cx: round(xs[i]), cy: round(ys[i]), r: leverage > 1 ? 2.6 : 0, class: 'payoff-knee' })),
    text('Profit cap', { ...(long ? left : right), y: round(y(values[long ? 4 : 0])) + 12, class: 'axis gain-label' }),
    text('Loss cap −100%', { ...(long ? right : left), y: round(y(-1)) - 5, class: 'axis loss-label' }),
    text('−' + (span * 100).toFixed(0) + '%', { x: pad.left, y: height - 5, class: 'axis' }),
    text('Index move', { x: round(middle), y: height - 5, class: 'axis', 'text-anchor': 'middle' }),
    text('+' + (span * 100).toFixed(0) + '%', { x: width - pad.right, y: height - 5, class: 'axis', 'text-anchor': 'end' }),
  ]);
  host.replaceChildren(root);
}
