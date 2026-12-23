// Building the page while it loads: createElement, append, innerHTML with tags. The results become part of the HTML.
import { innerHtmlOf, insertNodes, isInPage, makeElement, parseHtml, removeChildren, setAttributeOf, textNodeOf } from '../frontend.js';
import { cssName, declarations, styleProperty } from './styles.js';

/** Properties of an element that are written as an attribute: [attribute, kind]. */
export const REFLECTED = {
  id: ['id', 'text'], title: ['title', 'text'], type: ['type', 'text'], name: ['name', 'text'], value: ['value', 'text'], htmlFor: ['for', 'text'], href: ['href', 'text'],
  src: ['src', 'text'], alt: ['alt', 'text'], placeholder: ['placeholder', 'text'], tabIndex: ['tabindex', 'text'], colSpan: ['colspan', 'text'], rowSpan: ['rowspan', 'text'],
  lang: ['lang', 'text'], dir: ['dir', 'text'], role: ['role', 'text'], ariaLabel: ['aria-label', 'text'],
  hidden: ['hidden', 'flag'], disabled: ['disabled', 'flag'], checked: ['checked', 'flag'], selected: ['selected', 'flag'],
};
const NOT_MADE = new Set(['script', 'style', 'template', 'iframe', 'html', 'head', 'body', 'link', 'meta', 'base', 'frameset']);

/** Is the page still being built, and is it certain that this line runs? */
export const isBuilding = vm => vm.loading && !vm.branches.length;
/** May the HTML of this element change directly, without a place that can change later? */
export const isOpen = (vm, e) => e.madeAt !== undefined && isBuilding(vm) && !vm.controls.some(c => c.element === e);
const hasSlot = (vm, e, prop, name) => vm.slots.has(name ? `${e.key} ${prop} ${name}` : `${e.key} ${prop}`);

export function mustBuild(vm, what, node) {
  if (!isBuilding(vm)) vm.fail(node, `${what}: elements can only be added or removed while the page loads.`, 'Make as many as you will ever need at the start, and show or hide them with .hidden.');
}

export function createElement(vm, tag, node) {
  mustBuild(vm, '`createElement` in a handler', node);
  if (tag === null || !/^[a-z][a-z\d-]*$/i.test(tag) || NOT_MADE.has(tag.toLowerCase())) vm.fail(node, 'This element cannot be made by the program.', 'Put it in the HTML.');
  return makeElement(vm.page, tag.toLowerCase(), node.at);
}
export const createFragment = (vm, node) => { mustBuild(vm, '`createDocumentFragment` in a handler', node); return Object.assign(makeElement(vm.page, 'o-fragment', node.at), { isFragment: true }); };

/** `children` are elements or strings. */
export function append(vm, parent, children, first, node) {
  mustBuild(vm, 'This changes which elements the page has', node);
  if (hasSlot(vm, parent, 'text')) vm.fail(node, 'This element has a text that the program has set, and now gets elements as well.', 'Put the text in an element of its own.');
  if (!parent.isHtml || ['script', 'style', 'template', 'textarea', 'title', 'html', 'head'].includes(parent.tag)) vm.fail(node, `Nothing can be added to <${parent.tag}>.`, 'Add it to a <div>.');
  const owner = parent.tag === 'optgroup' ? parent.parent : parent;
  if (vm.controls.some(c => c.element === owner)) vm.fail(node, 'This list gets another option after the program has used it.', 'Add all options first.');
  const nodes = children.flatMap(c => {
    if (typeof c === 'string') return c ? [textNodeOf(c)] : [];
    for (let p = parent; p; p = p.parent) if (p === c) vm.fail(node, 'An element cannot be put inside itself.', 'Check which element is added to which.');
    return c.isFragment ? [...c.node.childNodes] : [c.node];
  });
  insertNodes(vm.page, parent, nodes, { first, loadedUpTo: vm.loadedUpTo });
}

