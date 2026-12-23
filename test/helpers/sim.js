// Runs an AppModel without any CSS, and runs the original JavaScript against a tiny fake page, so that the two
// can be compared.
import vm from 'node:vm';
import { evaluate } from '../../src/graph.js';
import { insertNodes, isInPage, makeElement, parseHtml, parsePage, removeChildren, setAttributeOf, innerHtmlOf, textNodeOf, textOf } from '../../src/frontend.js';
import { canBeCovered } from '../../src/interp/library.js';
import { REFLECTED } from '../../src/interp/build.js';
import { interpret, readText } from '../../src/interp.js';
import { matches, parseSelector } from '../../src/interp/selectors.js';
import { declarations } from '../../src/interp/styles.js';

/** Runs the compiled model: the meaning the generated CSS must have. */
export class ModelRun {
  constructor(model, page) {
    this.model = model;
    this.page = page;
    this.isRadio = key => page.byKey.get(key).attrs.get('type') === 'radio';
    this.sameGroup = (a, b) => page.byKey.get(a).attrs.get('name') === page.byKey.get(b).attrs.get('name');
    this.state = model.state.map(s => s.init);
    this.controls = {};
    for (const c of model.controls) this.controls[`c${c.id}`] = c.init;
    this.fire(model.sources.find(s => s.kind === 'boot'));
  }
  fire(source) {
    if (!source) return;
    const input = { ...this.controls, ev: source.ev };
    (source.args ?? []).forEach((v, i) => { input[`a${i}`] = v; });
    const memo = new Map();
    this.state = this.model.next.map(n => evaluate(n, { state: this.state, input }, memo));
    this.state.forEach((v, i) => {
      if (!Number.isInteger(v)) throw new Error(`State ${this.model.state[i].name} became ${v}`);
    });
  }
  click(key) {
    // On elements that are no buttons, the innermost one that has something laid over it gets the click.
    const find = e => this.model.sources.find(s => s.kind === 'click' && s.el === e.key);
    let e = this.page.byKey.get(key);
    if (this.page.covered.has(e)) while (e.parent && !find(e)) e = e.parent;
    this.fire(find(e));
  }
  tick(ms) { for (const s of this.model.sources) if (s.kind === 'timer' && (ms === undefined || s.ms === ms)) this.fire(s); }
  change(key, value) {
    const c = this.model.controls.find(x => x.el === key);
    if (this.isRadio(key)) for (const x of this.model.controls) if (x.kind === 'radio' && this.sameGroup(x.el, key)) this.controls[`c${x.id}`] = 0;
    if (!c) return;
    this.controls[`c${c.id}`] = value;
    this.fire(this.model.sources.find(s => s.kind === 'change' && s.control === c.id));
  }
  /** A click next to the buttons, which the compiled page does not notice. */
  poke() {}
  /** What the page shows: "e3 text" -> value. */
  view() {
    const out = {}, memo = new Map(), at = { state: this.state, input: { ...this.controls, ev: 0 } };
    for (const s of this.model.slots) {
      const name = s.prop === 'class' ? `${s.el} class ${s.name}` : `${s.el} ${s.prop}`;
      out[name] = s.prop === 'text' ? readText(s.text, this.state, this.model.strings, at.input, memo) : Boolean(evaluate(s.node, at, memo));
    }
    return out;
  }
}

