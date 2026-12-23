// Runs JavaScript with values that may be unknown. The language part: statements, expressions, functions.
// What the browser provides (document, arrays, Math) is in library.js.
import { CompileError } from '../errors.js';
import { isConst } from '../graph.js';
import { Machine } from './machine.js';
import { Cell, Scope, UNDEFINED, NULL, UNSET, num, bool, str, text, mixed, kindOf, isScalar, describe } from './values.js';
import { globals, readMember, writeMember, callMethod, callNative, construct, RANDOM } from './library.js';

const LIMITS = { iterations: 5000, unknownIterations: 300, steps: 3_000_000, nodes: 1_500_000, choices: 80 };

/** While the page loads, the generator starts from this graph state. */
export const SEED_STATE = 0;

/** Thrown when handlers that share their source code cannot share one event after all. */
export class CannotShare extends Error {}

const UNSUPPORTED_STATEMENTS = {
  SwitchStatement: ['`switch` is not supported.', 'Use if / else if.'],
  TryStatement: ['`try` is not supported.', 'Remove it: nothing here can throw.'],
  ThrowStatement: ['`throw` is not supported.', 'Use return.'],
  ClassDeclaration: ['Classes are not supported.', 'Use variables and functions.'],
  ForInStatement: ['`for...in` is not supported.', 'Use for (let i = 0; i < list.length; i++).'],
  LabeledStatement: ['Labels are not supported.', 'Put the inner loop in a function and use return.'],
  WithStatement: ['`with` is not supported.', 'Write the names in full.'],
  DebuggerStatement: ['`debugger` is not supported.', 'Remove it.'],
};
const UNSUPPORTED_EXPRESSIONS = {
  ObjectExpression: ['Objects are not supported.', 'Use separate variables or arrays.'],
  ClassExpression: ['Classes are not supported.', 'Use variables and functions.'],
  AwaitExpression: ['`await` is not supported.', 'Use setInterval for things that take time.'],
  YieldExpression: ['Generators are not supported.', 'Use an ordinary function.'],
  RegExpLiteral: ['Regular expressions are not supported.', 'Compare whole strings with ===.'],
  TaggedTemplateExpression: ['Tagged templates are not supported.', 'Use an ordinary `template`.'],
  ImportExpression: ['`import` is not supported.', 'Put all the code in one <script>.'],
  MetaProperty: ['This is not supported.', 'Remove it.'],
  Super: ['Classes are not supported.', 'Use variables and functions.'],
  PrivateIdentifier: ['Classes are not supported.', 'Use variables and functions.'],
  ChainExpression: ['`?.` is not supported.', 'Check the value with if first.'],
};
const HINTS_FOR_GLOBALS = {
  setTimeout: 'Use setInterval with a variable that counts the ticks.',
  clearInterval: 'Let the timer run and return early: if (!running) return;',
  clearTimeout: 'Let a timer run and return early: if (!running) return;',
  requestAnimationFrame: 'Use setInterval at 200 ms or slower.',
  alert: 'Show the message in an element with textContent.',
  confirm: 'Show two buttons instead.', prompt: 'Use buttons, checkboxes or a <select> for input.',
  localStorage: 'Nothing can be saved between visits without JavaScript.',
  sessionStorage: 'Nothing can be saved between visits without JavaScript.',
  fetch: 'Put the data in the page.', Date: 'The time is not available without JavaScript.',
  Infinity: 'Use a large number such as 999999.', NaN: 'Use a special number such as -1.',
  Map: 'Use arrays.', Set: 'Use an array of true/false.', Object: 'Use arrays.', JSON: 'Use arrays.', Promise: 'Use setInterval for things that take time.',
  event: 'Name it as the parameter of the handler: (event) => ...',
  isNaN: 'Numbers here are always numbers, so the check can go.', parseFloat: 'Use parseInt or Number on whole numbers.',
};
/** `var name` at the top level is really window.name, which turns everything into text. */
const WINDOW_VARIABLES = new Set(['name', 'status', 'closed', 'length', 'frames', 'self', 'parent', 'opener', 'origin', 'event', 'history', 'navigator', 'screen', 'external', 'scrollX', 'scrollY', 'innerWidth', 'innerHeight', 'outerWidth', 'outerHeight', 'screenX', 'screenY', 'screenLeft', 'screenTop', 'locationbar', 'menubar', 'personalbar', 'scrollbars', 'statusbar', 'toolbar', 'defaultStatus', 'defaultstatus']);
const UNCHANGEABLE_WINDOW_NAMES = new Set(['window', 'document', 'location', 'top', 'undefined', 'NaN', 'Infinity']);

export class Interpreter extends Machine {
  constructor(page) {
    super();
    this.page = page;
    this.loading = true;
    this.loadedUpTo = 0;           // elements after this one do not exist yet while a script runs
    this.globals = new Scope();
    this.calls = [];               // function calls we are inside
    this.warnings = new Map();
    this.checks = [];              // "this must hold, or warn", decided when everything is known
    this.lateErrors = [];          // errors that only count if this turns out to be the final round
    this.steps = 0;
    this.nextId = 1;
    this.loadCells = [];           // every variable and array item that outlives the load
    this.columns = null;           // what differs between buttons that share one event
    this.valuesOfState = new Map();// text state id -> Set of text ids, or null when there are too many
    this.slots = new Map();        // what the program writes to the page: "e3 text" -> cell
    this.listeners = new Map();    // element key -> { click: [...], change: [...] }
    this.timers = [];
    this.whenLoaded = [];          // DOMContentLoaded and load handlers
    this.controls = [];
    this.views = new Set();        // functions without parameters that write to the page
    this.changingClasses = new Set();
    this.outside = new Map();      // array -> reads and writes that may fall before its first item
    this.grew = false;             // something new was learned, so handlers must be examined again
    this.examining = false;        // running a function only to see what it shows
    this.seed = null;
    this.reading = null;           // set of cells read, while a view function is being examined
    this.literals = null;          // literals in onclick="" that differ between buttons
    this.builtins = globals(this);
  }

