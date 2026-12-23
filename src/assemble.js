// Puts the generated CSS and the wrapper elements into the user's page, and takes everything out that is JavaScript.
import { parse, serialize, html as spec } from 'parse5';
import { emit } from './emit.js';
import { rewriteCss } from './classes.js';
import { COVER, UNDER, optionMark } from './runtime.js';

const HTML = spec.NS.HTML;
const INTRO = 'This page contains no JavaScript. Offscript compiled it to HTML and CSS from the ordinary page below.\n' +
  'To get that page back, replace &#45; by a hyphen, &lt; by a less-than sign and then &amp; by an ampersand.';
const START = '===== original =====\n', END = '\n===== end =====';

/**
 * @param page   from parsePage(). Its tree is changed.
 * @param model  AppModel
 */
export function assemble(page, model, { fallback, embedSource }) {
  checkPage(page);
  const cssText = page.styles.map(s => s.css).join('\n');
  const inline = page.elements.map(e => e.attrs.get('style') ?? '').join(';');
  const slots = model.slots, elements = page.elements;

  // ---- our CSS, then the page's own
  const key = freeKey(elements, cssText);
  const out = emit(model, {
    fallback, key, prefix: freePrefix(`${cssText};${inline}`),
    track: ['disabled', 'hidden'].filter(prop => new RegExp(prop === 'disabled' ? ':disabled|:enabled|\\[\\s*disabled' : '\\[\\s*hidden', 'i').test(cssText)),
  });
  const added = addedAttributes(out.buttonAttrs, page, key);
  const direction = automaticDirection(page, slots.filter(s => s.prop === 'text'), key);
  const warnings = [...model.warnings, ...direction.warnings], body = elements.find(e => e.tag === 'body');
  for (const style of page.styles) {
    if (!isCss(style.element)) continue;
    const r = rewriteCss(style.css, {
      classVars: out.classVars, stateVars: out.stateVars, wrapper: out.wrapper, key, added,
      cover: out.covers.size ? `[${key}~=${COVER}]` : null, covered: elements.filter(e => [...out.covers.keys()].some(el => inside(e, page.byKey.get(el)))),
      body: { id: body.id, classes: body.classes }, position: offset => page.position(style.start + offset),
    });
    warnings.push(...r.warnings);
    style.element.node.childNodes = [textNode(r.css, style.element.node)];
  }

  // ---- elements
  const used = new Set([...slots.map(s => s.el), ...model.controls.map(c => c.el), ...out.buttonAttrs.keys(), ...out.covers.keys()]);
  for (const el of direction.elements) used.add(el);
  for (const el of used) mark(page.byKey.get(el).node, key, el);
  for (const c of model.controls) if (c.kind === 'select') {
    const own = elements.filter(e => e.tag === 'option' && inside(e, page.byKey.get(c.el)));
    if (own.length !== c.optionCount) throw new Error(`Internal error: ${own.length} options, expected ${c.optionCount}`);
    own.forEach((e, i) => mark(e.node, key, optionMark(c.el, i)));
  }
  for (const slot of slots) {
    const { node } = page.byKey.get(slot.el);
    if (slot.prop === 'text') {
      const holder = elementNode('o-t', { 'data-t': slot.el }, node);
      node.childNodes = [holder];
    } else if (slot.prop === 'class') removeClass(node, slot.name);
    else removeAttribute(node, slot.prop);
  }
  for (const [el, text] of out.buttonAttrs) {
    for (const [, name, value] of text.matchAll(/([-\w]+)="([^"]*)"/g)) setAttribute(page.byKey.get(el).node, name, value);
  }
  // First, so that what lies over an inner element is above it.
  for (const [el, { id }] of out.covers) {
    const { node } = page.byKey.get(el);
    node.childNodes.unshift(elementNode('label', { for: id, [key]: COVER }, node));
  }
  const laidOver = [...out.covers.keys()].map(el => page.byKey.get(el));
  for (const e of elements) if (!laidOver.includes(e) && laidOver.some(c => inside(e, c)) && !laidOver.some(c => inside(c, e))) {
    const own = e.node.attrs.find(a => a.name === key)?.value;
    mark(e.node, key, own ? `${own} ${UNDER}` : UNDER);
  }
  // :first-child, :nth-child() and + count scripts too, so where the page's CSS may count, something must stay.
  const counts = /:(?:first|last|only|nth|empty)|[+~]/i.test(cssText);
  strip(page.document, counts);

  // ---- wrappers around the content
  const open = parse(`<!DOCTYPE html><body>${out.open}${out.close}`).childNodes[1].childNodes[1];
  let inner = open.childNodes[0];
  while (inner.tagName !== out.wrapper) inner = inner.childNodes.at(-1);
  const content = body.node.childNodes;
  adopt(content, inner);
  adopt(open.childNodes, body.node);

  // ---- head
  const head = elements.find(e => e.tag === 'head').node;
  declareUtf8(head);
  const ours = elementNode('style', { [key]: 'offscript' }, head);
  ours.childNodes = [textNode(`\n${out.css}\n${direction.css}`, ours)];
  placeStyle(head, ours, elements);

  warnUnread(page, warnings, out);
  warnings.sort((a, b) => a.line - b.line || a.column - b.column);
  let html = write(page.document);
  checkOutput(html);
  if (embedSource) html = `${html.trimEnd()}\n<!--\n${INTRO}\n${START}${hide(page.html)}${END}\n-->\n`;
  return { html, stats: out.stats, warnings };
}

