// Text of numbers with a fraction. CSS can only show whole numbers, so the digits before and after the point are
// worked out as two whole numbers. The result must be the text that JavaScript makes, digit for digit.
import { isConst } from '../graph.js';

export const MOST_DIGITS = 3;
const GRID = 2 ** -17;                      // see roundedParts

const literal = s => ({ t: 'lit', s });
const whole = (vm, node) => (isConst(node) ? literal(String(node.value)) : { t: 'num', node });

/** The number `amount` (a whole number from 0 up) with `digits` figures behind the point: 1234 -> 12.34 */
function withPoint(vm, negative, amount, digits) {
  const g = vm.graph, power = g.constant(10 ** digits);
  const sign = vm.selectText(negative, literal('-'), literal(''));
  if (!digits) return vm.joinText([sign, whole(vm, amount)]);
  const rest = g.op('rem', amount, power);
  return vm.joinText([sign, whole(vm, g.op('floor', g.op('/', amount, power))), literal('.'), zeros(vm, rest, digits), whole(vm, rest)]);
}
/** 5 of 3 digits needs two zeros in front, 50 needs one. */
function zeros(vm, rest, digits) {
  let out = literal('');
  for (let k = digits - 1; k >= 1; k--) out = vm.selectText(vm.graph.op('lt', rest, vm.graph.constant(10 ** k)), literal('0'.repeat(digits - k)), out);
  return out;
}

/** Whole number / 2, 4, 5, 8, 10, ... 1000, as { top, digits }: 7/4 is 1750 thousandths. Null for anything else. */
function decimalFraction(vm, node) {
  let [a, b] = node.args, q;
  if (node.op === '/' && isConst(b)) q = b.value;
  else if (node.op === '*' && (isConst(a) || isConst(b))) {
    if (isConst(a)) [a, b] = [b, a];
    // x * 0.5 is exactly x / 2. x * 0.1 is not exactly x / 10.
    q = [0.5, 0.25, 0.125].includes(b.value) ? 1 / b.value : 0;
  }
  if (!Number.isInteger(q) || q <= 0 || 1000 % q !== 0 || !vm.isWhole(a)) return null;
  const digits = [0, 1, 2, 3].find(k => 10 ** k % q === 0);
  return { top: vm.graph.op('*', a, vm.graph.constant(10 ** digits / q)), digits };
}

/** What String(x) gives for a decimal fraction: 12.5, not 12.50. Null when the digits are not known to end. */
export function shortestText(vm, node) {
  const f = decimalFraction(vm, node);
  if (!f) return null;
  const g = vm.graph, amount = g.op('abs', f.top), negative = g.op('lt', f.top, vm.zero);
  // Cut off one zero at a time.
  let out = withPoint(vm, negative, amount, f.digits);
  for (let k = f.digits - 1; k >= 0; k--) {
    const power = g.constant(10 ** (f.digits - k));
    out = vm.selectText(vm.equal(g.op('rem', amount, power), vm.zero), withPoint(vm, negative, g.op('floor', g.op('/', amount, power)), k), out);
  }
  return out;
}

/**
 * x.toFixed(digits). JavaScript takes the whole number n for which n / 10^digits lies closest to the exact value of x,
 * and the larger one when two are equally close. Rounding x * 100 is not the same: 1.005 * 100 is 100.49999999999999,
 * and 1.115 * 100 is 111.50000000000001 although 1.115 is stored as slightly less than 1.115.
 *
 * With a = |x| and P = 10^digits: j = floor(a * P) finds the right gap. The middle of the gap is M / 2P with M = 2j + 1,
 * so n is j, or j + 1 when 2P * a - M >= 0. That difference must have the right sign, so a is cut in two parts with
 * few digits each: `low` is what a has below the grid of 2^-17. Then 2P * (a - low) - M and 2P * low are exact near
 * the middle, and their sum has the right sign. This holds for a up to 2^29. test/numbers.test.js tries it.
 */
export function toFixedText(vm, x, digits) {
  const g = vm.graph, c = n => g.constant(n);
  if (vm.isWhole(x)) return digits ? vm.joinText([whole(vm, x), literal(`.${'0'.repeat(digits)}`)]) : whole(vm, x);
  if (isConst(x)) return literal(x.value.toFixed(digits));
  const f = x.args.length ? decimalFraction(vm, x) : null;
  // A whole number of cents: nothing needs rounding.
  if (f && f.digits <= digits) return withPoint(vm, g.op('lt', f.top, vm.zero), g.op('*', g.op('abs', f.top), c(10 ** (digits - f.digits))), digits);
  const a = g.op('abs', x), P = 10 ** digits;
  const j = g.op('floor', g.op('*', a, c(P))), M = g.op('+', g.op('*', j, c(2)), c(1));
  const low = g.op('rem', a, c(GRID)), high = g.op('-', a, low);
  const difference = g.op('+', g.op('-', g.op('*', high, c(2 * P)), M), g.op('*', low, c(2 * P)));
  return withPoint(vm, g.op('lt', x, vm.zero), g.op('+', j, g.op('le', vm.zero, difference)), digits);
}