  // ---- messages
  fail(node, message, hint = '') { throw new CompileError(message, { ...this.page.position(node?.at ?? node ?? 0), hint }); }
  warn(node, message, hint = '') {
    const place = this.page.position(node?.at ?? node);
    this.warnings.set(`${place.line}:${place.column}:${message}`, { message, ...place, hint });
  }
  code(node) {
    const s = node.source.slice(node.start, node.end).replace(/\s+/g, ' ');
    return s.length > 40 ? s.slice(0, 37) + '...' : s;
  }

  /** The state of the random generator. It only exists in programs that use Math.random(). */
  seedCell() {
    if (!this.seed) {
      this.seed = this.newCell(num(this.graph.state(SEED_STATE)), { name: 'random seed' });
      Object.assign(this.seed, { born: 0, lastWrite: 0, loadValue: this.number(RANDOM.start) });
    }
    return this.seed;
  }

  // ---- variables
  declare(scope, name, value, options) {
    const cell = this.newCell(value, { name, ...options });
    scope.cells.set(name, cell);
    if (this.loading) this.loadCells.push(cell);
    return cell;
  }
  newArray(values, at, name = '') {
    const array = { k: 'array', id: this.nextId++, permanent: this.loading, at, branch: this.branches.at(-1), items: [] };
    for (const value of values) this.addItem(array, value, at);
    if (name) this.nameArray(array, name);
    return array;
  }
  addItem(array, value, at) {
    const cell = this.newCell(value, { name: `${array.name ?? 'array'}[${array.items.length}]`, at });
    array.items.push(cell);
    if (array.permanent) this.loadCells.push(cell);
  }
  nameArray(array, name) {
    if (array.name) return;
    array.name = name;
    array.items.forEach((cell, i) => {
      cell.name = `${name}[${i}]`;
      if (cell.value.k === 'array') this.nameArray(cell.value, cell.name);
    });
  }
  read(cell) {
    if (!(cell instanceof Cell)) return cell.value;       // a letter of a text, or an item merged from two arrays
    this.reading?.add(cell);
    if (cell.seeded && !this.loading) this.onSeededRead(cell);
    return cell.value;
  }
  store(cell, value, node) {
    if (cell.shared) throw new CannotShare();
    if (value.k === 'array' && cell.name) this.nameArray(value, cell.name);
    this.assign(cell, value, node.at);
  }

  lookup(node, scope) {
    const cell = scope.find(node.name);
    if (cell) {
      if (!cell.ready) this.fail(node, `\`${node.name}\` is used before it has a value.`, `Move the line that declares \`${node.name}\` higher up.`);
      return cell;
    }
    return null;
  }
  readName(node, scope) {
    const cell = this.lookup(node, scope);
    if (cell) return this.resolve(this.read(cell));
    const builtin = this.builtins.get(node.name);
    if (builtin) return builtin;
    if (this.page.elements.some(e => e.id === node.name)) {
      this.fail(node, `\`${node.name}\` is not declared.`, `To use the element, write const ${node.name} = document.getElementById('${node.name}');`);
    }
    if (node.name === 'arguments') this.fail(node, '`arguments` is not supported.', 'Name the parameters.');
    if (Object.hasOwn(HINTS_FOR_GLOBALS, node.name)) this.fail(node, `\`${node.name}\` is not supported.`, HINTS_FOR_GLOBALS[node.name]);
    this.fail(node, `\`${node.name}\` is not declared, or is a browser feature that is not supported.`, `Declare it with let, or check the spelling.`);
  }

  // ---- conversions
  /** 0/1: does JavaScript treat this value as true? */
  truthy(value, node) {
    const v = this.resolve(value);
    switch (v.k) {
      case 'bool': return v.node;
      case 'num': case 'str': return this.isBoolean(v.node) && v.k === 'num' ? v.node : this.not(this.equal(v.node, this.zero));
      case 'text': return this.textIsNotEmpty(v.text);
      case 'undef': case 'null': return this.zero;
      case 'stale': throw new NotAView();
      case 'mixed': {
        const parts = v.alternatives.map(x => ({ ...x, truth: this.truthy(x.value, node) }));
        const sum = parts.reduce((rest, x) => this.or(rest, x.emptyElsewhere ? x.truth : this.and(x.when, x.truth)), this.zero);
        if (parts.length < 3) return sum;
        // Say it as "not null and ...", so that inside if (x) we know that x is not null.
        const notEmpty = this.not(parts.filter(x => x.truth === this.zero).reduce((rest, x) => this.or(rest, x.when), this.zero));
        return parts.every(x => isConst(x.truth)) ? notEmpty : this.and(notEmpty, sum);
      }
      default: return this.one;
    }
  }
  textIsNotEmpty(t) {
    switch (t.t) {
      case 'lit': return t.s ? this.one : this.zero;
      case 'num': return this.one;
      case 'str': return this.not(this.equal(t.node, this.zero));
      case 'sel': return this.select(t.cond, this.textIsNotEmpty(t.a), this.textIsNotEmpty(t.b));
      default: return t.parts.reduce((sum, p) => this.or(sum, this.textIsNotEmpty(p)), this.zero);
    }
  }

  /** The value of an array item read past the end is `undefined`. If that could reach a calculation, warn. */
  checkInside(alternative, node, what) {
    this.checks.push({
      path: this.path(), bad: alternative.when, node: alternative.outside.node, inputs: new Map(this.rangeOfInput),
      message: `\`${this.code(alternative.outside.node)}\` can be outside the array here, where JavaScript gives undefined and ${what} goes wrong.`,
      hint: `Check the index first: if (i >= 0 && i < ${alternative.outside.length}).`,
    });
  }

  /** Takes "outside the array" out of a value that is about to be used in a way where undefined would fail. */
  inside(value, node, what = 'this') {
    const v = this.resolve(value);
    const outside = v.k === 'mixed' && v.alternatives.find(x => x.outside);
    if (!outside) return v;
    this.checkInside(outside, node, what);
    const rest = v.alternatives.filter(x => x !== outside);
    return rest.length === 1 ? rest[0].value : mixed(rest);
  }