/**
 * dir="auto" looks at the text in an element, and does not see text that comes from CSS. For an element with only such
 * text, `unicode-bidi: plaintext` does the same. If the text is deeper inside, the direction of the box matters too.
 */
function automaticDirection(page, slots, key) {
  const elements = new Set(), warnings = [];
  const isAuto = e => (e.attrs.has('dir') ? e.attrs.get('dir').trim().toLowerCase() === 'auto' : e.tag === 'bdi');
  for (const { el } of slots) for (let e = page.byKey.get(el), own = e; e; e = e.parent) {
    if (isAuto(e)) {
      if (e === own) elements.add(el);
      else if (!warnings.some(w => w.element === e)) warnings.push({ element: e, message: 'dir="auto" does not see text that the app sets in an element inside it.', ...page.position(e.offset),
        hint: 'Put dir="auto" on the element whose text changes, or write dir="rtl" or dir="ltr".' });
    }
    if (e.attrs.has('dir')) break;
  }
  const css = [...elements].map(el => `[${key}~=${el}]{unicode-bidi:plaintext}`).join('\n');
  return { elements, warnings: warnings.map(({ element: _, ...w }) => w), css: css && `@layer offscript{\n${css}\n}\n` };
}

/** Attributes that the original does not have, each with a selector for the elements that got one. */
function addedAttributes(buttonAttrs, page, key) {
  const added = new Map();
  for (const [el, text] of buttonAttrs) for (const [, name] of text.matchAll(/([-\w]+)=/g)) {
    if (page.byKey.get(el).attrs.has(name)) continue;
    if (name === 'popovertarget') added.set(name, ['[popovertarget^=offscript-p]']);
    else added.set(name, [...(added.get(name) ?? []), `[${key}~=${el}]`]);
  }
  return new Map([...added].map(([name, list]) => [name, list.join()]));
}

// ---------------------------------------------------------------- the source in the comment

/**
 * A comment ends at the first `-->` or `--!>`, so no two hyphens may stand together. `<script` is written differently
 * as well, so that a search for it in the finished page finds what is true: nothing.
 */
