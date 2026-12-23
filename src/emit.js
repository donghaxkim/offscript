// Turns an AppModel into CSS: one formula per state variable, plus the runtime that applies them.
//
// Three facts about CSS shape this file (all measured in Chromium, see docs/research/technical.md):
// 1. A registered number read through var() keeps 6 digits. So whole numbers beyond +-99,999 live in two
//    variables (high * 1,000,000 + low), and a fraction is never stored: it is written out in full inside the
//    operation that makes it whole.
// 2. Every variable costs time on every event, so an expression used once is written where it is used,
//    until the text gets long or deep. More than about 90 nested brackets is not accepted at all.
// 3. if(style(--x:1)) can only test variables.
//
// Nothing here recurses over the graph: programs with long chains of formulas must not overflow the stack.

import { evaluate, isConst } from './graph.js';
import { analyse, reachable } from './ranges.js';
import { growsPast } from './growth.js';
import { runtime, element, textOf } from './runtime.js';
import { CompileError } from './errors.js';

const SMALL = 99999, BASE = 1000000;
const REFUSE = 8000, WARN = 1500;           // helper variables; a split number counts as two
const SHOWN = 2e9, REMEMBERED = 1e12;       // numbers that are exact on the page, and in memory
const REMEMBER = 3000;                      // state variables: the most that was ever tested
const LONG = 1200, DEEP = 14;               // an inline whole-number expression bigger than this gets a variable
const FRACTION_LONG = 20000, FRACTION_DEEP = 60, TEXT_LONG = 200000;

const STUCK = 74483;                         // the one start from which Math.random() would repeat itself: (x * 1103 + 12345) % 99991 is x

const halves = x => [String(Math.trunc(x / BASE) + 0), String(x % BASE + 0)];

/** A string as a CSS string. Everything unusual is written as a code point, so no page encoding can break it. */
export function quote(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (c === 0 || (c >= 0xd800 && c <= 0xdfff)) out += '\\fffd ';      // what a browser shows for these
    else if (c < 32 || c > 126 || ch === '"' || ch === '\\' || ch === '<' || ch === '>') out += `\\${c.toString(16)} `;
    else out += ch;
  }
  return `${out}"`;
}

/**
 * An expression as CSS text. `kind` says when brackets are needed: 'atom' never, 'sum' and 'product' inside others.
 * depth: nested brackets. chain: how many variables must be worked out one after another before this one.
 * high, low: the two halves, for whole numbers that may be large. arms: the inside of an if(), to extend it.
 */
const atom = (text, more) => ({ text, kind: 'atom', depth: 0, chain: 0, size: text.length, ...more });
const literal = x => {
  const [high, low] = halves(x);
  return atom(String(x + 0), { high, low });
};
const math = e => (e.kind === 'atom' ? e.text : `(${e.text})`);
const alone = e => (e.kind === 'atom' ? e.text : `calc(${e.text})`);

class Emitter {
  constructor(model, { prefix = '' }) {
    this.model = model;
    this.v = name => `--${prefix}${name}`;
    this.ranges = analyse(model);
    this.nodes = reachable(model);
    this.temporaries = [];                  // [name, value]
    this.first = new Map();                 // variable => its value before the first event, where that is not 0
    this.start = { state: model.state.map(s => s.init), input: Object.fromEntries(model.controls.map(c => [`c${c.id}`, c.init])) };
    this.startMemo = new Map();
    this.numbers = [];
    this.uses = new Map();                  // node => { value, cond, stored }
    this.done = new Map();                  // node => { value, cond } as CSS
    this.longest = 0;
    this.planned = new Map();               // parts of texts are often shared too
    this.wanted = new Set();
    this.#settle();
  }

  // ---- step 1: drop what is already decided

