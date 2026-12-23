// Range analysis: the smallest and largest value every expression can have, over every possible run.
// A number known to stay small needs one CSS variable; any other needs two, which is far slower.
//
// How: start from the initial state, apply every event to the ranges, and repeat until nothing grows.
// Ranges that keep growing jump to the next constant used in the program (widening), so this always ends.
// Conditions narrow what is known inside a branch: in `s < 10 ? s + 1 : s` the `s + 1` can be at most 10.
//
// NaN and Infinity from dividing by zero are outside this analysis; the front end warns about those.

/** @typedef {{ min:number, max:number, isInt:boolean }} Range */

const NEVER = null;                         // the range of code that cannot run
const FULL = { min: -Infinity, max: Infinity, isInt: false };
const BUDGET = 100;                        // expressions looked at again per branch
const FACTS = 250;                          // facts worked out per expression, or shared conditions double at every level
const DEEP = 6;                             // conditions held in mind at once
const EXACT_ROUNDS = 3, FINE_ROUNDS = 6, MAX_ROUNDS = 20, LAST_ROUND = 200, POLISH_ROUNDS = 2;
const SAFE = 1e12;                          // above this, whole-number reasoning about division is not trusted

export const range = (min, max, isInt) => ({ min, max, isInt });
export const hull = (a, b) => !a ? b : !b ? a
  : range(Math.min(a.min, b.min), Math.max(a.max, b.max), a.isInt && b.isInt);
const same = (a, b) => a.min === b.min && a.max === b.max && a.isInt === b.isInt;
const truth = v => range(v, v, true);
const isTest = op => op === 'lt' || op === 'le' || op === 'eq' || op === 'not';
/** Endpoint products and sums: 0 * Infinity is 0 here, because the infinite side is only a bound. */
const times = (a, b) => (a === 0 || b === 0 ? 0 : a * b);

/** The range of one operation, given the ranges of its arguments. */
export function transfer(op, a, b, c) {
  if (!a || (b === NEVER && op !== 'sel')) return NEVER;
  const ints = a.isInt && (!b || b.isInt);
  switch (op) {
    case '+': return range(a.min + b.min, a.max + b.max, ints);
    case '-': return range(a.min - b.max, a.max - b.min, ints);
    case '*': {
      const p = [times(a.min, b.min), times(a.min, b.max), times(a.max, b.min), times(a.max, b.max)];
      return range(Math.min(...p), Math.max(...p), ints);
    }
    case '/': {
      if (b.min <= 0 && b.max >= 0) return FULL;
      const q = [a.min / b.min, a.min / b.max, a.max / b.min, a.max / b.max];
      if (q.some(Number.isNaN)) return FULL;              // Infinity / Infinity
      return range(Math.min(...q), Math.max(...q), false);
    }
    case 'rem': {
      const size = Math.max(Math.abs(b.min), Math.abs(b.max)) - (ints ? 1 : 0);
      const nearest = b.min > 0 ? b.min : b.max < 0 ? -b.max : 0;
      if (Math.max(Math.abs(a.min), Math.abs(a.max)) < nearest) return range(a.min, a.max, ints);
      return range(a.min >= 0 ? 0 : -Math.max(0, Math.min(size, -a.min)),
        a.max <= 0 ? 0 : Math.max(0, Math.min(size, a.max)), ints);
    }
    case 'min': return range(Math.min(a.min, b.min), Math.min(a.max, b.max), ints);
    case 'max': return range(Math.max(a.min, b.min), Math.max(a.max, b.max), ints);
    case 'floor': case 'ceil': case 'trunc': case 'round':
      return range(Math[op](a.min), Math[op](a.max), true);
    case 'abs': return range(a.min > 0 ? a.min : a.max < 0 ? -a.max : 0, Math.max(-a.min, a.max), a.isInt);
    case 'lt': return a.max < b.min ? truth(1) : a.min >= b.max ? truth(0) : range(0, 1, true);
    case 'le': return a.max <= b.min ? truth(1) : a.min > b.max ? truth(0) : range(0, 1, true);
    case 'eq':
      if (a.min === a.max && b.min === b.max && a.min === b.min) return truth(1);
      return a.max < b.min || a.min > b.max ? truth(0) : range(0, 1, true);
    case 'not': return range(1 - a.max, 1 - a.min, true);
    case 'sel': return a.min === 1 ? b : a.max === 0 ? c : hull(b, c);
  }
  throw new Error(`Unknown operation: ${op}`);
}