  /** A graph node for a number. true/false count as 1/0, as in JavaScript. */
  toNumber(value, node, what = 'a calculation') {
    const v = this.resolve(value);
    if (v.k === 'num' || v.k === 'bool') return v.node;
    if (v.k === 'stale') throw new NotAView();
    if (v.k === 'mixed') {
      let result = null;
      for (const x of v.alternatives) {
        if (x.outside) { this.checkInside(x, node, what); continue; }
        const n = this.toNumber(x.value, node, what);
        result = result ? this.select(x.when, n, result) : n;
      }
      return result ?? this.zero;
    }
    const hint = v.k === 'str' || v.k === 'text' ? 'Keep numbers in number variables, or use Number() on a fixed text.'
      : v.k === 'undef' || v.k === 'null' ? 'Give it a number first, or check it with if.' : 'Use a number.';
    this.fail(node, `\`${this.code(node)}\` ${v.k === 'undef' || v.k === 'null' ? 'can be' : 'is'} ${describe(v)} here, but ${what} needs a number.`, hint);
  }

  /** The text JavaScript shows for a value inside a template or after `+`. */
  toText(value, node) {
    const v = this.resolve(value);
    switch (v.k) {
      case 'num': return this.numberText(v.node, node);
      case 'str': return isConst(v.node) ? { t: 'lit', s: this.strings[v.node.value] } : { t: 'str', node: v.node };
      case 'bool': return this.selectText(v.node, { t: 'lit', s: 'true' }, { t: 'lit', s: 'false' });
      case 'text': return v.text;
      case 'undef': return { t: 'lit', s: 'undefined' };
      case 'null': return { t: 'lit', s: 'null' };
      case 'stale': throw new NotAView();
      case 'mixed': return v.alternatives.map(x => ({ when: x.when, text: this.toText(x.value, node) }))
        .reduce((rest, x) => ({ text: this.selectText(x.when, x.text, rest.text) })).text;
      case 'array': this.fail(node, 'An array cannot be shown as text directly.', "Use list.join(', ').");
      default: this.fail(node, `${describe(v)[0].toUpperCase() + describe(v).slice(1)} cannot be shown as text.`, 'Show a number or a string.');
    }
  }
  numberText(n, node) {
    if (isConst(n)) return { t: 'lit', s: String(n.value) };
    if (this.isWhole(n)) return { t: 'num', node: n };
    if (n.op === 'sel') return this.selectText(n.args[0], this.numberText(n.args[1], node), this.numberText(n.args[2], node));
    this.fail(node, `\`${this.code(node)}\` can be a fraction, and only whole numbers can be shown.`, 'Round it: Math.round(...) or Math.floor(...).');
  }

  /**
   * Applies `f` to every constant a formula can produce, when there are only a few. This is how
   * 'c' + i can become an element id although i differs per button. Returns null when it cannot.
   */
  mapChoices(root, f) {
    let count = 0;
    const done = new Map();
    const visit = n => {
      if (done.has(n.id)) return done.get(n.id);
      let result = null;
      if (isConst(n)) result = ++count > LIMITS.choices ? null : f(n.value);
      else if (n.op === 'sel') {
        const d = this.decide(n.args[0]);
        const a = d === 0 ? UNSET : visit(n.args[1]), b = d === 1 ? UNSET : a && visit(n.args[2]);
        result = a && b && this.merge(n.args[0], a, b);
      } else {
        const values = this.possibleValues(n);
        if (values && (count += values.size) <= LIMITS.choices) {
          result = UNSET;
          for (const v of values) { const r = f(v); if (!r) { result = null; break; } result = this.merge(this.equal(n, this.graph.constant(v)), r, result); }
        }
      }
      done.set(n.id, result);
      return result;
    };
    return visit(root);
  }
  /** The few values an unknown can have, or null. Text ids 0 and 1 can also come from a bare condition. */
  possibleValues(n) {
    if (n.op === 'input' && n.value[0] === 'a') return this.columns?.domain(n.value) ?? null;
    if (n.op === 'state' && this.valuesOfState.has(n.value)) return this.valuesOfState.get(n.value);
    return this.isBoolean(n) ? new Set([0, 1]) : null;
  }
  /** Text that can only be one of a few fixed strings becomes a string value, which can be stored and compared. */
  asString(value) {
    const v = this.resolve(value);
    if (v.k !== 'text') return v;
    const visit = (t, then) => {
      switch (t.t) {
        case 'lit': return then(t.s);
        case 'str': return this.mapChoices(t.node, id => then(this.strings[id]));
        case 'num': return this.mapChoices(t.node, n => then(String(n)));
        case 'sel': { const a = visit(t.a, then), b = a && visit(t.b, then); return a && b && this.merge(t.cond, a, b); }
        default: {
          const step = (i, before) => (i === t.parts.length ? then(before) : visit(t.parts[i], s => step(i + 1, before + s)));
          return step(0, '');
        }
      }
    };
    let total = 0;
    return visit(v.text, s => (++total > LIMITS.choices ? null : this.string(s))) ?? v;
  }

  /** Runs `f` for every alternative of a value, each in its own branch. */
  each(value, f) {
    const v = this.resolve(value);
    if (v.k !== 'mixed') return f(v, null);
    let result = UNSET;
    for (const x of v.alternatives) {
      this.enter(x.when);
      const r = f(x.value, x);
      this.leave();
      result = this.merge(x.when, r ?? UNDEFINED, result);
    }
    return result;
  }