const hide = s => s.replace(/&(?=(?:amp|lt|#45);)/g, '&amp;').replace(/<(?=\/?script)/gi, '&lt;').replace(/-(?=-)/g, '&#45;');

/** The original page out of a compiled one, or null. */
export function originalSource(compiled) {
  const from = compiled.lastIndexOf(START), to = compiled.lastIndexOf(END);
  if (from < 0 || to < from) return null;
  return compiled.slice(from + START.length, to).replace(/&(amp|lt|#45);/g, (_, x) => ({ amp: '&', lt: '<', '#45': '-' })[x]);
}

// ---------------------------------------------------------------- checks

/** Things that would run JavaScript, or fall out of sight, in ways the rest of the compiler does not look at. */
function checkPage(page) {
  const fail = (e, message, hint) => page.fail(e.offset, message, hint);
  for (const e of page.elements) {
    if (e.tag === 'frameset') fail(e, '<frameset> is not supported.', 'Use an ordinary page with a <body>.');
    if (e.attrs.has('srcdoc')) fail(e, 'An <iframe> with srcdoc is not supported.', 'Put its content in the page itself.');
    if (e.tag === 'meta' && /^\s*refresh\s*$/i.test(e.attrs.get('http-equiv') ?? '') && /(?:javascript|data)\s*:/i.test(e.attrs.get('content') ?? '')) {
      fail(e, 'This page loads JavaScript through <meta http-equiv="refresh">.', 'Remove it, or use the address of an ordinary page.');
    }
    for (const name of ['src', 'data', 'href', 'xlink:href']) {
      if (!/^(iframe|object|embed|frame|portal)$/.test(e.tag) || !/^\s*(?:data|blob|filesystem):(?!image\/(?:png|jpeg|gif|webp|avif)[;,])/i.test((e.attrs.get(name) ?? '').replace(/[\t\n\r]/g, ''))) continue;
      fail(e, `A whole page inside a data: address is not supported in <${e.tag}>, because it can contain JavaScript.`, 'Put its content in the page itself.');
    }
    if (/^(animate|set|animatetransform|animatemotion)$/i.test(e.tag)) for (const value of e.attrs.values()) {
      if (/javascript:/i.test(value.replace(/[\s\0-\x1f]/g, ''))) fail(e, 'javascript: links are not supported.', 'Use a <button onclick="..."> instead.');
    }
    if (e.tag === 'template' && e.attrs.has('shadowrootmode')) fail(e, 'Shadow DOM is not supported.', 'Put the content in the page itself.');
  }
}

function warnUnread(page, warnings, out) {
  if (!out.classVars.length && !out.stateVars.length) return;
  for (const e of page.elements) {
    if (e.tag !== 'link' || !/(^|\s)stylesheet(\s|$)/i.test(e.attrs.get('rel') ?? '')) continue;
    warnings.push({ message: 'This stylesheet is in another file, which is not checked.', ...page.position(e.offset),
      hint: 'Copy the CSS into a <style> in the page if it uses classes that change.' });
  }
}

/** Reads the finished page like a browser would, and refuses to deliver any JavaScript. */
export function checkOutput(html) {
  const visit = node => {
    if (node.tagName?.toLowerCase() === 'script') throw new Error('Internal error: the compiled page still contains a script');
    for (const { name, value } of node.attrs ?? []) {
      if (/^on/i.test(name)) throw new Error(`Internal error: the compiled page still contains ${name}=""`);
      const isRefresh = node.tagName === 'meta' && name === 'content' && node.attrs.some(a => a.name === 'http-equiv' && /refresh/i.test(a.value));
      if (/^[\0-\x20]*javascript:/i.test(value.replace(/[\t\n\r]/g, '')) || (isRefresh && /javascript:/i.test(value)) || (node.tagName === 'iframe' && name === 'src' && /^\s*data:/i.test(value))) throw new Error('Internal error: the compiled page still contains a javascript: link');
    }
    for (const child of [...(node.childNodes ?? []), ...(node.content ? [node.content] : [])]) visit(child);
  };
  visit(parse(html));
  visit(parse(html, { scriptingEnabled: false }));    // how a browser with JavaScript off reads it
}

// ---------------------------------------------------------------- names that are free

/** Our variables are short (--s1). If the page has any that look like ours, all of ours get longer names. */
function freePrefix(css) {
  if (!/--(?:o-|[a-z]{1,2}\d|pk\b|ev\b)/.test(css)) return '';
  let prefix = 'offscript-';
  while (css.includes(`--${prefix}`)) prefix += 'x-';
  return prefix;
}
function freeKey(elements, css) {
  let key = 'data-k';
  const taken = k => css.toLowerCase().includes(k) || elements.some(e => e.attrs.has(k));
  if (taken(key)) for (key = 'data-offscript'; taken(key);) key += '-x';
  return key;
}

// ---------------------------------------------------------------- the tree

const textNode = (value, parentNode) => ({ nodeName: '#text', value, parentNode });
const elementNode = (tag, attrs, parentNode) => ({ nodeName: tag, tagName: tag, namespaceURI: HTML, childNodes: [], parentNode,
  attrs: Object.entries(attrs).map(([name, value]) => ({ name, value })) });
const adopt = (nodes, parent) => { parent.childNodes = nodes; for (const n of nodes) n.parentNode = parent; };

const removeAttribute = (node, name) => { node.attrs = node.attrs.filter(a => a.name !== name); };
function setAttribute(node, name, value) {
  const old = node.attrs.find(a => a.name === name);
  if (old) old.value = value; else node.attrs.push({ name, value });
}
const inside = (e, outer) => { for (let p = e.parent; p; p = p.parent) if (p === outer) return true; return false; };
const mark = (node, key, el) => setAttribute(node, key, el);
function removeClass(node, name) {
  const attr = node.attrs.find(a => a.name === 'class');
  if (!attr) return;
  const rest = attr.value.split(/[ \t\n\f\r]+/).filter(c => c && c !== name);
  if (rest.length) attr.value = rest.join(' '); else removeAttribute(node, 'class');
}

function strip(node, counts) {
  if (node.attrs) node.attrs = node.attrs.filter(a => !/^on/i.test(a.name));
  if (node.content) node.content.childNodes = [];      // nothing can take a <template>'s content out any more
  const kept = [];
  for (const child of node.childNodes ?? []) {
    if (child.tagName === 'script' || child.tagName === 'noscript') {
      // A <template> is allowed everywhere a <script> is, and shows just as little.
      if (counts && node.tagName !== 'head') { const t = elementNode('template', {}, node); t.content = { nodeName: '#document-fragment', childNodes: [] }; kept.push(t); }
      continue;
    }
    strip(child, counts);
    kept.push(child);
  }
  if (node.childNodes) node.childNodes = kept;
}

const isCss = e => ['', 'text/css'].includes((e.attrs.get('type') ?? '').trim().toLowerCase());

/** The output is always UTF-8, and the browser looks for that near the start of the file. */
function declareUtf8(head) {
  const isCharset = n => n.tagName === 'meta' && n.attrs.some(a => a.name === 'charset' || (a.name === 'http-equiv' && /^content-type$/i.test(a.value.trim())));
  const at = head.childNodes.findIndex(isCharset);
  const meta = elementNode('meta', { charset: 'utf-8' }, head);
  if (at < 0) head.childNodes.unshift(meta);
  else {
    const before = head.childNodes.slice(0, at).filter(n => n.nodeName !== '#text');
    head.childNodes.splice(at, 1, ...(before.length ? [] : [meta]));
    if (before.length) head.childNodes.unshift(meta);
    head.childNodes = head.childNodes.filter(n => n === meta || !isCharset(n));
  }
}

/** In front of the first CSS of the page, so that the page's rules win from ours. */
function placeStyle(head, ours, elements) {
  const nodes = new Set(elements.filter(e => e.tag === 'style' || e.tag === 'link').map(e => e.node));
  const at = head.childNodes.findIndex(n => nodes.has(n));
  if (at >= 0) head.childNodes.splice(at, 0, ours);
  else head.childNodes.push(ours);
}

function write(document) {
  // A line break right after <pre> is dropped when a page is read, so one that is there must be written twice.
  const visit = node => {
    const first = node.childNodes?.[0];
    if (/^(pre|listing|textarea)$/.test(node.tagName ?? '') && first?.nodeName === '#text' && first.value[0] === '\n') first.value = `\n${first.value}`;
    node.childNodes?.forEach(visit);
  };
  visit(document);
  return serialize(document);
}
