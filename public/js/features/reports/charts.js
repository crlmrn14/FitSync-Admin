// Reports charts: income per day, members against walk-ins, busy hours. Plain SVG, no library.
// The page puts the numbers in data-chart; draw_charts() draws them at the real width, so the text stays readable on a phone.
import { addDays, date, e, int, peso } from '../../util.js';

const NS = 'http://www.w3.org/2000/svg';
const ACCENT = 'var(--yel)', MEMBERS = '#3987e5', WALKINS = '#d95926';     // blue and orange stay apart for colour-blind readers

/** Numbers for the three charts. paid = real payments only (no void, no test payments), checkins = visits of the period. */
export function chart_data(per, paid, checkins) {
  const days = [];
  for (let d = per.a; d <= per.b; d = addDays(d, 1)) days.push(d);
  const at = Object.fromEntries(days.map((d, i) => [d, i]));
  const zero = () => days.map(() => 0);
  const income = zero(), members = zero(), walkins = zero(), hours = Array(24).fill(0);
  paid.forEach((p) => { const i = at[date('Y-m-d', p.at)]; if (i !== undefined) income[i] += p.amount; });
  checkins.forEach((c) => {
    const i = at[date('Y-m-d', int(c.in))];
    if (i === undefined) return;
    (c.walk ? walkins : members)[i]++;
    hours[int(date('G', int(c.in)))]++;
  });
  return { days, income, members, walkins, hours };
}

const sum = (a) => a.reduce((s, v) => s + v, 0);
const day = (d, f = 'M j') => date(f, Math.floor(Date.parse(d + 'T12:00:00+08:00') / 1000));
const hour = (h) => ((h % 12) || 12) + ' ' + (h < 12 ? 'AM' : 'PM');

function card(title, sub, c, cls) {
  const total = sum(c.series.map((s) => sum(s.v)));
  let h = '<section class="card c3 ' + cls + ' rp-ch" aria-label="' + e(title) + '"><div class="ch"><div><h3 class="h2">' + e(title) + '</h3><div class="m">' + e(sub) + '</div></div>';
  if (c.series.length > 1) h += '<div class="rp-leg">' + c.series.map((s) => '<span><i style="background:' + s.color + '"></i>' + e(s.name) + '</span>').join('') + '</div>';
  h += '</div>';
  if (!total) return h + '<p class="empty">Nothing recorded on these dates.</p></section>';
  const show = (v) => (c.money ? peso(v) : String(v));
  h += '<div class="rp-plot" data-chart="' + e(JSON.stringify(c)) + '" data-label="' + e(title + '. ' + sub) + '"></div>'
    + '<details class="rp-data"><summary>Show as a table</summary><div><table><thead><tr><th scope="col">' + e(c.head) + '</th>'
    + c.series.map((s) => '<th scope="col">' + e(s.name) + '</th>').join('') + '</tr></thead><tbody>';
  c.long.forEach((l, i) => { h += '<tr><th scope="row">' + e(l) + '</th>' + c.series.map((s) => '<td>' + e(show(s.v[i])) + '</td>').join('') + '</tr>'; });
  return h + '</tbody></table></div></details></section>';
}

export function charts_html(d) {
  const short = d.days.map((x) => day(x)), long = d.days.map((x) => day(x, 'D, M j, Y'));
  const m = sum(d.members), w = sum(d.walkins);
  // busy hours: 6 AM to 9 PM, wider only when someone came earlier or later
  let a = 6, b = 21;
  d.hours.forEach((n, i) => { if (n) { a = Math.min(a, i); b = Math.max(b, i); } });
  const hrs = d.hours.slice(a, b + 1), top = Math.max(...hrs);
  const busiest = hrs.map((n, i) => (n === top ? hour(a + i) : '')).filter(Boolean);      // hours can tie
  return '<section aria-label="Charts" style="margin-top:24px"><h2 class="h2">Charts</h2>'
    + card('Income per day', peso(sum(d.income)) + ' in total · void and test payments left out',
      { head: 'Day', money: 1, short, long, series: [{ name: 'Income', color: ACCENT, v: d.income }] }, '')
    + '<div class="split eq">'
    + card('Members against walk-ins', m + ' member and ' + w + ' walk-in check-ins',
      { head: 'Day', short, long, series: [{ name: 'Members', color: MEMBERS, v: d.members }, { name: 'Walk-ins', color: WALKINS, v: d.walkins }] }, 'w2')
    + card('Busy hours', top ? 'Busiest: ' + (busiest.length > 3 ? busiest.length + ' hours tie' : busiest.join(', ')) + ' · ' + top + ' check-in' + (top === 1 ? '' : 's') : 'Check-ins by hour',
      { head: 'Hour', short: hrs.map((_, i) => hour(a + i)), long: hrs.map((_, i) => hour(a + i) + ' to ' + hour((a + i + 1) % 24)),
        series: [{ name: 'Check-ins', color: ACCENT, v: hrs }] }, 'w2')
    + '</div></section>';
}