  // ---- statements
  hoist(body, scope, functionScope) {
    for (const statement of body) {
      if (statement.type === 'FunctionDeclaration') {
        this.checkFunction(statement);
        if (scope === this.globals && UNCHANGEABLE_WINDOW_NAMES.has(statement.id.name)) this.fail(statement.id, `\`${statement.id.name}\` cannot be used as a name here: it belongs to the browser.`, 'Pick another name.');
        const existing = scope.own(statement.id.name);
        const value = this.closure(statement, scope, statement.id.name);
        if (existing) existing.value = value;
        else this.declare(scope, statement.id.name, value, { at: statement.at });
      } else if (statement.type === 'VariableDeclaration' && statement.kind !== 'var') {
        if (statement.kind !== 'let' && statement.kind !== 'const') this.fail(statement, `\`${statement.kind}\` is not supported.`, 'Use const.');
        for (const d of statement.declarations) for (const name of patternNames(d.id, this)) {
          if (scope === this.globals && UNCHANGEABLE_WINDOW_NAMES.has(name.name)) this.fail(name, `\`${name.name}\` cannot be used as a name here: it belongs to the browser.`, 'Pick another name.');
          if (scope.own(name.name)) this.fail(name, `\`${name.name}\` is declared twice.`, 'Remove one of the declarations.');
          this.declare(scope, name.name, UNDEFINED, { constant: statement.kind === 'const', ready: false, at: name.at });
        }
      }
    }
    if (functionScope) for (const name of varNames(body, this)) {
      if (scope === this.globals && (WINDOW_VARIABLES.has(name.name) || UNCHANGEABLE_WINDOW_NAMES.has(name.name))) {
        this.fail(name, `\`var ${name.name}\` clashes with the browser's own window.${name.name}.`, 'Use let instead of var, or pick another name.');
      }
      const isParameter = functionScope !== true && functionScope.own(name.name);
      if (!scope.own(name.name) && !isParameter) this.declare(scope, name.name, UNDEFINED, { at: name.at });
    }
  }

  get frame() { return this.calls[this.calls.length - 1]; }
  get loop() { const f = this.frame; return f.loops[f.loops.length - 1]; }

  /** 1 when the rest of this block must not run: after return, break or continue. */
  stopped() {
    const { returned } = this.frame, loop = this.loop;
    const flag = cell => cell.value.node;
    return loop ? this.or(flag(returned), this.or(flag(loop.broke), flag(loop.continued))) : flag(returned);
  }
  goOnUnless(stop) {
    this.enter(this.not(stop));
    const loop = this.loop;
    for (const cell of [this.frame.returned, loop?.broke, loop?.continued]) if (cell) this.put(cell, bool(this.zero));
  }

  runBlock(body, scope) {
    let opened = 0;
    for (let i = 0; i < body.length; i++) {
      this.run(body[i], scope);
      if (i === body.length - 1) break;
      const stop = this.stopped(), decided = this.decide(stop);
      if (decided === 1) break;
      if (decided === undefined) { this.goOnUnless(stop); opened++; }
    }
    while (opened--) this.leave();
  }

  count(node) {
    if (++this.steps > LIMITS.steps || this.graph.nodes.length > LIMITS.nodes) {
      this.fail(node, 'This program is too large to turn into CSS.', 'Use smaller arrays or fewer nested loops.');
    }
  }

  run(node, scope) {
    this.count(node);
    switch (node.type) {
      case 'ExpressionStatement': this.evaluate(node.expression, scope); return;
      case 'VariableDeclaration': this.runDeclaration(node, scope); return;
      case 'FunctionDeclaration': case 'EmptyStatement': return;
      case 'BlockStatement': { const inner = new Scope(scope); this.hoist(node.body, inner); this.runBlock(node.body, inner); return; }
      case 'IfStatement': {
        const condition = this.truthy(this.evaluate(node.test, scope), node.test);
        const d = this.decide(condition);
        if (d === 1) this.run(node.consequent, scope);
        else if (d === 0) { if (node.alternate) this.run(node.alternate, scope); }
        else this.fork(condition, () => { this.run(node.consequent, scope); }, () => { if (node.alternate) this.run(node.alternate, scope); });
        return;
      }
      case 'ReturnStatement': {
        const value = node.argument ? this.evaluate(node.argument, scope) : UNDEFINED;
        this.put(this.frame.result, value);
        this.put(this.frame.returned, bool(this.one));
        return;
      }
      case 'BreakStatement': case 'ContinueStatement':
        this.put(node.type === 'BreakStatement' ? this.loop.broke : this.loop.continued, bool(this.one));
        return;
      case 'ForStatement': this.runFor(node, scope); return;
      case 'WhileStatement': this.runLoop(node, scope, { test: () => this.evaluate(node.test, scope) }); return;
      case 'DoWhileStatement': this.runLoop(node, scope, { test: () => this.evaluate(node.test, scope), testFirst: false }); return;
      case 'ForOfStatement': this.runForOf(node, scope); return;
      default: {
        const [message, hint] = UNSUPPORTED_STATEMENTS[node.type] ?? [`\`${this.code(node)}\` is not supported.`, 'Use if, for and functions.'];
        this.fail(node, message, hint);
      }
    }
  }

  runDeclaration(node, scope) {
    for (const d of node.declarations) {
      if (node.kind === 'var' && !d.init) continue;
      const value = d.init ? this.evaluate(d.init, scope, d.id.name) : UNDEFINED;
      this.bind(d.id, value, scope, node.kind !== 'var', d.init ?? d.id);
    }
  }

  /** Gives a name, or each name in [a, b], its value. With `declaring` this is the variable's first value. */
  bind(pattern, value, scope, declaring, node) {
    switch (pattern.type) {
      case 'Identifier': {
        const cell = scope.find(pattern.name);
        if (!declaring) { this.assignName(pattern, value, scope, node); return; }
        cell.ready = true;
        if (value.k === 'array') this.nameArray(value, pattern.name);
        this.assign(cell, value, node.at);
        return;
      }
      case 'ArrayPattern': {
        const list = this.inside(value, node);
        const choices = list.k === 'mixed' ? list.alternatives.map(x => [x.when, this.itemsOf(x.value, node)]) : [[this.one, this.itemsOf(list, node)]];
        const pick = i => choices.reduce((rest, [when, items]) => this.merge(when, items[i] ?? UNDEFINED, rest), UNSET);
        pattern.elements.forEach((element, i) => {
          if (!element) return;
          if (element.type !== 'RestElement') { this.bind(element, pick(i), scope, declaring, node); return; }
          const length = choices[0][1].length;
          if (choices.some(c => c[1].length !== length)) this.fail(element, 'The length of this array is not fixed.', 'Use arrays of the same length.');
          this.bind(element.argument, this.newArray(Array.from({ length: Math.max(0, length - i) }, (_, k) => pick(i + k)), element.at), scope, declaring, node);
        });
        return;
      }
      case 'AssignmentPattern': {
        const v = this.resolve(value);
        const use = this.isMissing(v, false);
        const d = this.decide(use);
        const result = d === 1 ? this.evaluate(pattern.right, scope) : d === 0 ? v
          : this.fork(use, () => this.evaluate(pattern.right, scope), () => this.resolve(v));
        this.bind(pattern.left, result, scope, declaring, node);
        return;
      }
      case 'MemberExpression': this.assignTo(pattern, value, scope, node); return;
      default: this.fail(pattern, 'Taking objects apart with { } is not supported.', 'Use arrays, or read the values one by one.');
    }
  }
  /** 0/1: is this undefined (or null)? */
  isMissing(value, countNull = true) {
    const v = this.resolve(value);
    if (v.k === 'mixed') return v.alternatives.reduce((sum, x) => this.or(sum, this.and(x.when, this.isMissing(x.value, countNull))), this.zero);
    return v.k === 'undef' || (countNull && v.k === 'null') ? this.one : this.zero;
  }