/** Every node that matters, arguments before users. */
export function reachable(model) {
  const seen = new Set(), stack = [];
  const visit = n => { if (n && !seen.has(n)) { seen.add(n); stack.push(n); } };
  const texts = [], read = new Set();       // parts of texts can be shared as well
  model.next.forEach(visit);
  for (const slot of model.slots) { visit(slot.node); if (slot.text) texts.push(slot.text); }
  while (texts.length) {
    const t = texts.pop();
    if (read.has(t)) continue;
    read.add(t);
    visit(t.node); visit(t.cond);
    if (t.parts) texts.push(...t.parts);
    if (t.t === 'sel') texts.push(t.a, t.b);
  }
  while (stack.length) stack.pop().args.forEach(visit);
  return [...seen].sort((a, b) => a.id - b.id);
}

/** What is known inside a branch: tighter ranges for some nodes, and "p and q are not both true" facts. */
class Known {
  constructor(outer) {
    this.outer = outer;                     // facts of the surrounding branch: looked up, never copied
    this.own = new Map();
    this.pending = outer ? outer.pending : [];
    this.mask = outer ? outer.mask : 0;     // which state and inputs those facts talk about
    this.splits = outer ? outer.splits : 0;
    this.depth = outer ? outer.depth + 1 : 0;
  }
  get(n) {
    for (let k = this; k; k = k.outer) { const r = k.own.get(n); if (r) return r; }
    return undefined;
  }
}

class Analysis {
  constructor(model) {
    this.model = model;
    this.nodes = reachable(model);
    this.inputNodes = this.nodes.filter(n => n.op === 'input');
    this.base = new Map();
    this.budget = 0;
    this.inChoice = false;
    this.#inputs();
    // A one-word summary of the leaves below each node. Different leaves may share a bit; that only costs time.
    // And the exact set of states below it: only what depends on a state that grew has to be worked out again.
    this.mask = new Map();
    this.below = new Map();
    const words = Math.ceil(model.state.length / 32);
    let leaves = 0;
    for (const n of this.nodes) {
      this.mask.set(n, n.args.length ? n.args.reduce((m, x) => m | this.mask.get(x), 0) : n.op === 'const' ? 0 : 1 << (leaves++ % 32));
      const below = new Uint32Array(words);
      if (n.op === 'state') below[n.value >> 5] |= 1 << (n.value & 31);
      for (const x of n.args) { const other = this.below.get(x); for (let i = 0; i < words; i++) below[i] |= other[i]; }
      this.below.set(n, below);
    }
  }

