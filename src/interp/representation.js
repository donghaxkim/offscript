// How a value that changes is remembered between events. The graph only stores whole numbers, so:
// - a number, true/false or text id is one number;
// - a variable that can hold different kinds of things (null or a number, one of three elements) gets an extra
//   number that says which kind it is now;
// - page text such as "Score: 5" is remembered as its changing parts.
import { num, bool, str, text, mixed, kindOf, isScalar, describe } from './values.js';
import { isPlainInteger } from './machine.js';

/** What a place on the page showed before an event. Programs cannot read it, so nobody needs to know what it is. */
export const OLD_TEXT = { t: 'old' };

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
    if (type === 'str' && (this.cell.slot?.prop !== 'text' || this.cell.isRead)) this.vm.noteTexts(state, node);
  }
  /** Which entry of `list` is current. */
  tag(list) {
    const node = this.place('kind', list.length === 2 ? 'bool' : 'int');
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
  /** Where a number, true/false or text is kept: a role and a type. Texts have a place of their own, as it matters which they can be. */
  home(kind) {
    const scalars = this.examples.filter(isScalar);
    if (scalars.length === 1) return ['value', STATE_TYPE[kind]];
    return kind === 'str' ? ['text', 'str'] : ['value', scalars.filter(x => x.k !== 'str').length === 1 ? STATE_TYPE[kind] : 'int'];
  }
  current() {
    this.used.clear();
    const wrap = example => (isScalar(example) ? { num, bool, str }[example.k](this.place(...this.home(example.k))) : example);
    if (this.kinds.length === 1) return wrap(this.examples[0]);
    const is = this.tag(this.kinds);
    return mixed(this.examples.map((example, i) => ({ when: is(i), value: wrap(example) })));
  }
  encode(original) {
    const { vm, cell } = this, out = new Map();
    const value = vm.inside(vm.asString(original), cell.at, `\`${cell.name}\``);
    const list = value.k === 'mixed' ? value.alternatives : [{ when: vm.one, value }];
    for (const x of list) {
      if (x.value.k === 'text') vm.fail(cell.at, `\`${cell.name}\` would have to remember text built from a changing number.`, 'Remember the number instead, and build the text where you set textContent.');
      if (x.value.k === 'num' && !vm.isWhole(x.value.node)) vm.fail(cell.at, `\`${cell.name}\` would have to remember a fraction. Only whole numbers can be remembered.`, 'Round it: Math.floor(...) or Math.round(...). For money, count in cents.');
      if (x.value.k === 'picked') vm.fail(cell.at, `\`${cell.name}\` would have to remember a list whose length changes.`, 'Keep the whole list, and mark in each item whether it counts: { name: \'x\', removed: false }. Filter where you show it.');
      if (!isScalar(x.value) && !['undef', 'null'].includes(x.value.k) && !(['element', 'native', 'timer'].includes(x.value.k) || x.value.permanent)) {
        vm.fail(cell.at, `\`${cell.name}\` cannot remember ${describe(x.value)} made inside a handler.`, 'Make it once at the top, and change its values.');
      }
    }
    const known = this.kinds.length;
    this.learn(value);
    // With another kind, texts may move to another place. Its starting value must be noted there too.
    if (this.kinds.length > known && known) this.encode(cell.loadValue);
    const homes = new Map();
    for (const x of list) if (isScalar(x.value)) { const key = this.home(x.value.k).join(); homes.set(key, [...(homes.get(key) ?? []), x]); }
    for (const [key, scalars] of homes) {
      this.save(out, ...key.split(','), scalars.reduceRight((rest, x) => (rest ? vm.select(x.when, x.value.node, rest) : x.value.node), null));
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
      case 'lit': return { key: JSON.stringify(t.s), holes: [], build: () => t, pattern: t.s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') };
      case 'num': return { key: '#', pattern: '(0|-?[1-9]\\d{0,8})', holes: [['int', t.node]], build: ([n]) => ({ t: 'num', node: n }) };
      case 'str': return { key: '$', holes: [['str', t.node]], build: ([n]) => ({ t: 'str', node: n }) };
      case 'sel': {
        const a = this.template(t.a), b = this.template(t.b), n = a.holes.length + 1;
        return { key: `?(${a.key}|${b.key})`, holes: [['bool', t.cond], ...a.holes, ...b.holes],
          build: h => vm.selectText(h[0], a.build(h.slice(1, n)), b.build(h.slice(n))) };
      }
      default: {
        const parts = t.parts.map(p => this.template(p));
        return { key: `[${parts.map(p => p.key)}]`, pattern: parts.every(p => p.pattern) && parts.map(p => p.pattern).join(''), holes: parts.flatMap(p => p.holes),
          build: h => { let i = 0; return vm.joinText(parts.map(p => p.build(h.slice(i, i += p.holes.length)))); } };
      }
    }
  }
  /** One entry per template, each with its condition. */
  alternatives(t) {
    const { vm } = this;
    if (t === OLD_TEXT) return [{ when: vm.one, key: 'old', holes: [] }];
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
      // "Score: 0" fits a place that shows "Score: " and a number. Otherwise a fixed text is a text id, or a number.
      for (const x of this.templates) {
        const m = x.pattern && new RegExp(`^${x.pattern}$`).exec(t.s);
        if (m) return [{ ...x, when: vm.one, holes: m.slice(1).map(n => ['int', vm.graph.constant(+n)]) }];
      }
      const asNumber = isPlainInteger(t.s) && !this.templates.some(x => x.key === '$');
      return [{ when: vm.one, ...this.template(asNumber ? { t: 'num', node: vm.graph.constant(+t.s) } : { t: 'str', node: vm.graph.constant(vm.intern(t.s)) }) }];
    }
    return [{ when: vm.one, ...this.template(t) }];
  }
  /** Finds the templates for everything this place ever shows. Fixed texts come last, as they may fit another. */
  learn(texts) {
    const visit = (t, fixed) => {
      if (t.t === 'sel') { visit(t.a, fixed); visit(t.b, fixed); return; }
      if (t === OLD_TEXT || (t.t === 'lit') !== fixed) return;
      const [x] = this.alternatives(t);
      if (!this.templates.some(y => y.key === x.key)) this.templates.push(x);
    };
    for (const t of texts) visit(t, false);
    for (const t of texts) visit(t, true);
  }
  current() {
    const show = x => x.build(x.holes.map(([type], i) => this.place(`part ${i + 1}`, type)));
    if (this.templates.length === 1) return text(show(this.templates[0]));
    const is = this.tag(this.templates);
    return text(this.templates.map((x, i) => [i, show(x)]).reduceRight((rest, [i, t]) => (rest ? this.vm.selectText(is(i), t, rest) : t), null));
  }
  encode(value) {
    const out = new Map(), { vm } = this, list = this.alternatives(value.text), holes = new Map();
    const old = list.find(x => x.key === 'old');
    for (const x of list) x.holes.forEach(([type, node], i) => {
      const key = `part ${i + 1}|${type}`;
      const rest = holes.get(key) ?? (old && this.place(...key.split('|')));
      holes.set(key, rest ? vm.select(x.when, node, rest) : node);
    });
    for (const [key, node] of holes) this.save(out, ...key.split('|'), node);
    if (this.templates.length > 1) {
      const now = this.place('kind', this.templates.length === 2 ? 'bool' : 'int');
      const chosen = list.reduceRight((rest, x) => {
        const mine = x === old ? now : vm.graph.constant(this.templates.findIndex(t => t.key === x.key));
        return rest ? vm.select(x.when, mine, rest) : mine;
      }, null);
      this.save(out, 'kind', this.templates.length === 2 ? 'bool' : 'int', chosen);
    }
    return out;
  }
}
