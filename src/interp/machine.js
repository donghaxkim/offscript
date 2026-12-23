// The store and the logic of "what do we know right now?".
//
// When a condition is unknown at compile time, both branches run. Each branch works directly on the store and
// keeps a log; afterwards the two results are merged into `condition ? a : b` formulas. While inside a branch we
// also remember what its condition tells us ("x is below 8"), which folds later conditions and proves that array
// indexes are in range.
import { Graph, isConst } from '../graph.js';
import { mixed, num, bool, str, text, kindOf, isContainer, Cell } from './values.js';

const INFINITE = [-Infinity, Infinity];
const intersect = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
const hull = (a, b) => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
const times = (a, b) => (a === 0 || b === 0 ? 0 : a * b);
export const isPlainInteger = s => /^(0|-?[1-9]\d{0,8})$/.test(s);

export class Machine {
  constructor() {
    this.graph = new Graph();
    this.zero = this.graph.constant(0);
    this.one = this.graph.constant(1);
    this.strings = [''];
    this.stringIds = new Map([['', 0]]);
    this.branches = [];            // unknown branches we are inside, outermost first
    this.known = new Map();        // condition id -> 0/1, true on this path
    this.bounds = new Map();       // number id -> [min, max], true on this path
    this.clauses = [];             // known conditions such as "not (a and b)" that may still tell us more
    this.rangeOfState = new Map(); // state id -> [min, max]
    this.fixedRanges = new Map();  // the same, for the few states whose limits are known beforehand
    this.rangeOfInput = new Map(); // input name -> [min, max]
    this.booleans = new Set();     // ids of state and input nodes that are always 0/1
    this.whole = new Map();
    this.simple = [];              // node id -> range that holds everywhere, whatever we know here
    this.clock = 0;
    this.budget = 0;
  }

  // ---- text ids
  intern(s) {
    let id = this.stringIds.get(s);
    if (id === undefined) { id = this.strings.length; this.strings.push(s); this.stringIds.set(s, id); }
    return id;
  }
  number(n) { return num(this.graph.constant(n)); }
  boolean(b) { return bool(b ? this.one : this.zero); }
  string(s) { return str(this.graph.constant(this.intern(s))); }

  // ---- conditions (always 0/1)
  isBoolean(n) {
    if (isConst(n)) return n.value === 0 || n.value === 1;
    if (this.booleans.has(n.id)) return true;
    if (n.op === 'lt' || n.op === 'le' || n.op === 'eq' || n.op === 'not') return true;
    return false;
  }
  not(n) {
    if (isConst(n)) return n.value ? this.zero : this.one;
    return n.op === 'not' ? n.args[0] : this.graph.op('not', n);
  }
  and(a, b) { return this.select(a, b, this.zero); }
  or(a, b) { return this.select(a, this.one, b); }

  /** condition ? a : b, for conditions that are already 0/1. */
  select(c, a, b) {
    if (isConst(c)) return c.value ? a : b;
    if (c.op === 'not') return this.select(c.args[0], b, a);
    const opposite = n => n.op === 'not' && n.args[0] === c;
    if (a === c) a = this.one; else if (opposite(a)) a = this.zero;
    if (b === c) b = this.zero; else if (opposite(b)) b = this.one;
    if (a === b) return a;
    if (a === this.one && b === this.zero) return c;
    if (a === this.zero && b === this.one) return this.not(c);
    return this.graph.op('sel', c, a, b);
  }

  equal(a, b) {
    if (isConst(a)) [a, b] = [b, a];
    if (isConst(b) && this.isBoolean(a)) {
      return b.value === 1 ? a : b.value === 0 ? this.not(a) : this.zero;
    }
    // (c ? 1 : 2) === 1 is just c.
    if (isConst(b) && a.op === 'sel' && (isConst(a.args[1]) || isConst(a.args[2]))) {
      return this.select(a.args[0], this.equal(a.args[1], b), this.equal(a.args[2], b));
    }
    // i === (c ? -1 : first), where i is never -1, is "not c, and i === first".
    for (const [x, y] of [[a, b], [b, a]]) {
      if (y.op !== 'sel') continue;
      const [c, p, q] = y.args, arm = isConst(p) ? p : isConst(q) ? q : null;
      if (!arm) continue;
      const [low, high] = this.range(x);
      if (arm.value < low || arm.value > high) return this.select(c, arm === p ? this.zero : this.equal(x, p), arm === p ? this.equal(x, q) : this.zero);
    }
    return this.graph.op('eq', a, b);
  }

