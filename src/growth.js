// Which numbers can really get too large? Range analysis says "no limit" for every counter, and nobody clicks two
// billion times. A warning on every counter would be worth nothing, so this looks at how fast numbers grow.
//
// First with ranges, which is cheap and leaves out almost every app. That also finds growth that cannot happen: "a
// negative number is never multiplied, because then `fresh` is true" is beyond range analysis. So what is left is
// tried out: the program is played, always choosing the event that makes the number largest.
import { hull, meet, range, reachable, transfer } from './ranges.js';

const EVENTS = 20000;                       // more events than a person or a timer will make in one visit
const ROUNDS = 64, HEAD_START = 1000;       // played with ranges
const STEPS = 256, CHOICES = 24, WORK = 8e6; // played for real: events, events looked at each time, operations in all

/**
 * @param targets [node, limit] pairs
 * @returns {Map<import('./graph.js').Node, number>} the nodes that pass their limit within EVENTS events, each with the
 *   event that does most of it
 */
export function growsPast(model, ranges, targets) {
  const open = targets.filter(([n, limit]) => size(ranges.get(n)) > limit);
  const suspects = open.length ? withRanges(model, ranges, open) : [];
  return suspects.length ? played(model, suspects) : new Map();
}

const size = r => Math.max(-r.min, r.max);

/** Will a number that had these sizes, one after another, pass the limit in time? */
function passes(sizes, limit, exponential) {
  const n = sizes.length - 1, quarter = n / 4, end = sizes[n];
  if (end > limit) return true;
  const [first, before, last] = [3, 2, 1].map(k => sizes[n - (k - 1) * quarter] - sizes[n - k * quarter]);
  if (!(first > 0 && before > 0 && last > 0)) return false;       // one jump is no growth
  // Equal steps, or steps that get larger by the same amount every time (a sum of 1, 2, 3, ...).
  const step = last / quarter, faster = Math.max(0, last - before) / quarter ** 2;
  if (end + step * EVENTS + faster * EVENTS ** 2 / 2 > limit) return true;
  // Growth by a factor shows in every part of the play. Once can be chance.
  const factor = last / before;
  return factor > exponential && before / first > exponential && Math.log(limit / end) / Math.log(factor) * quarter < EVENTS;
}

/**
 * Two starts. The real one shows large constants and large steps. In the other, every number without a limit is
 * already at 1000: that shows multiplication, also where it begins late, because it leaves +1 far behind.
 */
function withRanges(model, ranges, open) {
  const nodes = reachable(model), found = new Set();
  for (const from of [0, HEAD_START]) {
    let state = model.state.map(s => range(s.init, s.init, true));
    if (from) for (const n of nodes) if (n.op === 'state') {
      const r = ranges.get(n);
      state[n.value] = hull(state[n.value], range(Math.max(r.min, -from), Math.min(r.max, from), true));
    }
    const sizes = open.map(() => []);
    for (let round = 0; round <= ROUNDS; round++) {
      const now = new Map();
      for (const n of nodes) {
        const proven = ranges.get(n);
        const r = n.op === 'state' ? state[n.value] : n.args.length ? transfer(n.op, ...n.args.map(x => now.get(x))) : proven;
        now.set(n, r && !Number.isNaN(r.min) && !Number.isNaN(r.max) ? meet(r, proven) ?? proven : proven);
      }
      open.forEach(([n], i) => sizes[i].push(size(now.get(n))));
      state = state.map((old, id) => hull(old, now.get(model.next[id])));
    }
    open.forEach((target, i) => { if (passes(sizes[i], target[1], from ? 1.1 : Infinity)) found.add(target); });
  }
  return [...found];
}

const DO = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, rem: (a, b) => a % b, min: (a, b) => Math.min(a, b), max: (a, b) => Math.max(a, b),
  floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, round: Math.round, abs: Math.abs, lt: (a, b) => +(a < b), le: (a, b) => +(a <= b),
  eq: (a, b) => +(a === b), not: a => +!a, sel: (c, a, b) => (c ? a : b),
};