  /** The values in an array, a list of elements, or a fixed string. */
  itemsOf(value, node) {
    const v = this.asString(this.inside(value, node));
    if (v.k === 'array') return v.items.map(cell => this.read(cell));
    if (v.k === 'str' && isConst(v.node)) return [...this.strings[v.node.value]].map(s => this.string(s));
    this.fail(node, `\`${this.code(node)}\` is ${describe(v)}, not an array.`, 'Use an array here.');
  }

  runFor(node, scope) {
    let current = new Scope(scope);
    const perRound = node.init?.type === 'VariableDeclaration' && node.init.kind !== 'var';
    if (node.init?.type === 'VariableDeclaration') {
      if (perRound) this.hoist([node.init], current);
      this.runDeclaration(node.init, current);
    } else if (node.init) this.evaluate(node.init, current);
    // Each round gets its own copy of `let i`, so that functions made in the loop remember their own i.
    const copy = () => {
      if (!perRound) return;
      const next = new Scope(scope);
      for (const [name, cell] of current.cells) this.declare(next, name, cell.value, { constant: cell.constant, at: cell.at });
      current = next;
    };
    copy();
    this.runLoop(node, scope, {
      test: node.test && (() => this.evaluate(node.test, current)),
      body: () => this.run(node.body, current),
      update: () => { copy(); if (node.update) this.evaluate(node.update, current); },
    });
  }

  runForOf(node, scope) {
    if (node.await) this.fail(node, '`for await` is not supported.', 'Use an ordinary loop.');
    const source = this.asString(this.inside(this.evaluate(node.right, scope), node.right));
    // Usually one array. After `if (x) list = [...]` there are two, which works when they are equally long.
    const choices = source.k === 'mixed' ? source.alternatives : [{ when: this.one, value: source }];
    const lists = choices.map(x => (x.value.k === 'array' ? x.value.items : this.itemsOf(x.value, node.right).map(value => ({ value }))));
    if (lists.some(l => l.length !== lists[0].length)) this.fail(node.right, `\`${this.code(node.right)}\` can have different lengths here.`, 'Use arrays of the same length.');
    const itemAt = i => choices.reduce((rest, x, k) => this.merge(x.when, this.read(lists[k][i]), rest), UNSET);
    let i = 0;
    this.runLoop(node, scope, {
      test: () => this.boolean(i < lists[0].length),
      body: () => {
        const inner = new Scope(scope);
        const value = this.resolve(itemAt(i++));
        if (node.left.type === 'VariableDeclaration') {
          if (node.left.kind !== 'var') this.hoist([node.left], inner);
          this.bind(node.left.declarations[0].id, value, inner, node.left.kind !== 'var', node.left);
        } else this.bind(node.left, value, scope, false, node.left);
        this.run(node.body, inner);
      },
    });
  }

  runLoop(node, scope, { test, body = () => this.run(node.body, scope), update, testFirst = true }) {
    const flag = () => this.newCell(bool(this.zero));
    const loop = { broke: flag(), continued: flag() };
    this.frame.loops.push(loop);
    let opened = 0, unknown = 0;
    for (let round = 0; ; round++) {
      this.count(node);
      if (test && (testFirst || round > 0)) {
        const condition = this.truthy(test(), node.test);
        const d = this.decide(condition);
        if (d === 0) break;
        if (d === undefined) {
          if (++unknown > LIMITS.unknownIterations) {
            this.fail(node.test ?? node, 'The compiler cannot tell when this loop ends.', 'Loop a fixed number of times, for example i < 9, and use if or break inside.');
          }
          this.enter(condition); opened++;
        }
      }
      if (round >= LIMITS.iterations) this.fail(node, `This loop runs more than ${LIMITS.iterations} times.`, 'Use a shorter loop: every round becomes part of the page.');
      this.put(loop.continued, bool(this.zero));
      body();
      const stop = this.or(this.frame.returned.value.node, loop.broke.value.node), d = this.decide(stop);
      if (d === 1) break;
      if (d === undefined) { this.goOnUnless(stop); opened++; }
      this.put(loop.continued, bool(this.zero));
      update?.();
    }
    while (opened--) this.leave();
    this.frame.loops.pop();
  }

  // ---- functions
  checkFunction(node) {
    if (node.async) this.fail(node, 'Async functions are not supported.', 'Use an ordinary function, and setInterval for things that take time.');
    if (node.generator) this.fail(node, 'Generators are not supported.', 'Use an ordinary function.');
  }
  closure(node, scope, name = '', thisValue) {
    this.checkFunction(node);
    return { k: 'function', id: this.nextId++, node, scope, name, thisValue, permanent: this.loading, slots: null };
  }

  call(value, args, node, thisValue = UNDEFINED) {
    return this.each(value, f => {
      if (f.k === 'native') return callNative(this, f, args, node);
      if (f.k !== 'function') this.fail(node.callee ?? node, `\`${this.code(node.callee ?? node)}\` is ${describe(f)}, not a function.`, 'Check the name.');
      return this.callFunction(f, args, node, thisValue);
    });
  }

