// Writes random small apps in the supported subset. The same seed always gives the same app.

export function randomNumbers(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const WORDS = ['red', 'blue', 'X', 'O', '', 'done', 'it\'s "ok"', 'é✓', '7'];

class Writer {
  constructor(seed) {
    this.next = randomNumbers(seed);
    this.lines = [];
    this.depth = 0;
    this.names = 0;
    this.vars = [];                 // { name, type, fixed, size } in scope; type: num bool str nums strs bools maybe
    this.helpers = [];              // { name, params:[type], result }
    this.inLoop = false;
    this.returns = null;            // type the current function returns, 'void', or null when return is not allowed
    this.budget = 0;
    this.objects = [];              // { path, keys: { name: type } }: objects of the program
    this.effects = true;            // may this code call functions that change things?
  }
  chance(p) { return this.next() < p; }
  int(low, high) { return low + Math.floor(this.next() * (high - low + 1)); }
  pick(list) { return list[Math.floor(this.next() * list.length)]; }
  one(...makers) { return this.pick(makers)(); }
  name(prefix) { return `${prefix}${++this.names}`; }
  line(s) { this.lines.push('  '.repeat(this.depth) + s); }
  /** Runs `body` with its own scope and indentation. */
  block(open, body, close = '}') {
    this.line(open);
    const outer = this.vars, start = this.start;
    this.start = this.lines.length;
    this.vars = [...outer];
    this.depth++;
    body();
    this.depth--;
    this.vars = outer;
    this.start = start;
    this.line(close);
  }
  find(type, changeable = false) {
    const list = this.vars.filter(v => v.type === type && !(changeable && v.fixed));
    return list.length ? this.pick(list) : null;
  }

  // ---- expressions
  num(d = 2) {
    const v = this.find('num');
    if (d <= 0 || this.chance(0.25)) return v && this.chance(0.75) ? v.name : String(this.int(-3, 12));
    const n = () => this.num(d - 1);
    return this.one(
      () => `(${n()} ${this.pick(['+', '-'])} ${n()})`,
      () => `(${n()} * ${this.int(-2, 4)})`,
      () => `${this.modulo(n(), this.int(2, 9))}`,
      () => `Math.${this.pick(['floor', 'round', 'ceil', 'trunc'])}(${n()} / ${this.pick([2, 3, 4, -2])})`,
      () => `Math.${this.pick(['min', 'max'])}(${n()}, ${n()})`,
      () => `Math.abs(${n()})`,
      () => `(${this.bool(d - 1)} ? ${n()} : ${n()})`,
      () => this.item('nums', d) ?? n(),
      () => this.item('nums', d) ?? n(),
      () => `${this.pick(['TABLE', 'grid'])}[${this.index({ size: 3 }, d)}][${this.index({ size: 3 }, d)}]`,
      () => this.call('num', d) ?? n(),
      () => `(${n()} || ${n()})`,
      () => `(${n()} && ${n()})`,
      () => `Number(${this.bool(d - 1)})`,
      () => `Math.sign(${n()})`,
      () => { const a = this.find('nums'); return a ? `${a.name}.filter(x => x ${this.pick(['<', '>', '==='])} ${n()})${this.pick(['.length', '.reduce((sum, x) => sum + x, 0)', ".map(x => x + 1).reduce((a, b, i) => a + b * i, 1)", ".filter(x => x > 2).length"])}` : n(); },
      () => { const a = this.find('nums'); return a ? `(${a.name}.at(${this.int(-a.size, a.size - 1)}) + ${a.name}.lastIndexOf(${n()}))` : n(); },
      () => { const a = this.find('nums'); return a ? `${a.name}.${this.pick([`indexOf(${n()})`, 'length', `reduce((sum, x) => sum + x, 0)`, `findIndex(x => x > ${n()})`])}` : n(); },
      () => { const w = this.find('maybe'); return w ? `(${w.name} === null ? ${n()} : ${w.name} + 1)` : n(); },
      () => this.property('num', d) ?? n(),
      () => this.property('num', d) ?? n(),
      () => this.objects.length ? this.pick([
        () => `Object.values(HAND).reduce((sum, x) => sum + x, ${n()})`, () => `Object.keys(state).length`,
        () => `(items.find(x => x.n > ${n()})?.n ?? ${n()})`, () => `items.filter(x => x.id < ${this.int(0, 3)}).length`,
        () => `OPS[${this.key(d)}](${n()}, ${n()})`, () => `(({ n = 4, w }) => n + w.length)(items[${this.index({ size: 3 }, d)}])`,
      ])() : n(),
    );
  }
  /** state.n, items[i].on, HAND['a'] ... */
  property(type, d) {
    if (!this.objects.length) return null;
    const at = this.pick(['state', 'state.deep', `items[${this.index({ size: 3 }, d)}]`, 'current']);
    if (type === 'num' && this.chance(0.3)) return `HAND[${this.key(d)}]`;
    if (type === 'num' && this.chance(0.1)) return `(current${this.pick(['?.n', '?.deep?.n', "?.['n']"])} ?? ${this.num(0)})`;
    const name = { num: 'n', bool: 'on', str: 'w' }[type];
    return at === 'current' ? `(current ?? state).${name}` : this.chance(0.2) ? `${at}['${name}']` : `${at}.${name}`;
  }
  key(d) { return this.pick([() => `key`, () => `'${this.pick(['a', 'b', 'c'])}'`, () => `(${this.bool(d - 1)} ? 'a' : 'c')`])(); }
  modulo(a, n) { return `(${a} % ${n})`; }
  bool(d = 2) {
    const v = this.find('bool');
    if (d <= 0) return v && this.chance(0.7) ? v.name : this.pick(['true', 'false']);
    const b = () => this.bool(d - 1);
    return this.one(
      () => `${this.num(d - 1)} ${this.pick(['<', '<=', '>', '>=', '===', '!=='])} ${this.num(d - 1)}`,
      () => `${this.str(d - 1)} ${this.pick(['===', '!=='])} ${this.str(d - 1)}`,
      () => `!${v && this.chance(0.5) ? v.name : `(${b()})`}`,
      () => `(${b()} && ${b()})`,
      () => `(${b()} || ${b()})`,
      () => `Boolean(${this.one(() => this.num(d - 1), () => this.str(d - 1))})`,
      () => this.item('bools', d) ?? b(),
      () => this.call('bool', d) ?? b(),
      // Reading outside an array gives undefined, which === handles exactly.
      () => { const a = this.find('nums'); return a ? `${a.name}[${this.num(d - 1)}] === ${this.int(-1, 3)}` : b(); },
      () => { const a = this.find('nums'); return a ? `${a.name}.${this.pick(['some', 'every'])}(x => x ${this.pick(['<', '>', '==='])} ${this.num(d - 1)})` : b(); },
      () => { const a = this.find('strs'); return a ? `${a.name}.includes(${this.str(d - 1)})` : b(); },
      () => { const w = this.find('maybe'); return w ? `${w.name} ${this.pick(['===', '!==', '=='])} null` : b(); },
      () => this.property('bool', d) ?? b(),
      () => (this.objects.length ? this.pick([`current === items[${this.index({ size: 3 }, d)}]`, 'current === null', 'items.some(x => x.on)', `key === ${this.key(d)}`, "HAND['z'] === undefined", 'HAND.hasOwnProperty(key)']) : b()),
      () => (this.objects.length ? `$('out0').classList.contains('${this.pick(['big', 'done', 'cold'])}')` : b()),
    );
  }
  str(d = 2) {
    const v = this.find('str');
    if (d <= 0 || this.chance(0.3)) return v && this.chance(0.7) ? v.name : this.text(this.pick(WORDS));
    return this.one(
      () => `(${this.bool(d - 1)} ? ${this.str(d - 1)} : ${this.str(d - 1)})`,
      () => `(${this.str(d - 1)} || ${this.str(d - 1)})`,
      () => this.item('strs', d) ?? this.str(d - 1),
      () => this.call('str', d) ?? this.str(d - 1),
      () => this.property('str', d) ?? this.str(d - 1),
      () => (this.objects.length ? this.pick([`Object.keys(HAND)[${this.index({ size: 3 }, d)}]`, `${this.str(d - 1)}.${this.pick(['toUpperCase()', 'trim()', "replace('d', 'x')", 'toLowerCase()'])}`]) : this.str(d - 1)),
    );
  }
  text(s) { return s.includes("'") ? JSON.stringify(s) : `'${s}'`; }
  /** Text that may contain changing numbers: only for the page. */
  shown(d = 2) {
    return this.one(
      () => this.num(d), () => this.str(d), () => this.bool(1),
      () => `\`${this.pick(['Score: ', '', '<b>', '\\\\ '])}\${${this.num(d)}} ${this.pick(['of', '/'])} \${${this.str(1)}}\``,
      () => `${this.text(this.pick(WORDS))} + ${this.num(1)}`,
      () => `(${this.bool(1)} ? ${this.num(1)} : ${this.str(1)})`,
      () => { const w = this.find('maybe'); return w ? this.pick([w.name, `\`\${${w.name}}\``]) : this.num(d); },
      () => { const a = this.find('nums'); return a ? `${a.name}.filter(x => x > ${this.num(1)}).join('/')` : this.num(d); },
      () => { const a = this.find('nums'); return a ? `${a.name}.join(${this.pick(["'-'", "''", ''])})` : this.num(d); },
      () => `(${this.num(d)} / ${this.pick([2, 4, 8, 10, 100, 1000, 20])})${this.pick(['', '.toFixed(2)', '.toFixed(1)', '.toFixed(3)'])}`,
      () => `(${this.num(1)} * ${this.pick([1.15, 0.35, 2.675, 0.1, 19.99, 0.005])}${this.pick(['', ` + ${this.num(1)} * 1.5`, ' / 3', ' - 0.045'])}).toFixed(${this.int(0, 3)})`,
      () => `String(${this.num(1)}).padStart(${this.int(1, 5)}, '${this.pick(['0', ' ', 'ab'])}')`,
      () => `\`${'$'}{${this.num(1)}}\`.padEnd(4, '.') + (${this.num(1)}).toString().padStart(2, '0')`,
      () => (this.objects.length ? this.pick(["items.map(x => `${x.id}${x.w}${x.n}`).join()", 'Object.entries(HAND).map(([k, v]) => k + v).join()', '`${current?.w} ${current?.n}`']) : this.num(d)),
    );
  }
  index(array, d) {
    const own = this.vars.filter(v => v.type === 'num' && v.below <= array.size);
    if (own.length && this.chance(0.6)) return this.pick(own).name;
    return this.chance(0.3) ? String(this.int(0, array.size - 1)) : `Math.abs(${this.num(d - 1)}) % ${array.size}`;
  }
  item(type, d) { const a = this.find(type); return a && `${a.name}[${this.index(a, d)}]`; }
  call(type, d) {
    const list = this.helpers.filter(h => h.result === type && (this.effects || h.pure));
    if (!list.length || this.budget-- <= 0) return null;
    const h = this.pick(list);
    return `${h.name}(${h.params.map(p => this.value(p, Math.min(1, d - 1))).join(', ')})`;
  }
  value(type, d) { return type === 'num' ? this.num(d) : type === 'bool' ? this.bool(d) : type === 'maybe' ? this.pick(['null', this.small(this.num(1))]) : this.str(d); }
  /** Keeps remembered numbers small, so that no run leaves the range of exact numbers. */
  small(code) { return this.chance(0.5) ? `(${code}) % ${this.pick([10, 100, 997])}` : `Math.max(-${this.pick([9, 50])}, Math.min(${this.pick([9, 99])}, ${code}))`; }

  // ---- statements
  statements(n) { for (let i = 0; i < n; i++) if (this.statement()) return; }
  /** Returns true when nothing after it can run. */
  statement() {
    const nested = this.depth < 5;
    const kind = this.pick(['set', 'set', 'set', 'add', 'item', 'item', 'if', 'if', 'loop', 'loop', 'local', 'local', 'call', 'exit', 'swap', 'array', 'maybe', 'short', 'inner', 'grid', 'switch', 'object', 'object', 'object', 'page']);
    switch (kind) {
      case 'set': {
        const v = this.find(this.pick(['num', 'num', 'bool', 'str']), true);
        if (v) this.line(`${v.name} = ${v.type === 'num' ? this.small(this.num()) : this.value(v.type, 2)};`);
        return false;
      }
      case 'add': {
        const v = this.find('num', true);
        if (v) this.line(this.one(() => `${v.name} = (${v.name} + ${this.num(1)}) % 1000;`, () => `if (${v.name} < 50) ${v.name}++;`, () => `if (${v.name} > -50) ${v.name} -= ${this.int(1, 3)};`));
        return false;
      }
      case 'item': {
        const a = this.find(this.pick(['nums', 'nums', 'strs', 'bools']), true);
        if (!a) return false;
        const type = { nums: 'num', strs: 'str', bools: 'bool' }[a.type], at = this.index(a, 2);
        this.line(`${a.name}[${at}] = ${type === 'num' ? this.small(this.num()) : this.value(type, 1)};`);
        return false;
      }
      case 'if':
        if (!nested) return false;
        this.block(`if (${this.bool()}) {`, () => this.statements(this.int(1, 3)), this.chance(0.4) ? '} else {' : '}');
        if (this.lines[this.lines.length - 1].endsWith('else {')) { this.lines.pop(); this.block('} else {', () => this.statements(this.int(1, 2))); }
        return false;
      case 'loop': if (nested && !this.inLoop) this.loop(); return false;
      case 'local': {
        const type = this.pick(['num', 'num', 'bool', 'str', 'nums']), fixed = this.chance(0.4);
        // Sometimes hide an outer variable on purpose.
        const outer = this.vars.filter(v => !v.local && !this.declared?.has(v.name));
        const hidden = outer.length && this.chance(0.15) ? this.pick(outer).name : null;
        const name = hidden ?? this.name('t');
        if (this.declared?.has(name)) return false;
        const saved = this.vars;
        if (hidden) this.vars = this.vars.filter(v => v.name !== name);     // not readable in its own first value
        const size = this.int(2, 4);
        const first = type === 'nums' ? `[${Array.from({ length: size }, () => this.num(1)).join(', ')}]` : this.value(type, 2);
        if (!hidden) this.vars = saved;
        if (hidden && saved.some(v => v.name === name && this.mentioned(name))) { this.vars = saved; return false; }
        this.line(`${fixed ? 'const' : 'let'} ${name} = ${first};`);
        this.vars = [...this.vars, { name, type, fixed: fixed && type !== 'nums', size, local: true }];
        this.declared?.add(name);
        return false;
      }
      case 'call': {
        const h = this.helpers.filter(x => x.result === 'void');
        if (h.length && this.effects && this.budget-- > 0) { const f = this.pick(h); this.line(`${f.name}(${f.params.map(p => this.value(p, 1)).join(', ')});`); }
        return false;
      }
      case 'exit':
        if (!this.returns && !this.inLoop) return false;
        if (this.inLoop && this.chance(0.6)) { this.line(`if (${this.bool(1)}) ${this.pick(['break', 'continue'])};`); return false; }
        if (!this.returns) return false;
        this.line(`if (${this.bool(1)}) return${this.returns === 'void' ? '' : ` ${this.value(this.returns, 1)}`};`);
        return false;
      case 'swap': {
        const a = this.find('nums', true);
        if (a) this.line(`[${a.name}[${this.index(a, 1)}], ${a.name}[${this.index(a, 1)}]] = [${this.small(this.num(1))}, ${a.name}[${this.index(a, 1)}]];`);
        return false;
      }
      case 'array': {
        const a = this.vars.filter(v => v.type === 'nums' && !v.fixed && v.renewable);
        if (!a.length) return false;
        const { name, size } = this.pick(a);
        this.line(this.one(
          () => `${name} = ${name}.map((x, i) => ${this.small(`x + i * ${this.int(-1, 2)} + ${this.num(1)}`)});`,
          () => `${name} = [${Array.from({ length: size }, () => this.int(0, 9)).join(', ')}];`,
          () => `${name}.fill(${this.int(0, 3)});`,
          () => `${name}.sort((a, b) => ${this.pick(['a - b', 'b - a', 'a % 3 - b % 3', '(a > 4 ? 1 : 0) - (b > 4 ? 1 : 0) || b - a'])});`,
          () => `${name}.reverse();`,
          () => `if (${this.bool(1)}) ${name} = Array(${size}).fill(${this.small(this.num(1))});`,
        ));
        return false;
      }
      case 'grid': {
        const at = () => this.index({ size: 3 }, 1);
        this.line(this.one(
          () => `grid[${at()}][${at()}] = ${this.small(this.num(1))};`,
          () => `grid[${at()}][${at()}] = ${this.small(this.num(1))};`,
          () => `grid[${at()}] = [${this.int(0, 9)}, ${this.int(0, 9)}, ${this.int(0, 9)}];`,
          () => `grid = grid.map(row => row.map(x => (x + ${this.int(0, 3)}) % 9));`,
          () => `for (const row of grid) row[${at()}] = ${this.int(0, 5)};`,
        ));
        return false;
      }
      case 'switch': {
        if (!nested || this.depth > 3) return false;
        const type = this.pick(['num', 'num', 'str']), returns = this.returns;
        this.block(`switch (${type === 'num' ? `Math.abs(${this.num(1)}) % 4` : this.str(1)}) {`, () => {
          const cases = this.int(2, 4), middle = this.chance(0.7) ? this.int(0, cases) : -1;
          for (let i = 0; i <= cases; i++) {
            const test = i === middle ? 'default:' : `case ${type === 'num' ? i : this.text(WORDS[i])}:`;
            if (this.chance(0.2)) { this.line(test); continue; }
            this.block(`${test} {`, () => this.scoped(() => {
              this.statements(this.int(1, 2));
              if (this.chance(0.2)) this.line(`if (${this.bool(1)}) break;`);
              if (this.chance(0.7)) this.line(this.inLoop && this.chance(0.2) ? 'continue;' : returns === 'void' && this.chance(0.1) ? 'return;' : 'break;');
            }));
          }
        });
        return false;
      }
      case 'object': {
        if (!this.objects.length || !this.effects) return false;
        const type = this.pick(['num', 'num', 'bool', 'str']), name = { num: 'n', bool: 'on', str: 'w' }[type], i = () => this.index({ size: 3 }, 1);
        const value = () => (type === 'num' ? this.small(this.num(1)) : this.value(type, 1));
        this.line(this.one(
          () => `${this.pick(['state', 'state.deep', `items[${i()}]`, '(current ?? state)'])}.${name} = ${value()};`,
          () => `${this.pick(['state', 'state.deep', `items[${i()}]`, '(current ?? state)'])}.${name} = ${value()};`,
          () => `HAND[${this.key(1)}] = ${this.small(this.num(1))};`,
          () => `if (HAND[${this.key(1)}] < 40) HAND[${this.key(1)}]++;`,
          () => `key = ${this.key(1)};`,
          () => `current = ${this.pick(['null', `items[${i()}]`, `items.find(x => x.id === ${this.num(1)}) ?? null`])};`,
          () => `state = { ...state, ${name}: ${value()} };`,
          () => `state = { ...state, deep: { ...state.deep, ${name}: ${value()} } };`,
          () => `Object.assign(state.deep, { ${name}: ${value()} });`,
          () => 'state.bump();',
          () => `for (const x of items) if (x.id !== ${this.num(0)}) x.${name} = ${value()};`,
          () => `for (const k in HAND) HAND[k] = (HAND[k] + ${this.num(1)}) % 50;`,
          () => { const [a, b] = [this.name('t'), this.name('t')]; this.declared?.add(a); this.declared?.add(b); return `const { ${name}: ${a}, id: ${b} = 7 } = ${this.pick(['state', `items[${i()}]`])}; if (${b} < 3) state.${name} = ${a};`; },
        ));
        return false;
      }
      case 'page': {
        if (!this.objects.length || !this.effects) return false;
        const count = this.find('num', true)?.name;
        if (!count) return false;
        const e = "$('out0')", v = `(${this.bool(1)} ? `;
        this.line(this.one(
          () => `${e}.className = 'cold' + ${v}' big' : '');`,
          () => `${e}.classList.add(${v}'big' : 'done'));`,
          () => `${e}.classList.replace('big', 'cold');`,
          () => `${e}.style.display = ${v}'none' : '');`,
          () => `${e}.style.color = ${v}'red' : ${e}.style.display === 'none' ? 'blue' : '');`,
          () => `${e}.nextElementSibling.classList.toggle('done');`,
          () => `${count} = document.querySelectorAll('p.done').length;`,
          () => `$('echo').textContent = ${this.pick([() => this.small(this.num(1)), () => this.str(1)])()};`,
          () => `$('echo').textContent = ${this.pick([() => this.small(this.num(1)), () => this.str(1)])()};`,
          () => `if ($('echo').textContent === ${this.text(this.pick(['3', '0', ...WORDS]))}) ${e}.classList.toggle('done');`,
          () => `${count} = $('echo').innerHTML === ${this.str(1)} ? 1 : $('echo').textContent ? 2 : 3;`,
          () => `$('tally').textContent = (parseInt($('tally').textContent) + ${this.num(1)}) % 50;`,
          () => `${count} = +$('tally').textContent;`,
          () => `document.querySelectorAll('.big').forEach((x, i) => { x.classList.remove('big'); x.textContent = i; });`,
        ));
        return false;
      }
      case 'maybe': {
        const v = this.find('maybe', true);
        if (v) this.line(`${v.name} = ${this.value('maybe', 1)};`);
        return false;
      }
      case 'short': {
        const v = this.find('num', true), h = this.helpers.filter(x => x.result === 'void' && !x.params.length);
        if (v && this.chance(0.5)) this.line(`${this.bool(1)} ${this.pick(['&&', '||'])} (${v.name} = ${this.small(this.num(1))});`);
        else if (h.length && this.effects && this.budget-- > 0) this.line(`${this.bool(1)} && ${this.pick(h).name}();`);
        return false;
      }
      case 'inner': {
        if (!nested || !this.effects) return false;
        const v = this.find('num', true);
        if (!v) return false;
        const name = this.name('bump');
        this.line(`const ${name} = (by) => { if (by > ${this.int(0, 4)}) return ${v.name}; ${v.name} = (${v.name} + by) % 100; return by; };`);
        this.line(`${name}(${this.num(1)});`);
        return false;
      }
    }
    return false;
  }
  /** Was this name used earlier in this block? Then declaring it here would be an error in JavaScript. */
  mentioned(name) { return this.lines.slice(this.start).some(l => new RegExp(`\\b${name}\\b`).test(l)); }
  scoped(body) { const outer = this.declared; this.declared = new Set(); body(); this.declared = outer; }

  loop() {
    const i = this.name('i'), a = this.find(this.pick(['nums', 'strs', 'bools']));
    const inside = (extra) => () => this.scoped(() => {
      const [loop, returns] = [this.inLoop, this.returns];
      this.inLoop = true;
      this.vars = [...this.vars, ...extra];
      this.statements(this.int(1, 3));
      this.inLoop = loop; this.returns = returns;
    });
    const n = a?.size ?? this.int(2, 4), index = { name: i, type: 'num', fixed: true, below: n, local: true };
    this.one(
      () => this.block(`for (let ${i} = 0; ${i} < ${a ? `${a.name}.length` : n}; ${i}++) {`, inside([index])),
      () => this.block(`for (let ${i} = ${n - 1}; ${i} >= 0 && ${this.bool(1)}; ${i}--) {`, inside([index])),
      () => { this.line(`let ${i} = 0;`); this.block(`while (${i} < ${n}) {`, () => { this.line(`${i}++;`); inside([{ ...index, below: n + 1 }])(); }); },
      () => {
        if (!a) return;
        const x = this.name('x'), item = { name: x, type: { nums: 'num', strs: 'str', bools: 'bool' }[a.type], fixed: true, local: true };
        if (this.chance(0.5)) { this.block(`for (const ${x} of ${a.name}) {`, inside([item])); return; }
        // Inside forEach, return only ends this round, and break is not possible.
        this.block(`${a.name}.forEach((${x}, ${i}) => {`, () => this.scoped(() => {
          const [loop, returns] = [this.inLoop, this.returns];
          this.inLoop = false; this.returns = 'void';
          this.vars = [...this.vars, item, index];
          this.statements(this.int(1, 3));
          this.inLoop = loop; this.returns = returns;
        }), '});');
      },
    );
  }

  func(name, params, result, size) {
    const names = params.map(type => ({ name: this.name('p'), type }));
    this.block(`function ${name}(${names.map(p => p.name).join(', ')}) {`, () => this.scoped(() => {
      this.vars = [...this.vars, ...names];
      names.forEach(p => this.declared.add(p.name));
      this.returns = result;
      this.budget = 2;
      this.statements(size);
      if (result !== 'void') this.line(`return ${this.value(result, 2)};`);
      this.returns = null;
    }));
  }
}

/** Returns { html, script } for one random app. */
export function randomProgram(seed) {
  const w = new Writer(seed);
  let plain = null;
  const outputs = w.int(2, 4), cells = w.chance(0.5) ? w.int(3, 5) : 0;
  const hasControls = w.chance(0.3), usesRandom = w.chance(0.3), shuffles = usesRandom && w.chance(0.5);
  const html = ['<!DOCTYPE html>', '<body>'];
  for (let i = 0; i < outputs; i++) html.push(`<p id="out${i}">${w.pick(['', '-', '0', 'start'])}</p>`);
  html.push('<p id="echo">red</p><p id="tally">0</p>');
  if (hasControls) html.push('<input type="checkbox" id="check"><select id="menu"><option value="1">one</option><option value="5">five</option><option>9</option></select>');

  w.line(w.chance(0.5) ? 'const $ = id => document.getElementById(id);' : 'function $(id) { return document.getElementById(id); }');
  w.line('const TABLE = [[1, 2, 3], [4, 0, -1], [7, 7, 2]];');
  w.line('let grid = [[1, 0, 2], [0, 5, 0], [3, 0, 4]];');
  w.line(`const LIMITS = [${w.int(1, 9)}, ${w.int(1, 9)}, ${w.int(-5, 9)}];`);
  w.vars.push({ name: 'LIMITS', type: 'nums', fixed: true, size: 3 });
  for (let i = 0; i < w.int(1, 3); i++) { const name = w.name('count'); w.line(`let ${name} = ${w.int(0, 5)};`); w.vars.push({ name, type: 'num' }); }
  if (w.chance(0.7)) { const name = w.name('on'); w.line(`let ${name} = ${w.pick(['true', 'false'])};`); w.vars.push({ name, type: 'bool' }); }
  if (w.chance(0.7)) { const name = w.name('word'); w.line(`let ${name} = ${w.text(w.pick(WORDS))};`); w.vars.push({ name, type: 'str' }); }
  if (w.chance(0.3)) { const name = w.name('chosen'); w.line(`let ${name} = null;`); w.vars.push({ name, type: 'maybe' }); }
  for (let i = 0; i < w.int(1, 2); i++) {
    const name = w.name('list'), size = cells || w.int(2, 5), type = w.pick(['nums', 'nums', 'strs', 'bools']);
    const items = Array.from({ length: size }, () => (type === 'nums' ? w.int(0, 9) : type === 'strs' ? w.text(w.pick(WORDS)) : w.pick(['true', 'false'])));
    const fixed = w.chance(0.3);
    w.line(`${fixed ? 'const' : 'let'} ${name} = ${type === 'nums' && w.chance(0.3) ? `Array(${size}).fill(${w.int(0, 2)})` : `[${items.join(', ')}]`};`);
    w.vars.push({ name, type, size, renewable: !fixed });
  }
  if (w.chance(0.6)) {
    const some = () => `n: ${w.int(-2, 9)}, on: ${w.pick(['true', 'false'])}, w: ${w.text(w.pick(WORDS))}`;
    w.line(`let state = { ${some()}, deep: { ${some()} }, bump() { this.n = (this.n + this.deep.n) % 90; if (this.on) this.deep.n++; if (this.deep.n > 50) this.deep.n = 0; } };`);
    w.line(`${w.pick(['let', 'const'])} items = [${[0, 1, 2].map(id => `{ id: ${id}, ${some()} }`).join(', ')}];`);
    w.line(`const HAND = { ${w.pick([['a', 'b', 'c'], ['c', 'a', 'b']]).map(k => `${k}: ${w.int(0, 9)}`).join(', ')} };`);
    w.line(`let key = '${w.pick(['a', 'b', 'c'])}', current = ${w.pick(['null', 'items[1]'])};`);
    w.line('const OPS = { a: (x, y) => x - y, b: Math.random ? (x, y) => x + y : null, c(x, y) { return x === y ? 1 : 2; } };'.replace('Math.random ? ', '').replace(' : null', ''));
    w.objects.push('state');
  }
  const globals = w.vars;
  if (usesRandom) w.block('function roll(n) {', () => w.line('return Math.floor(Math.random() * n);'));
  if (shuffles) {
    const a = globals.find(v => v.type === 'nums' && v.name !== 'LIMITS');
    if (a) w.block(`for (let i = ${a.name}.length - 1; i > 0; i--) {`, () => { w.line('const j = Math.floor(Math.random() * (i + 1));'); w.line(`[${a.name}[i], ${a.name}[j]] = [${a.name}[j], ${a.name}[i]];`); });
    else w.line(`${globals.find(v => v.type === 'num').name} = roll(6);`);
  }

  for (let i = 0; i < w.int(1, 3); i++) {
    const name = w.name('help'), params = Array.from({ length: w.int(0, 2) }, () => w.pick(['num', 'num', 'bool', 'str'])), result = w.pick(['num', 'bool', 'str', 'void']);
    w.func(name, params, result, w.int(1, 4));
    w.helpers.push({ name, params, result, pure: false });
  }

  // What the page shows. Handlers sometimes forget to call it, and sometimes write to the page themselves.
  const show = () => {
    const out = w.int(0, outputs - 1), mark = w.pick(['big', 'done']);
    w.line(w.one(
      () => `$('out${out}').textContent = ${w.shown()};`, () => `$('out${out}').textContent = ${w.shown()};`,
      () => `$('out${out}').hidden = ${w.bool(1)};`,
      () => `$('out${out}').classList.toggle('${mark}', ${w.bool(1)});`,
      () => `if (${w.bool(1)}) $('out${out}').classList.add('${mark}');`,
      () => `$('b0').disabled = ${w.bool(1)};`,
    ));
  };
  w.effects = w.chance(0.1);         // now and then a render() that also changes things
  w.budget = 2;
  w.block('function render() {', () => {
    for (let i = 0; i < outputs; i++) w.line(`$('out${i}').textContent = ${w.shown()};`);
    if (w.chance(0.3)) w.line("$('out0').textContent = grid.map(row => row.join('')).join('/');");
    if (w.chance(0.3)) w.line(`if (${w.bool(1)}) return;`);
    for (let i = 0; i < w.int(0, 3); i++) show();
    if (cells) {
      const a = globals.find(v => v.size === cells);
      if (a && w.chance(0.8)) w.line(`document.querySelectorAll('.cell').forEach((c, i) => { c.textContent = ${a.name}[i]; });`);
    }
  });
  w.effects = true;

  const buttons = w.int(2, 4);
  const listeners = [];
  const body = () => {
    w.budget = 2;
    w.scoped(() => {
      if (hasControls && w.chance(0.4)) w.line(`count1 = Number($('menu').value) + ($('check').checked ? 1 : 0);`);
      if (usesRandom && w.chance(0.6)) w.line(`${globals.find(v => v.type === 'num').name} = roll(${w.int(2, 20)});`);
      w.returns = 'void';
      w.statements(w.int(1, 5));
      w.returns = null;
      if (w.chance(0.25)) show();
      if (w.chance(0.8)) w.line(w.pick(['render();', 'render();', 'render();', `if (${w.bool(1)}) render();`]));
    });
  };
  if (!globals.some(v => v.name === 'count1')) { w.line('let count1 = 0;'); globals.push({ name: 'count1', type: 'num' }); }
  for (let i = 0; i < buttons; i++) {
    const style = w.int(0, 3);
    if (style === 0) {
      w.block(`function press${i}(amount, label) {`, () => { w.vars = [...w.vars, { name: 'amount', type: 'num', local: true }, { name: 'label', type: 'str', local: true }]; body(); });
      const words = [w.pick(WORDS), w.pick(WORDS)].map(x => x.replace(/["']/g, ''));
      html.push(`<button id="b${i}" onclick="press${i}(${w.int(-3, 6)}, '${words[0]}')">a</button><button onclick="press${i}(${w.int(-3, 6)}, '${words[1]}')">b</button>`);
    } else {
      html.push(`<button id="b${i}" data-step="${w.int(1, 5)}">${i}</button>`);
      const open = [`$('b${i}').addEventListener('click', () => {`, `$('b${i}').onclick = function () {`, `$('b${i}').addEventListener('click', function (event) {`][style - 1];
      w.block(open, () => {
        if (style === 3) { w.line('const step = Number(event.currentTarget.dataset.step);'); w.vars = [...w.vars, { name: 'step', type: 'num', fixed: true, local: true }]; }
        if (style === 2) { w.line('const step = +this.dataset.step;'); w.vars = [...w.vars, { name: 'step', type: 'num', fixed: true, local: true }]; }
        body();
      }, style === 2 ? '};' : '});');
    }
    listeners.push(i);
  }
  if (cells) {
    w.line('const others = [];');
    html.push('<button id="others">all</button>');
    w.line("$('others').onclick = () => { others.forEach(f => f()); };");
    const made = w.chance(0.3) ? w.int(1, 3) : 0;
    // Now and then they are no buttons. An own way to choose, so that the other programs stay as they were.
    if (!made && seed % 3 === 0) plain = ['div', 'span', 'li'][seed % 9 / 3];
    if (!made) for (let i = 0; i < cells; i++) html.push(`<${plain ?? 'button'} class="cell"></${plain ?? 'button'}>`);
    else html.push('<div id="board">...</div>');
    // Or the script makes them while the page loads.
    if (made === 1) w.line(`$('board').innerHTML = ''; for (let i = 0; i < ${cells}; i++) { const c = document.createElement('button'); c.classList.add('cell'); c.textContent = i * 2; $('board').appendChild(c); }`);
    if (made === 2) w.line(`$('board').innerHTML = Array(${cells}).fill('x').map((x, i) => \`<b>\${i}</b><button class="cell" onclick="count1 = (count1 + \${i}) % 9">\${x}</button>\`).join('');`);
    if (made === 3) w.line(`for (let i = 0; i < ${cells}; i++) { const row = document.createElement('div'), c = document.createElement('button'); c.className = 'cell'; row.append('>', c); $('board').prepend(row); }`);
    w.block(`document.querySelectorAll('.cell').forEach((cell, i) => {`, () => {
      // Every button can have variables of its own, which its handler, or another one, may change.
      const own = w.chance(0.4), shared = own && w.chance(0.5);
      if (own) w.line(`let own = ${w.pick(['0', 'i', 'i * 2'])};`);
      if (shared) w.line('others.push(() => { own = (own + 1) % 10; });');
      w.block(`cell.addEventListener('click', () => {`, () => {
        w.vars = [...w.vars, { name: 'i', type: 'num', fixed: true, below: cells }];
        if (own) w.vars = [...w.vars, { name: 'own', type: 'num', fixed: shared || w.chance(0.3) }];
        body();
        if (w.chance(0.3)) w.line(`cell.classList.${w.pick(['toggle', 'add'])}('hit');`);
        if (w.chance(0.2) && !plain) w.line('cell.disabled = true;');
      }, '});');
    }, '});');
  }
  if (hasControls && w.chance(0.3)) w.block("document.body.addEventListener('change', e => {", body, '});');
  if (hasControls) {
    w.block(`$('menu').addEventListener('change', () => {`, body, '});');
    if (w.chance(0.5)) w.block(`$('check').onchange = () => {`, body, '};');
  }
  if (w.chance(0.25)) {
    const [where, test] = w.pick([['document.body', "if (!e.target.closest('button')) return;"], ['document', "if (e.target.tagName !== 'BUTTON') return;"], ['document.body', "const b = e.target.closest('.cell, #b0'); if (!b) return;"]]);
    w.block(`${where}.addEventListener('click', e => {`, () => { w.line(test); body(); }, '});');
  }
  const timer = w.chance(0.3);
  if (timer && w.chance(0.4)) w.block('setInterval(() => {', body, '}, 500);');
  else if (timer) {
    // A timer that buttons start and stop, in the ways people write it.
    html.push('<button id="start">start</button><button id="stop">stop</button>');
    const style = w.int(0, 3), start = 'clock = setInterval(tick, 500);';
    w.line(style === 3 ? 'let clock = 0, runs = false;' : 'let clock = null;');
    w.block('function tick() {', () => { body(); if (w.chance(0.3)) w.line(`if (${w.bool(1)}) { clearInterval(clock); ${style === 3 ? 'runs = false;' : 'clock = null;'} }`); });
    w.line(["$('start').onclick = () => { if (clock) return; " + start + ' };', "$('start').onclick = () => { clearInterval(clock); " + start + ' };',
      "$('start').onclick = () => { if (clock) { clearInterval(clock); clock = null; } else " + start + ' render(); };',
      "$('start').onclick = () => { if (!runs) { runs = true; " + start + ' } };'][style]);
    w.line(`$('stop').onclick = () => { clearInterval(clock); ${style === 3 ? 'runs = false;' : style === 1 ? '' : 'clock = null;'} ${w.chance(0.5) ? 'render();' : ''} };`);
  }
  if (w.chance(0.85)) w.line('render();');

  html.push('<script>', ...w.lines, '</script>', '</body>');
  return { html: html.join('\n'), timer };
}
