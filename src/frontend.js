// Reads the HTML file and finds everything the compiler needs: scripts, handler attributes, elements, styles.
// Every position is an offset in the original HTML file, so errors point at the line the user sees.
import { parse, parseFragment, serialize } from 'parse5';
import * as acorn from 'acorn';
import { CompileError } from './errors.js';

/**
 * @typedef {{ key:string, order:number, node:object, tag:string, id:string, classes:string[],
 *   attrs:Map<string,string>, parent:PageElement|null, offset:number, isHtml:boolean, hasChildElements:boolean }} PageElement
 */

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const JAVASCRIPT_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript', 'application/x-javascript', 'text/jscript', 'text/livescript', 'text/x-javascript', 'text/x-ecmascript']);

/** Turns file offsets into 1-based lines and columns. */
class LineTable {
  constructor(text) {
    this.starts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) this.starts.push(i + 1);
    }
  }
  at(offset) {
    let low = 0, high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle] <= offset) low = middle; else high = middle - 1;
    }
    return { line: low + 1, column: offset - this.starts[low] + 1 };
  }
}

export function parsePage(html, filename = 'app.html') {
  const lines = new LineTable(html);
  const fail = (offset, message, hint = '') => { throw new CompileError(message, { ...lines.at(offset), hint }); };
  const document = parse(html, { sourceCodeLocationInfo: true });
  const page = {
    html, filename, document, elements: [], byKey: new Map(), byNode: new Map(), nextKey: 0, scripts: [], styles: [], handlers: [], covered: new Set(),
    /** Line and column (both from 1) of an offset in the file. */
    position: offset => lines.at(offset),
    fail,
  };
  visit(document, null, page);
  return page;
}

function visit(node, parent, page) {
  let element = parent;
  if (node.tagName) {
    element = describe(node, parent, page);
    page.elements.push(element);
    if (parent) parent.hasChildElements = true;
    if (node.tagName === 'script') readScript(element, page);
    if (node.tagName === 'style') readStyle(element, page);
    readAttributes(element, page);
  }
  // A <template>'s content lives in node.content, not in childNodes, so it is skipped: it is never shown.
  for (const child of node.childNodes ?? []) visit(child, element, page);
}

function describe(node, parent, page) {
  const attrs = new Map(node.attrs.map(a => [a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value]));
  const element = {
    key: `e${page.nextKey++}`, order: page.elements.length, node, tag: node.tagName, attrs, parent,
    id: attrs.get('id') ?? '',
    classes: (attrs.get('class') ?? '').split(/[ \t\n\f\r]+/).filter(Boolean),
    // <html>, <head> and <body> may be implied, and then have no place of their own.
    offset: node.sourceCodeLocation?.startOffset ?? 0,
    isHtml: node.namespaceURI === HTML_NAMESPACE,
    hasChildElements: false,
  };
  page.byKey.set(element.key, element);
  page.byNode.set(node, element);
  return element;
}

const rawContent = (node, html) => {
  const at = node.sourceCodeLocation;
  const start = at.startTag.endOffset;
  return { start, code: html.slice(start, at.endTag ? at.endTag.startOffset : at.endOffset) };
};

function readScript(element, page) {
  const type = (element.attrs.get('type') ?? '').trim().toLowerCase();
  if (type === 'module') {
    page.fail(element.offset, 'Module scripts are not supported.', 'Remove type="module" and put all the code in one ordinary <script>.');
  }
  if (type === 'importmap') page.fail(element.offset, 'Import maps are not supported.', 'Put all the code in one ordinary <script>.');
  if (!JAVASCRIPT_TYPES.has(type)) return;                 // data blocks never run
  if (element.attrs.has('src')) {
    page.fail(element.offset, 'External scripts are not supported.', 'Copy the code into a <script> in the page.');
  }
  const { start, code } = rawContent(element.node, page.html);
  page.scripts.push({ code, start, ...page.position(start), element, ast: parseJavaScript(code, i => start + i, page, false) });
}

function readStyle(element, page) {
  const { start, code } = rawContent(element.node, page.html);
  page.styles.push({ css: code, start, ...page.position(start), element, media: element.attrs.get('media') ?? '' });
}

function readAttributes(element, page) {
  for (const [name, value] of element.attrs) {
    if (/^\s*javascript:/i.test(value.replace(/[\t\n\r]/g, ''))) {
      page.fail(attributeOffset(element, name), 'javascript: links are not supported.', 'Use a <button onclick="..."> instead.');
    }
    if (!/^on[a-z]/.test(name)) continue;
    const { start, toFile } = attributeValue(element, name, value, page);
    page.handlers.push({ element, event: name.slice(2), at: attributeOffset(element, name), start, code: value, ast: parseJavaScript(value, toFile, page, true) });
  }
}

const attributeOffset = (element, name) => element.node.sourceCodeLocation?.attrs?.[name]?.startOffset ?? element.offset;

