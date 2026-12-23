// Groups listeners that share their source code into one event. What differs between the buttons (the 4 in
// play(4), the i of a loop, the element itself) becomes an event argument, so nine buttons cost one handler.
import { isConst } from '../graph.js';
import { CannotShare } from './interpreter.js';
import { timerGroup } from './timers.js';
import { Scope, Cell, UNDEFINED, UNSET, num, bool, str, kindOf } from './values.js';

/** The arguments of one event: one column per thing that differs, one row per button. */
export class Columns {
  constructor(vm, size) { this.vm = vm; this.size = size; this.list = []; this.flags = []; }

  column(values) {
    let i = this.list.findIndex(c => c.every((v, row) => v === values[row]));
    if (i < 0) {
      i = this.list.push(values) - 1;
      this.vm.rangeOfInput.set(`a${i}`, [Math.min(...values), Math.max(...values)]);
    }
    return this.vm.graph.input(`a${i}`);
  }
  /** The values an argument can have, for Interpreter.mapChoices. */
  domain(name) { return new Set(this.list[+name.slice(1)]); }

  /** One value that stands for a different value per button. */
  pick(values) {
    const [first] = values;
    const constant = v => v.node && isConst(v.node);
    if (values.every(v => kindOf(v) === kindOf(first) && v.node === first.node && v.k !== 'mixed' && v.k !== 'text')) return first;
    if (values.every(v => v.k === first.k && constant(v))) {
      const numbers = values.map(v => v.node.value);
      if (first.k === 'str') return str(this.column(numbers));
      if (first.k === 'num' && numbers.every(Number.isInteger)) return num(this.column(numbers));
      if (first.k === 'bool') {
        const node = this.column(numbers);
        // An argument is 0/1 only in this event, so this is forgotten afterwards.
        if (!this.vm.booleans.has(node.id)) { this.vm.booleans.add(node.id); this.flags.push(node.id); }
        return bool(node);
      }
    }
    // References and anything else: choose by a column that is different for every button.
    const rows = this.list.find(c => new Set(c).size === this.size) ?? values.map((_, row) => row);
    const node = this.column(rows);
    return values.reduceRight((rest, v, row) => this.vm.merge(this.vm.equal(node, this.vm.graph.constant(rows[row])), v, rest), UNSET);
  }
  close() { for (const id of this.flags) this.vm.booleans.delete(id); }
}

/** Closures of the same function, made in different rounds of a loop, see different variables. This shows them as one. */
class SharedScope extends Scope {
  constructor(scopes, parent, columns, vm) { super(parent); Object.assign(this, { scopes, columns, vm }); }
  own(name) {
    if (this.cells.has(name)) return this.cells.get(name);
    const cells = this.scopes.map(s => s.own(name));
    let cell = cells[0];
    if (cell && cells.some(c => c !== cell)) {
      // Variables that change separately for each button cannot be shown as one.
      if (cells.some(c => !c || !c.ready || c.seeded || this.vm.representations.has(c))) throw new CannotShare();
      cell = new Cell(this.columns.pick(cells.map(c => c.value)), { name, constant: cell.constant, at: cell.at });
      cell.shared = true;
    }
    this.cells.set(name, cell);
    return cell;
  }
}
function shareScopes(scopes, columns, vm) {
  if (scopes.every(s => s === scopes[0])) return scopes[0];
  return new SharedScope(scopes, shareScopes(scopes.map(s => s.parent), columns, vm), columns, vm);
}

/** The code of onclick="..." without its literals, and the literals: play(4) and play(5) have the same shape. */
export function shapeOf(ast) {
  const literals = [];
  const visit = node => {
    if (Array.isArray(node)) return `[${node.map(visit)}]`;
    if (!node || typeof node !== 'object') return JSON.stringify(node) ?? 'none';
    const isNegative = node.type === 'UnaryExpression' && node.operator === '-' && typeof node.argument.value === 'number';
    const value = isNegative ? -node.argument.value : node.value;
    if (isNegative || (node.type === 'Literal' && ['number', 'string', 'boolean'].includes(typeof value))) {
      literals.push({ node, value });
      return `<${typeof value}>`;
    }
    return `{${Object.keys(node).filter(k => !['start', 'end', 'at', 'source', 'raw'].includes(k)).map(k => `${k}:${visit(node[k])}`)}}`;
  };
  return { shape: visit(ast), literals };
}

