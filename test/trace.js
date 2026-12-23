// Does a compiled page ever compute a wrong state? This needs no second page and no clock: it writes down every
// state the page goes through and checks each step against the model the page was made from.
//
//   node test/trace.js snake [--ticks 300] [--slowdown 4] [--every 400] [--seed 1] [--gap 150-450]
//   node test/trace.js calculator|tictactoe|<file.html> [--clicks 300] [--gap 100-200] ...
//   node test/trace.js snake --cost            main-thread work per tick
//
// The page has no scripts. A small observer is added from outside. It reads all state variables in every drawn frame,
// or with --every only once in so many milliseconds, to see whether the observer itself changes the outcome.
//
// The runtime keeps, for each source of events, the live value p and the last value it has dealt with, q. So the page
// itself says which event it claims to have processed. Rules:
//   - a state changes only together with a q, and is then exactly model.next for that event. All variables, one frame;
//   - every click that reached a button is processed once; ticks that were due = ticks processed + ticks waiting.
// Reported separately, because they are known limits and not wrong states:
//   - cancelled: the same button pressed again before its first press was processed (both are lost);
//   - overtaken: an event processed before another one that had arrived earlier. The first in the page goes first,
//     and timers go last, so on a slow computer a click can be handled before a tick that was already due.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile } from '../src/index.js';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';
import { emit } from '../src/emit.js';
import { evaluate } from '../src/graph.js';

const TICKS = 8;                            // as in src/runtime.js
const mod = (a, n) => ((a % n) + n) % n;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The compiled page, with the model and the variable names inside it. */
export function inspect(html) {
  const compiled = compile(html).html, model = interpret(parsePage(html, 'app.html')), out = emit(model);
  if (!compiled.includes(out.css)) throw new Error('This page needs other variable names or tracked properties: not supported here');
  if (model.controls.length) throw new Error('Form controls are not supported here');
  const boot = model.sources.find(s => s.kind === 'boot') ?? { kind: 'boot', ev: 0, args: [] };
  const sources = [boot, ...model.sources.filter(s => s.kind !== 'boot')];      // the order of q1, q2, ...
  const signals = [];                       // the order of p1, p2, ...: listeners on one element share one
  const signalOf = sources.map(s => {
    const key = s.kind === 'click' ? s.el : s;
    if (!signals.includes(key)) signals.push(key);
    return signals.indexOf(key);
  });
  return { compiled, model, sources, signalOf, layout: out.layout };
}

/** The state after one event. */
export function apply(model, state, source) {
  const input = { ev: source.ev }, memo = new Map();
  source.args.forEach((x, i) => { input[`a${i}`] = x; });
  return model.next.map(n => evaluate(n, { state, input }, memo) + 0);
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const middle = (list, part) => (list.length ? list.toSorted((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))] : 0);

/**
 * Checks a recording. Records, in the order in which they happened in the page:
 *   { click: el, t }   a click reached that button
 *   { t, state, q, m, p, due }   m: the copy of q that is on its way to becoming q. due: ticks since the start, per timer
 */