/** innerHTML = '<b>...</b>' and insertAdjacentHTML. */
export function writeHtml(vm, element, html, how, node) {
  mustBuild(vm, 'This changes which elements the page has', node);
  const { nodes, handlers } = parseHtml(vm.page, element, html, node.at);
  if (how === 'all') clear(vm, element, node);
  if (hasSlot(vm, element, 'text')) vm.slots.delete(`${element.key} text`);
  if (!element.isHtml || ['script', 'style', 'template', 'textarea', 'title', 'html', 'head'].includes(element.tag)) vm.fail(node, `Nothing can be added to <${element.tag}>.`, 'Add it to a <div>.');
  if (vm.controls.some(c => c.element === element)) vm.fail(node, 'This list gets other options after the program has used it.', 'Add all options first.');
  insertNodes(vm.page, element, nodes, { first: how === 'first', loadedUpTo: vm.loadedUpTo });
  return handlers;
}

/** Takes everything out of an element. */
export function clear(vm, element, node) {
  if (!element.node.childNodes.length) return;
  mustBuild(vm, 'This changes which elements the page has', node);
  if (vm.page.elements.some(e => e.madeAt === undefined && isInside(e, element) && (e.offset > vm.loadedUpTo || e.tag === 'script'))) vm.fail(node, 'This would remove a part of the page that is not there yet.', 'Move the <script> to the end of <body>.');
  removeChildren(vm.page, element);
}
const isInside = (e, ancestor) => { for (let p = e.parent; p; p = p.parent) if (p === ancestor) return true; return false; };

export function readHtml(vm, element, node) {
  if (!isBuilding(vm) || [...vm.slots.values()].some(c => c.slot.element === element || isInside(c.slot.element, element))) return null;
  return innerHtmlOf(element);
}

/** Text that is certain now, in an element that was made just before: part of the HTML. */
export function writePlainText(vm, element, s) {
  if (!isOpen(vm, element) || hasSlot(vm, element, 'text')) return false;
  removeChildren(vm.page, element);
  if (s) insertNodes(vm.page, element, [textNodeOf(s)]);
  return true;
}

/** Returns false when this must be handled as something that can change. `value` is a text, true, false or null. */
export function writeAttribute(vm, element, name, value, node) {
  if (!isOpen(vm, element)) return false;
  const lower = name.toLowerCase();
  if (/^on/.test(lower)) vm.fail(node, `Setting \`${name}\` like this is not supported.`, 'Use addEventListener.');
  if (['hidden', 'disabled'].includes(lower) && hasSlot(vm, element, lower)) return false;
  if ((lower === 'class' || lower === 'style') && [...vm.slots.values()].some(c => c.slot.element === element && c.slot.prop === lower)) return false;
  if (typeof value === 'string' && /^\s*javascript:/i.test(value.replace(/[\t\n\r]/g, ''))) vm.fail(node, 'javascript: links are not supported.', 'Use a <button>.');
  setAttributeOf(element, lower, value === true ? '' : value === false ? null : value);
  return true;
}
export function writeClasses(vm, element, names, method, on) {
  if (!isOpen(vm, element) || names.some(n => hasSlot(vm, element, 'class', n))) return false;
  const kept = element.classes.filter(c => !names.includes(c)), add = method === 'add' || (method === 'toggle' && on);
  setAttributeOf(element, 'class', (add ? [...new Set([...element.classes, ...names])] : kept).join(' '));
  return true;
}
export function writeStyleText(vm, element, name, value) {
  if (!isOpen(vm, element) || hasSlot(vm, element, 'style', name) || !styleProperty(name) || (value && !styleProperty(name).check(value))) return false;
  const own = declarations(element.attrs.get('style') ?? '');
  if (!own) return false;
  const rest = own.filter(([css]) => css !== cssName(name));
  if (value) rest.push([cssName(name), value]);
  setAttributeOf(element, 'style', rest.length ? rest.map(([css, v]) => `${css}: ${v}`).join('; ') : null);
  return true;
}
export { isInPage };