/** @returns {{ kind, members: { element, listeners, ms }[], key:string }[]} */
export function groupListeners(vm) {
  const groups = new Map(), ids = new Map();
  const keyOf = listener => {
    const { value } = listener;
    if (value.k === 'attribute') { listener.shape ??= shapeOf(value.ast); return listener.shape.shape; }
    if (!ids.has(value.node)) ids.set(value.node, ids.size);
    return `function ${ids.get(value.node)}`;
  };
  const add = (kind, member) => {
    const key = `${kind}|${member.listeners.map(l => `${l.type ?? ''} ${l.around?.key ?? ''} ${keyOf(l)}`).join('|')}`;
    if (!groups.has(key)) groups.set(key, { kind, key, members: [] });
    groups.get(key).members.push(member);
  };
  for (const kind of ['click', 'change']) {
    for (const [element, lists] of [...vm.listeners].sort((a, b) => a[0].order - b[0].order)) {
      if (lists[kind].length) add(kind, { element, listeners: lists[kind] });
    }
  }
  return [...groups.values(), ...vm.timers.map(timerGroup)];
}

/** Runs the handler(s) of a group once, for all its buttons together. */
export function runListeners(vm, group, columns) {
  const { members, kind } = group;
  // Only looked up when the handler uses it, so that it does not cost an argument otherwise.
  const target = members[0].element
    ? { k: 'lazy', get: () => columns.pick(members.map(m => ({ k: 'element', element: m.element }))) } : UNDEFINED;
  for (let i = 0; i < members[0].listeners.length; i++) {
    const same = members.map(m => m.listeners[i]), { around } = same[0];
    // The listener of an element around the button: `this` and event.currentTarget are that element.
    const current = around ? { k: 'element', element: around } : target;
    const event = { k: 'event', target, current, travels: members[0].listeners.some(l => l.around && l.around !== around), type: same[0].type ?? kind, beside: vm.page.covered.has(members[0].element), shared: members[0].listeners.length > 1 };
    if (same[0].value.k === 'attribute') runAttribute(vm, same, current, event, columns);
    else {
      const functions = same.map(x => x.value), f = functions[0];
      const all = functions.every(x => x === f) ? f : {
        ...f, id: vm.nextId++, permanent: false, scope: shareScopes(functions.map(x => x.scope), columns, vm),
        thisValue: f.thisValue && columns.pick(functions.map(x => x.thisValue.get?.() ?? x.thisValue)),
      };
      vm.call(all, kind === 'timer' ? [] : [event], same[0].node, current);
    }
  }
}

function runAttribute(vm, listeners, target, event, columns) {
  const { ast } = listeners[0].value;
  const outer = vm.literals;
  vm.literals = new Map(listeners[0].shape.literals.map(({ node }, i) => {
    const values = listeners.map(x => x.shape.literals[i].value);
    const wrap = v => (typeof v === 'number' ? vm.number(v) : typeof v === 'string' ? vm.string(v) : vm.boolean(v));
    return [node, columns.pick(values.map(wrap))];
  }));
  runCode(vm, ast, new Scope(vm.globals), target, event);
  vm.literals = outer;
}

/** Runs the code of an attribute, as the browser does: like the body of a function (event) { ... }. */
export function runCode(vm, ast, scope, thisValue, event) {
  vm.calls.push({ thisValue, loops: [], returned: vm.newCell(bool(vm.zero)), result: vm.newCell(UNSET) });
  if (event) vm.declare(scope, 'event', event);
  vm.hoist(ast.body, scope, true);
  vm.runBlock(ast.body, scope);
  vm.calls.pop();
}
