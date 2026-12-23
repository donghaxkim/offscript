// Hand-written AppModels, a random model maker, and a plain JavaScript simulator to compare with.
import { Graph, evaluate } from '../../src/graph.js';

/** Small repeatable random numbers, so a failing test can be run again. */
export function dice(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const below = n => Math.floor(next() * n);
  return { next, below, pick: list => list[below(list.length)], chance: p => next() < p };
}

/** `define(tools)` returns the parts of the model that are not empty. */
export function model(states, define) {
  const g = new Graph();
  const state = states.map(([name, init, type = 'int'], id) => ({ id, name, init, type }));
  const strings = [''];
  const s = state.map(x => g.state(x.id));
  const k = v => g.constant(v), op = (name, ...a) => g.op(name, ...a.map(x => (typeof x === 'number' ? k(x) : x)));
  const text = v => { let i = strings.indexOf(v); if (i < 0) i = strings.push(v) - 1; return k(i); };
  const ev = g.input('ev'), arg = i => g.input(`a${i}`), control = i => g.input(`c${i}`);
  /** next value: { event: value } with "unchanged" for other events */
  const on = (old, cases) => Object.entries(cases).reduce((rest, [e, v]) => op('sel', op('eq', ev, Number(e)), v, rest), old);
  const parts = define({ g, s, k, op, text, ev, arg, control, on, strings });
  return { graph: g, strings, state, seed: null, argCount: 0, controls: [], sources: [], slots: [], warnings: [],
    ...parts, next: s.map((x, i) => parts.next?.[i] ?? x) };
}
export const lit = s => ({ t: 'lit', s });
export const num = node => ({ t: 'num', node });
export const str = node => ({ t: 'str', node });
export const cat = (...parts) => ({ t: 'cat', parts });
export const choose = (cond, a, b) => ({ t: 'sel', cond, a, b });

/** One event in plain JavaScript. `live` holds control values. */
export function step(m, state, source, live = {}) {
  const input = { ev: source.ev, ...live };
  for (let i = 0; i < m.argCount; i++) input[`a${i}`] = source.args[i] ?? 0;
  const memo = new Map();
  return m.next.map(n => evaluate(n, { state, input }, memo) + 0);
}

/** What the page should show. */
export function show(m, text, state, live = {}) {
  const value = n => evaluate(n, { state, input: live });
  switch (text.t) {
    case 'lit': return text.s;
    case 'num': return String(value(text.node) + 0);
    case 'str': return m.strings[value(text.node)];
    case 'cat': return text.parts.map(p => show(m, p, state, live)).join('');
    case 'sel': return show(m, value(text.cond) ? text.a : text.b, state, live);
  }
}

/** What a text slot shows, put together from the computed `content` and `counter-reset`. */
export function visible({ content, reset }) {
  if (content === 'none') return '';
  const counters = new Map([...reset.matchAll(/(offscript-\d+) (-?\d+)/g)].map(x => [x[1], x[2]]));
  return content.replace(/"((?:[^"\\]|\\.)*)"|counter\(([^)]*)\)|\s+/gs, (_, s, name) => (name ? counters.get(name)
    : (s ?? '').replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gs, (_, hex, c) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : c))));
}

/** A finished page from an emitted model. `body` gets a(el) = attributes and t(el) = text holder. */
export function page(out, body, css = '') {
  const a = el => `data-k="${el}" ${out.buttonAttrs.get(el) ?? ''}`, t = el => `<o-t data-t="${el}"></o-t>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${out.css}</style><style>${css}</style></head><body>${out.open}${body({ a, t })}${out.close}</body></html>`;
}

/** The state and texts of an open page. */
export async function read(tab, out) {
  const raw = await tab.evaluate(layout => {
    const s = getComputedStyle(document.querySelector('o-a'));
    return {
      state: layout.map(l => { const x = l.vars.map(v => +s.getPropertyValue(v)); return x.length === 1 ? x[0] : x[0] * l.base + x[1]; }),
      texts: [...document.querySelectorAll('o-t')].map(e => { const t = getComputedStyle(e, '::after'); return [e.dataset.t, { content: t.content, reset: t.counterReset }]; }),
    };
  }, out.layout);
  return { state: raw.state, texts: Object.fromEntries(raw.texts.map(([k, v]) => [k, visible(v)])) };
}