function played(model, suspects) {
  const found = new Map(), nodes = cone(model, suspects.map(([n]) => n)), place = new Map(nodes.map((n, i) => [n, i]));
  const does = nodes.map(n => DO[n.op]), args = nodes.map(n => n.args.map(x => place.get(x)));
  const states = nodes.flatMap((n, i) => (n.op === 'state' ? [[i, place.get(model.next[n.value]), n.value]] : []));
  const inputs = nodes.flatMap((n, i) => (n.op === 'input' ? [[i, n.value]] : []));
  const values = nodes.map(n => (n.op === 'const' ? n.value : 0));
  let work = WORK, dice = 1;
  const below = n => { dice = Math.imul(dice ^ (dice >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return (dice >>> 0) % n; };

  /** Works everything out, for one event (or none: what the page shows). Returns the new state. */
  const run = (state, controls, source) => {
    work -= nodes.length;
    for (const [i, , id] of states) values[i] = state[id];
    for (const [i, name] of inputs) values[i] = name === 'ev' ? source?.ev ?? 0 : name[0] === 'a' ? source?.args[+name.slice(1)] ?? 0 : controls[name] ?? 0;
    for (let i = 0; i < nodes.length; i++) if (does[i]) { const a = args[i]; values[i] = does[i](values[a[0]], values[a[1]], values[a[2]]); }
    const next = [...state];
    for (const [, from, id] of states) next[id] = values[from];
    return next;
  };

  // Everything that can happen: a list or a checkbox gives one event per choice.
  const boot = model.sources.find(s => s.kind === 'boot'), events = [];
  for (const source of model.sources) {
    if (source.kind === 'change') {
      const c = model.controls.find(x => x.id === source.control), count = c.kind === 'select' ? c.optionCount : 2;
      for (let v = 0; v < count; v++) events.push({ source, control: `c${c.id}`, v });
    } else if (source.kind !== 'boot') events.push({ source });
  }
  if (!events.length) return found;

  for (const [node, limit] of suspects) for (const sign of [1, -1]) {
    if (found.has(node) || work < 0) continue;
    const at = place.get(node);
    let controls = Object.fromEntries(model.controls.map(c => [`c${c.id}`, c.init])), state = model.state.map(s => s.init);
    if (boot) state = run(state, controls, boot);
    const sizes = [], share = new Map();
    const most = () => [...share].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    for (let step = 0; step <= STEPS; step++) {
      // Now and then something else, to get past the places where no single event helps.
      const some = events.length <= CHOICES ? events : Array.from({ length: CHOICES }, () => events[below(events.length)]);
      const from = below(some.length), tries = below(8) ? some.length : 1;
      let best = null;
      for (let k = 0; k < tries; k++) {
        const e = some[(from + k) % some.length], live = e.control ? { ...controls, [e.control]: e.v } : controls;
        const next = run(state, live, e.source);
        run(next, live, null);
        if (!Number.isNaN(values[at]) && (!best || values[at] * sign > best.value * sign)) best = { value: values[at], next, live, ev: e.source.ev };
      }
      if (!best) break;
      ({ next: state, live: controls } = best);
      // The largest so far: going back is no growth, and a number that has reached its real limit stops growing.
      const before = sizes.at(-1) ?? 0, now = Math.max(before, Math.abs(best.value));
      share.set(best.ev, (share.get(best.ev) ?? 0) + now - before);
      sizes.push(now);
      if (now > limit) { found.set(node, most()); break; }
    }
    if (sizes.length > STEPS && passes(sizes, limit, 1.6)) found.set(node, most());
  }
  return found;
}

/** All nodes that some nodes depend on, now or through what the state was before. Arguments come first. */
function cone(model, roots) {
  const seen = new Set(), stack = [...roots];
  while (stack.length) {
    const n = stack.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    stack.push(...n.args);
    if (n.op === 'state') stack.push(model.next[n.value]);
  }
  return [...seen].sort((a, b) => a.id - b.id);
}
