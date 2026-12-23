// Simple selectors for querySelector: tag, *, #id, .class, [attribute], [attribute=value], :checked, :first-child,
// :nth-child(3), :not(...) around any of these, and ' ' or '>' and ',' between them.

const NAME = /^-?(?:[_a-zA-Z\u0080-\uffff]|--)[-\w\u0080-\uffff]*/;

/** Returns a list of alternatives; each is a list of { parts, combinator } from left to right. */
export function parseSelector(source, fail) {
  let i = 0;
  const rest = () => source.slice(i);
  const space = () => { const n = /^[ \t\n\r\f]*/.exec(rest())[0].length; i += n; return n > 0; };
  const bad = () => fail(`The selector "${source}" is not supported.`);
  const name = () => { const m = NAME.exec(rest()); if (!m) bad(); i += m[0].length; return m[0]; };
  const compound = inNot => {
    const parts = [];
    for (;;) {
      const c = source[i];
      if (c === '*') { i++; parts.push({ type: 'any' }); }
      else if (c === '#') { i++; parts.push({ type: 'id', name: name() }); }
      else if (c === '.') { i++; parts.push({ type: 'class', name: name() }); }
      else if (c === '[') {
        const m = /^\[\s*([-\w]+)\s*(?:=\s*(?:"([^"\\]*)"|'([^'\\]*)'|([-\w]+))\s*)?\]/.exec(rest());
        if (!m || ['class', 'hidden', 'disabled', 'checked', 'style'].includes(m[1].toLowerCase())) bad();
        i += m[0].length;
        parts.push({ type: 'attribute', name: m[1].toLowerCase(), value: m[2] ?? m[3] ?? m[4] });
      } else if (c === ':') {
        const m = /^:(checked|first-child|nth-child\(\s*([1-9]\d*)\s*\)|not\()/i.exec(rest());
        if (!m) bad();
        i += m[0].length;
        if (m[2] || /^first/i.test(m[1])) parts.push({ type: 'place', index: +(m[2] ?? 1) });
        else if (/^checked/i.test(m[1])) parts.push({ type: 'checked' });
        else {
          if (inNot) bad();
          space();
          parts.push({ type: 'not', parts: compound(true) });
          space();
          if (source[i++] !== ')') bad();
        }
      } else if (!parts.length && NAME.test(rest())) parts.push({ type: 'tag', name: name().toLowerCase() });
      else break;
    }
    if (!parts.length) bad();
    return parts;
  };
  const alternatives = [];
  for (;;) {
    space();
    const steps = [{ parts: compound(), combinator: null }];
    for (;;) {
      const spaced = space();
      if (i >= source.length || source[i] === ',') break;
      const child = source[i] === '>';
      if (child) { i++; space(); } else if (!spaced) bad();
      steps.push({ parts: compound(), combinator: child ? '>' : ' ' });
    }
    alternatives.push(steps);
    if (i >= source.length) return alternatives;
    i++;
  }
}

const isInput = e => e.tag === 'input' && /^(checkbox|radio)$/i.test(e.attrs.get('type') ?? '');

export function matches(element, alternatives, hasClass, isChecked = e => e.attrs.has('checked')) {
  const fits = (e, parts) => parts.every(p => {
    switch (p.type) {
      case 'any': return true;
      case 'checked': return isInput(e) && isChecked(e);
      case 'place': return placeOf(e) === p.index;
      case 'not': return !fits(e, p.parts);
      case 'id': return e.id === p.name;
      case 'class': return hasClass(e, p.name);
      case 'attribute': return e.attrs.has(p.name) && (p.value === undefined || e.attrs.get(p.name) === p.value);
      default: return e.tag === p.name;
    }
  });
  const chain = (e, steps, k) => {
    if (!fits(e, steps[k].parts)) return false;
    if (k === 0) return true;
    if (steps[k].combinator === '>') return Boolean(e.parent) && chain(e.parent, steps, k - 1);
    for (let p = e.parent; p; p = p.parent) if (chain(p, steps, k - 1)) return true;
    return false;
  };
  return alternatives.some(steps => chain(element, steps, steps.length - 1));
}

/** Which child of its parent is it? Counted from 1. */
function placeOf(e) { return e.parent ? e.parent.node.childNodes.filter(n => n.tagName).indexOf(e.node) + 1 : 1; }

/**
 * The same as matches(), as a condition: classes and checked boxes can change while the page runs.
 * `logic` has yes, no, and(a, b), or(a, b), not(a); hasClass and isChecked give such a condition.
 */
export function matchCondition(element, alternatives, logic, hasClass, isChecked) {
  const { yes, no, and, or, not } = logic, sure = b => (b ? yes : no);
  const fits = (e, parts) => {
    let all = yes;
    // What never changes comes first, so that nothing else is looked at when that already fails.
    const changes = p => p.type === 'class' || p.type === 'checked' || (p.type === 'not' && p.parts.some(changes));
    for (const p of [...parts.filter(x => !changes(x)), ...parts.filter(changes)]) {
      const one = p.type === 'class' ? hasClass(e, p.name) : p.type === 'checked' ? (isInput(e) ? isChecked(e) : no)
        : p.type === 'not' ? not(fits(e, p.parts)) : sure(matches(e, [[{ parts: [p], combinator: null }]], null));
      all = and(all, one);
      if (all === no) return no;
    }
    return all;
  };
  const chain = (e, steps, k) => {
    const here = fits(e, steps[k].parts);
    if (k === 0 || here === no) return here;
    if (steps[k].combinator === '>') return e.parent ? and(here, chain(e.parent, steps, k - 1)) : no;
    let above = no;
    for (let p = e.parent; p; p = p.parent) above = or(above, chain(p, steps, k - 1));
    return and(here, above);
  };
  return alternatives.map(steps => chain(element, steps, steps.length - 1)).reduce(or, no);
}
