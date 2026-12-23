import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';
import { analyse } from '../src/ranges.js';
import { evaluate } from '../src/graph.js';
import { model, randomModel, snake, dice, step } from './helpers/models.js';

const click = (ev = 1, args = []) => ({ kind: 'click', el: 'b0', ev, args });
/** The range of state 0 after any number of events. */
function first(init, next, extra = {}) {
  const m = model([['n', init]], t => ({ sources: [click()], ...extra, next: [next(t)] }));
  const r = analyse(m).get(m.graph.state(0));
  return [r.min, r.max, r.isInt];
}

test('numbers that programs keep small are proven small', () => {
  assert.deepEqual(first(0, ({ s: [n], op }) => op('sel', op('lt', n, 10), op('+', n, 1), n)), [0, 10, true]);
  assert.deepEqual(first(0, ({ s: [n], op }) => op('sel', op('le', 10, n), n, op('+', n, 3))), [0, 20, true]);   // really 12
  assert.deepEqual(first(0, ({ s: [n], op }) => op('rem', op('+', n, 1), 7)), [0, 6, true]);
  assert.deepEqual(first(5, ({ s: [n], op }) => op('sel', op('eq', n, 0), n, op('-', n, 1))), [0, 5, true]);
  assert.deepEqual(first(0, ({ s: [n], op }) => op('min', op('+', n, 1), 40)), [0, 40, true]);
  assert.deepEqual(first(0, ({ s: [n], op }) => op('floor', op('/', op('+', n, 9), 2))), [0, 8, true]);
  // a && b, and "not (a or b)"
  assert.deepEqual(first(0, ({ s: [n], op, ev }) => op('sel', op('sel', op('eq', ev, 1), op('lt', n, 4), 0), op('+', n, 1), n)), [0, 4, true]);
  assert.deepEqual(first(0, ({ s: [n], op, ev }) => op('sel', op('sel', op('eq', ev, 0), 1, op('le', 4, n)), n, op('+', n, 1))), [0, 4, true]);
});
test('numbers that can grow for ever are not called small', () => {
  assert.deepEqual(first(0, ({ s: [n], op }) => op('+', n, 1)), [0, Infinity, true]);
  assert.deepEqual(first(0, ({ s: [n], op }) => op('-', n, 1)), [-Infinity, 0, true]);
});
test('arguments are known once the event is, and a board of 0..3 stays 0..3', () => {
  const m = model([['a', 0], ['b', 0]], ({ s, op, on, arg }) => ({
    argCount: 1, sources: [click(1, [3]), click(1, [0]), click(2, [5000000])],
    next: [on(s[0], { 1: arg(0) }), on(s[1], { 2: op('eq', arg(0), 5000000) })],
  }));
  const r = analyse(m);
  assert.equal(r.get(m.graph.state(0)).max, 3);
  assert.equal(r.get(m.graph.state(1)).max, 1);
});
test('the random generator may start anywhere', () => {
  const m = model([['seed', 12345]], ({ s: [n] }) => ({ seed: 0, sources: [click()], next: [n] }));
  const r = analyse(m).get(m.next[0]);
  assert.ok(r.min <= 1 && r.max >= 99990);
});
test('fractions are recognised', () => {
  const m = model([['n', 0]], ({ s: [n], op }) => ({ sources: [click()], next: [op('floor', op('/', n, 3))] }));
  const r = analyse(m), floor = m.next[0];
  assert.equal(r.get(floor).isInt, true);
  assert.equal(r.get(floor.args[0]).isInt, false);
});
test('Snake: nothing but the random generator is large', () => {
  for (const W of [6, 8, 10]) {
    const m = snake(W), t = Date.now(), r = analyse(m);
    const large = m.state.filter(s => Math.max(-r.get(m.graph.state(s.id)).min, r.get(m.graph.state(s.id)).max) > 99999).map(s => s.name);
    assert.deepEqual(large, [], `${W}x${W}`);
    assert.deepEqual([r.get(m.graph.state(W * W)).min, r.get(m.graph.state(W * W)).max], [0, W * W - 1]);
    assert.ok(Date.now() - t < 20000, 'analysis is fast enough');
  }
});

/** Runs a model at random and checks every node on every step. */
function patrol(m, r, steps) {
  const ranges = analyse(m), finite = v => Number.isFinite(v) && Math.abs(v) < 2 ** 50;
  let state = m.state.map(s => s.init), checks = 0;
  for (let i = 0; i < steps; i++) {
    const source = r.chance(0.05) ? { ev: 0, args: [] } : r.pick(m.sources);
    const input = { ev: source.ev };
    for (let k = 0; k < m.argCount; k++) input[`a${k}`] = source.args[k] ?? 0;
    for (const c of m.controls) input[`c${c.id}`] = r.below(c.optionCount ?? 2);
    const memo = new Map();
    for (const [n, range] of ranges) {
      const v = evaluate(n, { state, input }, memo);
      if (!finite(v)) return checks;                        // dividing by zero, or beyond exact numbers
      checks++;
      assert.ok(v >= range.min && v <= range.max && (!range.isInt || Number.isInteger(v)),
        `step ${i}: node ${n.id} ${n.op} is ${v}, outside ${JSON.stringify(range)}`);
    }
    state = m.next.map(n => memo.get(n) + 0);
  }
  return checks;
}
test('random programs never leave their ranges', () => {
  let checks = 0, narrow = 0;
  for (let seed = 1; seed <= 4000; seed++) {
    const r = dice(seed), m = randomModel(r);
    try { checks += patrol(m, r, 60); } catch (e) { e.message = `seed ${seed}: ${e.message}`; throw e; }
    const ranges = analyse(m);
    if (m.next.some(n => ranges.get(n).max < 1000)) narrow++;
  }
  assert.ok(checks > 1e6, `only ${checks} checks`);
  assert.ok(narrow > 1000, `only ${narrow} programs had a small range`);
});
test('Snake never leaves its ranges', () => {
  const r = dice(5), m = snake(6);
  // Mostly ticks and turns, so games get long.
  m.sources = [...m.sources, ...Array(8).fill(m.sources.at(-1))];
  assert.ok(patrol(m, r, 1500) > 1e6);
});
test('long chains do not overflow the stack or take for ever', () => {
  const m = model([['n', 0]], ({ s: [n], op, ev }) => {
    let x = n; for (let i = 0; i < 20000; i++) x = op('sel', op('eq', ev, i % 7), op('+', x, 1), op('min', x, 50 + i % 9));
    return { sources: [click()], next: [x] };
  });
  const t = Date.now();
  analyse(m);
  assert.ok(Date.now() - t < 30000);
});
test('conditions that share parts do not double the work at every level', () => {
  // Both computer players: a search over eight lines, with "found it already" in every step. This took over two minutes.
  for (const file of ['test/fixtures/ttt.html', 'examples/tictactoe.html']) {
    const m = interpret(parsePage(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'))), t = Date.now(), r = analyse(m);
    assert.ok(Date.now() - t < 12000, `${file}: ${Date.now() - t} ms`);
    for (const s of m.state) if (/^(cell|board)/.test(s.name)) assert.ok(r.get(m.graph.state(s.id)).max < 100, s.name);
  }
});
