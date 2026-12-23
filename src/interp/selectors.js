// Simple selectors for querySelector: tag, *, #id, .class, [attribute], [attribute=value], and ' ' or '>' and ',' between them.

const NAME = /^-?(?:[_a-zA-Z\u0080-\uffff]|--)[-\w\u0080-\uffff]*/;

/** Returns a list of alternatives; each is a list of { parts, combinator } from left to right. */
export function parseSelector(source, fail) {
  let i = 0;
  const rest = () => source.slice(i);
  const space = () => { const n = /^[ \t\n\r\f]*/.exec(rest())[0].length; i += n; return n > 0; };
  const bad = () => fail(`The selector "${source}" is not supported.`);
  const name = () => { const m = NAME.exec(rest()); if (!m) bad(); i += m[0].length; return m[0]; };
  const compound = () => {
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

export function matches(element, alternatives, hasClass) {
  const fits = (e, parts) => parts.every(p => {
    switch (p.type) {
      case 'any': return true;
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
