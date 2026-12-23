// How a value that changes is remembered between events. The graph only stores whole numbers, so:
// - a number, true/false or text id is one number;
// - a variable that can hold different kinds of things (null or a number, one of three elements) gets an extra
//   number that says which kind it is now;
// - page text such as "Score: 5" is remembered as its changing parts.
import { num, bool, str, text, mixed, kindOf, isScalar, describe } from './values.js';
import { isPlainInteger } from './machine.js';

const STATE_TYPE = { num: 'int', bool: 'bool', str: 'str' };

/** Shared by both representations: numbered places in the state, made when first needed. */
class Representation {
  constructor(vm, cell) { this.vm = vm; this.cell = cell; this.places = new Map(); this.used = new Set(); }
  place(role, type) {
    const key = `${role}:${type}`;
    if (!this.places.has(key)) this.places.set(key, this.vm.newState(this.cell, role, type));
    this.used.add(this.places.get(key));
    return this.vm.graph.state(this.places.get(key));
  }
  save(out, role, type, node) {
    const state = this.place(role, type).value;
    out.set(state, node);
    if (type === 'str') this.vm.noteTexts(state, node);
  }
  /** Which entry of `list` is current. */
  tag(list) {
    const node = this.place('kind', list.length === 2 ? 'bool' : 'int');
    this.vm.rangeOfState.set(node.value, [0, list.length - 1]);
    return i => (list.length === 2 ? (i ? node : this.vm.not(node)) : this.vm.equal(node, this.vm.graph.constant(i)));
  }
  saveTag(out, list, choices) {
    if (list.length < 2) return;
    const node = choices.reduceRight((rest, [when, i]) => (rest ? this.vm.select(when, this.vm.graph.constant(i), rest) : this.vm.graph.constant(i)), null);
    this.save(out, 'kind', list.length === 2 ? 'bool' : 'int', node);
  }
}

export class CellRepresentation extends Representation {
  constructor(vm, cell) { super(vm, cell); this.kinds = []; this.examples = []; }

  learn(value) {
    for (const x of value.k === 'mixed' ? value.alternatives.map(a => a.value) : [value]) {
      if (this.kinds.includes(kindOf(x))) continue;
      this.kinds.push(kindOf(x));
      this.examples.push(x);
      this.vm.grew = true;
    }
  }
  get type() {
    const scalars = this.examples.filter(isScalar);
    return scalars.length === 1 ? STATE_TYPE[scalars[0].k] : 'int';
  }
  current() {
    this.used.clear();
    const wrap = example => (isScalar(example) ? { num, bool, str }[example.k](this.place('value', this.type)) : example);
    if (this.kinds.length === 1) return wrap(this.examples[0]);
    const is = this.tag(this.kinds);
    return mixed(this.examples.map((example, i) => ({ when: is(i), value: wrap(example) })));
  }
  encode(original) {
    const { vm, cell } = this, out = new Map();
    let value = vm.asString(original);
    if (value.k === 'mixed') {
      value = vm.resolve(value);
      const outside = value.k === 'mixed' && value.alternatives.find(x => x.outside);
      if (outside) {
        vm.checkInside(outside, cell.at, `\`${cell.name}\``);
        const rest = value.alternatives.filter(x => x !== outside);
        value = rest.length === 1 ? rest[0].value : mixed(rest);
      }
    }
    const list = value.k === 'mixed' ? value.alternatives : [{ when: vm.one, value }];
    for (const x of list) {
      if (x.value.k === 'text') vm.fail(cell.at, `\`${cell.name}\` would have to remember text built from a changing number.`, 'Remember the number instead, and build the text where you set textContent.');
      if (x.value.k === 'num' && !vm.isWhole(x.value.node)) vm.fail(cell.at, `\`${cell.name}\` would have to remember a fraction. Only whole numbers can be remembered.`, 'Round it: Math.floor(...) or Math.round(...). For money, count in cents.');
      if (!isScalar(x.value) && !['undef', 'null'].includes(x.value.k) && !(['element', 'native'].includes(x.value.k) || x.value.permanent)) {
        vm.fail(cell.at, `\`${cell.name}\` cannot remember ${describe(x.value)} made inside a handler.`, 'Make it once at the top, and change its values.');
      }
    }
    this.learn(value);
    const scalars = list.filter(x => isScalar(x.value));
    if (scalars.length) {
      this.save(out, 'value', this.type, scalars.reduceRight((rest, x) => (rest ? vm.select(x.when, x.value.node, rest) : x.value.node), null));
    }
    this.saveTag(out, this.kinds, list.map(x => [x.when, this.kinds.indexOf(kindOf(x.value))]));
    return out;
  }
}