/* ---------- drawing ---------- */
function el(tag, attrs, text) {
  const n = document.createElementNS(NS, tag);
  Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, v));
  if (text !== undefined) n.textContent = text;
  return n;
}
/** A round step, so the axis reads 0 / 500 / 1,000 and never repeats a whole number. */
export function axis_step(max) {
  const raw = Math.max(1, max / 4), p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw);
}
const compact = (v) => (v >= 1e6 ? +(v / 1e6).toFixed(1) + 'M' : v >= 10000 ? +(v / 1000).toFixed(1) + 'K' : v.toLocaleString('en-US'));
const column = (x, y, w, h) => { const r = Math.min(4, w / 2, h); return 'M' + x + ' ' + (y + h) + 'v' + (r - h) + 'q0 ' + -r + ' ' + r + ' ' + -r + 'h' + (w - 2 * r) + 'q' + r + ' 0 ' + r + ' ' + r + 'v' + (h - r) + 'z'; };

function draw(box) {
  const c = JSON.parse(box.dataset.chart), W = Math.floor(box.clientWidth), H = 220;
  if (W < 80) return;
  box.textContent = '';
  const n = c.short.length, k = c.series.length;
  const max = Math.max(1, ...c.series.flatMap((s) => s.v)), step = axis_step(max), hi = Math.ceil(max / step) * step;
  const L = c.money ? 54 : 36, R = 8, T = 10, B = 26, pw = W - L - R, ph = H - T - B, slot = pw / n;
  const X = (i) => L + slot * (i + 0.5), Y = (v) => T + ph - (v / hi) * ph;
  const svg = el('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', tabindex: 0, 'aria-label': box.dataset.label + '. Use the left and right arrow keys to read each value.' });
  for (let v = 0; v <= hi; v += step) {
    svg.append(el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'gr' }), el('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }, (c.money ? '₱' : '') + compact(v)));
  }
  const every = Math.max(1, Math.ceil(56 / slot));
  for (let i = 0; i < n; i += every) svg.append(el('text', { x: X(i), y: H - 6, 'text-anchor': 'middle' }, c.short[i]));
  const mark = el('rect', { y: T, height: ph, width: Math.max(2, slot), class: 'hv', visibility: 'hidden' });
  svg.append(mark);
  const bw = Math.min(24, (slot * 0.72 - 2 * (k - 1)) / k);
  c.series.forEach((s, j) => {
    if (bw >= 3) {
      s.v.forEach((v, i) => { if (v > 0) svg.append(el('path', { d: column(X(i) - (k * bw + 2 * (k - 1)) / 2 + j * (bw + 2), Y(v), bw, T + ph - Y(v)), style: 'fill:' + s.color })); });
    } else {                                          // many days on a small screen: lines, because the columns would be too thin to see
      svg.append(el('path', { d: 'M' + s.v.map((v, i) => X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join('L'), style: 'fill:none;stroke:' + s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
    }
  });
  const tip = document.createElement('div');
  tip.className = 'rp-tip'; tip.hidden = true; tip.setAttribute('role', 'status');
  let cur = -1;
  const say = (i) => {
    if (i < 0 || i >= n) { tip.hidden = true; mark.setAttribute('visibility', 'hidden'); cur = -1; return; }
    if (i === cur) return;
    cur = i;
    tip.textContent = '';
    const head = document.createElement('small'); head.textContent = c.long[i]; tip.append(head);
    c.series.forEach((s) => {
      const row = document.createElement('div'), key = document.createElement('i'), val = document.createElement('b'), name = document.createElement('span');
      key.style.background = s.color; val.textContent = c.money ? peso(s.v[i]) : String(s.v[i]); name.textContent = s.name;
      row.append(key, val, name); tip.append(row);
    });
    tip.hidden = false;
    tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X(i) - tip.offsetWidth / 2)) + 'px';
    mark.setAttribute('x', X(i) - Math.max(2, slot) / 2); mark.setAttribute('visibility', 'visible');
  };
  const from = (ev) => { const x = ev.clientX - svg.getBoundingClientRect().left - L; say(x < 0 || x > pw ? -1 : Math.min(n - 1, Math.floor(x / slot))); };
  svg.addEventListener('pointermove', from); svg.addEventListener('pointerdown', from);
  svg.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') say(-1); });
  svg.addEventListener('blur', () => say(-1));
  svg.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') say(-1);
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    say(cur < 0 ? 0 : Math.max(0, Math.min(n - 1, cur + (ev.key === 'ArrowRight' ? 1 : -1))));
  });
  box.append(svg, tip);
}

export function draw_charts() {
  document.querySelectorAll('.rp-plot').forEach((box) => {
    let w = 0;
    new ResizeObserver(() => { if (Math.abs(box.clientWidth - w) < 2) return; w = box.clientWidth; draw(box); }).observe(box);
  });
}