  /** Expressions with only one possible value become that value; choices already made disappear. */
  #settle() {
    this.real = new Map();
    const values = new Map();
    this.constant = x => {
      if (!values.has(x)) values.set(x, { id: -1, op: 'const', args: [], value: x });
      return values.get(x);
    };
    for (const n of this.nodes) {
      const r = this.ranges.get(n);
      let to = n;
      if (isConst(n)) to = this.constant(n.value + 0);
      else if (r.min === r.max && r.isInt) to = this.constant(r.min + 0);
      else if (n.op === 'sel') {
        const [c, a, b] = n.args.map(x => this.real.get(x));
        if (isConst(c)) to = c.value ? a : b;
        else if (a === b) to = a;
        else if (isConst(a) && isConst(b) && a.value === 1 && b.value === 0) to = c;
      }
      this.real.set(n, to);
    }
  }
  args(n) { return n.args.map(x => this.real.get(x)); }
  range(n) { return isConst(n) ? { min: n.value, max: n.value, isInt: Number.isInteger(n.value) } : this.ranges.get(n); }
  isWhole(n) { return this.range(n).isInt; }
  isSmall(n) { const r = this.range(n); return r.isInt && r.min >= -SMALL && r.max <= SMALL; }
  isTruth(n) { const r = this.range(n); return r.isInt && r.min >= 0 && r.max <= 1; }

  /** `x == 5` can be tested directly as style(--x:5). Returns [x, 5]. */
  #direct(n) {
    if (n.op !== 'eq') return null;
    const [a, b] = this.args(n);
    if (isConst(b) && this.isWhole(b) && this.isSmall(a)) return [a, b.value];
    if (isConst(a) && this.isWhole(a) && this.isSmall(b)) return [b, a.value];
    return null;
  }
  /** `p && q` and its relatives, which the graph writes as a choice. */
  #logic(n) {
    if (n.op !== 'sel' || !this.isTruth(n)) return null;
    const [p, a, b] = this.args(n), is = (x, v) => isConst(x) && x.value === v;
    // Both sides must be 0 or 1 by themselves. `n` can be 0/1 only because the condition rules out the rest.
    if (!this.isTruth(a) || !this.isTruth(b)) return null;
    if (is(b, 0)) return { op: 'and', p, q: a, flip: false };
    if (is(a, 1)) return { op: 'or', p, q: b, flip: false };
    if (is(a, 0)) return { op: 'and', p, q: b, flip: true };              // !p && q
    if (is(b, 1)) return { op: 'or', p, q: a, flip: true };               // !p || q
    return null;
  }

  // ---- step 2: count uses, from the results back to the inputs

  #use(n) { let u = this.uses.get(n); if (!u) this.uses.set(n, u = { value: 0, cond: 0, stored: false }); return u; }
  needValue(n, times = 1) { this.#use(n).value = Math.min(1e6, this.#use(n).value + times); }
  needCond(n, times = 1) { this.#use(n).cond = Math.min(1e6, this.#use(n).cond + times); }
  needStored(n) { this.#use(n).stored = true; }

  count() {
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i], u = this.uses.get(n);
      if (!u || this.real.get(n) !== n || !n.args.length) continue;
      const args = this.args(n);
      if (u.cond && !u.stored) {
        const direct = this.#direct(n), logic = this.#logic(n);
        if (direct) this.needStored(direct[0]);
        else if (n.op === 'not') this.needCond(args[0], u.cond);
        else if (logic && u.cond + u.value === 1) { this.needCond(logic.p); this.needCond(logic.q); }
        else u.stored = true;
      }
      if (u.stored || (u.value > 1 && this.isWhole(n))) u.stored = true;
      const times = u.stored ? 1 : u.value;   // a fraction is written out again at each place it is used
      if (!times) continue;
      if (n.op === 'sel' && !this.#logic(n)) {
        this.needCond(args[0], times); this.needValue(args[1], times); this.needValue(args[2], times);
      } else if (this.#logic(n)) {
        this.needValue(args[0], times); this.needValue(this.#logic(n).q, times);
      } else for (const x of args) this.needValue(x, times);
    }
  }

  // ---- step 3: write the text, from the inputs to the results

  write() {
    for (const n of this.nodes) {
      const u = this.uses.get(n);
      if (!u || this.real.get(n) !== n) continue;
      const out = {};
      this.done.set(n, out);
      if (!n.args.length) { out.value = this.#leaf(n); continue; }
      const store = () => { out.value = this.#store(n, this.#formula(n)); out.stored = true; };
      if (u.stored) store();
      else {
        if (u.value) {
          const e = this.#formula(n), limits = this.isWhole(n) ? [LONG, DEEP] : [FRACTION_LONG, FRACTION_DEEP];
          if (e.size <= limits[0] && e.depth <= limits[1]) out.value = e;
          else if (this.isWhole(n)) { out.value = this.#store(n, e); out.stored = true; }
          else throw new CompileError('A calculation here keeps a fraction through too many steps', {
            hint: 'CSS cannot store fractions exactly. Round an earlier result with Math.round() or Math.floor().' });
        }
        if (u.cond && !out.stored) {
          const test = this.#test(n);
          // Too long to repeat inside others: kept as 0 or 1. The test itself is stored and not the formula, because
          // count() asked for what is inside it as tests only; there may be no values to calculate with.
          if (test.size <= LONG && test.depth <= DEEP) out.cond = test;
          else { out.value = this.#store(n, atom(`if(${test.text}:1;else:0)`, { chain: test.chain, depth: test.depth + 1 }), true); out.stored = true; }
        }
      }
    }
  }
  value(n) { return isConst(n) ? literal(n.value) : this.done.get(n).value; }
  /** A test for if() or @container that is true when n is 1. */
  cond(n) {
    if (isConst(n)) throw new Error('A decided condition should have been removed');
    const { cond } = this.done.get(n);
    if (cond) return cond;
    const { name, chain } = this.single(n), text = `style(${name}:1)`;
    return { text, not: `not ${text}`, depth: 0, chain, size: text.length };
  }
  /** A value in one variable, for style(). What is tested there is 0, 1 or a text number, even if its range was not proven. */
  single(n) {
    const out = this.done.get(n);
    if (out.value.name) return out.value;
    return out.single ??= this.#store(n, out.value, true);
  }

  #leaf(n) {
    const name = n.op === 'state' ? `s${n.value}` : String(n.value);
    return this.isSmall(n) || !this.isWhole(n) ? atom(`var(${this.v(name)})`, { name: this.v(name), high: '0', low: `var(${this.v(name)})` })
      : this.#pair(name);
  }
  #pair(name) {
    const high = `var(${this.v(`${name}h`)})`, low = `var(${this.v(`${name}l`)})`;
    return { text: `${high}*${BASE} + ${low}`, kind: 'sum', depth: 0, chain: 0, size: 40, high, low };
  }

  /** Gives an expression its own variable, or two. */
  #store(n, e, single = false) {
    const name = `t${this.temporaries.length}`, chain = e.chain + 1, big = !single && !this.isSmall(n);
    const x = evaluate(n, this.start, this.startMemo);
    this.startsWith(big ? [`${name}h`, `${name}l`] : [name], Number.isFinite(x) ? x : 0);
    this.longest = Math.max(this.longest, chain);
    if (!big) { this.temporaries.push([this.v(name), alone(e)]); return { ...atom(`var(${this.v(name)})`), name: this.v(name), high: '0', low: `var(${this.v(name)})`, chain }; }
    this.temporaries.push([this.v(`${name}h`), e.high], [this.v(`${name}l`), e.low]);
    return { ...this.#pair(name), chain };
  }

  /** Two names mean the two halves of a large number. */
  startsWith(names, x) { (names.length > 1 ? halves(x) : [String(x + 0)]).forEach((text, i) => { if (text !== '0') this.first.set(this.v(names[i]), text); }); }

  #formula(n) {
    const args = this.args(n), logic = this.#logic(n);
    if (n.op === 'sel' && !logic) return this.#choice(n, args);
    const parts = (logic ? [logic.p, logic.q] : args).map(x => this.value(x)), [a, b] = parts;
    /** `levels` is how many brackets or functions the text adds around its arguments. */
    const make = (kind, text, levels) => {
      const e = { text, kind, chain: Math.max(...parts.map(p => p.chain)), size: text.length,
        depth: levels + Math.max(...parts.map(p => p.depth + (p.kind === 'atom' ? 0 : 1))) };
      if (this.isSmall(n)) { e.high = '0'; e.low = alone(e); } else if (this.isWhole(n)) {
        e.high = `round(to-zero,${math(e)}/${BASE},1)`; e.low = `rem(${text},${BASE})`;
      }
      return e;
    };
    if (logic) {
      const { op, flip } = logic, p = a.text, q = b.text;
      if (op === 'and') return make('atom', flip ? `max(0,${q} - ${math(a)})` : `min(${p},${q})`, 1);
      return make('atom', flip ? `max(1 - ${math(a)},${q})` : `max(${p},${q})`, 1);
    }
    // Left to right, exactly as JavaScript would: fractions make the order matter.
    const left = a.kind === 'sum' ? `(${a.text})` : a.text;
    switch (n.op) {
      case '+': return make('sum', `${a.text} + ${b.kind === 'sum' ? math(b) : b.text}`, 0);
      case '-': return make('sum', `${a.text} - ${b.kind === 'sum' ? math(b) : b.text}`, 0);
      case '*': case '/': return make('product', `${left}${n.op}${math(b)}`, 0);
      case 'rem': return make('atom', `rem(${a.text},${b.text})`, 1);
      case 'min': case 'max': return make('atom', `${n.op}(${a.text},${b.text})`, 1);
      case 'abs': return make('atom', `abs(${a.text})`, 1);
      case 'floor': case 'ceil': case 'trunc': case 'round': {
        if (this.isWhole(args[0])) return a;
        const how = { floor: 'down,', ceil: 'up,', trunc: 'to-zero,', round: '' }[n.op];
        return make('atom', `round(${how}${a.text},1)`, 1);
      }
      // sign() and not clamp(0, b - a, 1): that is only right for whole numbers.
      case 'lt': return make('atom', `max(0,sign(${b.text} - ${math(a)}))`, 2);
      case 'le': return make('sum', `1 - max(0,sign(${a.text} - ${math(b)}))`, 2);
      case 'eq': return make('sum', `1 - abs(sign(${a.text} - ${math(b)}))`, 2);
      case 'not': return make('sum', `1 - ${math(a)}`, 0);
    }
    throw new Error(`Unknown operation: ${n.op}`);
  }

  /** if(): a chain of choices becomes one flat list of tests, whichever side the chain grows on. */
  #choice(n, [c, x, y]) {
    const test = this.cond(c), a = this.value(x), b = this.value(y);
    const flat = !b.arms && a.arms ? [test.not, b, a] : [test.text, a, b];
    const [when, now, rest] = flat;
    const arms = {}, forms = this.isWhole(n) && !this.isSmall(n) ? ['text', 'high', 'low'] : ['text'];
    for (const f of forms) {
      const show = e => (f === 'text' ? alone(e) : e[f]);
      arms[f] = `${when}:${show(now)};${rest.arms?.[f] ?? `else:${show(rest)}`}`;
    }
    const e = atom(`if(${arms.text})`);
    e.arms = arms;
    e.chain = Math.max(test.chain, a.chain, b.chain);
    e.depth = Math.max(test.depth, now.depth + 2, rest.depth + (rest.arms ? 0 : 2));
    e.high = arms.high ? `if(${arms.high})` : '0';
    e.low = arms.low ? `if(${arms.low})` : e.text;
    return e;
  }

  #test(n) {
    const direct = this.#direct(n);
    if (direct) {
      const { name, chain } = this.single(direct[0]), text = `style(${name}:${direct[1] + 0})`;
      return { text, not: `not ${text}`, depth: 0, chain, size: text.length };
    }
    if (n.op === 'not') { const t = this.cond(this.args(n)[0]); return { ...t, text: t.not, not: t.text }; }
    const { op, p, q, flip } = this.#logic(n), a = this.cond(p);
    if (isConst(q)) return flip ? { ...a, text: a.not, not: a.text } : a;     // p ? 0 : 1
    const b = this.cond(q);
    const text = `(${flip ? a.not : a.text}) ${op} (${b.text})`;
    return { text, not: `not (${text})`, depth: 1 + Math.max(a.depth, b.depth), chain: Math.max(a.chain, b.chain), size: text.length };
  }

  // ---- what the page shows

  /** Turns string choices into text choices when that is short, and drops decided ones. */
  plan(text) {
    if (!this.planned.has(text)) this.planned.set(text, this.#plan(text));
    return this.planned.get(text);
  }
  #plan(text) {
    switch (text.t) {
      case 'cat': return { t: 'cat', parts: text.parts.map(p => this.plan(p)) };
      case 'sel': {
        // A loop, because `a ? .. : b ? .. : ...` can be long.
        const arms = [];
        while (text.t === 'sel') {
          const c = this.real.get(text.cond);
          if (isConst(c)) { text = c.value ? text.a : text.b; continue; }
          arms.push([c, this.plan(text.a)]);
          text = text.b;
        }
        return arms.length ? { t: 'choice', arms, rest: this.plan(text) } : this.plan(text);
      }
      case 'num': {
        const n = this.real.get(text.node);
        if (isConst(n)) return { t: 'lit', s: String(n.value + 0) };
        if (!this.isWhole(n)) throw new CompileError('This would show a number that may have a fraction', {
          hint: 'Round it first, for example with Math.round().' });
        return { t: 'num', node: n };
      }
      case 'str': return this.#strings(this.real.get(text.node));
      default: return text;
    }
  }
  #strings(n) {
    const say = id => ({ t: 'lit', s: this.model.strings[id] ?? '' });
    if (isConst(n)) return say(n.value);
    // Written out as choices if that is short; otherwise one variable holds the id.
    const arms = [];
    let rest = null, short = true;
    for (let x = n; short; ) {
      if (isConst(x)) { rest = say(x.value); break; }
      const [c, a, b] = x.op === 'sel' ? this.args(x) : [];
      if (!c || !isConst(a) || arms.length > 40) { short = false; break; }
      arms.push([c, say(a.value)]); x = b;
    }
    if (short) return { t: 'choice', arms, rest };
    const ids = this.#possible(n), r = this.range(n);
    const list = [...ids].filter(id => id >= r.min && id <= r.max).sort((a, b) => a - b);
    return { t: 'pick', node: n, options: list.map(id => [id, this.model.strings[id] ?? '']) };
  }
  /** Every string id an expression can produce, following state back to where it was set. */
  #possible(n) {
    const ids = new Set(), seen = new Set(), stack = [n];
    while (stack.length) {
      const x = this.real.get(stack.pop()) ?? null;
      if (!x || seen.has(x)) continue;
      seen.add(x);
      if (isConst(x)) ids.add(x.value);
      else if (x.op === 'sel') stack.push(x.args[1], x.args[2]);
      else if (x.op === 'state') { ids.add(this.model.state[x.value].init); stack.push(this.model.next[x.value]); }
      else if (x.op === 'input' && /^a\d/.test(x.value)) { ids.add(0); for (const s of this.model.sources) ids.add(s.args[+x.value.slice(1)] ?? 0); }
      else for (let i = 0; i < this.model.strings.length; i++) ids.add(i);
    }
    return ids;
  }
  needText(t) {
    if (this.wanted.has(t)) return;
    this.wanted.add(t);
    if (t.t === 'cat') t.parts.forEach(p => this.needText(p));
    else if (t.t === 'num') this.needValue(t.node);
    else if (t.t === 'pick') this.needStored(t.node);
    else if (t.t === 'choice') { for (const [c, x] of t.arms) { this.needCond(c); this.needText(x); } this.needText(t.rest); }
  }
  /** The `content` value. `whole` is true when this is all the text, so that no text means no box. */
  content(t, counters, whole = true, memo = new Map()) {
    const key = whole ? 'whole' : 'part', known = memo.get(t);
    if (known?.[key] !== undefined) return known[key];
    const css = this.#content(t, counters, whole, memo);
    if (css.length > TEXT_LONG) throw new CompileError('A text here is put together in too many different ways', {
      hint: 'Set the text once, at the end, from a few variables, instead of building it up in steps.' });
    memo.set(t, { ...known, [key]: css });
    return css;
  }
  #content(t, counters, whole, memo) {
    const nothing = whole ? 'none' : '""';
    switch (t.t) {
      case 'lit': this.hasNull ||= t.s.includes('\0'); return t.s ? quote(t.s) : nothing;
      case 'num': {
        let name = counters.get(t.node);
        if (!name) counters.set(t.node, name = `offscript-${counters.size}`);
        return `counter(${name})`;
      }
      case 'cat': {
        const parts = t.parts.filter(p => p.t !== 'lit' || p.s);
        return parts.length ? parts.map(p => this.content(p, counters, whole && parts.length === 1, memo)).join(' ') : nothing;
      }
      case 'pick': {
        const { name } = this.single(t.node), show = s => (s ? quote(s) : nothing), last = t.options.at(-1);
        this.hasNull ||= t.options.some(([, s]) => s.includes('\0'));
        const tests = t.options.slice(0, -1).map(([id, s]) => `style(${name}:${id}):${show(s)};`).join('');
        return tests ? `if(${tests}else:${show(last?.[1] ?? '')})` : show(last?.[1] ?? '');
      }
      case 'choice': return `if(${t.arms.map(([c, x]) => `${this.cond(c).text}:${this.content(x, counters, whole, memo)};`).join('')}else:${this.content(t.rest, counters, whole, memo)})`;
    }
    throw new Error(`Unknown text: ${t.t}`);
  }
}