export function check({ model, sources, signalOf }, records) {
  const r = { faults: [], transitions: 0, changes: 0, single: 0, composed: 0, arrived: 0, processed: 0, cancelled: [], ticksDue: 0, ticks: 0, ticksLost: 0,
    ticksWaiting: 0, mostWaiting: 0, overtaken: [], delays: [], waitingClicks: 0 };
  const waiting = sources.map(() => []), fault = (t, what, more) => r.faults.push({ t: Math.round(t), what, ...more });
  const timers = sources.flatMap((s, i) => (s.kind === 'timer' ? [i] : []));
  let last = null, counted = timers.map(() => 0);

  /** Finds an order of events that leads from A to B. The order of arrival is tried first. */
  const explain = (A, B, counts) => {
    const pool = counts.flatMap((n, i) => Array.from({ length: n }, (_, k) => ({ i, t: waiting[i][k]?.t ?? Infinity }))).sort((a, b) => a.t - b.t);
    let budget = 3000;
    const go = (state, rest) => {
      if (!rest.length) return same(state, B) ? [] : null;
      const tried = new Set();
      for (const e of rest) {
        if (tried.has(e.i) || budget-- < 0) continue;
        tried.add(e.i);
        const more = go(apply(model, state, sources[e.i]), rest.filter(x => x !== e));
        if (more) return [e, ...more];
      }
      return null;
    };
    return go(A, pool);
  };
  /** Counts that fit the change of the q's. A click that came back to its old q may still have been processed twice. */
  const possible = steps => {
    let all = [[]];
    steps.forEach((n, i) => {
      const options = [];
      if (sources[i].kind === 'click') for (let k = n; k <= Math.max(n, waiting[i].length); k += 2) options.unshift(k);
      else options.push(n);
      all = all.flatMap(a => options.map(k => [...a, k])).slice(0, 200);
    });
    return all;
  };

  for (const rec of records) {
    if (rec.click !== undefined) {
      sources.forEach((s, i) => { if (s.kind === 'click' && s.el === rec.click) { waiting[i].push({ t: rec.t }); r.arrived++; } });
      continue;
    }
    if (rec.state.some(x => !Number.isFinite(x)) || rec.q.some(x => !Number.isFinite(x))) { fault(rec.t, 'a value is not a number'); continue; }
    timers.forEach((i, k) => {
      const { ms } = sources[i], due = Math.floor(rec.due[k] / ms);
      for (let n = counted[k] + 1; n <= due; n++) waiting[i].push({ t: rec.t - (rec.due[k] - n * ms) });
      counted[k] = due;
      if (mod(due, TICKS) !== rec.p[signalOf[i]]) fault(rec.t, 'the timer shows another number than its animation', { due, p: rec.p[signalOf[i]] });
    });
    if (!last) {
      model.state.forEach(s => { if (s.id !== model.seed && rec.state[s.id] !== s.init) fault(rec.t, `starts with ${s.name} = ${rec.state[s.id]} instead of ${s.init}`); });
      // Observing starts a little after the page does.
      timers.forEach(i => { const done = waiting[i].length - mod(rec.p[signalOf[i]] - rec.q[i], TICKS); waiting[i].splice(0, done); r.ticks += done; });
      last = rec;
    }
    const steps = sources.map((s, i) => (s.kind === 'timer' ? mod(rec.q[i] - last.q[i], TICKS) : Math.abs(rec.q[i] - last.q[i])));
    const moved = steps.reduce((a, b) => a + b, 0);
    // Before the first event the random generator still gets its start, from random() in CSS. Nothing shows it.
    if (model.seed !== null && !r.transitions && (!moved || (sources[0].ev === 0 && moved === steps[0]))) last = { ...last, state: last.state.with(model.seed, rec.state[model.seed]) };
    if (moved || !same(last.state, rec.state)) {
      r.transitions++;
      if (last.state.some((x, i) => i !== model.seed && x !== rec.state[i])) r.changes++;
      let found = null;
      for (const counts of possible(steps)) if (counts.some(Boolean) && (found = explain(last.state, rec.state, counts))) break;
      if (!found) {
        const wrong = model.state.filter(s => last.state[s.id] !== rec.state[s.id]).map(s => `${s.name}: ${last.state[s.id]} -> ${rec.state[s.id]}`);
        fault(rec.t, moved ? 'not what the model gives' : 'the state changed without an event', { events: steps.flatMap((n, i) => (n ? [`${n} x source ${i + 1}`] : [])), changed: wrong });
        found = steps.flatMap((n, i) => Array(n).fill({ i }));
      } else r[found.length === 1 ? 'single' : 'composed']++;
      for (const { i } of found) {
        const kind = sources[i].kind;
        if (kind === 'boot') continue;
        const e = waiting[i].shift();
        if (!e) { fault(rec.t, `source ${i + 1} was processed, but there was no event`); continue; }
        r[kind === 'timer' ? 'ticks' : 'processed']++;
        r.delays.push(rec.t - e.t);
        waiting.forEach((list, j) => { if (list.length && list[0].t < e.t) r.overtaken.push({ by: kind, what: sources[j].kind, gap: e.t - list[0].t }); });
      }
    }
    timers.forEach(i => {
      const real = mod(rec.p[signalOf[i]] - rec.q[i], TICKS), extra = waiting[i].length - real;
      if (extra > 0 && extra % TICKS === 0) { r.ticksLost += extra; waiting[i].splice(0, extra); }
      else if (extra) { fault(rec.t, 'ticks do not add up', { waiting: waiting[i].length, page: real }); waiting[i].length = Math.min(real, waiting[i].length); }
      r.mostWaiting = Math.max(r.mostWaiting, real);
    });
    // Clicks can be counted when nothing is on its way from m to q.
    if (same(rec.m, rec.q)) sources.forEach((s, i) => {
      if (s.kind !== 'click') return;
      const list = waiting[i], real = Math.abs(rec.p[signalOf[i]] - rec.q[i]), extra = list.length - real;
      if (extra < 0 || extra % 2) { fault(rec.t, 'clicks do not add up', { source: i + 1, waiting: list.length, page: real }); list.length = Math.min(real, list.length); return; }
      for (let k = 0; k < extra; k += 2) { const [a, b] = list.splice(0, 2); r.cancelled.push(b.t - a.t); }
    });
    last = rec;
  }
  r.ticksDue = counted.reduce((a, b) => a + b, 0);
  r.ticksWaiting = timers.reduce((sum, i) => sum + waiting[i].length, 0);
  sources.forEach((s, i) => { if (s.kind === 'click') r.waitingClicks += waiting[i].length; });
  return r;
}