/** Runs the original JavaScript for real. */
export class RealRun {
  constructor(page) {
    this.page = page;
    this.random = 12345;
    this.at = 0;
    this.elements = new Map();
    for (const e of page.elements) this.of(e);
    this.timers = [];
    this.loaded = [];
    const all = () => page.elements.map(e => this.of(e));
    const make = e => { this.at++; return this.of(e); };
    const document = {
      getElementById: id => all().find(e => e.id === id) ?? null,
      querySelectorAll: s => list(all().filter(e => e.fits(s))),
      querySelector: s => all().find(e => e.fits(s)) ?? null,
      getElementsByClassName: s => liveList(() => all().filter(e => s.split(/\s+/).every(c => e.classList.contains(c)))),
      getElementsByTagName: s => liveList(() => all().filter(e => s === '*' || e.tag === s.toLowerCase())),
      addEventListener: (type, f) => { if (type === 'click') all().find(e => e.tag === 'html').addEventListener('click', f); else this.loaded.push(f); },
      createElement: tag => make(makeElement(page, tag.toLowerCase(), 1)),
      createDocumentFragment: () => make(Object.assign(makeElement(page, 'o-fragment', 1), { isFragment: true })),
      createTextNode: s => ({ text: String(s) }),
      body: all().find(e => e.tag === 'body'),
    };
    const math = Object.create(Math);
    math.random = () => (this.random = (this.random * 1103 + 12345) % 99991) / 99991;
    this.context = vm.createContext({ document, Math: math, console: { log() {} }, structuredClone, 
      setInterval: (f, ms) => { const id = { timer: this.timers.length }; this.timers.push({ id, f, ms }); return id; },
      clearInterval: id => { this.timers = this.timers.filter(t => t.id !== id); }, addEventListener: (_, f) => this.loaded.push(f) });
    this.addHandlers(page.handlers);
    for (const s of page.scripts) { this.loadedUpTo = s.element.offset; vm.runInContext(s.code, this.context); }
    this.loadedUpTo = Infinity;
    for (const f of this.loaded) f();
  }
  addHandlers(handlers) {
    for (const h of handlers) this.of(h.element)[`on${h.event}`] = vm.runInContext(`(function (event) { ${h.code}\n})`, this.context);
  }
  /** The fake element that goes with an element of the page. */
  of(e) {
    if (!this.elements.has(e)) this.elements.set(e, fakeElement(e, this));
    return this.elements.get(e);
  }
  get(key) { return this.elements.get(this.page.byKey.get(key)); }
  click(key) { const e = this.get(key); if (!e.disabled) for (let p = e; p; p = p.parentElement) p.dispatch('click', e); }
  poke(key) { this.click(key); }
  tick(ms) { for (const t of [...this.timers]) if ((ms === undefined || t.ms === ms) && this.timers.includes(t)) t.f(); }
  change(key, value) {
    const e = this.get(key);
    if (e.tag === 'select') e.selectedIndex = value;
    else {
      const { attrs } = this.page.byKey.get(key);
      if (attrs.get('type') === 'radio') for (const [other, x] of [...this.elements]) if (other.attrs.get('name') === attrs.get('name')) x.checked = false;
      e.checked = Boolean(value);
    }
    for (const type of ['input', 'change']) for (let p = e; p; p = p.parentElement) p.dispatch(type, e);
  }
  view(names) {
    return Object.fromEntries(names.map(name => {
      const [key, prop, className] = name.split(' '), e = this.get(key);
      // element.style.color = 'red' is compiled to a class with a name of its own.
      const style = [...(this.styleNames ?? [])].find(([, c]) => c === className)?.[0].split(': ');
      if (style) return [name, e.style[style[0]] === style[1]];
      return [name, prop === 'text' ? e.textContent : prop === 'class' ? e.classList.contains(className) : e[prop]];
    }));
  }
  read(expression) { return vm.runInContext(expression, this.context); }
}

const list = items => Object.assign(Object.create({ forEach: (f) => items.forEach(f), [Symbol.iterator]: () => items[Symbol.iterator]() }), { length: items.length, ...items });

/** Like getElementsByClassName: always up to date, and without forEach. */
const liveList = find => new Proxy({}, { get: (_, name) => (name === Symbol.iterator ? () => find()[Symbol.iterator]() : name === 'length' ? find().length : find()[name]) });

function fakeStyle(e) {
  const values = {}, js = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  for (const [name, value] of declarations(e.attrs.get('style') ?? '') ?? []) values[js(name)] = value;
  const style = new Proxy({}, {
    get: (_, name) => (name === 'setProperty' ? (n, v) => { style[js(n)] = v; } : name === 'removeProperty' ? n => { style[js(n)] = ''; } : values[name] ?? ''),
    set: (_, name, v) => { values[name] = v === null ? '' : String(v); return true; },
  });
  return style;
}

const dataName = name => `data-${String(name).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`;
const options = e => (e.node.childNodes ?? []).flatMap(n => (n.tagName === 'option' ? [n] : n.tagName === 'optgroup' ? n.childNodes.filter(o => o.tagName === 'option') : []));

