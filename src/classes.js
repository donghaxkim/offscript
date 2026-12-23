// Makes the page's own CSS work when classes are switched by the compiled page.
//
// Without JavaScript nothing can add a class to an element, so `.card.on { ... }` never starts to match. The
// emitter keeps a CSS variable per element and class instead, and each rule gets a copy per element:
//
//     .card.on { color: red }                                   (still there for elements that never change)
//     @container style(--n7:1) { .card[data-k~=e3] { color: red } }
//
// An attribute selector counts as much as a class, and the copy stands right behind the original, so exactly the
// same rules win as before. This expects that the switched classes are gone from the class attributes in the HTML.
//
// The page's content also moves into wrapper elements, so `body > main` becomes `body :where(o-a) > main`.
import { CompileError } from './errors.js';

const MAX_COPIES = 2000;
const COUNTS = { 'first-child': [['nth-child', '1']], 'last-child': [['nth-last-child', '1']], 'only-child': [['nth-child', '1'], ['nth-last-child', '1']] };
const HAS_RULES = new Set(['media', 'supports', 'layer', 'container', 'scope', 'starting-style', 'document', '-moz-document']);
const TAKES_SELECTORS = new Set(['is', 'where', 'has', 'not', 'matches', '-webkit-any', '-moz-any']);

/**
 * @param {string} css
 * @param {{ classVars: { el:string, name:string, cssVar:string }[],
 *   stateVars?: { el:string, prop:'disabled'|'hidden', cssVar:string }[],   // for :disabled, :enabled, [hidden]
 *   added?: Map<string,string>,          // attributes that only the compiled page has => selector for those elements
 *   cover?: string,                      // selector for the extra first child of elements that can be clicked
 *   covered?: { tag:string, id:string, classes:string[] }[],   // elements under such a child: the mouse does not reach them
 *   wrapper?: string, key?: string, body?: { id?:string, classes?:string[] }, position?: (offset:number) => { line:number, column:number } }} options
 */
export function rewriteCss(css, options) {
  return new Rewriter(css, options).run();
}

class Rewriter {
  constructor(css, { classVars = [], stateVars = [], wrapper = 'o-a', key = 'data-k', body = {}, added = new Map(), cover = null, covered = [], position }) {
    this.cover = cover;
    this.covered = covered;
    this.added = added;
    this.edits = 0;
    this.css = css;
    this.wrapper = wrapper;
    this.key = key;
    this.body = body;
    this.position = position ?? (offset => {
      const before = css.slice(0, offset).split('\n');
      return { line: before.length, column: before[before.length - 1].length + 1 };
    });
    this.warnings = [];
    // What switches: '.on' or ':disabled' -> Map(element key -> css variable)
    this.switches = new Map();
    const add = (atom, el, cssVar) => {
      if (!this.switches.has(atom)) this.switches.set(atom, new Map());
      this.switches.get(atom).set(el, cssVar.startsWith('--') ? cssVar : `--${cssVar}`);
    };
    for (const v of classVars) add(`.${v.name}`, v.el, v.cssVar);
    for (const v of stateVars) add(`:${v.prop}`, v.el, v.cssVar);
  }

  run() { return { css: this.rules(0, this.css.length, null), warnings: this.warnings }; }
  fail(offset, message, hint) { throw new CompileError(message, { ...this.position(offset), hint }); }
  warn(offset, message, hint) { this.warnings.push({ message, ...this.position(offset), hint }); }

  // ---------------------------------------------------------------- the structure of a stylesheet

