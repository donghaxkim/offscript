// Shared expression graph. Identical expressions are the same object, so work is never repeated.
// Everything is a number: booleans are 0/1, strings are ids.

/** @typedef {{ id:number, op:string, args:Node[], value?:number|string }} Node */

const MEANING = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => a / b,
  rem: (a, b) => a % b, min: Math.min, max: Math.max,
  floor: Math.floor, ceil: Math.ceil, trunc: Math.trunc, round: Math.round, abs: Math.abs,
  lt: (a, b) => +(a < b), le: (a, b) => +(a <= b), eq: (a, b) => +(a === b),
  not: a => +!a, sel: (c, a, b) => (c ? a : b),
};
const ORDER_FREE = new Set(['+', '*', 'min', 'max', 'eq']);
const BOOLEAN = new Set(['lt', 'le', 'eq', 'not']);

export const isConst = n => n.op === 'const';
/** True when a node can only be 0 or 1. Inputs and state are not known here. */
export function isBoolean(n) {
  if (isConst(n)) return n.value === 0 || n.value === 1;
  return BOOLEAN.has(n.op) || (n.op === 'sel' && isBoolean(n.args[1]) && isBoolean(n.args[2]));
}

/** `eq` says that x has one constant value. Then this is the value of another test of x (or of its opposite), else null. */
function settledBy(eq, test) {
  if (test.op === 'not') { const v = settledBy(eq, test.args[0]); return v === null ? null : 1 - v; }
  if (test.op !== 'eq' || eq === test) return eq === test ? 1 : null;
  const [x, k] = isConst(eq.args[0]) ? [eq.args[1], eq.args[0]] : eq.args;
  if (!isConst(k)) return null;
  const other = test.args[0] === x ? test.args[1] : test.args[1] === x ? test.args[0] : null;
  return other && isConst(other) ? +(other.value === k.value) : null;
}

export class Graph {
  constructor() { this.nodes = []; this.index = new Map(); }

  #make(op, args, value) {
    const key = `${op}|${args.map(a => a.id).join()}|${Object.is(value, -0) ? '-0' : value ?? ''}`;
    let node = this.index.get(key);
    if (!node) {
      node = value === undefined ? { id: this.nodes.length, op, args } : { id: this.nodes.length, op, args, value };
      this.nodes.push(node);
      this.index.set(key, node);
    }
    return node;
  }

  constant(n) { return this.#make('const', [], Number(n)); }
  state(id) { return this.#make('state', [], id); }
  input(name) { return this.#make('input', [], name); }

  op(name, ...args) {
    if (!MEANING[name]) throw new Error(`Unknown operation: ${name}`);
    if (args.every(isConst)) return this.constant(MEANING[name](...args.map(a => a.value)));
    const [a, b, c] = args;
    const is = (node, v) => isConst(node) && node.value === v;
    switch (name) {
      case '+': if (is(a, 0)) return b; if (is(b, 0)) return a; break;
      case '-': if (is(b, 0)) return a; break;
      case '*': if (is(a, 1)) return b; if (is(b, 1)) return a; break;
      case '/': if (is(b, 1)) return a; break;
      case 'min': case 'max': case 'eq': case 'le':
        if (a === b) return name === 'min' || name === 'max' ? a : this.constant(1); break;
      case 'lt': if (a === b) return this.constant(0); break;
      case 'not': if (a.op === 'not' && isBoolean(a.args[0])) return a.args[0]; break;
      case 'sel':
        if (isConst(a)) return a.value ? b : c;
        if (b === c) return b;
        if (is(b, 1) && is(c, 0) && isBoolean(a)) return a;
        if (is(b, 0) && is(c, 1)) return this.op('not', a);
        if (a.op === 'not') return this.op('sel', a.args[0], c, b);
        if (b.op === 'sel' && b.args[0] === a) return this.op('sel', a, b.args[1], c);
        if (c.op === 'sel' && c.args[0] === a) return this.op('sel', a, b, c.args[2]);
        // x is 3, so `x == 5` is decided. And "not 3, but 5" is just "5". Lists of buttons are full of these.
        if (a.op === 'eq') {
          const known = settledBy(a, b);
          if (known !== null) return this.op('sel', a, this.constant(known), c);
          if (is(b, 0) && settledBy(a, c) === 0 && c.op === 'eq') return c;
          if (is(b, 1) && settledBy(a, c) === 1 && c.op === 'not') return c;
        }
        break;
    }
    if (ORDER_FREE.has(name) && a.id > b.id) return this.#make(name, [b, a]);
    return this.#make(name, args);
  }
}

/** The plain JavaScript meaning of a node. Iterative, so long chains cannot overflow the stack. */
export function evaluate(root, { state = [], input = {} } = {}, memo = new Map()) {
  const stack = [root];
  while (stack.length) {
    const n = stack[stack.length - 1];
    if (memo.has(n)) { stack.pop(); continue; }
    if (n.op === 'const') memo.set(n, n.value);
    else if (n.op === 'state') memo.set(n, state[n.value]);
    else if (n.op === 'input') memo.set(n, input[n.value] ?? 0);
    else {
      const waiting = n.args.filter(x => !memo.has(x));
      if (waiting.length) { stack.push(...waiting); continue; }
      memo.set(n, MEANING[n.op](...n.args.map(x => memo.get(x))));
    }
    stack.pop();
  }
  return memo.get(root);
}