function fakeElement(e, run) {
  let shown = null, chosen = null;
  let classes = new Set(e.classes);
  const listeners = [];
  const of = x => (x ? run.of(x) : null), kids = x => run.page.elements.filter(y => y.parent === x);
  const inside = x => { for (let p = x.parent; p; p = p.parent) if (p === e) return true; return false; };
  const below = f => run.page.elements.filter(x => inside(x) && f(of(x))).map(of);
  const flag = initial => { let v = initial; return { get: () => v, set: x => { v = Boolean(x); }, enumerable: true }; };
  const element = {
    tag: e.tag, tagName: e.tag.toUpperCase(), page: e, ...(e.tag === 'input' && { checked: e.attrs.has('checked') }), style: fakeStyle(e),
    get id() { return e.id; }, set id(v) { setAttributeOf(e, 'id', String(v)); }, set value(v) { setAttributeOf(e, 'value', String(v)); },
    appendChild(x) { element.append(x); return x; },
    append(...list) { element.insert(list, false); }, prepend(...list) { element.insert(list, true); },
    insert(list, first) {
      const nodes = list.flatMap(x => (x.page ? (x.page.isFragment ? [...x.page.node.childNodes] : [x.page.node]) : [textNodeOf(x.text ?? String(x))]));
      insertNodes(run.page, e, nodes, { first, loadedUpTo: run.loadedUpTo });
    },
    insertAdjacentHTML(where, html) { element.addHtml(html, where === 'afterbegin'); },
    addHtml(html, first) {
      const { nodes, handlers } = parseHtml(run.page, e, html, 1);
      insertNodes(run.page, e, nodes, { first, loadedUpTo: run.loadedUpTo });
      run.addHandlers(handlers);
    },
    setAttribute(n, v) {
      setAttributeOf(e, n.toLowerCase(), String(v));
      if (n === 'class') classes = new Set(e.classes);
      if (n === 'checked') element.checked = true;
      if (n === 'style') Object.assign(element.style, Object.fromEntries((declarations(String(v)) ?? []).map(([a, b]) => [a.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), b])));
    },
    removeAttribute(n) { setAttributeOf(e, n, null); if (n === 'class') classes = new Set(); },
    get parentElement() { return of(e.parent); }, get parentNode() { return of(e.parent); },
    get children() { return liveList(() => kids(e).map(of)); }, get childElementCount() { return kids(e).length; },
    get firstElementChild() { return of(kids(e)[0]); }, get lastElementChild() { return of(kids(e).at(-1)); },
    get nextElementSibling() { const all = kids(e.parent); return of(all[all.indexOf(e) + 1]); },
    get previousElementSibling() { const all = kids(e.parent); return of(all[all.indexOf(e) - 1]); },
    closest(s) { for (let p = e; p; p = p.parent) if (of(p).fits(s)) return of(p); return null; },
    matches: s => element.fits(s),
    querySelector: s => below(x => x.fits(s))[0] ?? null, querySelectorAll: s => list(below(x => x.fits(s))),
    getElementsByClassName: s => liveList(() => below(x => x.classList.contains(s))), getElementsByTagName: s => liveList(() => below(x => x.tag === s.toLowerCase())),
    getAttribute: n => e.attrs.get(n) ?? null, hasAttribute: n => e.attrs.has(n),
    get className() { return [...classes].join(' '); },
    set className(v) { classes.clear(); for (const c of String(v).split(/\s+/)) if (c) classes.add(c); },
    get innerText() { return element.textContent; }, set innerText(v) { element.textContent = v; },
    get innerHTML() { return shown === null ? innerHtmlOf(e) : shown; }, 
    set innerHTML(v) { if (/[<&]/.test(v)) { removeChildren(run.page, e); shown = null; element.addHtml(v, false); } else element.textContent = v; },
    get selectedIndex() { return chosen ?? Math.max(0, options(e).findIndex(o => o.attrs.some(a => a.name === 'selected'))); },
    set selectedIndex(v) { chosen = v; },
    dataset: new Proxy({}, {
      get: (_, name) => e.attrs.get(dataName(name)), has: (_, name) => e.attrs.has(dataName(name)),
      set: (_, name, v) => { setAttributeOf(e, dataName(name), String(v)); return true; },
    }),
    get textContent() { return shown ?? textOf(e.node); },
    set textContent(v) {
      if (e.hasChildElements || e.madeAt) removeChildren(run.page, e);
      shown = v === null || v === undefined ? '' : String(v);
      if (e.madeAt && shown) insertNodes(run.page, e, [textNodeOf(shown)]);
    },
    get value() {
      if (e.tag !== 'select') return e.attrs.get('value') ?? 'on';
      const o = options(e)[element.selectedIndex];
      return o.attrs.find(a => a.name === 'value')?.value ?? textOf(o).trim();
    },
    classList: {
      add: (...n) => n.forEach(x => classes.add(x)), remove: (...n) => n.forEach(x => classes.delete(x)), contains: n => classes.has(n),
      toggle: (n, force) => { const on = force === undefined ? !classes.has(n) : Boolean(force); classes[on ? 'add' : 'delete'](n); return on; },
      replace: (a, b) => { const had = classes.delete(a); if (had) classes.add(b); return had; },
    },
    addEventListener(type, f) { if (!listeners.some(l => l.type === type && l.f === f && !l.property)) listeners.push({ type, f }); },
    dispatch(type, target = element) { for (const l of [...listeners]) if (l.type === type) l.f.call(element, { type, target, currentTarget: element, preventDefault() {}, stopPropagation() {} }); },

fits: selector => matches(e, parseSelector(selector, m => { throw new Error(m); }), (x, name) => run.of(x).classList.contains(name), x => run.of(x).checked),
  };
  for (const type of ['click', 'change', 'input']) {
    Object.defineProperty(element, `on${type}`, { set(f) {
      const old = listeners.find(l => l.property && l.type === type);
      if (f === null) { if (old) listeners.splice(listeners.indexOf(old), 1); } else if (old) old.f = f; else listeners.push({ type, f, property: true });
    } });
  }
  for (const [name, [attribute, kind]] of Object.entries(REFLECTED)) {
    if (name in element || kind === 'flag') continue;
    Object.defineProperty(element, name, { get: () => e.attrs.get(attribute) ?? '', set: v => setAttributeOf(e, attribute, String(v)), enumerable: true });
  }
  Object.defineProperty(element, 'selected', { set: v => setAttributeOf(e, 'selected', v ? '' : null) });
  Object.defineProperty(element, 'hidden', flag(e.attrs.has('hidden')));
  Object.defineProperty(element, 'disabled', flag(e.attrs.has('disabled')));
  return element;
}

