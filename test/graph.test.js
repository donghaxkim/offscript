import test from 'node:test';
import assert from 'node:assert/strict';
import { Graph, evaluate } from '../src/graph.js';

const JS = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b, rem: (a, b) => a % b,
  min: (a, b) => Math.min(a, b), max: (a, b) => Math.max(a, b), lt: (a, b) => +(a < b), le: (a, b) => +(a <= b), eq: (a, b) => +(a === b),
};
test('every operation means what JavaScript means, folded or not', () => {
  for (const [op, f] of Object.entries(JS)) for (let a = -20; a <= 20; a++) for (let b = -20; b <= 20; b++) {
    const g = new Graph(), s = g.state(0), t = g.state(1);
    assert.deepEqual(evaluate(g.op(op, s, t), { state: [a, b] }) + 0, f(a, b) + 0, `${a} ${op} ${b}`);
    assert.deepEqual(evaluate(g.op(op, s, g.constant(b)), { state: [a] }) + 0, f(a, b) + 0);
    assert.deepEqual(evaluate(g.op(op, g.constant(a), t), { state: [0, b] }) + 0, f(a, b) + 0);
  }
  const g = new Graph();
  for (let q = -10; q <= 10; q++) for (const f of ['floor', 'ceil', 'trunc', 'round', 'abs'])
    assert.equal(evaluate(g.op(f, g.op('/', g.state(0), g.constant(4))), { state: [q] }) + 0, Math[f](q / 4) + 0);
});
test('nodes are shared and long chains are safe', () => {
  const g = new Graph(), s = g.state(0);
  assert.equal(g.op('+', s, g.constant(2)), g.op('+', g.constant(2), s));
  let n = s; for (let i = 0; i < 50000; i++) n = g.op('-', n, g.op('min', n, g.constant(1)));
  assert.equal(evaluate(n, { state: [60000] }), 10000);
});