  callFunction(f, args, node, thisValue) {
    if (this.calls.some(c => c.node === f.node && c.scope === f.scope)) {
      this.fail(node, `\`${f.name || 'This function'}\` calls itself, and recursion is not supported.`, 'Use a loop of a fixed length.');
    }
    this.count(node);
    const scope = new Scope(f.scope);
    const frame = {
      node: f.node, scope: f.scope, f, thisValue: f.node.type === 'ArrowFunctionExpression' ? f.thisValue : thisValue, loops: [],
      returned: this.newCell(bool(this.zero)), result: this.newCell(UNSET),
    };
    const start = ++this.clock;
    this.calls.push(frame);
    this.started?.(f);
    // A named function expression can see its own name.
    if (f.node.type === 'FunctionExpression' && f.node.id) this.declare(scope, f.node.id.name, f);
    f.node.params.forEach((parameter, i) => {
      for (const name of patternNames(parameter, this)) this.declare(scope, name.name, UNDEFINED, { at: name.at });
      if (parameter.type === 'RestElement') this.bind(parameter.argument, this.newArray(args.slice(i), parameter.at), scope, true, parameter);
      else this.bind(parameter, args[i] ?? UNDEFINED, scope, true, parameter);
    });
    let result;
    if (f.node.body.type !== 'BlockStatement') result = this.evaluate(f.node.body, scope);
    else {
      const body = new Scope(scope);
      this.hoist(f.node.body.body, body, scope);
      this.runBlock(f.node.body.body, body);
      result = this.resolve(this.merge(frame.returned.value.node, frame.result.value, UNDEFINED));
      if (this.decide(frame.returned.value.node) === 1) result = this.resolve(frame.result.value);
    }
    this.calls.pop();
    this.finished?.(f, start);
    return result;
  }

  // ---- expressions
  evaluate(node, scope, name = '') {
    this.count(node);
    const differing = this.literals?.get(node);
    if (differing) return differing;
    switch (node.type) {
      case 'Literal': return this.literal(node);
      case 'Identifier': return node.name === 'undefined' ? UNDEFINED : this.readName(node, scope);
      case 'ThisExpression': {
        const value = this.frame.thisValue.get?.() ?? this.frame.thisValue;
        if (value.k === 'undef') this.fail(node, '`this` is not an element here.', 'Use a named element, or event.currentTarget.');
        return value;
      }
      case 'TemplateLiteral': {
        const parts = [];
        node.quasis.forEach((q, i) => {
          parts.push({ t: 'lit', s: q.value.cooked });
          if (node.expressions[i]) parts.push(this.toText(this.evaluate(node.expressions[i], scope), node.expressions[i]));
        });
        return this.textValue(this.joinText(parts));
      }
      case 'ArrayExpression': {
        const values = [];
        for (const e of node.elements) {
          if (!e) this.fail(node, 'Arrays with holes are not supported.', 'Write a value in every place.');
          if (e.type === 'SpreadElement') values.push(...this.itemsOf(this.evaluate(e.argument, scope), e.argument));
          else values.push(this.evaluate(e, scope));
        }
        return this.newArray(values, node.at, name);
      }
      case 'FunctionExpression': return this.closure(node, scope, node.id?.name ?? name);
      case 'ArrowFunctionExpression': return this.closure(node, scope, name, this.frame.thisValue);
      case 'SequenceExpression': return node.expressions.map(e => this.evaluate(e, scope)).pop();
      case 'UnaryExpression': return this.unary(node, scope);
      case 'BinaryExpression': {
        const a = this.evaluate(node.left, scope), b = this.evaluate(node.right, scope);
        return this.binary(node.operator, a, b, node);
      }
      case 'LogicalExpression': return this.logical(node.operator, this.evaluate(node.left, scope), () => this.evaluate(node.right, scope), node.left);
      case 'ConditionalExpression': {
        const condition = this.truthy(this.evaluate(node.test, scope), node.test);
        const d = this.decide(condition);
        if (d !== undefined) return this.evaluate(d ? node.consequent : node.alternate, scope);
        return this.fork(condition, () => this.evaluate(node.consequent, scope), () => this.evaluate(node.alternate, scope));
      }
      case 'AssignmentExpression': return this.assignment(node, scope);
      case 'UpdateExpression': return this.update(node, scope);
      case 'MemberExpression': {
        const { object, key } = this.member(node, scope);
        return this.resolve(readMember(this, object, key, node));
      }
      case 'CallExpression': return this.callExpression(node, scope);
      case 'NewExpression': return construct(this, node, scope);
      default: {
        const [message, hint] = UNSUPPORTED_EXPRESSIONS[node.type] ?? [`\`${this.code(node)}\` is not supported.`, 'Write it with ordinary variables, if and functions.'];
        this.fail(node, message, hint);
      }
    }
  }

  literal(node) {
    if (node.regex) this.fail(node, 'Regular expressions are not supported.', 'Compare whole strings with ===.');
    if (node.bigint) this.fail(node, 'BigInt is not supported.', 'Use ordinary numbers, up to 2,000,000,000.');
    switch (typeof node.value) {
      case 'number': return this.number(node.value);
      case 'boolean': return this.boolean(node.value);
      case 'string': return this.string(node.value);
      default: return NULL;
    }
  }
  textValue(t) {
    if (t.t === 'lit') return this.string(t.s);
    return t.t === 'str' ? str(t.node) : this.asString(text(t));
  }

  unary(node, scope) {
    if (node.operator === 'typeof' || node.operator === 'delete') {
      this.fail(node, `\`${node.operator}\` is not supported.`, node.operator === 'typeof' ? 'Every variable here keeps one type, so the check can go.' : 'Give the variable an empty value instead.');
    }
    const value = this.evaluate(node.argument, scope);
    switch (node.operator) {
      case '!': return bool(this.not(this.truthy(value, node.argument)));
      case '-': return num(this.graph.op('-', this.zero, this.toNumber(value, node.argument)));
      case '+': return this.parseNumber(value, node.argument);
      case 'void': return UNDEFINED;
      default: this.fail(node, `\`${node.operator}\` is not supported.`, 'Use Math.trunc() to drop the fraction, and % for remainders.');
    }
  }