  /** The end of a comment, string, escape or url(...) that starts at i, or i + 1. */
  skip(i, end = this.css.length) {
    const { css } = this, c = css[i];
    if (c === '\\') return Math.min(end, i + 2);
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); return e < 0 ? end : Math.min(end, e + 2); }
    if (c === '"' || c === "'") {
      for (i++; i < end && css[i] !== c && css[i] !== '\n'; i++) if (css[i] === '\\') i++;
      return Math.min(end, i + 1);
    }
    if ((c === 'u' || c === 'U') && /^url\(\s*[^\s"']/i.test(css.slice(i, i + 40)) && !/[-\w]/.test(css[i - 1] ?? ' ')) {
      for (; i < end && css[i] !== ')'; i++) if (css[i] === '\\') i++;
      return Math.min(end, i + 1);
    }
    return i + 1;
  }
  /** Goes to the first of the given characters that is not inside brackets, a string or a comment. */
  find(characters, i, end) {
    let depth = 0;
    while (i < end) {
      const c = this.css[i];
      if (depth === 0 && characters.includes(c)) return i;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
      i = this.skip(i, end);
    }
    return end;
  }

  /** Rewrites a list of rules. `parent` is the selector list around it when the rules are nested in a style rule. */
  rules(i, end, parent) {
    const { css } = this;
    let out = '';
    while (i < end) {
      if (/[\s;}]/.test(css[i]) || css.startsWith('/*', i) || css.startsWith('<!--', i) || css.startsWith('-->', i)) {
        const next = css.startsWith('<!--', i) ? i + 4 : css.startsWith('-->', i) ? i + 3 : this.skip(i, end);
        out += css.slice(i, next); i = next;
        continue;
      }
      if (css[i] === '@') {
        const stop = this.find('{;', i, end);
        const name = /^@([-\w]+)/.exec(css.slice(i, stop))?.[1].toLowerCase() ?? '';
        if (name === 'import') this.warn(i, '@import loads other CSS, which is not checked.', 'Copy the CSS into the page if it uses classes that change.');
        if (css[stop] !== '{' || stop >= end) { out += css.slice(i, Math.min(end, stop + 1)); i = stop + 1; continue; }
        const close = this.find('}', stop + 1, end);
        if (HAS_RULES.has(name)) {
          if (name === 'scope') this.rejectSwitches(css.slice(i + 6, stop), i, '@scope');
          out += css.slice(i, stop + 1) + this.rules(stop + 1, close, parent) + css.slice(close, close + 1);
        } else out += css.slice(i, close + 1);
        i = close + 1;
        continue;
      }
      // A declaration ends with ; and a rule has a { first. A custom property may contain braces.
      const isCustomProperty = parent && /^--[-\w]+\s*:/.test(css.slice(i, i + 200));
      const stop = isCustomProperty ? this.find(';', i, end) : this.find('{;', i, end);
      if (css[stop] !== '{' || stop >= end) { out += css.slice(i, Math.min(end, stop + 1)); i = stop + 1; continue; }
      const close = this.find('}', stop + 1, end);
      out += this.styleRule(i, stop, close, parent);
      i = close + 1;
    }
    return out;
  }

  styleRule(start, open, close, parent) {
    const edits = this.edits, list = this.selectors(start, open), edited = this.edits > edits;
    const block = this.rules(open + 1, close, list ?? []);
    const original = this.css.slice(start, open);
    if (!list) {
      this.rejectSwitches(original, start, 'this selector');
      return `${original}{${block}}`;
    }
    const moved = list.flatMap(s => this.moveOutOfBody(s, parent));
    const base = [], copies = [];
    for (const selector of moved) {
      const versions = this.versions(selector, start);
      if (!versions) { base.push(selector); continue; }
      for (const v of versions) (v.conditions.length ? copies : base).push(v.conditions.length ? v : v.selector);
    }
    if (copies.length && parent?.length > 1) this.fail(start, 'A nested rule with a changing class needs one outer selector, not a list.', 'Write the rule without nesting.');
    if (copies.length > MAX_COPIES) this.fail(start, 'This rule would need too many copies.', 'Use one changing class per selector.');
    const changed = edited || copies.length || moved.some((s, i) => write(s) !== write(list[i] ?? [])) || base.some(s => s.edited);
    let out = `${changed ? base.map(write).join(',') : original}{${block}}`;
    for (const { selector, conditions } of copies) out += `@container ${conditions.length > 1 ? conditions.map(c => (c.startsWith('not') ? `(${c})` : c)).join(' and ') : conditions[0]}{${write(selector)}{${block}}}`;
    return out;
  }

  /** For text we do not take apart: fine unless a switched class is in it. */
  rejectSwitches(source, offset, where) {
    for (const name of this.added.keys()) if (new RegExp(`\\[\\s*${name}\\s*[\\]~|^$*=]`, 'i').test(source)) {
      this.warn(offset, `The compiled page adds the attribute \`${name}\` to elements, and ${where} looks at it.`, 'Use a class instead of the attribute.');
    }
    for (const atom of this.switches.keys()) {
      if (atom[0] === '.' && new RegExp(`\\.${atom.slice(1).replace(/[^\w-]/g, '\\$&')}(?![-\\w])`).test(source)) {
        this.fail(offset, `The class \`${atom.slice(1)}\` changes while the page runs, and it cannot be used in ${where}.`, 'Use a simple selector such as .card.on.');
      }
    }
  }

  // ---------------------------------------------------------------- selectors
  // A selector is a list of steps { combinator, parts, offset }. A part is { type, text, name, list }.

  /** Parses a selector list, or returns null when it contains something unknown. */
  selectors(start, end) {
    const list = [];
    for (let i = start; i <= end;) {
      const stop = this.find(',', i, end);
      const s = this.selector(i, stop);
      if (!s) return null;
      list.push(s);
      i = stop + 1;
    }
    return list;
  }

  selector(i, end) {
    const { css } = this, steps = [];
    let combinator = '', gap = false;
    const step = () => { const s = { combinator: combinator || (steps.length ? ' ' : ''), parts: [], offset: i }; combinator = ''; gap = false; steps.push(s); return s; };
    let current = null;
    while (i < end) {
      const c = css[i];
      if (/\s/.test(c)) { gap = true; i++; continue; }
      if (css.startsWith('/*', i)) { i = this.skip(i, end); continue; }
      if ('>+~'.includes(c)) { if (combinator) return null; combinator = c; current = null; i++; continue; }
      if (gap && !combinator) current = null;
      current ??= step();
      gap = false;
      const part = this.part(i, end);
      if (!part) return null;
      current.parts.push(part);
      i = part.end;
    }
    if (combinator || !steps.length) return null;
    if (this.cover) steps.forEach((step, k) => this.besideCovers(step, steps[k + 1]?.combinator ?? ''));
    return steps;
  }

  /** `* + p` must not start at one of our labels. And nothing hovers over what lies under them. */
  besideCovers(step, next) {
    if ('+~'.includes(next || ' ') && !step.parts.some(p => ['class', 'id', 'nest'].includes(p.type) || (p.type === 'tag' && p.name !== 'label'))) {
      this.edits++;
      const at = step.parts.findIndex(p => p.type === 'element');
      step.parts.splice(at < 0 ? step.parts.length : at, 0, raw(`:not(:where(${this.cover}))`));
    }
    if (!step.parts.some(p => p.name === 'hover' || p.name === 'active')) return;
    const fits = e => step.parts.every(p => (p.type === 'tag' ? p.name === e.tag : p.type === 'class' ? e.classes.includes(p.name) : p.type === 'id' ? p.name === e.id : true));
    if (step.parts.some(p => ['tag', 'class', 'id'].includes(p.type)) && this.covered.some(fits)) {
      this.warn(step.offset, 'This :hover or :active is inside something that can be clicked, and will not be seen there.', 'Put :hover on the element with the click listener, for example li:hover b { ... }.');
    }
  }

  part(i, end) {
    const { css } = this, c = css[i], at = i;
    const make = (type, stop, extra) => ({ type, text: css.slice(at, stop), end: stop, offset: at, ...extra });
    if (c === '*') return make('any', i + 1);
    if (c === '&') return make('nest', i + 1);
    if (c === '[') {
      const stop = this.find(']', i + 1, end) + 1;
      const name = /^\[\s*([-\w]+)/.exec(css.slice(i, stop))?.[1].toLowerCase();
      if (name === 'class' && [...this.switches.keys()].some(a => a[0] === '.')) this.fail(i, 'Selectors on the class attribute do not work when classes change.', 'Use .name instead.');
      const plain = /^\[\s*(disabled|hidden)\s*\]$/i.exec(css.slice(i, stop))?.[1].toLowerCase();
      const attribute = make('attribute', stop, plain && { atom: `:${plain}` });
      // Our own attributes must stay unseen. :where() counts for nothing, so the same rule wins as before.
      if (this.added.has(name)) { this.edits++; attribute.text += `:not(:where(${this.added.get(name)}))`; }
      return attribute;
    }
    if (c === '.' || c === '#') {
      const name = this.name(i + 1, end);
      return name && make(c === '.' ? 'class' : 'id', name.end, { name: name.value, ...(c === '.' && { atom: `.${name.value}` }) });
    }
    if (c === ':') {
      const double = css[i + 1] === ':', name = this.name(i + (double ? 2 : 1), end);
      if (!name) return null;
      const lower = name.value.toLowerCase();
      if (css[name.end] !== '(') {
        if (this.cover && !double && COUNTS[lower]) return this.countWithoutCovers(i, name.end, COUNTS[lower]);
        if (lower === 'empty') this.warn(i, '`:empty` does not see text that the compiled page adds.', 'Use a class instead: classList.toggle(\'empty\', condition).');
        return make(double ? 'element' : 'pseudo', name.end, { name: lower, ...(lower === 'disabled' && { atom: ':disabled' }), ...(lower === 'enabled' && { not: ':disabled' }) });
      }
      const stop = this.find(')', name.end + 1, end);
      if (!double && TAKES_SELECTORS.has(lower)) {
        const list = this.argument(name.end + 1, stop);
        return list && make('function', stop + 1, { name: lower, list });
      }
      const inside = css.slice(name.end + 1, stop);
      if (this.cover && (lower === 'nth-child' || lower === 'nth-last-child') && !/\bof\b/.test(inside)) return { ...this.countWithoutCovers(i, stop + 1, [[lower, inside.trim()]]), end: stop + 1 };
      if (/^nth-/.test(lower) && /\bof\b/.test(inside)) this.rejectSwitches(inside, i, `:${lower}()`);
      return make(double ? 'element' : 'pseudo', stop + 1, { name: lower });
    }
    const name = this.name(i, end);
    if (!name) return null;
    if (css[name.end] === '|') return null;
    return make('tag', name.end, { name: name.value.toLowerCase() });
  }
  /** `:first-child` counts our labels too. `:nth-child(1 of ...)` skips them, and :where() keeps the same weight. */
  countWithoutCovers(i, end, [first, second]) {
    this.edits++;
    const one = ([name, n]) => `:${name}(${n} of :not(:where(${this.cover})))`;
    return { type: 'pseudo', name: first[0], text: one(first) + (second ? `:where(${one(second)})` : ''), end, offset: i };
  }
  /** The selector list inside :is() and friends. In :has() each may start with a combinator. */
  argument(start, end) { return this.selectors(start, end); }

  /** A CSS name, with escapes such as `\:` undone. */
  name(i, end) {
    const m = /^(?:[-\w\u0080-\uffff]|\\[\da-fA-F]{1,6}\s?|\\[^\n])+/.exec(this.css.slice(i, end))?.[0];
    if (!m || /^-?\d/.test(m)) return null;
    const value = m.replace(/\\(?:([\da-fA-F]{1,6})\s?|(.))/gs, (_, hex, c) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : c));
    return { value, end: i + m.length };
  }

  // ---------------------------------------------------------------- body > x

  /** 'yes', 'no' or 'maybe': can this step be <body>? */
  isBody(step, parent) {
    const tag = step.parts.find(p => p.type === 'tag');
    if (tag) return tag.name === 'body' ? 'yes' : 'no';
    if (step.parts.some(p => p.type === 'nest')) return parent?.every(s => this.isBody(s[s.length - 1]) === 'yes') ? 'yes' : 'no';
    for (const p of step.parts) {
      if (p.type === 'class' && !this.body.classes?.includes(p.name)) return 'no';
      if (p.type === 'id' && this.body.id !== p.name) return 'no';
      if (p.type === 'pseudo' && p.name === 'root') return 'no';
    }
    return 'maybe';
  }

  /** Returns the selector, or two when it is not clear whether `x >` means <body>. */
  moveOutOfBody(steps, parent) {
    const inside = steps.map(step => {
      if (!step.parts.some(p => p.list)) return step;
      const body = this.isBody(step, parent) === 'yes';
      return { ...step, parts: step.parts.map(p => (!p.list ? p : { ...p, list: p.list.flatMap(s => {
        const moved = this.moveOutOfBody(s, parent);
        return p.name === 'has' && body && s[0].combinator === '>' ? moved.map(m => [this.wrapperStep(''), ...m]) : moved;
      }) })) };
    });
    const out = [[]];
    inside.forEach((step, i) => {
      const before = i ? inside[i - 1] : null;
      let kind = step.combinator !== '>' ? 'no' : before ? this.isBody(before, parent) : 'no';
      // Nested in `body { > main { ... } }`, the first step hangs directly under the outer selector.
      if (i === 0 && step.combinator === '>' && parent?.length && parent.every(s => this.isBody(s[s.length - 1]) === 'yes')) kind = 'yes';
      if (kind === 'maybe') {
        for (const s of out.map(x => [...x])) {
          const last = s[s.length - 1];
          out.push([...s.slice(0, -1), { ...last, parts: [...last.parts, raw(':where(body)')] }, this.wrapperStep(' '), step]);
        }
        const originals = out.length / 2;
        for (let k = 0; k < originals; k++) out[k].push(step);
      } else for (const s of out) { if (kind === 'yes') s.push(this.wrapperStep(s.length ? ' ' : '')); s.push(step); }
    });
    return out;
  }
  wrapperStep(combinator) { return { combinator, parts: [raw(`:where(${this.wrapper})`)] }; }

  // ---------------------------------------------------------------- one copy per element

  /**
   * All versions of a selector: the original for elements that never change, and one for each element that can,
   * with the conditions under which it counts. Null when nothing in it changes.
   */
  versions(steps, offset) {
    const sites = [];                   // the steps, at any depth, that mention something that changes
    const visit = list => {
      for (const step of list) {
        const atoms = [];
        for (const p of step.parts) {
          if (this.switches.has(p.atom)) atoms.push({ part: p, atom: p.atom, wanted: true });
          else if (this.switches.has(p.not)) atoms.push({ part: p, atom: p.not, wanted: false });
          else if (p.type === 'function' && p.name === 'not') {
            for (const s of p.list) {
              if (!this.mentions(s)) continue;
              if (s.length !== 1 || s[0].parts.length !== 1 || !s[0].parts[0].atom) {
                this.fail(p.offset, `\`${p.text}\` is too complex for a class that changes.`, 'Use :not(.name) with just the class.');
              }
              atoms.push({ part: p, atom: s[0].parts[0].atom, wanted: false });
            }
          } else if (p.list) for (const s of p.list) visit(s);
        }
        if (atoms.length) sites.push({ step, atoms, elements: [...new Set(atoms.flatMap(a => [...this.switches.get(a.atom).keys()]))] });
      }
    };
    visit(steps);
    if (!sites.length) return null;
    // The variables live inside <body>, so a rule for <body> or <html> itself cannot see them.
    const subject = steps[steps.length - 1];
    const looksInside = subject.parts.some(p => p.name === 'has');
    if (this.isBody(subject) === 'yes' || (looksInside && this.isBody(subject) === 'maybe') || subject.parts.some(p => (p.type === 'tag' && p.name === 'html') || p.name === 'root')) {
      this.fail(offset, 'The style of <body> or <html> cannot depend on something that changes.', 'Put a <div> around everything inside <body>, and style that.');
    }
    let count = 1;
    for (const s of sites) count *= s.elements.length + 1;
    if (count > MAX_COPIES) this.fail(offset, 'This selector would need too many copies.', 'Use one changing class per selector.');

    let versions = [{ choice: new Map(), conditions: [] }];
    for (const site of sites) {
      versions = versions.flatMap(v => [null, ...site.elements].flatMap(el => {
        const conditions = [...v.conditions];
        for (const { atom, wanted } of el ? site.atoms : []) {
          const variable = this.switches.get(atom).get(el);
          if (variable) conditions.push(`${wanted ? '' : 'not '}style(${variable}:1)`);
        }
        const unique = [...new Set(conditions)];
        // "on and not on" never happens.
        if (unique.some(c => unique.includes(`not ${c}`))) return [];
        return [{ choice: new Map(v.choice).set(site.step, { site, el }), conditions: unique }];
      }));
    }
    return versions.map(v => ({ conditions: v.conditions, selector: this.apply(steps, v.choice) }));
  }
  mentions(steps) {
    return steps.some(step => step.parts.some(p => this.switches.has(p.atom) || this.switches.has(p.not) || p.list?.some(s => this.mentions(s))));
  }

  apply(steps, choice) {
    let edited = false;
    const out = steps.map(step => {
      const chosen = choice.get(step);
      const parts = step.parts.map(p => {
        if (chosen?.el && p.atom && this.switches.get(p.atom)?.has(chosen.el)) return raw(`[${this.key}~=${chosen.el}]`);
        if (!p.list || p.name === 'not') return p;
        return { ...p, list: p.list.map(s => this.apply(s, choice)) };
      });
      const refused = chosen?.site.atoms.filter(a => !a.wanted) ?? [];
      const at = parts.findIndex(p => p.type === 'element');
      const add = part => { edited = true; parts.splice(at < 0 ? parts.length : at, 0, part); };
      // :where() counts for nothing, so these do not change which rule wins.
      if (refused.length && chosen.el) add(raw(`:where([${this.key}~=${chosen.el}])`));
      else if (refused.length) {
        const all = [...new Set(refused.flatMap(a => [...this.switches.get(a.atom).keys()]))];
        add(raw(`:not(:where(${all.map(el => `[${this.key}~=${el}]`)}))`));
      }
      return { ...step, parts };
    });
    out.edited = edited;
    return out;
  }
}

const raw = text => ({ type: 'raw', text });
const write = steps => steps.map((step, i) => {
  const parts = step.parts.map(p => (p.list ? `:${p.name}(${p.list.map(write).join(',')})` : p.text)).join('');
  const c = step.combinator;
  return (c === ' ' ? (i ? ' ' : '') : c ? `${i ? ' ' : ''}${c} ` : '') + parts;
}).join('');
