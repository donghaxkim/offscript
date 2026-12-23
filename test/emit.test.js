// What the emitter promises without needing a browser. Whether the CSS is right is tested in emit-fuzz and runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { emit, quote } from '../src/emit.js';
import { model, counter, snake, num, str, lit, cat, choose } from './helpers/models.js';

const click = (ev = 1, args = []) => ({ kind: 'click', el: 'b0', ev, args });
const one = (next, extra) => model([['n', 0], ['k', 0]], t => ({ sources: [click()], next: [next(t)], ...extra?.(t) }));

test('the result has the agreed shape, and no name of the user appears in it', () => {
  const m = counter();
  m.state[0].name = 'secretName';
  const out = emit(m, { fallback: true });
  assert.deepEqual(Object.keys(out.stats), ['stateVars', 'temporaries', 'longestChain']);
  assert.match(out.buttonAttrs.get('b0'), /popovertarget="offscript-p\d+"/);
  assert.match(out.css, /^@layer offscript\{/);
  assert.match(out.css, /o-t\[data-t="out"\]::after/);
  const all = out.css + out.open + out.close;
  assert.doesNotMatch(all, /secretName|<script|<\/style|javascript:|\son\w+=/i);
  assert.equal((out.open.match(/<o-[a-z]/g).length), (out.open + out.close).match(/<\/o-[a-z]/g).length);
  assert.doesNotMatch(emit(m, { fallback: false }).open, /<o-n>/);
});
test('whole numbers get one variable when small, two when not; each expression used once gets none', () => {
  assert.deepEqual(emit(counter()).stats, { stateVars: 2, temporaries: 0, longestChain: 1 });
  const small = one(({ s: [n], op }) => op('rem', op('+', n, 1), 99999));
  assert.equal(emit(small).layout[0].vars.length, 1);
  assert.equal(emit(one(({ s: [n], op }) => op('rem', op('+', n, 1), 100002))).layout[0].vars.length, 2);
});
test('the emitter does not change the model, except to add a warning', () => {
  const m = snake(6), before = JSON.stringify([m.state, m.sources, m.slots.length, m.warnings]);
  const a = emit(m).css;
  assert.equal(JSON.stringify([m.state, m.sources, m.slots.length, m.warnings]), before);
  assert.equal(emit(m).css, a);
});
test('Snake needs far fewer variables than the prototype', t => {
  const { stats, layout } = emit(snake(8));
  t.diagnostic(JSON.stringify(stats));
  assert.ok(layout.every(l => l.vars.length === 1));
  assert.ok(stats.temporaries < 400, `${stats.temporaries}`);
});
test('fractions are refused where they could only be wrong', () => {
  const error = (m, message) => assert.throws(() => emit(m), e => e.name === 'CompileError' && message.test(e.message) && e.hint.length > 10);
  error(one(({ s: [n], op }) => op('/', op('+', n, 1), 3)), /"n" would have to remember a number with a fraction/);
  error(one(({ s: [n] }) => n, ({ s: [n], op, on }) => ({ next: [on(n, { 1: op('+', n, 1) })], slots: [{ prop: 'text', el: 'o', text: num(op('/', n, 3)) }] })), /fraction/);
  // Twice the text at every step: this must stop at once, not fill the memory.
  error(one(({ s: [n], op }) => { let x = op('/', op('+', n, 1), 3); for (let i = 0; i < 200; i++) x = op('-', op('*', x, x), op('/', x, 7)); return op('floor', x); }), /too many steps/);
  // Rounding in between is the advice, so it has to work.
  emit(one(({ s: [n], op }) => { let x = op('+', n, 1); for (let i = 0; i < 200; i++) x = op('floor', op('/', op('+', x, i), 3)); return x; }));
});
test('text that doubles at every step is refused, shared text is not', () => {
  const build = (steps, grow) => one(({ s: [n], op }) => op('rem', op('+', n, 1), 50), ({ s: [n], op, on }) => {
    let t = lit('x'); for (let i = 0; i < steps; i++) t = choose(op('eq', n, i), grow ? cat(t, lit('y')) : lit(String(i)), t);
    return { next: [on(n, { 1: op('rem', op('+', n, 1), 50) })], slots: [{ prop: 'text', el: 'o', text: t }] };
  });
  assert.throws(() => emit(build(45, true)), e => e.name === 'CompileError');
  assert.ok(emit(build(45, false)).css.length < 40000);
});
/** `n` steps in which every value is used twice, so each needs its own variable. */
const chain = n => one(({ s: [x], op, on }) => { let v = x; for (let i = 0; i < n; i++) v = op('rem', op('+', op('*', v, 3), op('+', v, i % 50)), 9973); return on(x, { 1: v }); });
test('limits: a warning above 1,500 intermediate values, a clear refusal above 8,000', () => {
  const ok = chain(1400), slow = chain(1600);
  emit(ok); emit(slow);
  assert.equal(ok.warnings.length, 0);
  assert.equal(slow.warnings.length, 1);
  assert.match(slow.warnings[0].message, /\d+ intermediate values/);
  assert.throws(() => emit(chain(8100)), e => e.name === 'CompileError' && /limit is 8000/.test(e.message));
  // Split halves count separately.
  const split = model([['x', 0]], ({ s: [x], op, on }) => { let v = x; for (let i = 0; i < 900; i++) v = op('rem', op('+', op('*', v, 3), op('+', v, i)), 99991003); return { sources: [click()], next: [on(x, { 1: v })] }; });
  assert.ok(emit(split).stats.temporaries > 1700);
  assert.equal(split.warnings.length, 1);
});
test('the size grows in step with the program, and very long chains do not overflow the stack', () => {
  const size = n => emit(chain(n)).css.length, base = size(1);
  const ratio = (size(4000) - base) / (size(1000) - base);
  assert.ok(ratio < 4.6, `4 times the program, ${ratio.toFixed(1)} times the CSS`);
  const choices = n => emit(one(({ s: [x], op, ev }) => { let v = x; for (let i = 0; i < n; i++) v = op('sel', op('eq', x, i), i + 1, v); return op('sel', op('eq', ev, 1), v, x); })).css.length;
  assert.ok(choices(20000) / choices(5000) < 4.6);
  const sum = one(({ s: [x], op }) => { let v = x; for (let i = 0; i < 20000; i++) v = op('+', v, op('eq', x, i)); return op('rem', v, 1000); });
  assert.ok(emit(sum).stats.temporaries < 2000);
});
test('strings are quoted so that nothing can leave them', () => {
  assert.equal(quote('a"b\\c'), '"a\\22 b\\5c c"');
  assert.equal(quote('</style>'), '"\\3c /style\\3e "');
  assert.equal(quote('a\nb'), '"a\\a b"');
  assert.equal(quote('😀é'), '"\\1f600 \\e9 "');
  assert.equal(quote('\ud800x'), '"\\fffd x"');
  const m = one(({ s: [n], op, on }) => on(n, { 1: op('not', n) }), ({ s: [n], text, op }) => ({ slots: [{ prop: 'text', el: 'o', text: str(op('sel', n, text('</style><script>'), text('"'))) }] }));
  assert.doesNotMatch(emit(m).css, /<\/|<script|script>/);
});
test('decided things cost nothing', () => {
  const m = one(({ s: [n], op, on }) => on(n, { 1: op('not', n) }), ({ s: [n, k], op }) => ({
    slots: [{ prop: 'hidden', el: 'a', node: op('eq', k, 5) }, { prop: 'hidden', el: 'b', node: op('eq', k, 0) }, { prop: 'text', el: 't', text: choose(op('eq', k, 0), num(k), num(n)) }] }));
  const { css } = emit(m);
  assert.doesNotMatch(css, /data-k~="a"/);
  assert.match(css, /\[data-k~="b"\]\{display:none\}/);
  assert.match(css, /content:"0"/);
});
test('variables for :disabled and [hidden] on request, and another attribute than data-k', () => {
  const m = one(({ s: [n], op, on }) => on(n, { 1: op('rem', op('+', n, 1), 3) }), ({ s: [n], op }) => ({ slots: [
    { prop: 'hidden', el: 'a', node: op('eq', n, 1) }, { prop: 'disabled', el: 'b', node: op('eq', n, 2) }, { prop: 'hidden', el: 'c', node: op('eq', 1, 1) }] }));
  assert.deepEqual(emit(m).stateVars, []);
  const { stateVars, css } = emit(m, { track: ['hidden'], key: 'data-x' });
  assert.deepEqual(stateVars.map(v => [v.el, v.prop]), [['a', 'hidden'], ['c', 'hidden']]);
  for (const v of stateVars) assert.ok(css.includes(`@property ${v.cssVar}{`), v.cssVar);
  assert.ok(css.includes('[data-x~="b"]{') && !css.includes('data-k'));
});