// Not `pointer-events: none`: a finger that finds nothing under it presses the nearest button instead. The program ignores
// presses of a disabled button by itself. `user-select` has no effect on a button; test/differential.js looks for it.
// What Chromium draws for a disabled button. In the lowest layer, so the page's own colours win, as they do for real.
const DISABLED = 'color:light-dark(rgba(16,16,16,.3),rgba(255,255,255,.3));background-color:light-dark(rgba(239,239,239,.3),rgba(19,1,1,.3));' +
  'border-color:light-dark(rgba(118,118,118,.3),rgba(195,195,195,.3));cursor:default;user-select:none';
// A real form control would still react to clicks and keys by itself, so it is switched off completely.
const DISABLED_CONTROL = 'opacity:.5;pointer-events:none;interactivity:inert';

/**
 * Numbers that may get too large. Counters stop at 2,147,483,647, and two halves hold 10^12. A number that only counts
 * can pass any limit in theory; those are left out, or every counter would give a warning.
 */
function largeNumbers(model, e, slots) {
  const shown = new Map(), targets = [], owners = new Map();
  for (const slot of slots) {
    const texts = slot.text ? [slot.text] : [];
    for (const t of texts) {
      if (t.t === 'num' && !shown.has(t.node)) shown.set(t.node, slot);
      texts.push(...(t.parts ?? []), ...(t.arms ?? []).map(a => a[1]), ...(t.rest ? [t.rest] : []));
    }
  }
  for (const n of shown.keys()) targets.push([n, SHOWN]);
  for (const s of model.state) {
    const n = model.next[s.id];
    if (s.id !== model.seed && !isConst(n)) { targets.push([n, REMEMBERED]); owners.set(n, s); }
  }
  // What is worked out on the way, and stored in between. That matters when the calculation goes on, as in `a * b % m`.
  // Comparing is safe: a few wrong digits at the end do not make 10^13 smaller than a limit.
  const goesOn = new Set();
  for (const n of e.nodes.toReversed()) {
    if (['+', '-', '*', '/', 'rem'].includes(n.op)) n.args.forEach(x => goesOn.add(x));
    else if (goesOn.has(n) && !['lt', 'le', 'eq', 'not'].includes(n.op)) n.args.forEach(x => goesOn.add(x));
  }
  for (const [n, out] of e.done) if (out.stored && goesOn.has(n) && !shown.has(n) && !owners.has(n)) targets.push([n, REMEMBERED]);
  const large = growsPast(model, e.ranges, targets), out = new Map();
  const add = (at, message, hint) => { const { line, column } = at ?? { line: 0, column: 0 }; if (!out.has(line)) out.set(line, { message, line, column, hint }); };
  const hint = 'Keep it below that, for example with Math.min(n, 2000000000), or show it in larger units, such as thousands.';
  // After `n *= 7; el.textContent = n;` the text on the page is a state of its own. Then the variable is the one to talk about.
  const isVariable = s => !/ \(|^#|^</.test(s.name);
  /** What one event puts into a state: the graph has `ev == 2 ? ... : ev == 1 ? ... : unchanged`. */
  const written = (s, ev) => {
    for (let n = model.next[s.id]; ; n = n.args[2]) {
      const [c, x] = n.args;
      if (n.op !== 'sel' || c.op !== 'eq' || !c.args.some(a => a.op === 'input' && a.value === 'ev')) return n;
      if (c.args.some(a => isConst(a) && a.value === ev)) return x;
    }
  };
  const twin = (s, ev) => (isVariable(s) ? s : model.state.find(x => isVariable(x) && written(x, ev) === written(s, ev) && !isConst(written(s, ev))));
  const place = (s, ev) => s?.places?.[ev] ?? s?.at;
  const told = new Set();
  for (const [n, ev] of large) if (shown.has(n)) {
    const state = n.op === 'state' ? twin(model.state[n.value], ev) : null;
    if (state) told.add(state.id);
    const own = n.op === 'state' ? model.state[n.value] : null;
    add(place(state ?? own, ev) ?? shown.get(n).at, `${state ? `\`${state.name}\`` : 'The number shown here'} can pass 2,000,000,000. The page cannot show such a number: it stops at 2,147,483,647.`, hint);
  }
  for (const [n, ev] of large) {
    const s = owners.get(n);
    if (s && isVariable(s) && !told.has(s.id)) add(place(s, ev), `\`${s.name}\` can pass 1,000,000,000,000. The page does not remember such a number exactly.`, hint);
  }
  // Without a place of its own, such a value is reported where the first variable that uses it is set.
  if (!out.size) for (const [n, ev] of large) {
    const uses = root => { const seen = new Set(), stack = [root]; while (stack.length) { const x = stack.pop(); if (x === n) return true; if (x && !seen.has(x)) { seen.add(x); stack.push(...x.args); } } return false; };
    const s = model.state.find(s => uses(model.next[s.id]));
    add(place(s, ev), 'A number that is worked out here can pass 1,000,000,000,000, and is then no longer exact.', 'Keep the numbers smaller, for example with Math.min(n, 1000000) before multiplying.');
  }
  return [...out.values()];
}