export class TextRepresentation extends Representation {
  constructor(vm, cell) { super(vm, cell); this.templates = []; }

  /** Splits a text into the parts that never change (the key) and the holes. */
  template(t) {
    const { vm } = this;
    switch (t.t) {
      case 'lit': return { key: JSON.stringify(t.s), holes: [], build: () => t };
      case 'num': return { key: '#', holes: [['int', t.node]], build: ([n]) => ({ t: 'num', node: n }) };
      case 'str': return { key: '$', holes: [['str', t.node]], build: ([n]) => ({ t: 'str', node: n }) };
      case 'sel': {
        const a = this.template(t.a), b = this.template(t.b), n = a.holes.length + 1;
        return { key: `?(${a.key}|${b.key})`, holes: [['bool', t.cond], ...a.holes, ...b.holes],
          build: h => vm.selectText(h[0], a.build(h.slice(1, n)), b.build(h.slice(n))) };
      }
      default: {
        const parts = t.parts.map(p => this.template(p));
        return { key: `[${parts.map(p => p.key)}]`, holes: parts.flatMap(p => p.holes),
          build: h => { let i = 0; return vm.joinText(parts.map(p => p.build(h.slice(i, i += p.holes.length)))); } };
      }
    }
  }
  /** One entry per template, each with its condition. */
  alternatives(t) {
    const { vm } = this;
    if (t.t === 'sel') {
      const a = this.alternatives(t.a), out = this.alternatives(t.b).map(y => ({ ...y, when: vm.and(vm.not(t.cond), y.when) }));
      for (const x of a) {
        const y = out.find(o => o.key === x.key), when = vm.and(t.cond, x.when);
        if (!y) out.push({ ...x, when });
        else { y.when = vm.or(when, y.when); y.holes = y.holes.map(([type, n], i) => [type, vm.select(t.cond, x.holes[i][1], n)]); }
      }
      return out;
    }
    if (t.t === 'lit') {
      // A fixed text is a text id, or a number when this place also shows numbers.
      const asNumber = isPlainInteger(t.s) && !(this.templates.some(x => x.key === '$') && !this.templates.some(x => x.key === '#'));
      return this.alternatives(asNumber ? { t: 'num', node: vm.graph.constant(+t.s) } : { t: 'str', node: vm.graph.constant(vm.intern(t.s)) });
    }
    return [{ when: vm.one, ...this.template(t) }];
  }
  learn(value) {
    for (const x of this.alternatives(value.text)) {
      if (this.templates.some(t => t.key === x.key)) continue;
      this.templates.push(x);
      this.vm.grew = true;
    }
  }
  current() {
    this.used.clear();
    const show = x => x.build(x.holes.map(([type], i) => this.place(`part ${i + 1}`, type)));
    if (this.templates.length === 1) return text(show(this.templates[0]));
    const is = this.tag(this.templates);
    return text(this.templates.map((x, i) => [i, show(x)]).reduceRight((rest, [i, t]) => (rest ? this.vm.selectText(is(i), t, rest) : t), null));
  }
  encode(value) {
    const out = new Map(), { vm } = this;
    this.learn(value);
    const list = this.alternatives(value.text), holes = new Map();
    for (const x of list) x.holes.forEach(([type, node], i) => {
      const key = `part ${i + 1}|${type}`;
      holes.set(key, holes.has(key) ? vm.select(x.when, node, holes.get(key)) : node);
    });
    for (const [key, node] of holes) this.save(out, ...key.split('|'), node);
    this.saveTag(out, this.templates, list.map(x => [x.when, this.templates.findIndex(t => t.key === x.key)]));
    return out;
  }
}