const WHOLE = [0, 1, 2, 3, 5, 7, 8, 10, 16, 49, 100, 9999, 10000, 99999, 100000, 999999, 1000000, 1999999999, 2000000000];
/** A random whole-number constant: mostly small, sometimes near a limit. */
export function wholeNumber(r) {
  const v = r.chance(0.6) ? r.below(21) - 10 : r.pick(WHOLE) + r.below(3) - 1;
  return r.chance(0.3) ? -v : v;
}

/**
 * A random expression. kind 'whole' never has a fraction as its value, 'number' may, 'test' is 0 or 1.
 * `leaf(kind)` supplies variables.
 */
export function expression(g, r, kind, depth, leaf) {
  const more = k => expression(g, r, k, depth - 1, leaf);
  if (kind === 'test') {
    if (depth <= 0) return g.op(r.pick(['lt', 'le', 'eq']), leaf('whole'), g.constant(wholeNumber(r)));
    const t = r.below(10), side = r.chance(0.6) ? 'number' : 'whole';
    if (t < 6) {
      // Often nearly equal: that is where a wrong comparison shows.
      const a = more(side), near = () => g.op('+', a, g.constant((r.below(5) - 2) / (side === 'number' ? 10 : 1)));
      return g.op(r.pick(['lt', 'le', 'eq']), a, r.chance(0.35) ? near() : more(side));
    }
    if (t === 6) return g.op('not', more('test'));
    if (t === 7) return g.op('sel', more('test'), more('test'), g.constant(0));
    if (t === 8) return g.op('sel', more('test'), g.constant(1), more('test'));
    return g.op('sel', more('test'), more('test'), more('test'));
  }
  if (depth <= 0) return r.chance(0.65) ? leaf(kind) : g.constant(kind === 'number' && r.chance(0.5) ? wholeNumber(r) / r.pick([2, 3, 4, 7, 10]) : wholeNumber(r));
  if (kind === 'number' && r.chance(0.35)) return g.op('/', more('number'), g.constant(r.pick([2, 3, 4, 7, 8, 10, 49, 100, -3])));
  switch (r.below(14)) {
    case 0: case 1: return g.op('+', more(kind), more(kind));
    case 2: case 3: return g.op('-', more(kind), more(kind));
    case 4: return g.op('*', more(kind), g.constant(r.below(13) - 4));
    case 5: return g.op('rem', more(kind), g.constant(r.pick([2, 3, 7, 8, 10, 99991, -5])));
    case 6: return g.op(r.pick(['min', 'max']), more(kind), more(kind));
    case 7: return g.op('abs', more(kind));
    case 8: case 9: return g.op('sel', more('test'), more(kind), more(kind));
    case 10: return more('test');
    case 11: case 12: case 13: return kind === 'whole' ? g.op(r.pick(['floor', 'ceil', 'trunc', 'round']), more('number')) : more('whole');
  }
}

/** A random small app: a few states, events with arguments, and formulas for each. */
export function randomModel(r) {
  const count = 1 + r.below(4), events = 1 + r.below(3);
  return model(Array.from({ length: count }, (_, i) => [`v${i}`, r.chance(0.7) ? r.below(7) - 2 : wholeNumber(r)]), ({ g, s, arg, control, on, op }) => {
    const controls = [{ id: 0, el: 'c0', kind: 'select', init: 0, optionCount: 4 }];
    const leaf = () => (r.chance(0.75) ? r.pick(s) : r.chance(0.6) ? arg(r.below(2)) : control(0));
    const formula = old => {
      const x = expression(g, r, 'whole', 1 + r.below(4), leaf);
      // Common shapes of real programs, which are also the ones narrowing has to get right.
      switch (r.below(6)) {
        case 0: return op('sel', op('lt', old, wholeNumber(r)), op('+', old, 1 + r.below(3)), x);
        case 1: return op('rem', op('+', op('abs', x), old), 1 + r.below(20));
        case 2: return op('sel', expression(g, r, 'test', 2, leaf), op('+', old, r.below(5) - 2), old);
        case 3: return op('max', -r.below(9), op('min', r.below(50), x));
        default: return x;
      }
    };
    const sources = [];
    for (let e = 1; e <= events; e++) for (let i = 0; i < 1 + r.below(3); i++)
      sources.push({ kind: 'click', el: `b${sources.length}`, ev: e, args: [r.below(9), wholeNumber(r)] });
    return { argCount: 2, controls, sources,
      next: s.map(old => on(old, Object.fromEntries(Array.from({ length: events }, (_, e) => [e + 1, r.chance(0.8) ? formula(old) : old])))) };
  });
}