/** Finds an attribute's value in the file, and maps places in the decoded value back to it (`&quot;` is 6 characters). */
function attributeValue(element, name, value, page) {
  const at = element.node.sourceCodeLocation?.attrs?.[name];
  if (!at) return { start: element.offset, toFile: () => element.offset };
  const raw = page.html.slice(at.startOffset, at.endOffset);
  const head = raw.match(/^[^=]*=\s*["']?/)?.[0].length ?? 0;
  const start = at.startOffset + head;
  if (!raw.includes('&') && !raw.includes('\r')) return { start, toFile: i => start + i };
  const places = [];
  for (let i = head; i < raw.length && places.length <= value.length;) {
    const special = /^(?:&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);?|\r\n)/i.exec(raw.slice(i, i + 40))?.[0];
    const length = special === '\r\n' ? 1 : special ? decode(special).length : 1;
    for (let k = 0; k < length; k++) places.push(start - head + i);
    i += special && length < special.length ? special.length : 1;
  }
  return { start, toFile: i => places[i] ?? at.endOffset - 1 };
}
const decode = entity => parseFragment(entity).childNodes[0]?.value ?? entity;

/** Parses code and gives every syntax node `at`: its offset in the HTML file. */
function parseJavaScript(code, toFile, page, isHandler) {
  let ast;
  try {
    ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: isHandler });
  } catch (error) {
    if (typeof error.pos !== 'number') throw error;
    page.fail(toFile(error.pos), `This is not valid JavaScript: ${error.message.replace(/ \(\d+:\d+\)$/, '')}.`, 'Fix the syntax error first; the browser would reject this code too.');
  }
  walk(ast, node => { node.at = toFile(node.start); node.source = code; });
  return ast;
}

export function walk(node, enter) {
  enter(node);
  for (const name in node) {
    const value = node[name];
    if (Array.isArray(value)) { for (const item of value) if (item?.type) walk(item, enter); }
    else if (value?.type) walk(value, enter);
  }
}

/** All text inside an element, the way `textContent` reads it. */
export function textOf(node) {
  if (node.nodeName === '#text') return node.value;
  return (node.childNodes ?? []).map(textOf).join('');
}

// ---------------------------------------------------------------- elements that a script makes while the page loads
// These change the page itself, so for the rest of the compiler they were in the HTML from the start. `madeAt` is the
// place in the file where the script made them.

const detachedNode = tag => ({ nodeName: tag, tagName: tag, attrs: [], namespaceURI: HTML_NAMESPACE, childNodes: [], parentNode: null });

/** document.createElement(tag). A fragment is an element without a place, whose children move out when it is added. */
export function makeElement(page, tag, at) {
  return Object.assign(describe(detachedNode(tag), null, page), { madeAt: at, offset: at });
}

/** Puts nodes into an element, in front of `before` or at the end. While a script runs, the end is where the script is. */
export function insertNodes(page, parent, nodes, { first = false, loadedUpTo = Infinity } = {}) {
  const list = parent.node.childNodes;
  for (const node of nodes) {
    if (node.parentNode) node.parentNode.childNodes = node.parentNode.childNodes.filter(n => n !== node);
    node.parentNode = parent.node;
  }
  const kept = parent.node.childNodes === list ? list : parent.node.childNodes;
  const later = kept.findIndex(n => (n.sourceCodeLocation?.startOffset ?? -1) > loadedUpTo && !page.byNode.get(n)?.madeAt);
  kept.splice(first ? 0 : later < 0 ? kept.length : later, 0, ...nodes);
  renumber(page);
}
export const textNodeOf = value => ({ nodeName: '#text', value, parentNode: null });

export function removeChildren(page, element) {
  for (const n of element.node.childNodes) n.parentNode = null;
  element.node.childNodes = [];
  renumber(page);
}

/** The nodes that this HTML gives inside `element`, and the handlers in it. */
export function parseHtml(page, element, html, at) {
  const nodes = parseFragment(element.node, html).childNodes, handlers = [];
  const visitNew = (node, parent) => {
    let e = parent;
    if (node.tagName) {
      e = Object.assign(describe(node, parent, page), { madeAt: at, offset: at });
      if (['script', 'style', 'template', 'iframe'].includes(e.tag)) page.fail(at, `<${e.tag}> cannot be made by the program.`, 'Put it in the HTML.');
      for (const [name, value] of e.attrs) {
        if (/^\s*javascript:/i.test(value.replace(/[\t\n\r]/g, ''))) page.fail(at, 'javascript: links are not supported.', 'Use a <button onclick="..."> instead.');
        if (/^on[a-z]/.test(name)) handlers.push({ element: e, event: name.slice(2), at, code: value, ast: parseJavaScript(value, () => at, page, true) });
      }
    }
    for (const child of node.childNodes ?? []) visitNew(child, e);
  };
  for (const n of nodes) { visitNew(n, element); n.parentNode = null; }
  return { nodes, handlers };
}
export const innerHtmlOf = element => serialize(element.node);

/** element.id = 'x' and the like, kept in the same three places. A value of null removes it. */
export function setAttributeOf(element, name, value) {
  const { node, attrs } = element;
  node.attrs = node.attrs.filter(a => a.name !== name);
  attrs.delete(name);
  if (value !== null) { node.attrs.push({ name, value }); attrs.set(name, value); }
  if (name === 'id') element.id = value ?? '';
  if (name === 'class') element.classes = (value ?? '').split(/[ \t\n\f\r]+/).filter(Boolean);
}

/** Brings the list of elements, their order and their parents up to date with the tree. */
function renumber(page) {
  page.elements.length = 0;
  for (const e of page.byKey.values()) { e.hasChildElements = false; e.parent = e.node.parentNode && page.byNode.get(e.node.parentNode) || null; }
  for (const e of page.byKey.values()) if (e.parent) e.parent.hasChildElements = true;
  const visitAll = node => {
    const e = page.byNode.get(node);
    if (e) { e.order = page.elements.length; page.elements.push(e); }
    for (const child of node.childNodes ?? []) visitAll(child);
  };
  visitAll(page.document);
}
export const isInPage = (page, element) => page.elements[element.order] === element;