  /** Number(x), +x and parseInt(x). Text must be one of a few fixed strings. */
  parseNumber(value, node, convert = Number) {
    const v = this.asString(value);
    if (v.k === 'null') return this.number(0);
    if (v.k === 'mixed') return v.alternatives.reduce((rest, x) => this.merge(x.when, this.parseNumber(x.value, node, convert), rest), UNSET);
    if (v.k !== 'str') return num(this.toNumber(v, node));
    const result = this.mapChoices(v.node, id => {
      const n = convert(this.strings[id]);
      if (!Number.isFinite(n)) this.fail(node, `\`${this.code(node)}\` can be "${this.strings[id]}", which is not a number.`, 'Use only whole numbers in this text.');
      return this.number(n);
    });
    return result ?? this.fail(node, `The compiler cannot tell which texts \`${this.code(node)}\` can be.`, 'Keep the number in a number variable.');
  }

  logical(operator, left, right, node) {
    // `a || b` gives a itself when a is truthy, not true.
    const takesRight = operator === '&&' ? this.truthy(left, node) : operator === '||' ? this.not(this.truthy(left, node)) : this.isMissing(left);
    const d = this.decide(takesRight);
    if (d === 1) return right();
    if (d === 0) return this.resolve(left);
    return this.fork(takesRight, right, () => this.resolve(left));
  }

  binary(operator, a, b, node) {
    const op = (name, ...args) => this.graph.op(name, ...args);
    switch (operator) {
      case '+': {
        const isText = v => { const r = this.resolve(v); return r.k === 'str' || r.k === 'text' || (r.k === 'mixed' && r.alternatives.some(x => isText(x.value))); };
        const isArray = v => this.resolve(v).k === 'array';
        if (!isText(a) && !isText(b) && !isArray(a) && !isArray(b)) return num(op('+', this.toNumber(a, node.left), this.toNumber(b, node.right)));
        return this.perAlternative(a, x => this.perAlternative(b, y => (isText(x) || isText(y)
          ? this.textValue(this.joinText([this.toText(x, node.left), this.toText(y, node.right)]))
          : num(op('+', this.toNumber(x, node.left), this.toNumber(y, node.right))))));
      }
      case '-': case '*': return num(op(operator, this.toNumber(a, node.left), this.toNumber(b, node.right)));
      case '/': case '%': return this.divide(operator, this.toNumber(a, node.left), this.toNumber(b, node.right), node);
      case '<': return this.compare('lt', a, b, node, node.left, node.right);
      case '<=': return this.compare('le', a, b, node, node.left, node.right);
      case '>': return this.compare('lt', b, a, node, node.right, node.left);
      case '>=': return this.compare('le', b, a, node, node.right, node.left);
      case '===': return bool(this.same(a, b, node, true));
      case '!==': return bool(this.not(this.same(a, b, node, true)));
      case '==': return bool(this.same(a, b, node, false));
      case '!=': return bool(this.not(this.same(a, b, node, false)));
      case '**': {
        const x = this.toNumber(a, node.left), y = this.toNumber(b, node.right);
        if (isConst(x) && isConst(y)) return this.number(x.value ** y.value);
        this.fail(node, '`**` is only supported between fixed numbers.', 'Multiply instead: x * x.');
      }
      default: this.fail(node, `\`${operator}\` is not supported.`, operator === '|' ? 'Use Math.trunc() to drop the fraction.' : 'Use + - * / % and comparisons.');
    }
  }
  /** Like `each`, for calculations that change nothing: no branch is needed. */
  perAlternative(value, f) {
    const v = this.resolve(value);
    return v.k === 'mixed' ? v.alternatives.reduce((rest, x) => this.merge(x.when, f(x.value), rest), UNSET) : f(v);
  }

  divide(operator, a, b, node) {
    const message = `This divides by \`${this.code(node.right)}\`, which can be 0. JavaScript then gives ${operator === '/' ? 'Infinity or NaN' : 'NaN'}; the compiled page shows something else.`;
    const hint = `Check it first: if (${this.code(node.right)} !== 0).`;
    if (isConst(b) && b.value === 0) {
      // In an early round this may only be the starting value, so the error waits until everything is known.
      this.lateErrors.push(new CompileError(`This always divides by 0 (\`${this.code(node.right)}\`).`, { ...this.page.position(node.at), hint }));
      return this.number(0);
    }
    const isZero = this.equal(b, this.zero);
    if (this.decide(isZero) !== 0) this.checks.push({ path: this.path(), bad: isZero, node, inputs: new Map(this.rangeOfInput), message, hint });
    return num(this.graph.op(operator === '/' ? '/' : 'rem', a, b));
  }

  compare(name, a, b, node, nodeA, nodeB) {
    const x = this.resolve(a), y = this.resolve(b);
    if (x.k === 'str' && y.k === 'str' && isConst(x.node) && isConst(y.node)) {
      const s = this.strings[x.node.value], t = this.strings[y.node.value];
      return this.boolean(name === 'lt' ? s < t : s <= t);
    }
    return bool(this.graph.op(name, this.toNumber(x, nodeA, 'this comparison'), this.toNumber(y, nodeB, 'this comparison')));
  }

  /** 0/1: a === b (strict) or a == b. */
  same(a, b, node, strict) {
    const x = this.asString(a), y = this.asString(b);
    if (x.k === 'stale' || y.k === 'stale') throw new NotAView();
    if (x.k === 'mixed' || y.k === 'mixed') {
      const [many, other, flipped] = x.k === 'mixed' ? [x, y, false] : [y, x, true];
      let sum = this.zero;
      for (const alternative of many.alternatives) {
        const equal = flipped ? this.same(other, alternative.value, node, strict) : this.same(alternative.value, other, node, strict);
        // Outside the array the formula gives 0, '' or false. Compared with anything else that is already "no".
        const harmless = alternative.emptyElsewhere && isScalar(other) && isConst(other.node) && other.node.value !== 0;
        sum = this.or(sum, harmless ? equal : this.and(alternative.when, equal));
      }
      return sum;
    }
    if (isScalar(x) && x.k === y.k) return this.equal(x.node, y.node);
    const missing = v => v.k === 'undef' || v.k === 'null';
    if (!strict) {
      if (missing(x) || missing(y)) return missing(x) && missing(y) ? this.one : this.zero;
      if (isScalar(x) && isScalar(y)) {
        this.fail(node, `This compares ${describe(x)} with ${describe(y)} using ==.`, 'Use === and make both sides the same type.');
      }
    }
    const strings = v => v.k === 'str' || v.k === 'text';
    if (strings(x) && strings(y)) this.fail(node, 'Text built from changing numbers cannot be compared.', 'Compare the numbers themselves.');
    return kindOf(x) === kindOf(y) ? this.one : this.zero;
  }