  // ---- whole numbers and ranges
  isWhole(root) {
    const stack = [root];
    while (stack.length) {
      const n = stack[stack.length - 1];
      if (this.whole.has(n.id)) { stack.pop(); continue; }
      let answer;
      if (isConst(n)) answer = Number.isInteger(n.value);
      else if (n.op === 'state' || n.op === 'input') answer = true;
      else if (n.op === '/') answer = false;
      else if (['lt', 'le', 'eq', 'not', 'floor', 'ceil', 'trunc', 'round'].includes(n.op)) answer = true;
      else {
        const parts = n.op === 'sel' ? n.args.slice(1) : n.args;
        const waiting = parts.filter(x => !this.whole.has(x.id));
        if (waiting.length) { stack.push(...waiting); continue; }
        answer = parts.every(x => this.whole.get(x.id));
      }
      this.whole.set(n.id, answer);
      stack.pop();
    }
    return this.whole.get(root.id);
  }

  /** A range that needs no knowledge of the current path. Computed once per node, in the order they were made. */
  #simpleRange(n) {
    while (this.simple.length <= n.id) {
      const m = this.graph.nodes[this.simple.length];
      let r = INFINITE;
      if (isConst(m)) r = [m.value, m.value];
      else if (m.op === 'state') r = this.booleans.has(m.id) ? [0, 1] : this.fixedRanges.get(m.value) ?? INFINITE;
      else if (m.op !== 'input') r = this.#combine(m, m.args.map(a => this.simple[a.id]));
      this.simple.push(r);
    }
    return this.simple[n.id];
  }

  range(n) { this.budget = 150; return this.#range(n, 8); }

  /** 0, 1, or undefined when both are still possible here. */
  decide(n, effort = 1) { this.budget = 150 * effort; return this.#decide(n, 8 * effort); }

  #decide(n, depth) {
    if (isConst(n)) return n.value ? 1 : 0;
    const known = this.known.get(n.id);
    if (known !== undefined) return known;
    if (n.op === 'not') { const x = this.#decide(n.args[0], depth); return x === undefined ? x : 1 - x; }
    const [low, high] = this.#range(n, depth);
    return low === high && (low === 0 || low === 1) ? low : undefined;
  }

  #range(n, depth) {
    if (isConst(n)) return [n.value, n.value];
    const known = this.known.get(n.id);
    if (known !== undefined) return [known, known];
    let r = this.booleans.has(n.id) ? [0, 1] : this.#simpleRange(n);
    if (n.op === 'state') r = intersect(r, this.rangeOfState.get(n.value) ?? INFINITE);
    else if (n.op === 'input') r = intersect(r, this.rangeOfInput.get(n.value) ?? INFINITE);
    else if (depth > 0 && this.budget-- > 0) r = intersect(r, this.#rangeOfOperation(n, depth - 1));
    const bound = this.bounds.get(n.id);
    return bound ? intersect(r, bound) : r;
  }

  #rangeOfOperation(n, depth) {
    if (n.op === 'sel') {
      const [c, a, b] = n.args;
      const d = this.#decide(c, depth);
      if (d !== undefined) return this.#range(d ? a : b, depth);
      const undo = [];
      this.#assume(c, 1, undo); const whenTrue = this.#range(a, depth); this.#forget(undo);
      this.#assume(c, 0, undo); const whenFalse = this.#range(b, depth); this.#forget(undo);
      return hull(whenTrue, whenFalse);
    }
    return this.#combine(n, n.args.map(x => this.#range(x, depth)));
  }

  /** The range of an operation, from the ranges of its arguments. */
  #combine(n, ranges) {
    const [a, b] = ranges;
    const corners = f => { const v = [f(a[0], b[0]), f(a[0], b[1]), f(a[1], b[0]), f(a[1], b[1])]; return [Math.min(...v), Math.max(...v)]; };
    switch (n.op) {
      case '+': return [a[0] + b[0], a[1] + b[1]];
      case '-': return [a[0] - b[1], a[1] - b[0]];
      case '*': return corners(times);
      case '/': return b[0] > 0 || b[1] < 0 ? corners((x, y) => (Number.isFinite(y) ? x / y : 0)) : INFINITE;
      case 'rem': {
        const size = Math.max(Math.abs(b[0]), Math.abs(b[1])) - (this.isWhole(n.args[0]) && this.isWhole(n.args[1]) ? 1 : 0);
        return [a[0] < 0 ? Math.max(a[0], -size) : 0, a[1] > 0 ? Math.min(a[1], size) : 0];
      }
      case 'min': return [Math.min(a[0], b[0]), Math.min(a[1], b[1])];
      case 'max': return [Math.max(a[0], b[0]), Math.max(a[1], b[1])];
      case 'floor': case 'ceil': case 'trunc': case 'round': return [Math[n.op](a[0]), Math[n.op](a[1])];
      case 'abs': return a[0] >= 0 ? a : a[1] <= 0 ? [-a[1], -a[0]] : [0, Math.max(-a[0], a[1])];
      case 'lt': return a[1] < b[0] ? [1, 1] : a[0] >= b[1] ? [0, 0] : [0, 1];
      case 'le': return a[1] <= b[0] ? [1, 1] : a[0] > b[1] ? [0, 0] : [0, 1];
      case 'eq': return a[1] < b[0] || b[1] < a[0] ? [0, 0] : a[0] === a[1] && b[0] === b[1] && a[0] === b[0] ? [1, 1] : [0, 1];
      case 'not': return [1 - a[1], 1 - a[0]];
      case 'sel': return hull(ranges[1], ranges[2]);
      default: return INFINITE;
    }
  }

  /** Records that a condition is true (1) or false (0) on this path, and what follows from it. */
  #assume(n, truth, undo) {
    // Knowing less is always safe, so this stops when it has cost too much.
    if (isConst(n) || this.known.get(n.id) === truth || this.budget-- <= 0) return;
    undo.push([this.known, n.id, this.known.get(n.id)]);
    this.known.set(n.id, truth);
    const [a, b, c] = n.args;
    const limit = (node, low, high) => {
      if (isConst(node)) return;
      const old = this.bounds.get(node.id);
      undo.push([this.bounds, node.id, old]);
      this.bounds.set(node.id, intersect(old ?? INFINITE, [low, high]));
    };
    const step = n.op === 'lt' || n.op === 'le' ? (this.isWhole(a) && this.isWhole(b) ? 1 : 0) : 0;
    switch (n.op) {
      case 'not': this.#assume(a, 1 - truth, undo); break;
      case 'sel':
        if (b === this.zero && truth) { this.#assume(a, 0, undo); this.#assume(c, 1, undo); }
        if (c === this.zero && truth) { this.#assume(a, 1, undo); this.#assume(b, 1, undo); }
        if (b === this.one && !truth) { this.#assume(a, 0, undo); this.#assume(c, 0, undo); }
        if (c === this.one && !truth) { this.#assume(a, 1, undo); this.#assume(b, 0, undo); }
        this.clauses.push(n);
        undo.push([null]);
        break;
      case 'lt': case 'le': {
        const ra = this.#range(a, 2), rb = this.#range(b, 2);
        const strict = (n.op === 'lt') === Boolean(truth) ? step : 0;
        if (truth) { limit(a, -Infinity, rb[1] - strict); limit(b, ra[0] + strict, Infinity); }
        else { limit(a, rb[0] + strict, Infinity); limit(b, -Infinity, ra[1] - strict); }
        break;
      }
      case 'eq': {
        const [node, other] = isConst(a) ? [b, a] : [a, b];
        const r = this.#range(other, 2);
        if (truth) { limit(node, r[0], r[1]); limit(other, ...this.#range(node, 2)); }
        else if (isConst(other) && this.isWhole(node)) {
          const [low, high] = this.#range(node, 2);
          if (low === other.value) limit(node, low + 1, high);
          else if (high === other.value) limit(node, low, high - 1);
        }
        break;
      }
    }
  }
  /** If "a and b" is known to be false and a turns out true, then b is false. */
  #conclude(undo) {
    for (let again = true, rounds = 0; again && rounds < 4; rounds++) {
      again = false;
      for (const n of this.clauses.slice(-60)) {
        const truth = this.known.get(n.id), [c, a, b] = n.args;
        const known = x => (isConst(x) ? x.value : this.known.get(x.id));
        const learn = (x, value) => { if (known(x) === undefined) { this.#assume(x, value, undo); again = true; } };
        const which = known(c);
        if (which !== undefined) learn(which ? a : b, truth);
        else if (known(a) === 1 - truth) { learn(c, 0); learn(b, truth); }
        else if (known(b) === 1 - truth) { learn(c, 1); learn(a, truth); }
      }
    }
  }
  #forget(undo) {
    while (undo.length) {
      const [map, id, old] = undo.pop();
      if (!map) { this.clauses.pop(); continue; }
      if (old === undefined) map.delete(id); else map.set(id, old);
    }
  }

  /** Would `n` be certain if all of these conditions held? Used after the whole program is known. */
  decideUnder(conditions, n, effort) {
    const undo = [];
    for (const [condition, truth] of conditions) { this.budget = 2000; this.#assume(condition, truth, undo); }
    this.#conclude(undo);
    const answer = conditions.some(([c, truth]) => isConst(c) && Boolean(c.value) !== Boolean(truth)) ? 'never' : this.decide(n, effort);
    this.#forget(undo);
    return answer;
  }
  /** The conditions that hold on this path. */
  path() { return this.branches.flatMap(b => [...(b.facts ?? []), [b.condition, 1]]); }
  /** Something that is always true in the branch we are in, although no `if` says so. */
  takeAsFact(condition) {
    const branch = this.branches[this.branches.length - 1];
    (branch.facts ??= []).push([condition, 1]);
    this.budget = 2000;
    this.#assume(condition, 1, branch.undo);
    this.#conclude(branch.undo);
  }

  // ---- unknown branches
  enter(condition) {
    const branch = { condition, log: new Map(), undo: [], start: ++this.clock };
    this.branches.push(branch);
    this.budget = 2000;
    this.#assume(condition, 1, branch.undo);
    this.#conclude(branch.undo);
  }
  /** Ends a branch, puts the store back, and returns what the branch changed. */
  #roll() {
    const branch = this.branches.pop();
    this.#forget(branch.undo);
    const changes = new Map();
    for (const [cell, old] of branch.log) { changes.set(cell, cell.value); cell.value = old; }
    return changes;
  }
  /** Ends a branch that has no `else`. */
  leave() {
    const { condition } = this.branches[this.branches.length - 1];
    for (const [cell, value] of this.#roll()) this.put(cell, this.merge(condition, value, cell.value));
  }
  /** Runs both sides of an unknown condition. Returns both results merged. */
  fork(condition, whenTrue, whenFalse) {
    this.enter(condition);
    const a = whenTrue();
    const first = this.#roll();
    this.enter(this.not(condition));
    const b = whenFalse();
    const second = this.#roll();
    for (const cell of new Set([...first.keys(), ...second.keys()])) {
      this.put(cell, this.merge(condition, first.get(cell) ?? cell.value, second.get(cell) ?? cell.value));
    }
    return a && b ? this.merge(condition, a, b) : undefined;
  }
  /** Runs something and undoes everything it did to the store. Returns the changes. */
  rehearse(action) {
    const depth = this.branches.length;
    this.branches.push({ condition: this.one, log: new Map(), undo: [], start: ++this.clock });
    try { action(); }
    catch (error) {
      while (this.branches.length > depth) this.#roll();
      throw error;
    }
    return this.#roll();
  }

  /** Changes a cell without telling anyone. */
  put(cell, value) {
    const branch = this.branches[this.branches.length - 1];
    if (branch && cell.born < branch.start && !branch.log.has(cell)) branch.log.set(cell, cell.value);
    cell.value = value;
  }
  /** Assigns, and marks everything on the page that was computed from this cell as out of date. */
  assign(cell, value, at = cell.at) {
    cell.at = at;
    if (cell.value === value || (value.node && cell.value.k === value.k && cell.value.node === value.node)) return;
    cell.lastWrite = ++this.clock;
    this.put(cell, value);
    if (cell.flags) {
      for (const flag of cell.flags) this.put(flag, bool(this.zero));
      this.#shareFlags(value, cell.flags);
    }
  }
  /** An array made during this event and now visible to a view: later writes to its items must count too. */
  #shareFlags(value, flags) {
    for (const v of value.k === 'mixed' ? value.alternatives.map(x => x.value) : [value]) {
      if (!isContainer(v) || v.permanent) continue;
      for (const item of v.items) {
        item.flags = new Set([...(item.flags ?? []), ...flags]);
        this.#shareFlags(item.value, flags);
      }
    }
  }

  // ---- merging
  /** condition ? a : b for any two values. */
  merge(condition, a, b) {
    if (isConst(condition)) return condition.value ? a : b;
    if (a === b || b.k === 'unset') return a;
    if (a.k === 'unset') return b;
    if (a.k !== 'mixed' && b.k !== 'mixed' && kindOf(a) === kindOf(b)) return this.#mergeSameKind(condition, a, b);
    const list = v => (v.k === 'mixed' ? v.alternatives : [{ when: this.one, value: v }]);
    const out = new Map();
    for (const x of list(a)) out.set(kindOf(x.value), { ...x, when: this.and(condition, x.when) });
    for (const y of list(b)) {
      const kind = kindOf(y.value), x = list(a).find(z => kindOf(z.value) === kind);
      const when = this.select(condition, x ? x.when : this.zero, y.when);
      if (!x) out.set(kind, { ...y, when });
      else out.set(kind, {
        when, value: this.#mergeSameKind(condition, x.value, y.value),
        outside: x.outside && y.outside, emptyElsewhere: x.emptyElsewhere && y.emptyElsewhere,
      });
    }
    return this.#tidy([...out.values()]);
  }
  #mergeSameKind(c, a, b) {
    switch (a.k) {
      case 'num': return num(this.select(c, a.node, b.node));
      case 'bool': return bool(this.select(c, a.node, b.node));
      case 'str': return str(this.select(c, a.node, b.node));
      case 'text': return text(this.selectText(c, a.text, b.text));
      default: return a;
    }
  }
  #tidy(alternatives) {
    const possible = alternatives.filter(x => !(isConst(x.when) && !x.when.value));
    const certain = possible.find(x => isConst(x.when));
    if (certain) return certain.value;
    return possible.length === 1 ? possible[0].value : mixed(possible);
  }
  /** Drops alternatives that cannot happen on this path. */
  resolve(value) {
    if (value.k !== 'mixed') return value;
    const possible = [];
    for (const x of value.alternatives) {
      const d = this.decide(x.when);
      if (d === 1) return x.value;
      if (d !== 0) possible.push(x);
    }
    if (possible.length === 0) return value.alternatives[0].value;       // this path never happens
    return possible.length === 1 ? possible[0].value : possible.length === value.alternatives.length ? value : mixed(possible);
  }

  // ---- text
  selectText(c, a, b) {
    if (isConst(c)) return c.value ? a : b;
    if (a === b || (a.t === 'lit' && b.t === 'lit' && a.s === b.s)) return a;
    const number = x => (x.t === 'num' ? x.node : x.t === 'lit' && isPlainInteger(x.s) ? this.graph.constant(+x.s) : null);
    const string = x => (x.t === 'str' ? x.node : x.t === 'lit' ? this.graph.constant(this.intern(x.s)) : null);
    if (string(a) && string(b)) return { t: 'str', node: this.select(c, string(a), string(b)) };
    if (number(a) && number(b)) return { t: 'num', node: this.select(c, number(a), number(b)) };
    return { t: 'sel', cond: c, a, b };
  }
  joinText(parts) {
    const flat = [];
    for (const part of parts.flatMap(p => (p.t === 'cat' ? p.parts : [p]))) {
      const last = flat[flat.length - 1];
      if (part.t === 'lit' && last?.t === 'lit') flat[flat.length - 1] = { t: 'lit', s: last.s + part.s };
      else if (!(part.t === 'lit' && part.s === '')) flat.push(part);
    }
    return flat.length === 0 ? { t: 'lit', s: '' } : flat.length === 1 ? flat[0] : { t: 'cat', parts: flat };
  }

  newCell(value, options) {
    const cell = new Cell(value, { ...options, born: ++this.clock });
    cell.lastWrite = this.clock;
    return cell;
  }
}