  #inputs() {
    const { sources, controls, argCount } = this.model;
    this.input = new Map([['ev', range(0, Math.max(0, ...sources.map(s => s.ev)), true)]]);
    this.argsByEvent = new Map();
    for (const { ev, args } of [{ ev: 0, args: [] }, ...sources])
      for (let k = 0; k < argCount; k++) {
        const v = args[k] ?? 0, name = `a${k}`, one = range(v, v, Number.isInteger(v));
        this.input.set(name, hull(this.input.get(name) ?? one, one));
        const key = `${ev} ${name}`;
        this.argsByEvent.set(key, hull(this.argsByEvent.get(key) ?? one, one));
      }
    for (const c of controls) this.input.set(`c${c.id}`, range(0, c.kind === 'select' ? Math.max(0, c.optionCount - 1) : 1, true));
  }

  // ---- values

  /** The range of `n` given what is known, or NEVER. */
  value(n, known) {
    const base = this.base.get(n);
    if (!(this.mask.get(n) & known.mask)) return base;
    const told = known.get(n);
    let r = base;
    if (n.args.length && this.budget > 0 && known.depth < DEEP) {
      this.budget--;
      r = meet(this.#compute(n.op, n.args, known), base);
    }
    return told ? meet(r, told) : r;
  }

  #compute(op, args, known) {
    if (op === 'sel') {
      const [c, a, b] = args, when = this.value(c, known);
      const yes = when && when.max === 1 ? this.assume(known, c, 1) : NEVER;
      const no = when && when.min === 0 ? this.assume(known, c, 0) : NEVER;
      return hull(yes && this.value(a, yes), no && this.value(b, no));
    }
    // `head + (up ? -8 : 1)`: look at each choice on its own when the choice says something about the rest.
    if (args.length === 2 && known.splits < 6 && this.budget > 0) for (const i of [0, 1]) {
      const choice = args[i];
      if (choice.op !== 'sel' || !(this.mask.get(choice.args[0]) & (this.mask.get(args[1 - i]) | known.mask))) continue;
      const pick = v => {
        const inside = this.assume(known, choice.args[0], v);
        if (!inside) return NEVER;
        inside.splits++;
        const next = [...args]; next[i] = choice.args[v ? 1 : 2];
        return this.#compute(op, next, inside);
      };
      return hull(pick(1), pick(0));
    }
    return transfer(op, ...args.map(x => this.value(x, known)));
  }

  // ---- facts

  /** A copy of `known` in which the condition `n` is `v`, or NEVER when that is impossible. */
  assume(known, n, v) {
    const k = new Known(known);
    return this.#learn(k, n, v, 0) && this.#settle(k) ? k : NEVER;
  }

  /** Facts of the form "not both": once one side is known, so is the other. */
  #settle(k) {
    for (let again = true, turn = 0; again && turn < 4; turn++) {
      again = false;
      const waiting = k.pending; k.pending = [];
      for (const { n, v } of waiting) {
        const before = k.pending.length;
        if (!this.#learnChoice(k, n, v, 0)) return false;
        if (k.pending.length === before) again = true;
      }
    }
    return true;
  }

  #note(k, n, r) { this.budget--; k.own.set(n, r); k.mask |= this.mask.get(n); }
  #see(k, n) { const b = this.base.get(n), t = k.get(n); return t ? meet(b, t) : b; }

  /** Records that the 0/1 node `n` equals `v`. False when that contradicts what is known. */
  #learn(k, n, v, depth) {
    const now = this.#see(k, n);
    if (!now || now.min > v || now.max < v) return false;
    if (n.op === 'const' || this.facts-- <= 0) return true;     // knowing less is never wrong
    this.#note(k, n, truth(v));
    if (depth > 12) return true;
    const [a, b] = n.args;
    if (n.op === 'not') return this.#learn(k, a, 1 - v, depth + 1);
    if (n.op === 'sel') return this.#learnChoice(k, n, v, depth);
    if (n.op === 'lt') return v ? this.#order(k, a, b, true, depth) : this.#order(k, b, a, false, depth);
    if (n.op === 'le') return v ? this.#order(k, a, b, false, depth) : this.#order(k, b, a, true, depth);
    if (n.op === 'eq') {
      const x = this.#see(k, a), y = this.#see(k, b);
      if (!x || !y) return false;
      if (v) return this.#narrow(k, a, y.min, y.max, depth) && this.#narrow(k, b, x.min, x.max, depth);
      return this.#differ(k, a, y, depth) && this.#differ(k, b, x, depth);
    }
    if (n.op === 'input' && n.value === 'ev') return this.#event(k, n);
    return true;
  }

  #learnChoice(k, n, v, depth) {
    const [c, a, b] = n.args, budget = this.budget, allowed = Math.min(12, budget);
    // value(), not #see(): "direction is 2..3 and not 2" also settles the test `direction == 3`.
    // This can come back here for another choice. There the work must count, or it doubles at every level.
    const inner = this.inChoice;
    this.inChoice = true;
    this.budget = allowed;
    const when = this.value(c, k), x = this.value(a, k), y = this.value(b, k);
    this.inChoice = inner;
    this.budget = budget - 1 - (inner ? allowed - this.budget : 0);
    if (!when || !x || !y) return false;
    const can = r => r.min <= v && r.max >= v;
    const yes = when.max === 1 && can(x), no = when.min === 0 && can(y);
    if (!yes && !no) return false;
    if (yes && no) { k.pending = [...k.pending, { n, v }]; k.mask |= this.mask.get(n); return true; }
    return this.#learn(k, c, yes ? 1 : 0, depth + 1) && this.#narrow(k, yes ? a : b, v, v, depth + 1);
  }

  /** a < b (strict) or a <= b. */
  #order(k, a, b, strict, depth) {
    const x = this.#see(k, a), y = this.#see(k, b);
    if (!x || !y) return false;
    const step = strict && x.isInt && y.isInt ? 1 : 0;
    if (strict && x.min >= y.max) return false;
    return this.#narrow(k, a, -Infinity, y.max - step, depth) && this.#narrow(k, b, x.min + step, Infinity, depth);
  }

  /** n is not equal to the single value in `r`: only useful at the edge of a range of whole numbers. */
  #differ(k, n, r, depth) {
    if (r.min !== r.max) return true;
    const now = this.#see(k, n);
    if (now.min === r.min && now.max === r.min) return false;
    if (!now.isInt) return true;
    if (now.min === r.min) return this.#narrow(k, n, now.min + 1, Infinity, depth);
    if (now.max === r.min) return this.#narrow(k, n, -Infinity, now.max - 1, depth);
    return true;
  }

  /** The arguments of an event are known once the event is. */
  #event(k, ev) {
    const now = this.#see(k, ev);
    if (now.min === now.max) for (const n of this.inputNodes) {
      const args = this.argsByEvent.get(`${now.min} ${n.value}`);
      if (args) this.#note(k, n, meet(this.#see(k, n), args) ?? args);
    }
    return true;
  }

  /** Records lo <= n <= hi, then works backwards into the arguments of n. */
  #narrow(k, n, lo, hi, depth) {
    const now = this.#see(k, n);
    if (!now) return false;
    if (now.isInt) { lo = Math.ceil(lo); hi = Math.floor(hi); }
    if (lo <= now.min && hi >= now.max) return true;
    const r = meet(now, range(lo, hi, false));
    if (!r) return false;
    if (n.op === 'const') return true;
    if (r.min === r.max && (isTest(n.op) || (n.op === 'sel' && now.min >= 0 && now.max <= 1 && now.isInt)))
      return this.#learn(k, n, r.min, depth + 1);
    this.#note(k, n, r);
    if (n.op === 'input') return n.value === 'ev' ? this.#event(k, n) : true;
    if (depth > 12 || !n.args.length) return true;
    ({ min: lo, max: hi } = r);
    const [a, b] = n.args, x = this.#see(k, a), y = b && this.#see(k, b);
    if (!x || y === NEVER) return false;
    const go = (node, from, to) => this.#narrow(k, node, from, to, depth + 1);
    const whole = x.isInt && (!y || y.isInt), exact = v => Math.abs(v) < SAFE || Math.abs(v) === Infinity;
    const divisor = n.op === 'rem' || n.op === '/' || n.op === '*' ? y.min === y.max && y.isInt && y.min : 0;
    switch (n.op) {
      case '+': return !whole || !exact(lo) || !exact(hi) || (go(a, lo - y.max, hi - y.min) && go(b, lo - x.max, hi - x.min));
      case '-': return !whole || !exact(lo) || !exact(hi) || (go(a, lo + y.min, hi + y.max) && go(b, x.min - hi, x.max - lo));
      case '*': return !whole || !(divisor > 0) || !exact(lo) || !exact(hi) || go(a, lo / divisor, hi / divisor);
      case 'min': return go(a, lo, Infinity) && go(b, lo, Infinity);
      case 'max': return go(a, -Infinity, hi) && go(b, -Infinity, hi);
      case 'abs': return go(a, -hi, hi);
      case 'floor': case 'trunc': {
        // floor(p / d) between lo and hi, with whole p and d: p is between lo*d and hi*d + d-1.
        const d = a.op === '/' ? this.#see(k, a.args[1]) : null, p = d && this.#see(k, a.args[0]);
        if (!p || !p.isInt || !d.isInt || d.min !== d.max || !(d.min > 0) || (n.op === 'trunc' && p.min < 0)) return true;
        const from = lo * d.min, to = hi * d.min + d.min - 1;
        return !exact(from) || !exact(to) || go(a.args[0], from, to);
      }
      case 'rem': {
        // Only the edges can move: with x <= 63 and x % 8 <= 6, x <= 62.
        if (!whole || !(divisor > 0) || !(x.min >= 0)) return true;
        const last = x.max % divisor, first = x.min % divisor;
        return go(a, first < lo ? x.min - first + lo : x.min, last > hi ? x.max - last + hi : x.max);
      }
      case 'sel': {
        const z = this.#see(k, n.args[2]);
        const yes = y && meet(y, r), no = z && meet(z, r), when = x;
        if (!(when.max === 1 && yes) && !(when.min === 0 && no)) return false;
        if (!(when.max === 1 && yes)) return this.#learn(k, a, 0, depth + 1) && go(n.args[2], lo, hi);
        if (!(when.min === 0 && no)) return this.#learn(k, a, 1, depth + 1) && go(b, lo, hi);
        return true;
      }
    }
    return true;
  }

  // ---- fixpoint

  #pass(state, changed) {
    const nothing = new Known();
    for (const n of this.nodes) {
      if (changed !== null && !this.below.get(n).some((word, i) => word & changed[i])) continue;
      let r;
      if (n.op === 'const') r = range(n.value, n.value, Number.isInteger(n.value));
      else if (n.op === 'state') r = state[n.value];
      else if (n.op === 'input') r = this.input.get(n.value) ?? FULL;
      else {
        const plain = transfer(n.op, ...n.args.map(x => this.base.get(x)));
        this.budget = BUDGET;
        this.facts = FACTS;
        r = n.op === 'sel' || n.args.some(x => x.op === 'sel') ? meet(this.#compute(n.op, n.args, nothing), plain) ?? plain : plain;
      }
      if (Number.isNaN(r.min) || Number.isNaN(r.max)) r = { ...FULL, isInt: r.isInt };
      this.base.set(n, r);
    }
  }

  run() {
    const { model } = this;
    // The generator starts somewhere else on every visit, not only at `init`.
    const start = model.state.map(s => s.id === model.seed ? range(0, 99990, true) : range(s.init, s.init, true));
    const many = this.#steps(false), few = this.#steps(true);
    const bits = ids => { const set = new Uint32Array(Math.ceil(model.state.length / 32)); for (const id of ids) set[id >> 5] |= 1 << (id & 31); return set; };
    // Whole numbers only: the emitter refuses to store a fraction.
    // And a true/false state is 0 or 1, a text state is a number in the list of texts, whatever growth would suggest.
    const kinds = model.state.map(s => (s.type === 'bool' ? range(0, 1, true) : s.type === 'str' ? range(0, model.strings.length - 1, true) : FULL));
    const after = id => meet({ ...this.base.get(model.next[id]), isInt: true }, kinds[id]) ?? kinds[id];
    // Rounds are counted per state, from the moment it starts to change. A state may first change long after another
    // began to grow, and must not jump to infinity because of that.
    const rounds = start.map(() => 0);
    let state = [...start], changed = null;
    for (let round = 0; ; round++) {
      this.#pass(state, changed);
      const grown = [];
      state = state.map((old, id) => {
        const r = hull(old, after(id));
        if (same(r, old)) return old;
        grown.push(id);
        const mine = rounds[id]++;
        if (mine < EXACT_ROUNDS) return r;
        const far = mine >= MAX_ROUNDS || round >= LAST_ROUND, steps = mine < FINE_ROUNDS ? many : few;
        return range(r.min < old.min ? (far ? -Infinity : steps.findLast(s => s <= r.min) ?? -Infinity) : r.min,
          r.max > old.max ? (far ? Infinity : steps.find(s => s >= r.max) ?? Infinity) : r.max, true);
      });
      if (!grown.length) break;
      changed = bits(grown);
    }
    // Jumping may have gone too far. Applying the program again can only bring the ranges back in.
    for (let round = 0; round < POLISH_ROUNDS; round++) {
      const tighter = state.map((old, id) => meet(old, hull(start[id], after(id))) ?? old);
      const moved = tighter.flatMap((r, id) => (same(r, state[id]) ? [] : [id]));
      if (!moved.length) break;
      state = tighter;
      this.#pass(state, bits(moved));
    }
    return this.base;
  }

  /**
   * Where a growing range may stop: constants of the program, their neighbours, and round numbers.
   * `few` keeps only the ends of runs such as 0,1,2,...,63 (array indexes), so growth ends quickly.
   */
  #steps(few) {
    const whole = this.nodes.filter(n => n.op === 'const' && Number.isInteger(n.value) && Math.abs(n.value) < 1e9).map(n => n.value);
    const divisors = new Set(this.nodes.filter(n => n.op === '/' || n.op === 'rem').map(n => n.args[1].value)
      .filter(d => Number.isInteger(d) && d > 1 && d < 1000));
    const all = new Set(whole), set = new Set([0, 99999, -99999, 999999, -999999]);
    for (const c of all) if (!few || !all.has(c - 1) || !all.has(c + 1)) set.add(c - 1).add(c).add(c + 1);
    // The last square of a board: row 7 of width 8 ends at 63.
    for (const d of divisors) for (const c of all) if (c >= 0 && c < 1000 && (!few || !all.has(c + 1) || c === d - 1)) set.add((c + 1) * d - 1);
    for (let ten = 10; ten < 99999; ten *= 10) for (const d of [1, 2, 5]) set.add(ten * d).add(-ten * d);
    return [...set].sort((x, y) => x - y);
  }
}

export function meet(a, b) {
  if (!a || !b) return NEVER;
  const min = Math.max(a.min, b.min), max = Math.min(a.max, b.max);
  return min > max ? NEVER : range(min, max, a.isInt || b.isInt);
}

/** @returns {Map<import('./graph.js').Node, Range>} for every node used by the next state or the page */
export const analyse = model => new Analysis(model).run();