// ---- small apps

export const counter = () => model([['n', 0]], ({ s: [n], op, on }) => ({
  sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }],
  next: [on(n, { 1: op('+', n, 1) })],
  slots: [{ prop: 'text', el: 'out', text: num(n) }],
}));

/**
 * Snake on a W x W board, the shape the front end produces for the spike's program. This is the model that
 * decides whether range analysis is good enough: nothing but the random generator may be split.
 */
export function snake(W = 8, ms = 500) {
  const N = W * W, HEAD = N, LEN = N + 1, DIR = N + 2, WANT = N + 3, FOOD = N + 4, DEAD = N + 5, SEED = N + 6;
  const states = [...Array.from({ length: N }, (_, i) => [`life[${i}]`, i ? 0 : 3]),
    ['head', 0], ['len', 3], ['dir', 1], ['want', 1], ['food', 5], ['dead', 0, 'bool'], ['seed', 12345]];
  return model(states, ({ s, op, arg, on, text, k }) => {
    const life = s.slice(0, N), head = s[HEAD], len = s[LEN], want = s[WANT], food = s[FOOD], dead = s[DEAD], seed = s[SEED];
    const and = (a, b) => op('sel', a, b, 0), or = (a, b) => op('sel', a, 1, b), eq = (a, b) => op('eq', a, b);
    const at = (list, i) => list.reduceRight((rest, x, j) => op('sel', eq(i, j), x, rest), k(0));
    const x = op('rem', head, W), y = op('floor', op('/', head, W)), dir = want;
    const wall = or(or(or(and(eq(dir, 0), eq(y, 0)), and(eq(dir, 2), eq(y, W - 1))), and(eq(dir, 1), eq(x, W - 1))), and(eq(dir, 3), eq(x, 0)));
    const next = op('+', head, op('sel', eq(dir, 0), -W, op('sel', eq(dir, 1), 1, op('sel', eq(dir, 2), W, -1))));
    const hit = op('lt', 1, at(life, next)), ate = eq(next, food);
    const live = op('not', or(or(dead, wall), hit)), when = (v, old) => op('sel', live, v, old);
    const len2 = op('sel', ate, op('min', op('+', len, 1), N), len);
    const life2 = life.map((v, i) => op('sel', eq(next, i), len2, op('sel', ate, v, op('sel', op('lt', 0, v), op('-', v, 1), v))));
    const seed2 = op('rem', op('+', op('*', seed, 1103), 12345), 99991);
    let left = op('rem', seed2, op('max', 1, op('-', N, len2))), spot = k(0);
    for (let i = 0; i < N; i++) {
      const free = eq(life2[i], 0);
      spot = op('sel', and(free, eq(left, 0)), i, spot);
      left = op('sel', free, op('-', left, 1), left);
    }
    const reset = [...life.map((_, i) => (i ? 0 : 3)), 0, 3, 1, 1, 5, 0, seed];
    const tick = [...life2.map((v, i) => when(v, life[i])), when(next, head), when(len2, len), op('sel', dead, s[DIR], want), want,
      when(op('sel', ate, spot, food), food), op('not', live), when(op('sel', ate, seed2, seed), seed)];
    const opposite = eq(op('rem', op('+', arg(0), 2), 4), s[DIR]);
    const K = v => (typeof v === 'number' ? k(v) : v);
    return {
      argCount: 1, seed: SEED,
      sources: [...[0, 1, 2, 3].map(d => ({ kind: 'click', el: `d${d}`, ev: 1, args: [d] })),
        { kind: 'click', el: 'go', ev: 2, args: [] }, { kind: 'timer', ms, ev: 3, args: [] }],
      next: s.map((v, i) => on(v, { 1: i === WANT ? op('sel', opposite, want, arg(0)) : v, 2: K(reset[i]), 3: tick[i] })),
      slots: [{ prop: 'text', el: 'score', text: num(len) },
        { prop: 'text', el: 'msg', text: str(op('sel', dead, text('Game over'), text('Go'))) },
        ...life.map((v, i) => ({ prop: 'class', el: `x${i}`, name: 'on', node: op('lt', 0, v) })),
        ...life.map((_, i) => ({ prop: 'class', el: `x${i}`, name: 'food', node: eq(food, i) }))],
    };
  });
}