/**
 * @param model AppModel, see docs/CONTRACT.md
 * @param options.fallback add the notice for browsers where the memory does not work
 * @param options.prefix   put before every variable name, for pages that already use names such as --s1
 * @param options.key      the attribute that marks elements, for pages that already use data-k
 * @param options.track    'disabled' and/or 'hidden': also return a variable for each of these, in stateVars
 */
export function emit(model, { fallback = true, prefix = '', key = 'data-k', track = [] } = {}) {
  const e = new Emitter(model, { prefix }), { v } = e;
  const stateNode = new Map(e.nodes.filter(n => n.op === 'state').map(n => [n.value, n]));

  // What must be worked out: the next state, and what the page shows.
  const next = model.state.map(s => {
    const n = e.real.get(model.next[s.id]), self = stateNode.get(s.id);
    if (n === self || (self && isConst(n) && e.real.get(self) === n)) return null;     // never changes
    if (!e.isWhole(n)) throw new CompileError(`"${s.name}" would have to remember a number with a fraction`, {
      hint: 'Keep whole numbers in variables: use Math.round() or Math.floor(), or count in smaller units, such as cents.' });
    if (isConst(n) && n.value === s.init && s.id !== model.seed) return null;
    return n;
  });
  next.forEach(n => n && e.needValue(n));
  const slots = model.slots.map(slot => {
    if (slot.prop === 'text') { const text = e.plan(slot.text); e.needText(text); return { ...slot, text }; }
    const node = e.real.get(slot.node);
    if (!isConst(node)) slot.prop === 'class' || track.includes(slot.prop) ? e.needStored(node) : e.needCond(node);
    return { ...slot, node };
  });
  e.count();
  e.write();

  // ---- state
  const inputs = new Map(e.nodes.filter(n => n.op === 'input').map(n => [n.value, n]));
  const run = runtime(model, { v, fallback, halves, key,
    isBig: name => inputs.has(name) && e.isWhole(inputs.get(name)) && !e.isSmall(inputs.get(name)),
    isWhole: name => !inputs.has(name) || e.isWhole(inputs.get(name)) });
  const numbers = [...run.numbers], captured = [...run.captured], reads = [], writes = [], layout = [];
  if (model.seed !== null) reads.push(`${v('o-start')}:random(--offscript,1,99990,1)`);
  for (const s of model.state) {
    const node = stateNode.get(s.id), n = next[s.id];
    // A state nobody reads is still stored: tests and curious people can look at it.
    const small = node ? e.isSmall(node) : Math.abs(s.init) <= SMALL && (!n || e.isSmall(n));
    const names = small ? [`s${s.id}`] : [`s${s.id}h`, `s${s.id}l`], first = small ? [String(s.init + 0)] : halves(s.init);
    if (s.id === model.seed) first[first.length - 1] = `if(style(${v('o-start')}:${STUCK}):1;else:var(${v('o-start')}))`;
    e.startsWith(names, s.init);
    layout.push({ id: s.id, vars: names.map(v), base: BASE });
    const value = n && e.value(n), forms = value && (small ? [alone(value)] : [value.high, value.low]);
    names.forEach((name, i) => {
      const part = name.slice(1);
      numbers.push(v(name));
      if (!n) { reads.push(`${v(name)}:${first[i]}`); return; }
      reads.push(`${v(name)}:var(${v(`h${part}`)},${first[i]})`);
      writes.push(`${v(`n${part}`)}:${forms[i]}`);
      numbers.push(v(`n${part}`));
      captured.push({ next: v(`n${part}`), kept: v(`m${part}`), held: v(`h${part}`), init: first[i] });
    });
    if (value) e.longest = Math.max(e.longest, value.chain + 1);
  }

  // ---- page
  const classVars = [], propVars = [], layered = [], shown = [], fixed = new Map();
  /** The variable that holds a 0/1 node, for rules in the page's CSS. */
  const variable = node => {
    if (!isConst(node)) return e.single(node).name;
    if (!fixed.has(node.value)) { fixed.set(node.value, v(`k${node.value}`)); numbers.push(v(`k${node.value}`)); reads.push(`${v(`k${node.value}`)}:${node.value}`); }
    return fixed.get(node.value);
  };
  for (const slot of slots) {
    const at = element(slot.el, key), { node } = slot;
    if (slot.prop === 'text') {
      e.hasNull = false;
      const counters = new Map(), content = e.content(slot.text, counters);
      if (e.hasNull) model.warnings.push({ message: 'This text can contain the character "\\0", which CSS cannot show. The page shows \ufffd instead.', line: 0, column: 0, ...slot.at, hint: 'Leave that character out.' });
      const resets = [...counters].map(([n, name]) => `${name} ${alone(e.value(n))}`).join(' ');
      shown.push(`${textOf(slot.el)}{${resets ? `counter-reset:${resets}!important;` : ''}content:${content}!important}`);
    } else if (slot.prop === 'class') {
      classVars.push({ el: slot.el, name: slot.name, cssVar: variable(node) });
    } else {
      if (track.includes(slot.prop)) propVars.push({ el: slot.el, prop: slot.prop, cssVar: variable(node) });
      const control = model.controls.some(c => c.el === slot.el);
      const rule = `${at}{${slot.prop === 'hidden' ? 'display:none' : control ? DISABLED_CONTROL : DISABLED}}`;
      if (isConst(node)) { if (node.value) layered.push(rule); } else layered.push(`@container ${e.cond(node).text}{${rule}}`);
    }
  }

  model.warnings.push(...largeNumbers(model, e, slots));

  const temporaries = e.temporaries.length;
  if (temporaries > REFUSE) throw new CompileError(`This app needs ${temporaries} intermediate values. The limit is ${REFUSE}, because browsers crash not far above it.`, {
    hint: 'Use fewer or smaller arrays, shorter loops, or a smaller board.' });
  const stateVars = layout.reduce((sum, s) => sum + s.vars.length, 0);
  if (stateVars > REMEMBER) throw new CompileError(`This app remembers ${stateVars} values. The limit is ${REMEMBER}.`, { hint: 'Use fewer or smaller arrays.' });
  if (temporaries > WARN) model.warnings.push({ message: `This app needs ${temporaries} intermediate values, so each click will be slow on most phones.`, line: 0, column: 0,
    hint: 'Smaller arrays and shorter loops help most.' });

  numbers.push(...e.temporaries.map(t => t[0]));
  // The initial value matters. In the first style pass both memory animations start at once, which makes a cycle
  // state -> next -> copy -> state, and a browser gives every variable in a cycle its initial value. So the first
  // drawn frame shows whatever is written here.
  for (const c of run.captured) if (c.seen) e.first.set(c.seen, c.init);
  const property = (inherits, first = 0) => name => `@property ${name}{syntax:"<number>";inherits:${inherits};initial-value:${first}}`;
  const css = [
    // First, so that this layer is the weakest for normal rules and the strongest for !important ones.
    `@layer offscript{`, run.layer, ...shown, ...layered, `}`,
    ...[...new Set(numbers)].map(name => property(true, e.first.get(name))(name)), ...run.local.map(property(false)),
    ...(model.seed === null ? [] : [property(false, model.state[model.seed].init)(v('o-start'))]),
    run.css.trimEnd(),
    `o-a{`, ...[...run.before, ...reads, ...e.temporaries.map(t => t.join(':')), ...writes, ...run.after].map(d => `${d};`), `}`,
    `@keyframes offscript-cap{0%,100%{${captured.map(c => `${c.kept}:var(${c.next})`).join(';')}}}`,
    `@keyframes offscript-hold{0%,100%{${captured.map(c => `${c.held}:var(${c.kept},${c.init})`).join(';')}}}`,
  ].join('\n');
  return {
    css, open: run.open, close: run.close, wrapper: run.wrapper, classVars, stateVars: propVars, buttonAttrs: run.buttonAttrs, covers: run.covers,
    stats: { stateVars, temporaries, longestChain: e.longest },
    layout,                                 // where each state lives: value = high * base + low, or the one variable
  };
}