/** Runs in the page. Sends a record when something differs from the last look. */
function observer({ names, every }) {
  let before = '', timers = null, style;
  const num = x => (x === '' ? null : +x), info = window.traceInfo = { looks: 0 };
  document.addEventListener('click', e => {
    const b = e.target.closest('[popovertarget]');
    if (b) window.traceSend([{ click: b.dataset.k, t: performance.now() }]);
  }, true);
  const look = () => {
    const app = document.querySelector('o-a');
    if (app && !timers) {
      style = getComputedStyle(app);
      timers = document.getAnimations().filter(a => /^offscript-timer/.test(a.animationName)).sort((a, b) => a.animationName.slice(15) - b.animationName.slice(15));
    }
    if (app && document.readyState === 'complete') {
      info.looks++;
      const text = names.map(n => style.getPropertyValue(n)).join();
      if (text !== before) {
        before = text;
        window.traceSend([{ t: performance.now(), due: timers.map(a => a.currentTime), values: text.split(',').map(num) }]);
      }
    }
    if (every) setTimeout(() => requestAnimationFrame(look), every); else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Plays Snake: goes for the apple over free squares that leave a way out, and presses other buttons in between. */
function snakePlayer({ model, sources }, random) {
  const id = Object.fromEntries(model.state.map(s => [s.name, s.id])), SIZE = 8;
  const life = Array.from({ length: SIZE * SIZE }, (_, i) => id[`life[${i}]`]);
  const turns = [], start = sources.find(s => s.ev === 2).el;
  for (const s of sources) if (s.kind === 'click' && s.ev === 1) turns[s.args[0]] = s.el;
  const MOVES = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let mischief = false, tickOf = '', asked = null;
  return state => {
    const at = name => state[id[name]], over = at('over'), here = at('y') * SIZE + at('x');
    // Not again before the page has answered, but after 1.5 s a person tries again: the press may have been cancelled.
    const once = el => {
      const key = `${el} ${state}`, now = performance.now();
      if (asked?.key === key && now < asked.until) return null;
      asked = { key, until: now + 1500 };
      return el;
    };
    if (over) return once(start);
    const body = new Set(life.flatMap((v, i) => (state[v] > 1 ? [i] : [])));
    const go = (from, [dx, dy]) => {
      const x = from % SIZE + dx, y = Math.floor(from / SIZE) + dy, to = y * SIZE + x;
      return x < 0 || y < 0 || x >= SIZE || y >= SIZE || body.has(to) ? -1 : to;
    };
    const room = from => { const seen = new Set([from]); for (const a of seen) for (const m of MOVES) { const to = go(a, m); if (to >= 0) seen.add(to); } return seen.size; };
    const food = at('food'), far = a => (food < 0 ? 0 : Math.abs(a % SIZE - food % SIZE) + Math.abs(Math.floor(a / SIZE) - Math.floor(food / SIZE)));
    const free = MOVES.map((m, d) => ({ d, to: go(here, m) })).filter(m => m.to >= 0 && m.d !== (at('moved') + 2) % 4);
    if (tickOf !== `${here}`) { tickOf = `${here}`; mischief = random() < 0.5; }
    if (mischief) {                         // once in two ticks a needless press: another way, a U-turn, or pause
      mischief = false;
      const options = [start, turns[(at('moved') + 2) % 4], ...free.map(m => turns[m.d])];
      return options[Math.floor(random() * options.length)];
    }
    const best = free.sort((a, b) => Math.min(room(b.to), body.size) - Math.min(room(a.to), body.size) || far(a.to) - far(b.to))[0];
    return best && (best.d !== at('heading') || !at('playing')) ? once(turns[best.d]) : null;
  };
}

/** Opens the page, plays, and checks. `ticks` or `clicks` says how long. */
export async function trace(html, { browser, slowdown = 1, ticks = 0, clicks = 300, every = 0, gap = [100, 200], seed = 1, player = null, onRecords } = {}) {
  const info = inspect(html), { sources, layout, signalOf } = info;
  let x = seed * 7919 % 2147483647;
  const random = () => (x = x * 48271 % 2147483647) / 2147483647;
  const pages = Math.max(...signalOf) + 1;
  const states = layout.flatMap(l => l.vars), count = sources.length;
  const names = [...states, ...sources.map((_, i) => `--q${i + 1}`), ...sources.map((_, i) => `--mq${i + 1}`), ...Array.from({ length: pages }, (_, i) => `--p${i + 1}`)];
  const context = await browser.newContext({ viewport: { width: 420, height: 700 } }), tab = await context.newPage();
  const records = [];
  let state = null, ticked = 0, lastTick = null, changed = performance.now();
  await tab.exposeBinding('traceSend', (_, list) => {
    for (const rec of list) {
      if (rec.click !== undefined) { records.push(rec); continue; }
      const v = rec.values, from = states.length;
      let k = 0;
      const full = { t: rec.t, due: rec.due,
        state: layout.map(l => (l.vars.length === 1 ? v[k++] : v[k++] * l.base + v[k++]) ?? NaN),
        q: v.slice(from, from + count).map(n => n ?? NaN), p: v.slice(from + 2 * count) };
      full.m = v.slice(from + count, from + 2 * count).map((n, i) => n ?? full.q[i]);     // empty before the first round
      records.push(full);
      state = full.state;
      changed = performance.now();
      const i = sources.findIndex(s => s.kind === 'timer');
      if (i >= 0) { if (lastTick !== null) ticked += mod(full.q[i] - lastTick, TICKS); lastTick = full.q[i]; }
    }
  });
  await tab.addInitScript(observer, { names, every });
  const cdp = await context.newCDPSession(tab);
  if (slowdown > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await tab.route('http://trace.test/', route => route.fulfill({ contentType: 'text/html', body: info.compiled }));
  await tab.goto('http://trace.test/');
  while (!state) await sleep(20);
  const buttons = [...new Set(sources.filter(s => s.kind === 'click').map(s => s.el))], places = {};
  for (const el of buttons) { const b = await tab.locator(`[data-k="${el}"]`).boundingBox(); places[el] = [b.x + b.width / 2, b.y + b.height / 2]; }
  await sleep(300 * slowdown);
  const choose = player?.(info, random) ?? (() => buttons[Math.floor(random() * buttons.length)]);
  const started = performance.now();
  let sent = 0, next = 0;
  while (ticks ? ticked < ticks && performance.now() - started < ticks * 2000 : sent < clicks) {
    const now = performance.now(), el = now >= next ? choose(state) : null;
    if (el) {
      next = now + gap[0] + random() * (gap[1] - gap[0]);
      sent++;
      await tab.mouse.click(...places[el]);
    } else await sleep(10);
  }
  // Let the last clicks be dealt with. Only a timer goes on after that.
  const idle = () => { const s = records.findLast(r => r.q); return sources.every((x, i) => x.kind !== 'click' || (s.p[signalOf[i]] === s.q[i] && s.m[i] === s.q[i])); };
  await sleep(300 * slowdown + 2 * every);
  for (const end = performance.now() + 5000 * slowdown; !idle() && performance.now() < end;) await sleep(50);
  const seconds = (performance.now() - started) / 1000, { looks } = await tab.evaluate(() => window.traceInfo);
  await context.close();
  onRecords?.(records);
  const r = check(info, records);
  return { ...r, sent, looks, seconds, slowdown, every, sinceChange: performance.now() - changed };
}

export function describe(r) {
  const kinds = {};
  for (const o of r.overtaken) { const k = `${o.by === 'click' ? 'click' : 'tick'} before an earlier ${o.what === 'click' ? 'click' : 'tick'}`; (kinds[k] ??= []).push(o.gap); }
  const line = list => `${list.length} (gap up to ${Math.round(Math.max(...list))} ms)`;
  return [
    `slowdown ${r.slowdown}x, ${r.every ? `a look every ${r.every} ms` : 'a look every frame'}: ${r.looks} looks in ${r.seconds.toFixed(0)} s`,
    `${r.faults.length} faults in ${r.transitions} transitions: ${r.single} are one event of the model, ${r.composed} are several events; ${r.changes} changed the app`,
    `clicks: ${r.sent} sent, ${r.arrived} reached a button, ${r.processed} processed, ${r.cancelled.length * 2} cancelled in pairs, ${r.waitingClicks} still waiting`,
    ...(r.cancelled.length ? [`  same button again after ${r.cancelled.map(Math.round).join(', ')} ms`] : []),
    ...(r.ticksDue ? [`ticks: ${r.ticksDue} due, ${r.ticks} processed, ${r.ticksWaiting} waiting at the end, ${r.ticksLost} lost; most waiting at once ${r.mostWaiting}`] : []),
    ...Object.entries(kinds).map(([k, list]) => `${k}: ${line(list)}`),
    `event to stored state: median ${Math.round(middle(r.delays, 0.5))} ms, 95% ${Math.round(middle(r.delays, 0.95))} ms, longest ${Math.round(Math.max(0, ...r.delays))} ms`,
    ...r.faults.slice(0, 10).map(f => `FAULT ${JSON.stringify(f)}`),
  ].join('\n');
}
export { snakePlayer };

/**
 * Main-thread work of Snake per tick, in milliseconds, without any observer and with JavaScript off. `playing`: the
 * snake crosses the board, two ticks measured per game. `paused`: the timer runs, nothing changes on the board.
 */
export async function snakeCost(browser, html, { slowdown = 1, games = 15 } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 420, height: 700 } }), tab = await context.newPage();
  const cdp = await context.newCDPSession(tab), KINDS = ['TaskDuration', 'RecalcStyleDuration', 'LayoutDuration'];
  await cdp.send('Performance.enable');
  if (slowdown > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
  await tab.setContent(compile(html).html);
  const read = async () => { const { metrics } = await cdp.send('Performance.getMetrics'); return KINDS.map(k => metrics.find(m => m.name === k).value * 1000); };
  const measure = async ticks => { const a = await read(); await sleep(ticks * 500); const b = await read(); return b.map((v, i) => (v - a[i]) / ticks); };
  await sleep(1500);
  const paused = await measure(20), start = await tab.locator('#start').boundingBox(), rounds = [];
  for (let i = 0; i < games; i++) {
    await tab.mouse.click(start.x + 20, start.y + 20);
    await sleep(600);
    rounds.push(await measure(2));
    await sleep(1400);                      // it hits the wall; the next click starts a new game
  }
  await context.close();
  const show = list => Object.fromEntries(['total', 'style', 'layout'].map((k, i) => [k, +list[i].toFixed(1)]));
  return { paused: show(paused), playing: show(KINDS.map((_, i) => rounds.reduce((sum, x) => sum + x[i], 0) / games)), median: +middle(rounds.map(x => x[0]), 0.5).toFixed(1) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import('./browser.js');
  const args = process.argv.slice(2), option = (name, value) => (args.includes(name) ? args[args.indexOf(name) + 1] : value);
  const name = args[0] ?? 'snake', file = existsSync(name) ? name : fileURLToPath(new URL(`../examples/${name}.html`, import.meta.url));
  const snake = name === 'snake', gap = option('--gap', snake ? '150-450' : '100-200').split('-').map(Number);
  const browser = await chromium.launch(), states = [];
  if (args.includes('--cost')) {
    console.log(JSON.stringify(await snakeCost(browser, await readFile(file, 'utf8'), { slowdown: +option('--slowdown', 1) })));
    process.exit();
  }
  const r = await trace(await readFile(file, 'utf8'), { browser, gap, slowdown: +option('--slowdown', 1), every: +option('--every', 0), seed: +option('--seed', 1),
    ticks: snake ? +option('--ticks', 300) : 0, clicks: +option('--clicks', 300), player: snake ? snakePlayer : null,
    onRecords: list => states.push(...list.filter(x => x.state).map(x => x.state)) });
  await browser.close();
  console.log(`${name}: ${describe(r)}`);
  if (snake) {
    // A run in which nothing happened would also have no faults.
    const { model } = inspect(await readFile(file, 'utf8')), id = n => model.state.findIndex(s => s.name === n);
    const moves = states.filter((s, i) => i && (s[id('x')] !== states[i - 1][id('x')] || s[id('y')] !== states[i - 1][id('y')])).length;
    console.log(`the snake was seen to move ${moves} times, was ${Math.max(...states.map(s => s[id('length')]))} long at most, and died ${states.filter((s, i) => i && s[id('over')] && !states[i - 1][id('over')]).length} times`);
  }
  process.exitCode = r.faults.length || r.waitingClicks ? 1 : 0;
}