/** Can a person press this now? `hides` is a selector for what the CSS of the page hides. */
export const canBeUsed = (run, key, hides) => { for (let e = run.get(key); e; e = e.parentElement) if (e.hidden || (hides && e.fits(hides)) || e.style.display === 'none') return false; return true; };

/** Compiles and runs both sides with the same events. Returns null, or the first difference. */
export function compare(html, events, { names, hides } = {}) {
  const page = parsePage(html), model = interpret(page);
  if (typeof events === 'function') events = events(possibleEvents(page));      // with the buttons that the script made
  const a = new ModelRun(model, page), b = new RealRun(parsePage(html));     // building changes a page, so each has its own
  b.styleNames = page.styleRules?.names;
  const look = step => {
    const mine = a.view(), real = b.view(Object.keys(mine));
    for (const n of Object.keys(mine)) if (mine[n] !== real[n]) return { step, what: n, compiled: mine[n], javascript: real[n] };
    for (const [id, s] of model.state.entries()) {
      if (!(names ?? isPlainName)(s.name)) continue;
      const value = b.read(`typeof ${s.name.split(/[.[]/)[0]} === 'undefined' ? undefined : ${s.name}`);
      if (value === undefined) continue;
      const mineValue = s.type === 'str' ? model.strings[a.state[id]] : s.type === 'bool' ? Boolean(a.state[id]) : a.state[id];
      if (typeof value === typeof mineValue && value !== mineValue) return { step, what: s.name, compiled: mineValue, javascript: value };
    }
    return null;
  };
  let difference = look('load');
  for (let i = 0; i < events.length && !difference; i++) {
    const [kind, ...args] = events[i];
    if (hides !== undefined && kind !== 'tick' && !canBeUsed(b, args[0], hides)) continue;
    a[kind](...args); b[kind](...args);
    difference = look(`event ${i + 1}: ${events[i].join(' ')}`);
  }
  return difference && { ...difference, model };
}
const isPlainName = name => /^[a-zA-Z_$][\w$]*(\[(\d+|'[^'\]]*')\]|\.[a-zA-Z_$][\w$]*)*$/.test(name);

/** Every event the page can produce. */
export function possibleEvents(page) {
  const out = [];
  for (const e of page.elements) {
    if (e.tag === 'button' || (page.covered.has(e) && canBeCovered(e))) out.push(['click', e.key]);
    if (e.tag === 'select') e.node.childNodes.filter(n => n.tagName === 'option').forEach((_, i) => out.push(['change', e.key, i]));
    if (e.tag === 'input' && e.attrs.get('type') === 'checkbox') out.push(['change', e.key, 0], ['change', e.key, 1]);
    if (e.tag === 'input' && e.attrs.get('type') === 'radio') out.push(['change', e.key, 1]);
  }
  return out;
}