  // ---- assignment
  assignName(target, value, scope, node) {
    const cell = this.lookup(target, scope);
    if (!cell) {
      if (this.builtins.has(target.name)) this.fail(target, `\`${target.name}\` belongs to the browser and cannot be changed.`, 'Pick another name.');
      this.fail(target, `\`${target.name}\` is not declared.`, `Add let ${target.name}; at the top.`);
    }
    if (cell.constant) this.fail(target, `\`${target.name}\` is a const and cannot be changed.`, `Declare it with let.`);
    this.store(cell, value, node);
  }
  assignTo(target, value, scope, node) {
    const { object, key } = this.member(target, scope);
    writeMember(this, object, key, value, target, node);
  }

  /** The object and key of `object.key` or `object[key]`. */
  member(node, scope) {
    if (node.optional) this.fail(node, '`?.` is not supported.', 'Check the value with if first.');
    if (node.object.type === 'Super') this.fail(node, 'Classes are not supported.', 'Use variables and functions.');
    const object = this.evaluate(node.object, scope);
    const key = node.computed ? this.evaluate(node.property, scope) : { k: 'name', name: node.property.name };
    return { object, key };
  }

  assignment(node, scope) {
    const operator = node.operator.slice(0, -1);
    const isPattern = node.left.type === 'ArrayPattern' || node.left.type === 'ObjectPattern';
    if (isPattern) {
      const value = this.evaluate(node.right, scope);
      this.bind(node.left, value, scope, false, node.right);
      return value;
    }
    // JavaScript finds the place first, then the old value, then the right side, and stores last.
    const isName = node.left.type === 'Identifier';
    const place = isName ? null : this.member(node.left, scope);
    const read = () => (isName ? this.readName(node.left, scope) : this.resolve(readMember(this, place.object, place.key, node.left)));
    const write = value => {
      if (isName) this.assignName(node.left, value, scope, node);
      else writeMember(this, place.object, place.key, value, node.left, node);
      return value;
    };
    const right = () => this.evaluate(node.right, scope, isName ? node.left.name : '');
    if (operator === '') return write(right());
    if (['&&', '||', '??'].includes(operator)) return this.logical(operator, read(), () => write(right()), node.left);
    if (!['+', '-', '*', '/', '%'].includes(operator)) this.fail(node, `\`${node.operator}\` is not supported.`, 'Use = with + - * / %.');
    const old = read();
    return write(this.binary(operator, old, right(), node));
  }

  update(node, scope) {
    const isName = node.argument.type === 'Identifier';
    const place = isName ? null : this.member(node.argument, scope);
    const old = isName ? this.readName(node.argument, scope) : this.resolve(readMember(this, place.object, place.key, node.argument));
    const before = num(this.toNumber(old, node.argument));
    const after = num(this.graph.op(node.operator[0], before.node, this.one));
    if (isName) this.assignName(node.argument, after, scope, node);
    else writeMember(this, place.object, place.key, after, node.argument, node);
    return node.prefix ? after : before;
  }

  callExpression(node, scope) {
    if (node.optional) this.fail(node, '`?.` is not supported.', 'Check the value with if first.');
    const { callee } = node;
    if (callee.type === 'Super') this.fail(node, 'Classes are not supported.', 'Use variables and functions.');
    let method = null, f = null;
    if (callee.type === 'MemberExpression') {
      method = this.member(callee, scope);
      if (callee.computed && method.key.k !== 'str') { f = this.resolve(readMember(this, method.object, method.key, callee)); method = null; }
    } else f = this.evaluate(callee, scope);
    // Array.from({ length: 9 }, ...) is the one place where an object makes sense.
    if (method?.object.k === 'native' && method.object.name === 'Array' && method.key.name === 'from') return callMethod(this, method, node, scope, null);
    const args = this.args(node, scope);
    return this.resolve((method ? callMethod(this, method, node, scope, args) : this.call(f, args, node)) ?? UNDEFINED);
  }
  args(node, scope) {
    return node.arguments.flatMap(a => (a.type === 'SpreadElement' ? this.itemsOf(this.evaluate(a.argument, scope), a.argument) : [this.evaluate(a, scope)]));
  }
}

/** Thrown while examining a function that turns out not to be a pure view of the state. */
export class NotAView extends Error {}

/** The names a parameter or `let [a, b]` declares. */
function patternNames(pattern, vm) {
  switch (pattern.type) {
    case 'Identifier': return [pattern];
    case 'ArrayPattern': return pattern.elements.flatMap(e => (e ? patternNames(e, vm) : []));
    case 'AssignmentPattern': return patternNames(pattern.left, vm);
    case 'RestElement': return patternNames(pattern.argument, vm);
    default: return vm.fail(pattern, 'Taking objects apart with { } is not supported.', 'Use arrays, or read the values one by one.');
  }
}
/** Every `var` in a function, however deep, but not inside inner functions. */
function varNames(body, vm) {
  const out = [];
  const visit = node => {
    if (!node || typeof node.type !== 'string' || /Function/.test(node.type)) return;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') for (const d of node.declarations) out.push(...patternNames(d.id, vm));
    for (const name of ['body', 'consequent', 'alternate', 'init', 'left', 'block', 'finalizer']) {
      const child = node[name];
      if (Array.isArray(child)) child.forEach(visit); else if (child?.type) visit(child);
    }
  };
  body.forEach(visit);
  return out;
}

