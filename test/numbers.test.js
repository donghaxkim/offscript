// x.toFixed(n) must give the text that JavaScript gives, for every number. This works out the same formula as the
// compiled page, in the same arithmetic, for many numbers: above all those that lie in the middle between two answers.
// COUNT=5000000 node --test test/numbers.test.js   tries more.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/graph.js';
import { Machine } from '../src/interp/machine.js';
import { shortestText, toFixedText } from '../src/interp/numbers.js';
import { readText } from '../src/interp.js';
import { randomNumbers } from './helpers/programs.js';

const COUNT = Number(process.env.COUNT ?? 20000);
const machine = new Machine();
const state = i => machine.graph.state(i);

/** The neighbour of a number, k steps further in what a computer can store. */
const buffer = new Float64Array(1), bits = new BigInt64Array(buffer.buffer);
const step = (x, k) => { buffer[0] = x; bits[0] += BigInt(k); return buffer[0]; };

// 7/8 is written as a whole number / 8, so any value can be put in for x here: machine.isWhole() is not asked about it.
const x = machine.graph.op('/', state(0), machine.graph.constant(1.0000001));
for (const digits of [0, 1, 2, 3]) test(`toFixed(${digits}) of ${COUNT} middles, their neighbours, and other numbers`, () => {
  const text = toFixedText(machine, x, digits), next = randomNumbers(digits + 1), power = 10 ** digits;
  const check = value => {
    const memo = new Map([[x, value]]);
    evaluate(x, {}, memo);
    assert.equal(readText(text, [], machine.strings, {}, memo), value.toFixed(digits), `${value}.toFixed(${digits})`);
  };
  for (let i = 0; i < COUNT; i++) {
    const j = i % 2 ? i >> 1 : Math.floor(next() * 2 ** 29 * power);
    for (const k of [-1, 0, 1]) check(step((2 * j + 1) / (2 * power) * (i % 7 ? 1 : -1), k));
    const n = Math.floor(next() * 20000) - 4000, price = Math.floor(next() * 2000) / 100;
    check(n * price); check(n * price * 0.21 + n / 8); check(n / (price || 1)); check((next() - 0.5) * 10 ** Math.floor(next() * 9));
  }
  check(0); check(-0.0001); check(1.005); check(-1.115); check(0.5); check(2.5); check(-0.5);
});

test('fractions with a known end, from -3000 to 3000', () => {
  for (const [op, by] of [['/', 2], ['/', 4], ['/', 5], ['/', 8], ['/', 10], ['/', 20], ['/', 100], ['/', 125], ['/', 1000], ['*', 0.5], ['*', 0.125]]) {
    const node = machine.graph.op(op, state(0), machine.graph.constant(by));
    const plain = shortestText(machine, node), fixed = toFixedText(machine, node, 3);
    for (let n = -3000; n <= 3000; n++) {
      const value = op === '/' ? n / by : n * by;
      assert.equal(readText(plain, [n], machine.strings), String(value));
      assert.equal(readText(fixed, [n], machine.strings), value.toFixed(3));
    }
  }
  for (const [op, by] of [['/', 3], ['/', 16], ['/', 0.1], ['*', 0.1], ['*', 1.5]]) assert.equal(shortestText(machine, machine.graph.op(op, state(0), machine.graph.constant(by))), null);
});
