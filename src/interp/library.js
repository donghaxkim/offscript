// What the browser gives a program: document, elements, arrays, Math, timers. Anything not listed here is an error.
import { isConst } from '../graph.js';
import { textOf, walk } from '../frontend.js';
import { hintForGlobal } from './interpreter.js';
import { isPlainInteger } from './machine.js';
import { REFLECTED, append, clear, createElement, createFragment, isBuilding, isOpen, readHtml, writeAttribute, writeClasses, writeHtml, writePlainText, writeStyleText } from './build.js';
import { MOST_DIGITS, toFixedText } from './numbers.js';
import { matchCondition, matches, parseSelector } from './selectors.js';
import { cssName, declarations, jsName, overlaps, styleProperty } from './styles.js';
import { startTimer, stopTimer } from './timers.js';
import { UNDEFINED, NULL, UNSET, STALE, num, bool, str, text, mixed, isContainer, isScalar, describe } from './values.js';

const native = name => ({ k: 'native', name });
const GLOBALS = ['document', 'window', 'globalThis', 'console', 'Math', 'Array', 'Object', 'Number', 'String', 'Boolean', 'parseInt', 'parseFloat', 'setInterval', 'clearInterval', 'isNaN', 'structuredClone'];
export const globals = () => new Map(GLOBALS.map(name => [name, native(name === 'globalThis' ? 'window' : name)]));

const MATH = { floor: 1, ceil: 1, trunc: 1, round: 1, abs: 1, min: 2, max: 2 };
const MATH_CONSTANTS = new Set(['PI', 'E', 'SQRT2', 'SQRT1_2', 'LN2', 'LN10', 'LOG2E', 'LOG10E']);
export const RANDOM = { multiply: 1103, add: 12345, modulo: 99991, start: 12345 };

// ---------------------------------------------------------------- names and indexes

/** The name in `x.name` or `x['name']`, or null for a number index. */
function nameOf(vm, key) {
  if (key.k === 'name') return key.name;
  const k = vm.asString(key);
  return k.k === 'str' && isConst(k.node) ? vm.strings[k.node.value] : null;
}

/** The text of a value that never changes, or null. This is how a value becomes the name of a property. */
export function fixedText(vm, value) {
  const v = vm.asString(value);
  if (v.k === 'str') return isConst(v.node) ? vm.strings[v.node.value] : null;
  if (v.k === 'num') return isConst(v.node) ? String(v.node.value) : null;
  if (v.k === 'bool') return isConst(v.node) ? String(Boolean(v.node.value)) : null;
  return v.k === 'null' ? 'null' : v.k === 'undef' ? 'undefined' : null;
}

/** list['2'] is list[2]. Indexes from data-index="2" are texts. */
function indexOfText(vm, key) {
  if (key.k === 'name') return key;
  const k = vm.asString(key);
  if (k.k === 'text' && k.text.t === 'num') return num(k.text.node);
  if (k.k !== 'str') return key;
  const ids = vm.choices(k.node);
  if (!ids || ![...ids].every(id => /^(0|[1-9]\d{0,8})$/.test(vm.strings[id]))) return key;
  return vm.mapChoices(k.node, id => vm.number(+vm.strings[id]));
}

export function readMember(vm, object, key, node) {
  const o = vm.notMissing(object, node.object, 'something is read from it');
  if (o.k !== 'mixed') return readOne(vm, o, key, node);
  const merged = nameOf(vm, key) === null && mergedArray(vm, o);
  if (merged) return readIndex(vm, merged, merged.items, key, node);
  let result = UNSET;
  for (const x of o.alternatives) result = vm.merge(x.when, readOne(vm, x.value, key, node), result);
  return result;
}

function readOne(vm, object, key, node) {
  const name = nameOf(vm, key);
  switch (object.k) {
    case 'array':
      if (name === null) return readIndex(vm, object, object.items, indexOfText(vm, key), node);
      if (name === 'length') return vm.number(object.items.length);
      if (key.k === 'str' && /^\d+$/.test(name)) return object.items[name] ? vm.read(object.items[name]) : UNDEFINED;
      break;
    case 'object': return readObject(vm, object, key, node);
    case 'picked': return readPicked(vm, object, name, key, node);
    case 'str': case 'text': {
      const s = vm.asString(object);
      if (name === 'length') {
        const length = s.k === 'str' && vm.mapChoices(s.node, id => vm.number(vm.strings[id].length));
        if (length) return length;
        vm.fail(node, 'The length of text that changes is not available.', 'Keep the length in a number variable.');
      }
      if (name === null) {
        if (s.k !== 'str' || !isConst(s.node)) vm.fail(node, 'Single letters can only be read from a fixed text.', 'Use a const string, or an array.');
        const letters = splitLetters(vm, vm.strings[s.node.value], node);
        return readIndex(vm, null, letters.map(c => ({ value: vm.string(c) })), key, node);
      }
      break;
    }
    case 'element': return readElement(vm, object.element, name, key, node);
    case 'member':
      if (object.name === 'style') return readStyle(vm, object.element, name, node);
      if (object.name === 'dataset') {
        if (name === null) vm.fail(node, 'The name of this data attribute is not fixed.', 'Write element.dataset.name.');
        const value = object.element.attrs.get(`data-${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`);
        return value === undefined ? UNDEFINED : vm.string(value);
      }
      break;
    case 'event':
      if (name === 'currentTarget' || name === 'target') {
        if (name === 'currentTarget') return object.current.get?.() ?? object.current;
        const target = object.target.get?.() ?? object.target;
        // A click on something inside the button reports that inner element as the target.
        const inner = v => (v.k === 'mixed' ? v.alternatives.some(x => inner(x.value)) : v.element.hasChildElements && v.element.tag !== 'select');
        return !object.beside && inner(target) ? { k: 'inner', target } : target;
      }
      if (name === 'type') return vm.string(object.type);
      vm.fail(node, `\`event.${name}\` is not supported.`, 'Only event.currentTarget and event.target are available.');
      break;
    case 'native': return readNative(vm, object, name, node);
    case 'inner': vm.fail(node, '`event.target` can be an element inside the button.', "Use event.currentTarget, or event.target.closest('button').");
      break;
    case 'undef': case 'null':
      vm.fail(node, `\`${vm.code(node.object)}\` ${object.missing ? 'finds nothing' : `can be ${describe(object)}`} here, so reading \`${name ?? 'an item'}\` from it fails.`,
        object.missing ?? 'Give it a value first, or check it with if.');
      break;
    case 'stale': return object;
  }
  vm.fail(node, `\`.${name ?? '[...]'}\` on ${describe(object)} is not supported.`, hintFor(object, name));
}

/** Emoji take two places in a JavaScript string. Splitting one in half shows garbage, so say so. */
function splitLetters(vm, s, node) {
  if (/[\ud800-\udfff]/.test(s)) vm.fail(node, 'This cuts emoji in half.', 'Use [...text], which keeps them whole.');
  return s.split('');
}

const hintFor = (object, name) => {
  if (['push', 'pop', 'shift', 'unshift', 'splice'].includes(name)) return 'Arrays keep their size. Use a fixed-size array and a variable that counts how much of it is used.';
  if (name === 'toLocaleString') return 'The result depends on the language of the browser. Write the text as you want it.';
  if (object.k === 'array') return 'Use a for loop.';
  return 'See the list of supported features.';
};

/** list[i] with an index that may be unknown. */
function readIndex(vm, array, items, key, node) {
  const i = vm.toNumber(key, node.property, 'an index'), n = items.length;
  if (isConst(i)) return items[i.value] ? readItem(vm, array, items[i.value]) : UNDEFINED;
  const [low, high] = vm.range(i), whole = vm.isWhole(i);
  const first = Math.max(0, Math.ceil(low)), last = Math.min(n - 1, Math.floor(high));
  // An empty range means that this path never happens, so any item will do.
  if (low > high && n) return readItem(vm, array, items[0]);
  if (first > last) return UNDEFINED;
  const inside = whole && low >= 0 && high <= n - 1;
  const values = items.slice(first, last + 1).map(cell => readItem(vm, array, cell));
  const sameKind = isScalar(values[0]) && values.every(v => v.k === values[0].k);
  let value = !inside && sameKind ? { k: values[0].k, node: vm.zero } : UNSET;
  for (let j = last; j >= first; j--) value = vm.merge(vm.equal(i, vm.graph.constant(j)), values[j - first], value);
  if (inside) return value;
  if (array && (low < 0 || !whole)) for (const part of array.parts ?? [array]) remember(vm, part, 'reads', i, node);
  let isInside = vm.zero;
  if (whole) {
    isInside = vm.one;
    if (low < 0) isInside = vm.not(vm.graph.op('lt', i, vm.zero));
    if (high > n - 1) isInside = vm.and(isInside, vm.graph.op('lt', i, vm.graph.constant(n)));
  } else for (let j = first; j <= last; j++) isInside = vm.or(isInside, vm.equal(i, vm.graph.constant(j)));
  // The undefined from outside is marked as such, because it can be proven away later.
  const outside = mixed([{ when: vm.one, value: UNDEFINED, outside: { node: node.property, length: n } }]);
  const both = vm.merge(isInside, value, outside);
  if (both.k !== 'mixed' || !sameKind) return both;
  // Once it is certain that the index is inside, the empty value for outside must not count as a possible value.
  let certain = UNSET;
  for (let j = last; j >= first; j--) certain = vm.merge(vm.equal(i, vm.graph.constant(j)), values[j - first], certain);
  return mixed(both.alternatives.map(x => (x.outside ? x : { ...x, emptyElsewhere: true, certain })));
}
const readItem = (vm, array, cell) => (array ? vm.read(cell) : cell.value);

function remember(vm, array, what, index, node) {
  if (!vm.outside.has(array)) vm.outside.set(array, { reads: [], writes: [] });
  vm.outside.get(array)[what].push({
    path: vm.path(), inputs: new Map(vm.rangeOfInput), node,
    bad: vm.isWhole(index) ? vm.graph.op('lt', index, vm.zero) : vm.one,
  });
}

// ---------------------------------------------------------------- objects

/** What every object has by itself: obj.toString, obj['constructor']. */
const INHERITED = new Set(['constructor', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf', '__proto__', '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
const failInherited = (vm, name, node) => vm.fail(node, `\`${name}\` is something that every object has by itself, and it is not supported.`, 'Give the property another name.');

/** Calls f(name, condition) for every name a changing key can be, or returns null when that cannot be told. */
function keyChoices(vm, object, key) {
  const k = vm.asString(key);
  if (k.k === 'mixed') {
    const parts = k.alternatives.map(x => keyChoices(vm, object, x.value)?.map(([name, when]) => [name, vm.and(x.when, when)]));
    return parts.every(Boolean) ? parts.flat() : null;
  }
  const fixed = fixedText(vm, k);
  if (fixed !== null) return [[fixed, vm.one]];
  if (k.k === 'bool') return [['true', k.node], ['false', vm.not(k.node)]];
  if (k.k === 'text' && k.text.t === 'num') return keyChoices(vm, object, num(k.text.node));
  if (k.k === 'num') {
    if (!vm.isWhole(k.node)) return null;
    const names = object.keys.filter(name => /^(0|-?[1-9]\d{0,8})$/.test(name)).map(name => [name, vm.equal(k.node, vm.graph.constant(+name))]);
    return [...names, [undefined, vm.not(names.reduce((sum, [, when]) => vm.or(sum, when), vm.zero))]];
  }
  if (k.k !== 'str') return null;
  const ids = vm.choices(k.node);
  return ids && [...ids].map(id => [vm.strings[id], vm.equal(k.node, vm.graph.constant(id))]);
}
const failKey = (vm, key, node) => vm.fail(node.property ?? node, `The compiler cannot tell which names \`${vm.code(node.property ?? node)}\` can be.`, 'Use texts that are written in the program as names.');

function readObject(vm, object, key, node) {
  const read = name => {
    const i = object.keys.indexOf(name);
    if (i >= 0) return vm.read(object.items[i]);
    if (INHERITED.has(name)) failInherited(vm, name, node);
    return UNDEFINED;
  };
  if (key.k === 'name') return read(key.name);
  key = vm.inside(key, node.property ?? node);
  const choices = keyChoices(vm, object, key) ?? failKey(vm, key, node);
  const possible = choices.filter(([, when]) => vm.decide(when) !== 0);
  // None left means that this path never happens, so any value will do.
  return (possible.length ? possible : choices.slice(0, 1)).reduceRight((rest, [name, when]) => vm.merge(when, read(name), rest), UNSET);
}

function writeObject(vm, object, key, value, target, node) {
  if (object.frozen) vm.fail(target, 'This object is frozen, so it cannot change.', 'Leave Object.freeze out.');
  const write = name => {
    const i = object.keys.indexOf(name);
    if (i >= 0) { vm.store(object.items[i], value, node); return; }
    if (INHERITED.has(name)) failInherited(vm, name, target);
    if (name !== undefined && canGrow(vm, object)) { vm.addKey(object, name, value, node.at); return; }
    vm.fail(target, `This gives the object a new property${name === undefined ? '' : `, \`${name}\``}. An object must keep the same properties.`,
      name === undefined ? 'Check first that the property exists.' : `Give it one from the start: { ${/^[\w$]+$/.test(name) ? name : `'${name}'`}: 0 }.`);
  };
  if (key.k === 'name') { write(key.name); return; }
  key = vm.inside(key, target.property ?? target);
  const choices = keyChoices(vm, object, key) ?? failKey(vm, key, target);
  for (const [name, when] of choices) {
    const d = vm.decide(when);
    if (d === 0) continue;
    if (d === undefined) vm.enter(when);
    write(name);
    if (d === undefined) vm.leave();
  }
}

/** The keys and values of an object, also when it is one of several objects with the same keys. */
export function entriesOf(vm, value, node) {
  const v = vm.resolve(value);
  if (v.k === 'undef' || v.k === 'null') return [];
  const list = v.k === 'mixed' ? v.alternatives : [{ when: vm.one, value: v }];
  for (const x of list) if (x.value.k !== 'object') vm.fail(node, `\`${vm.code(node)}\` is ${describe(v)}, not an object.`, 'Use an object with fixed keys here.');
  const { keys } = list[0].value;
  if (list.some(x => String(x.value.keys) !== String(keys))) vm.fail(node, `\`${vm.code(node)}\` can be objects with different properties.`, 'Give them the same properties, in the same order.');
  return keys.map((key, i) => [key, list.reduce((rest, x) => vm.merge(x.when, vm.read(x.value.items[i]), rest), UNSET)]);
}

function objectFunction(vm, name, args, node) {
  const [value = UNDEFINED] = args, at = node.arguments[0] ?? node;
  const pairs = () => {
    const v = vm.resolve(value);
    return v.k === 'array' && !v.isList ? v.items.map((cell, i) => [String(i), vm.read(cell)]) : v.k === 'undef' || v.k === 'null' ? vm.fail(at, `\`${vm.code(at)}\` is ${describe(v)} here.`, 'Give it an object.') : entriesOf(vm, v, at);
  };
  switch (name) {
    case 'keys': return vm.newArray(pairs().map(([key]) => vm.string(key)), node.at);
    case 'values': return vm.newArray(pairs().map(([, x]) => x), node.at);
    case 'entries': return vm.newArray(pairs().map(([key, x]) => vm.newArray([vm.string(key), x], node.at)), node.at);
    case 'freeze': {
      const v = vm.resolve(value);
      if (!vm.loading || v.k === 'mixed') vm.fail(node, 'Object.freeze is only supported while the page loads.', 'Leave it out.');
      if (isContainer(v)) v.frozen = true;
      return v;
    }
    case 'assign': {
      for (const [i, source] of args.slice(1).entries()) for (const [key, x] of entriesOf(vm, source, node.arguments[i + 1] ?? node)) {
        writeMember(vm, value, { k: 'name', name: key }, x, { ...node, object: at, property: at }, node);
      }
      return value;
    }
  }
  vm.fail(node, `\`Object.${name}\` is not supported.`, 'Supported: keys, values, entries, assign, freeze.');
}

/** An array can still get longer in the same stretch of code that made it, before anything unknown happens. */
const canGrow = (vm, array) => !array.isList && array.branch === vm.branches.at(-1) && array.permanent === vm.loading;
const failGrow = (vm, node) => vm.fail(node, 'This changes the length of an array, which must stay fixed.', 'Make the array full-size at the start, and count in a variable how much of it is used: list[count] = x; count++;');

export function writeMember(vm, object, key, value, target, node) {
  vm.each(vm.notMissing(object, target.object, 'something in it is changed'), o => { writeOne(vm, o, key, value, target, node); });
}

function writeOne(vm, object, key, value, target, node) {
  const name = nameOf(vm, key);
  switch (object.k) {
    case 'array': {
      if (name === 'length') failGrow(vm, target);
      key = indexOfText(vm, key);
      if (name !== null && key.k !== 'num') break;
      if (object.isList) vm.fail(target, 'A list of elements cannot be changed.', 'Copy it first: [...list].');
      failFrozen(vm, object, target);
      writeIndex(vm, object, vm.toNumber(key, target.property, 'an index'), value, target, node);
      return;
    }
    case 'object': writeObject(vm, object, key, value, target, node); return;
    case 'element': writeElement(vm, object.element, name, value, target, node); return;
    case 'native':
      if (object.name === 'window' && name === 'onload') { atLoad(vm, target); vm.whenLoaded.push(value); return; }
      vm.fail(target, `\`${vm.code(target)}\` cannot be changed.`, name === 'title' ? 'Write the title in the HTML.' : EVENT_HINTS[String(name).replace(/^on/, '')] ?? 'Change elements inside the page instead.');
      break;
    case 'undef': case 'null':
      vm.fail(target, `\`${vm.code(target.object)}\` ${object.missing ? 'finds nothing' : `can be ${describe(object)}`} here, so \`${name ?? 'its item'}\` cannot be set.`,
        object.missing ?? 'Give it a value first, or check it with if.');
      break;
    case 'member':
      if (object.name === 'dataset' && name !== null && isOpen(vm, object.element) && fixedText(vm, value) !== null) {
        writeAttribute(vm, object.element, `data-${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`, fixedText(vm, value), target);
        return;
      }
      if (object.name === 'style') { writeStyle(vm, object.element, name, value, target, node); return; }
      vm.fail(target, `\`${object.name}\` cannot be changed.`, 'Keep changing values in a variable.');
  }
  vm.fail(target, `Setting \`.${name ?? '[...]'}\` on ${describe(object)} is not supported.`, 'Use variables and arrays.');
}

const failFrozen = (vm, array, node) => { if (array.frozen) vm.fail(node, 'This array is frozen, so it cannot change.', 'Leave Object.freeze out.'); };

function writeIndex(vm, array, i, value, target, node) {
  const { items } = array, n = items.length;
  if (isConst(i)) {
    const j = i.value;
    if (items[j]) vm.store(items[j], value, node);
    else if (j === n && canGrow(vm, array)) vm.addItem(array, value, node.at);
    else if (Number.isInteger(j) && j >= n) failGrow(vm, target);
    else vm.fail(target, `\`${vm.code(target)}\` uses the index ${j}, which is not a place in an array.`, 'Indexes are whole numbers from 0.');
    return;
  }
  const [low, high] = vm.range(i), whole = vm.isWhole(i);
  for (let j = Math.max(0, Math.ceil(low)); j <= Math.min(n - 1, Math.floor(high)); j++) {
    vm.store(items[j], vm.merge(vm.equal(i, vm.graph.constant(j)), value, items[j].value), node);
  }
  if (high > n - 1) {
    vm.checks.push({
      path: vm.path(), bad: vm.graph.op('lt', vm.graph.constant(n - 1), i), node: target, inputs: new Map(vm.rangeOfInput),
      message: `\`${vm.code(target.property)}\` can be ${n} or more here. JavaScript would then make the array longer; the compiled page ignores it.`,
      hint: `Check the index first: if (${vm.code(target.property)} < ${n}).`,
    });
  }
  // Before the first item JavaScript makes a hidden property. That only matters if something reads it back.
  if (low < 0 || !whole) remember(vm, array, 'writes', i, target);
}

// ---------------------------------------------------------------- elements

const element = e => (e ? { k: 'element', element: e } : NULL);
const isControl = e => e.tag === 'select' || (e.tag === 'input' && /^(checkbox|radio)$/i.test(e.attrs.get('type') ?? ''));
const NO_TEXT = new Set(['html', 'head', 'body', 'title', 'select', 'option', 'optgroup', 'input', 'textarea', 'img', 'br', 'hr', 'script', 'style', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'colgroup', 'col', 'iframe', 'canvas', 'video', 'audio', 'object', 'progress', 'meter', 'datalist']);
const PAGE_ONLY = new Set(['html', 'head', 'body', 'title', 'option', 'optgroup', 'script', 'style']);

const CONTROLS_CANNOT = 'Only the person can change this, also with a Reset button. Put the starting value in the HTML. If the program must change it, use buttons that set a variable instead of this control.';
const CANNOT_WRITE = {
  innerHTML: 'This works while the page loads. For what changes later: put all elements in the HTML, and show or hide them with .hidden.',
  outerHTML: 'Put all elements in the HTML, and show or hide them with .hidden.',
  outerText: 'Use textContent.',
  className: "Setting className works. To ask for one class, use classList.contains('name').",
  style: "Set one style at a time: element.style.color = 'red'.",
  value: CONTROLS_CANNOT, checked: CONTROLS_CANNOT, selectedIndex: CONTROLS_CANNOT,
};

/** The cell for something the program can change on the page. */
export function slot(vm, e, prop, name, initial, node) {
  const id = name ? `${e.key} ${prop} ${name}` : `${e.key} ${prop}`;
  let cell = vm.slots.get(id);
  if (!cell) {
    const label = e.id ? `#${e.id}` : `<${e.tag}>`;
    cell = vm.newCell(initial(), { name: `${label} ${name ?? prop}`, at: node.at });
    Object.assign(cell, { slot: { el: e.key, element: e, prop, name }, born: 0, loadValue: cell.value, loadedAt: 0, lastWrite: 0, written: false });
    vm.slots.set(id, cell);
    // `className =` must clear this one too, and querySelector('.on') may have to look at it.
    if (prop === 'class' && (vm.wholeClassNames.has(e) || vm.queriedClasses.has(name))) vm.grew = true;
    if (vm.examining) vm.put(cell, STALE);
  }
  return cell;
}
const textSlot = (vm, e, node) => slot(vm, e, 'text', undefined, () => text({ t: 'lit', s: textOf(e.node) }), node);
const flagSlot = (vm, e, prop, node) => slot(vm, e, prop, undefined, () => vm.boolean(e.attrs.has(prop)), node);
const classSlot = (vm, e, name, node) => slot(vm, e, 'class', name, () => vm.boolean(e.classes.includes(name)), node);
export const disabledSlot = (vm, e, node) => flagSlot(vm, e, 'disabled', node);

function writeSlot(vm, cell, value, node) {
  cell.written = true;
  for (const { f } of vm.calls) if (f?.permanent && f.node.params.length === 0 && !vm.views.has(f)) { vm.views.add(f); vm.grew = true; }
  vm.assign(cell, value, node.at);
}

function control(vm, e, node) {
  let c = vm.controls.find(x => x.element === e);
  if (!c) {
    if (e.tag === 'select' && (e.attrs.has('multiple') || +(e.attrs.get('size') ?? 1) > 1)) vm.fail(node, 'Lists that allow several choices are not supported.', 'Use checkboxes, or a <select> with one choice.');
    const options = e.tag === 'select' ? vm.page.elements.filter(o => o.tag === 'option' && within(o, e)) : [];
    const kind = e.tag === 'select' ? 'select' : e.attrs.get('type').toLowerCase();
    c = { id: vm.controls.length, isControl: true, element: e, kind, options, init: kind === 'select' ? firstChoice(options) : +e.attrs.has('checked') };
    if (kind === 'select' && !options.length) vm.fail(node, 'This <select> has no options.', 'Put the options in the HTML.');
    vm.controls.push(c);
    c.node = vm.graph.input(`c${c.id}`);
    vm.rangeOfInput.set(`c${c.id}`, [0, kind === 'select' ? options.length - 1 : 1]);
    if (kind !== 'select') vm.booleans.add(c.node.id);
  }
  return c;
}
export { control };
const within = (e, ancestor) => { for (let p = e.parent; p; p = p.parent) if (p === ancestor) return true; return false; };
const firstChoice = options => {
  const chosen = options.map((o, i) => (o.attrs.has('selected') ? i : -1)).filter(i => i >= 0).pop();
  return chosen ?? Math.max(0, options.findIndex(o => !o.attrs.has('disabled') && !(o.parent.tag === 'optgroup' && o.parent.attrs.has('disabled'))));
};
/** While the page loads, a control still has the value written in the HTML. */
const live = (vm, c) => { vm.reading?.add(c); return vm.loading ? vm.graph.constant(c.init) : c.node; };

function readElement(vm, e, name, key, node) {
  switch (name) {
    case 'textContent': case 'innerText': case 'innerHTML': {
      const html = name === 'innerHTML' ? readHtml(vm, e, node) : null;
      return html !== null ? vm.string(html) : readShownText(vm, e, name, node);
    }
    case 'parentElement': return element(e.parent);
    case 'parentNode': return e.parent ? element(e.parent) : vm.fail(node, 'This is the whole document.', 'Use parentElement.');
    case 'children': {
      const list = vm.newArray(relatives(vm, e, node).map(element), node.at);
      list.isList = list.isLive = true;
      return list;
    }
    case 'childElementCount': return vm.number(relatives(vm, e, node).length);
    case 'firstElementChild': return element(relatives(vm, e, node)[0]);
    case 'lastElementChild': return element(relatives(vm, e, node).at(-1));
    case 'nextElementSibling': case 'previousElementSibling': {
      if (!e.parent) return NULL;
      const all = relatives(vm, e.parent, node), i = all.indexOf(e);
      return element(all[name === 'nextElementSibling' ? i + 1 : i - 1]);
    }
    case 'tagName': return vm.string(e.isHtml ? e.tag.toUpperCase() : e.tag);
    case 'hidden': return vm.read(flagSlot(vm, e, 'hidden', node));
    case 'disabled': return vm.read(flagSlot(vm, e, 'disabled', node));
    case 'id': return vm.string(e.id);
    case 'dataset': case 'classList': case 'style': return { k: 'member', name, element: e };
    case 'checked':
      if (isControl(e) && e.tag === 'input') return bool(live(vm, control(vm, e, node)));
      if (e.tag !== 'input') return UNDEFINED;
      vm.fail(node, '`checked` only exists on checkboxes and radio buttons.', 'Check the id.');
      break;
    case 'selectedIndex':
      if (e.tag === 'select') return num(live(vm, control(vm, e, node)));
      break;
    case 'value': {
      if (e.tag === 'select') {
        const c = control(vm, e, node), chosen = live(vm, c);
        return c.options.reduceRight((rest, o, i) => vm.merge(vm.equal(chosen, vm.graph.constant(i)), vm.string(optionValue(o)), rest), UNSET);
      }
      if (isControl(e)) return vm.string(e.attrs.get('value') ?? 'on');
      if (e.tag === 'button') return vm.string(e.attrs.get('value') ?? '');
      if (e.tag === 'input' || e.tag === 'textarea') vm.fail(node, `${(e.attrs.get('type') ?? '').toLowerCase() === 'range' ? 'A slider' : 'Typed text'} cannot be read without JavaScript.`, 'Use buttons, checkboxes or a <select>.');
      break;
    }
  }
  if (/^on[a-z]+$/.test(name ?? '')) vm.fail(node, `Reading \`${name}\` is not supported.`, 'Call the function by its own name.');
  vm.fail(node, `\`.${name}\` on an element is not supported.`, CANNOT_WRITE[name] ?? 'Supported: textContent, hidden, disabled, classList, dataset, checked, value.');
}
/** The elements directly inside this one. While a script runs, the ones after it do not exist yet. */
function relatives(vm, e, node) {
  const all = vm.page.elements.filter(x => x.parent === e);
  if (all.some(x => !isThere(vm, x) && x.offset !== vm.loadedUpTo)) vm.fail(node, 'Some of these elements come after this script.', 'Move the <script> to the end of <body>.');
  return all;
}
const optionValue = o => o.attrs.get('value') ?? textOf(o.node).replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');

// ---- reading text back from the page

/**
 * A text that a handler reads is remembered as a value, like a variable: a whole number, or one of a few texts.
 * Other page texts never need that, which saves a lot.
 */
function readShownText(vm, e, name, node) {
  const say = message => vm.fail(node, message, 'Keep the value in a variable, show it where it changes, and read the variable.');
  if (e.hasChildElements || !e.isHtml || NO_TEXT.has(e.tag)) say(`Reading \`${name}\` of an element with elements inside is not supported.`);
  // innerText is what the person sees, which CSS can change.
  if (name === 'innerText' && /text-transform|visibility|::first-letter|content-visibility/i.test(vm.page.styles.map(s => s.css).join())) say('Reading `innerText` is not supported when the CSS changes how text looks.');
  let cell = vm.slots.get(`${e.key} text`), value;
  if (vm.loading && !(cell && !cell.value.text)) {
    const now = cell ? vm.asString(cell.value) : vm.string(textOf(e.node));
    if (now.k !== 'str') say(`Reading \`${name}\` back is not supported here.`);
    value = now;
  } else {
    cell ??= textSlot(vm, e, node);
    if (!cell.isRead) {
      cell.isRead = true;
      cell.loadValue = readable(vm, cell.loadValue, e, node);
      cell.value = cell.loadValue;                  // only for the rest of this round, which does not count
      vm.grew = true;
    }
    value = vm.perAlternative(readable(vm, vm.read(cell), e, node), x => (x.k === 'num' ? text({ t: 'num', node: x.node }) : x));
  }
  const special = name === 'innerHTML' ? /[<>&\u00a0]/ : name === 'innerText' ? /^\s|\s$|[^\S ]|  / : null;
  if (value.k === 'stale') return value;
  if (special && !isPlain(vm, vm.toText(value, node), special)) say(`Reading \`${name}\` back is not supported for this text.`);
  return value;
}
/** Page text as a number or a text that can be stored. */
function readable(vm, value, e, node) {
  const visit = t => {
    switch (t.t) {
      case 'lit': return isPlainInteger(t.s) ? vm.number(+t.s) : vm.string(t.s);
      case 'num': return num(t.node);
      case 'str': return str(t.node);
      case 'sel': return vm.merge(t.cond, visit(t.a), visit(t.b));
      case 'old': return vm.string('');             // only in a round that does not count
      default: {
        const s = vm.asString(text(t));
        return s.k === 'text' ? vm.fail(node, `The program reads the text of ${e.id ? `#${e.id}` : `this <${e.tag}>`} back, but here it becomes a text with a changing number in it.`, 'Keep the value in a variable, and read that instead of the page.') : s;
      }
    }
  };
  return value.k === 'text' ? visit(value.text) : value;
}

/** Is this text the same when the browser reads it as HTML, or puts line breaks in? */
function isPlain(vm, t, special) {
  switch (t.t) {
    case 'lit': return !special.test(t.s);
    case 'num': return true;
    case 'str': { const ids = vm.choices(t.node); return Boolean(ids) && [...ids].every(id => !special.test(vm.strings[id])); }
    case 'sel': return isPlain(vm, t.a, special) && isPlain(vm, t.b, special);
    default: return t.parts.every(p => isPlain(vm, p, special));
  }
}

/** Reads HTML that a script writes while the page loads, with the handlers in it. */
function buildHtml(vm, e, html, how, node) {
  for (const h of writeHtml(vm, e, html, how, node)) {
    vm.checkNames(h);
    setListener(vm, h.element, h.event, { k: 'attribute', ast: h.ast }, h);
  }
}

function writeElement(vm, e, name, value, target, node) {
  if (Object.hasOwn(REFLECTED, name) && isOpen(vm, e)) {
    const [attribute, kind] = REFLECTED[name];
    const v = kind === 'flag' ? vm.truthy(value, node) : fixedText(vm, value);
    if ((kind === 'text' ? v !== null : isConst(v)) && writeAttribute(vm, e, attribute, kind === 'flag' ? Boolean(v.value) : v, target)) return;
  }
  if (name === 'textContent' || name === 'innerText' || name === 'innerHTML') {
    if (e.madeAt !== undefined && isBuilding(vm) && ['option', 'td', 'th'].includes(e.tag) && fixedText(vm, value) !== null && !/[<&]/.test(fixedText(vm, value)) && writePlainText(vm, e, fixedText(vm, value))) return;
    if (name === 'innerHTML' && isBuilding(vm) && /^(select|table|tbody|thead|tfoot|tr)$/.test(e.tag) && fixedText(vm, value) !== null) { buildHtml(vm, e, fixedText(vm, value), 'all', target); return; }
    if (!e.isHtml || NO_TEXT.has(e.tag)) vm.fail(target, `The text of <${e.tag}> cannot be changed.`, 'Put a <span> or <p> in the page and change its text.');
    const now = vm.asString(vm.perAlternative(value, x => (x.k === 'undef' || x.k === 'null' ? vm.string('') : x)));
    const fixed = isBuilding(vm) && ['num', 'str', 'bool'].includes(now.k) ? fixedText(vm, now) : null;
    if (name === 'innerHTML' && fixed !== null && /[<&]/.test(fixed)) { buildHtml(vm, e, fixed, 'all', target); return; }
    if (fixed !== null && !(name === 'innerText' && /[\r\n]/.test(fixed))) {
      if (e.hasChildElements) clear(vm, e, target);          // the text takes the place of the elements
      if (fixed === '' && !vm.slots.has(`${e.key} text`)) { clear(vm, e, target); return; }
      if (!vm.slots.has(`${e.key} text`) && writePlainText(vm, e, fixed)) return;
    }
    if (e.hasChildElements) vm.fail(target, `<${e.tag}${e.id ? ` id="${e.id}"` : ''}> has elements inside, and setting its text would remove them.`, 'Put a <span> inside for the text that changes, and set the text of that.');
    // null and undefined show nothing here, although they would show their names inside a template.
    const shown = vm.perAlternative(value, x => (x.k === 'undef' || x.k === 'null' ? vm.string('') : x));
    const t = vm.toText(shown, node.right ?? node);
    if (name === 'innerHTML' && !isPlain(vm, t, /[<&\r\n\0]/)) vm.fail(target, 'Setting `innerHTML` is only supported for text without tags and without &.', `${CANNOT_WRITE.innerHTML} For text, use textContent.`);
    if (name === 'innerText' && !isPlain(vm, t, /[\r\n]/)) vm.fail(target, 'Setting `innerText` to text with line breaks is not supported.', 'Use textContent, and CSS white-space: pre-line for the line breaks.');
    const cell = textSlot(vm, e, target);
    writeSlot(vm, cell, cell.isRead ? readable(vm, text(t), e, target) : text(t), node);
    return;
  }
  if (name === 'hidden' || name === 'disabled') {
    if (name === 'hidden' && (PAGE_ONLY.has(e.tag) || !e.isHtml)) vm.fail(target, `<${e.tag}> cannot be hidden.`, 'Put the content in a <div> and hide that.');
    if (name === 'disabled' && e.tag !== 'button') vm.fail(target, 'Only buttons can be disabled while the page runs.', 'Ignore the value in your code instead, or hide the element.');
    if (['str', 'text'].includes(vm.resolve(value).k)) vm.fail(target, `\`${name}\` needs true or false.`, `Write .${name} = true or .${name} = false.`);
    writeSlot(vm, flagSlot(vm, e, name, target), bool(vm.truthy(value, node)), node);
    return;
  }
  if (name === 'className') { writeClassName(vm, e, value, target, node); return; }
  if (/^on[a-z]+$/.test(name ?? '')) { setListener(vm, e, name.slice(2), value, target); return; }
  vm.fail(target, `Setting \`.${name}\` is not supported.`, CANNOT_WRITE[name] ?? 'Supported: textContent, hidden, disabled, classList, className, style.');
}

const splitNames = s => s.split(/[ \t\n\f\r]+/).filter(Boolean);
/** Notes that a class of this element can change from now on. */
function changeClass(vm, e, name, node) {
  if (PAGE_ONLY.has(e.tag) || !e.isHtml) vm.fail(node, `Classes on <${e.tag}> cannot change.`, 'Put a <div> around everything inside <body>, and put the class on that.');
  if (vm.liveClasses.has(name)) vm.fail(vm.liveClasses.get(name), `The class \`${name}\` changes while the page runs, so this list would change too.`, 'Find the elements by a class that never changes.');
  if (!vm.changingClasses.has(name)) { vm.changingClasses.add(name); vm.grew = true; }
}

/** element.className = 'card ' + theme, when it can only be one of a few texts. */
function writeClassName(vm, e, value, target, node) {
  const fixed = isOpen(vm, e) ? fixedText(vm, value) : null;
  if (fixed !== null && writeAttribute(vm, e, 'class', fixed, target)) return;
  const v = vm.textValue(vm.toText(vm.inside(value, node.right ?? node), node.right ?? node));
  const ids = v.k === 'str' && vm.choices(v.node);
  if (!ids) vm.fail(target, 'The compiler cannot tell which classes this can be.', "Use classList.toggle('name', condition) for each class.");
  vm.wholeClassNames.add(e);
  const names = new Set([...e.classes, ...[...ids].flatMap(id => splitNames(vm.strings[id]))]);
  for (const { slot: s } of vm.slots.values()) if (s.element === e && s.prop === 'class') names.add(s.name);
  for (const name of names) {
    const on = vm.mapChoices(v.node, id => vm.boolean(splitNames(vm.strings[id]).includes(name)));
    if (on === UNSET || (!vm.slots.has(`${e.key} class ${name}`) && on.node === vm.boolean(e.classes.includes(name)).node)) continue;
    changeClass(vm, e, name, target);
    writeSlot(vm, classSlot(vm, e, name, target), on, node);
  }
}

// ---- element.style

function checkStyle(vm, e, name, node) {
  if (PAGE_ONLY.has(e.tag) || !e.isHtml) vm.fail(node, `The style of <${e.tag}> cannot change.`, 'Put a <div> around everything inside <body>, and change the style of that.');
  if (!styleProperty(name)) vm.fail(node, `\`style.${name}\` is not supported.`, 'Put the style in a CSS class and use classList.toggle(\'name\', condition).');
}
function styleSlot(vm, e, name, node) {
  checkStyle(vm, e, name, node);
  const id = `${e.key} style ${name}`;
  if (!vm.slots.has(id)) {
    const say = message => vm.fail(node, message, 'Put the styles in CSS classes and use classList.toggle(\'name\', condition).');
    for (const s of vm.slots.values()) if (s.slot.element === e && s.slot.prop === 'style' && overlaps(cssName(s.slot.name), name)) say(`\`style.${name}\` and \`style.${s.slot.name}\` on the same element is not supported.`);
    const own = declarations(e.attrs.get('style') ?? '');
    if (!own) say('The style="" of this element is too complex to change one part of it.');
    const mine = own.filter(([css]) => css === cssName(name));
    if (mine.length > 1 || own.some(([css]) => overlaps(css, name)) || (mine.length && !styleProperty(name).check(mine[0][1]))) say(`The style="" of this element says something about \`${cssName(name)}\` that cannot be combined with this.`);
    const cell = slot(vm, e, 'style', name, () => vm.string(mine[0]?.[1] ?? ''), node);
    cell.values = new Set([mine[0]?.[1] ?? '']);
  }
  return vm.slots.get(id);
}
function writeStyle(vm, e, name, value, target, node) {
  if (name === null) vm.fail(target, 'The name of this style is not fixed.', 'Write element.style.color.');
  name = jsName(name);
  const fixed = isOpen(vm, e) && value.k !== 'null' ? fixedText(vm, value) : null;
  if (fixed !== null && writeStyleText(vm, e, name, fixed)) return;
  checkStyle(vm, e, name, target);
  const property = styleProperty(name);
  const shown = vm.perAlternative(vm.inside(value, node.right ?? node), x => (x.k === 'null' ? vm.string('') : x));
  const v = vm.textValue(vm.toText(shown, node.right ?? node)), ids = v.k === 'str' && vm.choices(v.node);
  if (!ids) vm.fail(target, `The compiler cannot tell which values \`style.${name}\` can have.`, 'This works for a few fixed values. For steps, choose from an array of texts, or use classes.');
  const cell = styleSlot(vm, e, name, target);
  for (const id of ids) {
    const s = vm.strings[id];
    if (s && !property.check(s)) vm.fail(target, `"${s}" is not a value for \`style.${name}\` that the compiler knows.`, /^\d+$/.test(s) ? `Give it a unit: '${s}px'.` : 'Put the style in a CSS class and use classList.toggle(\'name\', condition).');
    cell.values.add(s);
  }
  writeSlot(vm, cell, v, node);
}
function readStyle(vm, e, name, node) {
  if (name === 'setProperty') vm.fail(node, '`setProperty` must be called directly.', "Write element.style.setProperty('color', 'red').");
  name = jsName(name ?? '');
  checkStyle(vm, e, name, node);
  if (!styleProperty(name).readable) vm.fail(node, `Reading \`style.${name}\` back is not supported.`, 'Keep the value in a variable and read that.');
  return vm.read(styleSlot(vm, e, name, node));
}
function styleMethod(vm, e, method, args, node) {
  if (method !== 'setProperty' && method !== 'removeProperty') vm.fail(node, `\`style.${method}\` is not supported.`, "Write element.style.color = 'red'.");
  const name = fixedText(vm, args[0] ?? UNDEFINED);
  if (name === null || /[A-Z]/.test(name) || args.length > 2 || name.startsWith('--')) vm.fail(node, `This \`${method}\` is not supported.`, "Write element.style.color = 'red', or use a CSS class.");
  writeStyle(vm, e, name, method === 'removeProperty' ? vm.string('') : args[1] ?? UNDEFINED, node, node);
  return UNDEFINED;
}

// ---------------------------------------------------------------- listeners

function atLoad(vm, node) {
  if (!vm.loading || vm.branches.length) vm.fail(node, `Listeners must be set up once, while the page loads.`, 'Move this out of the handler, and use a variable to decide what happens.');
}
const EVENT_HINTS = {
  input: 'Typed text and sliders cannot be read without JavaScript. Use buttons, checkboxes, radio buttons or a <select>.', click: 'Use a <button>, which also works with the keyboard.',
  change: 'Only checkboxes, radio buttons and <select> report changes without JavaScript. Sliders and text fields do not.',
  submit: 'If the form has no text fields, use <button type="button"> with a click handler. Typed text cannot be read without JavaScript.',
  keydown: 'Use buttons on the page. They work with Enter and Space.', keyup: 'Use buttons on the page. They work with Enter and Space.',
  keypress: 'Use buttons on the page. They work with Enter and Space.',
  dblclick: "Use 'click'.", mousedown: "Use 'click'.", touchstart: "Use 'click'.", pointerdown: "Use 'click'.",
  mouseover: 'Use :hover in CSS.', mouseenter: 'Use :hover in CSS.', mouseout: 'Use :hover in CSS.', mouseleave: 'Use :hover in CSS.',
};

/** Checks that this element can report this event at all. */
export function checkEvent(vm, e, event, node) {
  if (event === 'click') {
    if (e.tag !== 'button') vm.fail(node, isControl(e) ? 'Clicks on checkboxes, radio buttons and lists are not supported.' : `Clicks on <${e.tag}> are not supported.`, isControl(e) ? "Use 'change'." : 'Put it in a <div>, and listen to the clicks on that.');
    for (const a of ['popovertarget', 'commandfor']) if (e.attrs.has(a)) vm.fail(e.offset, `A button with ${a} cannot also have a click handler.`, 'Use two buttons.');
    const type = (e.attrs.get('type') ?? '').toLowerCase();
    if (type !== 'button' && (isInForm(e) || e.attrs.has('form'))) vm.fail(e.offset, 'This button submits its form, which loads a new page.', 'Add type="button" to the button.');
  } else if (event === 'change' || event === 'input') {
    if (!isControl(e)) vm.fail(node, `Changes of <${e.tag}> are not supported.`, EVENT_HINTS[event]);
  } else {
    vm.fail(node, `The event \`${event}\` is not supported.`, EVENT_HINTS[event] ?? "Use 'click' on buttons, 'change' on checkboxes and lists, or setInterval.");
  }
}
export const isInForm = e => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'form') return true; return false; };

const listenersOf = (vm, e, event) => {
  if (!vm.listeners.has(e)) vm.listeners.set(e, { click: [], change: [] });
  return vm.listeners.get(e)[event];
};
/**
 * A click listener on an element with buttons inside, such as a board: every button in it gets the listener too.
 * A click beside the buttons must do nothing, which is checked by running the listener for those elements as well.
 */
const isAround = (vm, e) => e.isHtml && !['button', 'a', 'label', 'summary', 'select', 'input'].includes(e.tag) && vm.page.elements.some(b => b.tag === 'button' && within(b, e));
const isAroundControls = (vm, e, event) => (event === 'change' || event === 'input') && e.isHtml && !isControl(e) && vm.page.elements.some(c => isControl(c) && within(c, e));
function addDelegate(vm, e, f, isProperty, node, type) {
  const list = vm.delegates, mine = d => d.element === e && d.type === type && d.isProperty === isProperty, old = list.findIndex(d => mine(d) && (isProperty || d.value === f));
  if (f.k === 'null' && isProperty) { if (old >= 0) list.splice(old, 1); return; }
  if (f.k !== 'function' && f.k !== 'attribute') vm.fail(node, `This needs a function, but gets ${describe(f)}.`, 'Write () => name() or just the function name, without ().');
  if (old < 0) list.push({ element: e, value: f, isProperty, node, type }); else if (isProperty) list[old] = { ...list[old], value: f, node };
}
/** After the load: gives the buttons these listeners. The click goes from the button outwards. */
export function spreadDelegates(vm) {
  const depth = e => { let n = 0; for (let p = e; p; p = p.parent) n++; return n; };
  for (const d of [...vm.delegates].sort((a, b) => depth(b.element) - depth(a.element))) {
    d.covers = d.type === 'click' && !isAround(vm, d.element);
    if (d.covers) { coverWith(vm, d); continue; }
    if (d.type === 'click') for (const b of vm.page.elements) if (b.tag === 'button' && within(b, d.element)) {
      checkEvent(vm, b, 'click', d.node);
      listenersOf(vm, b, 'click').push({ value: d.value, node: d.node, type: 'click', around: d.element });
    }
    if (d.type !== 'click') for (const c of vm.page.elements) if (['input', 'textarea', 'select'].includes(c.tag) && within(c, d.element)) {
      if (/^(button|submit|reset|hidden|image)$/i.test(c.attrs.get('type') ?? '')) continue;
      if (!isControl(c)) vm.fail(c.offset, `An element around this <${c.tag}> listens to its changes, and those cannot be seen without JavaScript.`, 'Use checkboxes, radio buttons or a <select>.');
      control(vm, c, d.node);
      insertListener(listenersOf(vm, c, 'change'), { value: d.value, node: d.node, type: d.type, around: d.element });
    }
  }
}
/**
 * A click listener on an element that is no button, without buttons inside. The compiled page lays something over such
 * elements that can be clicked. A click hits the innermost element, so each one inside is a target of its own; the
 * model keeps only those that react differently from what is around them.
 */
const USED = new Set(['a', 'label', 'summary', 'input', 'select', 'textarea', 'iframe', 'video', 'audio', 'embed', 'object', 'area']);
const HAS_NO_INSIDE = new Set(['img', 'br', 'hr', 'wbr', 'input', 'canvas', 'progress', 'meter', 'svg', 'math', 'video', 'audio', 'iframe', 'object', 'embed', 'picture', 'select', 'textarea', 'option', 'optgroup', 'area', 'map', 'col', 'details', 'summary', 'fieldset', 'a', 'label']);
/** Between these and their cells there is nothing to click. */
export const TABLE_PARTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup']);
export const canBeCovered = e => e.isHtml && !HAS_NO_INSIDE.has(e.tag) && !TABLE_PARTS.has(e.tag) && e.tag !== 'html' && e.tag !== 'body';
const canCover = e => e.isHtml && e.tag !== 'button' && !HAS_NO_INSIDE.has(e.tag);
function coverWith(vm, d) {
  const e = d.element;
  for (let p = e.parent; p; p = p.parent) if (USED.has(p.tag) || p.tag === 'button') vm.fail(d.node, `This <${e.tag}> is inside a <${p.tag}>, which has clicks of its own.`, `Listen to the <${p.tag}>, or take the <${e.tag}> out of it.`);
  const inside = vm.page.elements.filter(x => x === e || within(x, e));
  const used = inside.find(x => USED.has(x.tag) || x.attrs.has('contenteditable'));
  if (used) vm.fail(d.node, `This <${e.tag}> listens to clicks, and there is a <${used.tag}> inside that has clicks of its own.`, `Put the listener on a part without the <${used.tag}>, or on a <button> next to it.`);
  for (const x of inside) {
    if (['script', 'style', 'template'].includes(x.tag)) continue;
    listenersOf(vm, x, 'click').push({ value: d.value, node: d.node, type: 'click', around: e, isProperty: d.isProperty });
    vm.page.covered.add(x);
  }
}

/** Every place in such an element where a click does not hit a button. */
export function besideButtons(vm) {
  const inButton = e => { for (let p = e; p; p = p.parent) if (p.tag === 'button') return true; return false; };
  return vm.delegates.filter(d => d.type === 'click' && !d.covers).flatMap(d => vm.page.elements.filter(e => (e === d.element || within(e, d.element)) && !inButton(e) && !['script', 'style', 'template'].includes(e.tag)).map(e => ({ ...d, target: e })));
}

/** element.onclick = f. There is one such place per element, and an onclick="" attribute uses it too. */
export function setListener(vm, e, event, value, node) {
  atLoad(vm, node);
  if (event === 'click' ? isAround(vm, e) || canCover(e) : isAroundControls(vm, e, event)) { addDelegate(vm, e, value.k === 'attribute' ? value : vm.resolve(value), true, node, event); return; }
  checkEvent(vm, e, event, node);
  const type = event;
  if (event === 'input') event = 'change';
  const list = listenersOf(vm, e, event), v = value.k === 'attribute' ? value : vm.resolve(value);
  const old = list.findIndex(x => x.isProperty && x.type === type);
  if (v.k === 'null') { if (old >= 0) list.splice(old, 1); return; }
  if (v.k !== 'function' && v.k !== 'attribute') vm.fail(node, `This needs a function, but gets ${describe(v)}.`, 'Write () => name() or just the function name, without ().');
  const entry = { value: v, isProperty: true, node, type };
  if (old >= 0) list[old] = entry; else insertListener(list, entry);
}
/** addEventListener(event, f, false) and { passive: true } change nothing here. The rest does. */
function checkOptions(vm, options, node) {
  const v = vm.resolve(options);
  if (v.k === 'undef' || v.k === 'null' || (v.k === 'bool' && isConst(v.node) && !v.node.value)) return;
  if (v.k === 'object' && v.keys.every((key, i) => key === 'passive' || fixedText(vm, v.items[i].value) === 'false')) return;
  const once = v.k === 'object' && v.keys.includes('once');
  vm.fail(node, once ? 'The option `once` is not supported.' : 'This listener option is not supported.', once ? 'Use a variable: let used = false; and in the handler: if (used) return; used = true;' : 'Remove the third argument.');
}
function addListener(vm, e, args, node) {
  atLoad(vm, node);
  if (args.length > 2) checkOptions(vm, args[2], node.arguments[2]);
  let event = eventName(vm, args, node);
  if (event === 'click' ? isAround(vm, e) || canCover(e) : isAroundControls(vm, e, event)) { addDelegate(vm, e, vm.resolve(args[1] ?? UNDEFINED), false, node, event); return; }
  checkEvent(vm, e, event, node);
  const f = vm.resolve(args[1] ?? UNDEFINED), type = event;
  // A checkbox, radio button or list reports `input` right before `change`.
  if (event === 'input') event = 'change';
  if (f.k !== 'function') vm.fail(node, `addEventListener needs a function, but gets ${describe(f)}.`, 'Write () => name() or just the function name, without ().');
  const list = listenersOf(vm, e, event);
  insertListener(list, { value: f, node, type });
}
function insertListener(list, entry) {
  if (!entry.isProperty && list.some(x => !x.isProperty && x.value === entry.value && x.type === entry.type && x.around === entry.around)) return;
  const at = entry.type === 'input' ? list.findIndex(x => x.type !== 'input') : -1;
  if (at < 0) list.push(entry); else list.splice(at, 0, entry);
}
function eventName(vm, args, node) {
  const v = args[0] && vm.asString(args[0]);
  if (v?.k !== 'str' || !isConst(v.node)) vm.fail(node, 'The name of the event must be a fixed text.', "Write addEventListener('click', ...).");
  return vm.strings[v.node.value];
}

// ---------------------------------------------------------------- finding elements

/** getElementsByClassName('a b') and getElementsByTagName('p'). JavaScript keeps these lists up to date, so only classes that never change will do. */
function findByName(vm, root, method, args, node) {
  const name = fixedText(vm, args[0] ?? UNDEFINED);
  if (name === null) vm.fail(node, 'The name must be a fixed text.', `Write ${method}('name').`);
  const names = name.split(/[ \t\n\f\r]+/).filter(Boolean), byClass = method === 'getElementsByClassName';
  if (byClass) for (const n of names) vm.liveClasses.set(n, node);
  const found = vm.page.elements.filter(e => (!root || within(e, root)) && (byClass ? names.length && names.every(n => e.classes.includes(n)) : name === '*' || e.tag === name.toLowerCase()));
  // The list would grow as the rest of the page loads.
  if (found.some(e => !isThere(vm, e))) vm.fail(node, 'Some of these elements come after this script.', 'Move the <script> to the end of <body>.');
  const list = vm.newArray(found.map(element), node.at);
  list.isList = true;
  list.isLive = true;                               // it has no forEach
  return list;
}

/** While a script runs, the elements after it do not exist yet. */
const isThere = (vm, e) => !vm.loading || e.madeAt !== undefined || e.offset < vm.loadedUpTo;

function selectorOf(vm, selector, node) {
  const text = fixedText(vm, selector ?? UNDEFINED);
  if (text === null) vm.fail(node, 'The selector must be a fixed text.', "Write closest('.card').");
  return parseSelector(text, message => vm.fail(node, message, 'Use simple selectors: tag, #id, .class, [data-x="1"], and spaces or > between them.'));
}
/** 0/1: does this selector fit this element at this moment? */
function fitsNow(vm, e, parsed, node) {
  const logic = { yes: vm.one, no: vm.zero, and: (x, y) => vm.and(x, y), or: (x, y) => vm.or(x, y), not: x => vm.not(x) };
  const hasClass = (x, name) => {
    vm.queriedClasses.add(name);
    const cell = vm.slots.get(`${x.key} class ${name}`);
    return cell ? vm.truthy(vm.read(cell), node) : vm.boolean(x.classes.includes(name)).node;
  };
  return matchCondition(e, parsed, logic, hasClass, x => live(vm, control(vm, x, node)));
}
function closest(vm, e, parsed, node) {
  const around = [];
  for (let x = e; x; x = x.parent) around.push(x);
  return around.reduceRight((rest, x) => vm.merge(fitsNow(vm, x, parsed, node), element(x), rest), { k: 'null', missing: 'No element around it matches. Check the selector.' });
}

function find(vm, root, selector, all, node) {
  const s = selector && vm.asString(vm.inside(selector, node.arguments[0]));
  if (s?.k !== 'str') vm.fail(node, 'The selector must be a fixed text.', "Write querySelector('#name').");
  const search = id => {
    const parsed = parseSelector(vm.strings[id], message => vm.fail(node, message, 'Use simple selectors: tag, #id, .class, [data-x="1"], :checked, and spaces or > between them.'));
    const found = [];
    for (const e of vm.page.elements) {
      if (!isThere(vm, e)) continue;
      if (root && !within(e, root)) continue;
      const when = fitsNow(vm, e, parsed, node), d = vm.decide(when);
      if (d !== 0) found.push({ element: e, when: d ? vm.one : when });
      if (d && !all) break;
    }
    const isSure = found.every(x => x.when === vm.one);
    if (all && !isSure) return picked(vm, found.map(x => ({ when: x.when, value: element(x.element) })), true);
    if (all) { const list = vm.newArray(found.map(x => element(x.element)), node.at); list.isList = true; return list; }
    if (!found.length) return missing(vm, `No element matches "${vm.strings[id]}".`, node, e => vm.page.elements.includes(e) && matches(e, parsed, (x, name) => x.classes.includes(name)));
    // One radio button of a group is always chosen, if one was at the start.
    const sure = found.at(-1).when === vm.one || isWholeRadioGroup(vm, found.map(x => x.element), parsed);
    const nothing = mixed([{ when: vm.one, value: NULL, outside: { node, message: `This finds nothing when no element matches "${vm.strings[id]}" at that moment. JavaScript would then stop with an error; the compiled page goes on.`, hint: 'If that can happen, check it: const x = document.querySelector(...); if (x) ...' } }]);
    return found.reduceRight((rest, x, i) => vm.merge(sure && i === found.length - 1 ? vm.one : x.when, element(x.element), rest), nothing);
  };
  return vm.mapChoices(s.node, search) ?? vm.fail(node, 'The compiler cannot tell which element this finds.', 'Put the elements in an array at the top, and use the array here.');
}
function isWholeRadioGroup(vm, found, parsed) {
  const name = found[0].attrs.get('name');
  const isRadio = e => e.tag === 'input' && (e.attrs.get('type') ?? '').toLowerCase() === 'radio' && e.attrs.get('name') === name;
  return Boolean(name) && found.every(isRadio) && parsed.length === 1 && parsed[0].at(-1).parts.every(p => ['checked', 'tag', 'attribute'].includes(p.type)) &&
    vm.page.elements.filter(isRadio).length === found.length && found.some(e => e.attrs.has('checked'));
}
// ---- lists of a length that is not known: what filter() leaves, and what querySelectorAll('.on') finds

/** `items` are { when, value }: each is in the list or not. Such a list can be used at once, but not be remembered. */
const picked = (vm, items, isList = false) => {
  const possible = items.map(x => ({ ...x, decided: vm.decide(x.when) })).filter(x => x.decided !== 0);
  return { k: 'picked', id: vm.nextId++, isList, items: possible.map(({ when, value, decided }) => ({ when: decided ? vm.one : when, value })) };
};
const countOf = (vm, items) => items.reduce((sum, x) => vm.graph.op('+', sum, x.when), vm.zero);

function readPicked(vm, list, name, key, node) {
  if (name === 'length') return num(countOf(vm, list.items));
  const i = name === null ? vm.toNumber(key, node.property ?? node, 'an index') : null;
  if (i && isConst(i) && i.value === 0) {
    const empty = mixed([{ when: vm.one, value: UNDEFINED, outside: { node, message: `\`${vm.code(node)}\` is undefined when the list is empty, and then the next step goes wrong.`, hint: 'Check the length first: if (list.length > 0).' } }]);
    return list.items.reduceRight((rest, x) => vm.merge(x.when, x.value, rest), empty);
  }
  failPicked(vm, name === null ? 'an index other than 0' : `\`${name}\``, node);
}
const failPicked = (vm, what, node) => vm.fail(node, `How many items this list has changes while the page runs, so ${what} is not supported on it.`, 'Supported: length, [0], forEach, map, filter, some, every, find, includes, reduce, join. Or loop over the whole list, with if inside.');

function pickedMethod(vm, list, name, args, node) {
  const { items } = list;
  if (list.isList && name !== 'forEach') failPicked(vm, `\`${name}\``, node);
  // Calls f for every item that is there, each on its own path. The second argument counts only those.
  const each = f => {
    let count = vm.zero;
    for (const x of items) {
      if (x.when !== vm.one) vm.enter(x.when);
      f(x, num(count));
      if (x.when !== vm.one) vm.leave();
      count = vm.graph.op('+', count, x.when);
    }
  };
  const call = (value, i) => vm.resolve(vm.call(args[0] ?? UNDEFINED, [value, i], node));
  switch (name) {
    case 'forEach': each((x, i) => { call(x.value, i); }); return UNDEFINED;
    case 'map': { const out = []; each((x, i) => { out.push({ when: x.when, value: call(x.value, i) }); }); return picked(vm, out); }
    case 'filter': { const out = []; each((x, i) => { out.push({ when: x.when, value: x.value, also: vm.truthy(call(x.value, i), node) }); }); return picked(vm, out.map(x => ({ value: x.value, when: vm.and(x.when, x.also) }))); }
    case 'some': case 'every': case 'find': {
      if (args[0]?.k === 'function') { let changes = false; walk(args[0].node, n => { if (/^(Assignment|Update)Expression$/.test(n.type)) changes = true; }); if (changes) failPicked(vm, `\`${name}\` with a function that changes something`, node); }
      const hits = [];
      each((x, i) => { hits.push([x, vm.truthy(call(x.value, i), node)]); });
      if (name === 'every') return bool(vm.not(hits.reduce((sum, [x, hit]) => vm.or(sum, vm.and(x.when, vm.not(hit))), vm.zero)));
      if (name === 'some') return bool(hits.reduce((sum, [x, hit]) => vm.or(sum, vm.and(x.when, hit)), vm.zero));
      return hits.reduceRight((rest, [x, hit]) => vm.merge(vm.and(x.when, hit), x.value, rest), UNDEFINED);
    }
    case 'includes': return bool(items.reduce((sum, x) => vm.or(sum, vm.and(x.when, vm.same(x.value, args[0] ?? UNDEFINED, node, true))), vm.zero));
    case 'reduce': {
      if (args.length < 2) vm.fail(node, 'reduce needs a starting value for a list that can be empty.', 'Write .reduce(f, 0).');
      let total = args[1];
      each((x, i) => {
        const next = vm.resolve(vm.call(args[0], [total, x.value, i], node));
        total = vm.merge(x.when, next, total);
      });
      return vm.resolve(total);
    }
    case 'join': {
      const separator = args[0] ? vm.toText(args[0], node) : { t: 'lit', s: ',' }, nothing = { t: 'lit', s: '' };
      const parts = [];
      let before = vm.zero;                         // is there an item in front?
      for (const x of items) {
        const shown = vm.toText(vm.perAlternative(x.value, v => (v.k === 'undef' || v.k === 'null' ? vm.string('') : v)), node);
        parts.push(vm.selectText(vm.and(x.when, before), separator, nothing), vm.selectText(x.when, shown, nothing));
        before = vm.or(before, x.when);
      }
      return vm.textValue(vm.joinText(parts));
    }
  }
  failPicked(vm, `\`${name}\``, node);
}

function byId(vm, argument, node) {
  const s = argument && vm.asString(vm.inside(argument, node.arguments[0]));
  if (!s || s.k === 'num') vm.fail(node, 'getElementById needs the id as text.', "Write getElementById('name').");
  const search = id => {
    const name = vm.strings[id];
    const e = vm.page.elements.find(x => x.id === name && name);
    if (e && isThere(vm, e)) return element(e);
    return missing(vm, `There is no element with id "${name}".`, node, x => x.id === name && name);
  };
  return (s.k === 'str' && vm.mapChoices(s.node, search)) || vm.fail(node, 'The compiler cannot tell which element this finds.', 'Put the elements in an array at the top, and use the array here.');
}
/** null, with an explanation in case it gets used. */
function missing(vm, message, node, test) {
  const later = vm.page.elements.some(test);
  return { k: 'null', missing: later ? 'The element comes after this script. Move the <script> to the end of <body>.' : `${message} Check the spelling.` };
}

// ---------------------------------------------------------------- calls

const ONLY_READS = new Set(['forEach', 'map', 'some', 'every', 'find', 'findIndex', 'filter', 'reduce', 'includes', 'indexOf', 'join', 'slice', 'concat']);

/**
 * After `if (x) list = list.map(...)` the variable holds one of two arrays. Handling each separately would double
 * the work every time, so methods that only read see one array whose items are the merged items.
 */
function mergedArray(vm, value) {
  const list = value.alternatives;
  if (!list.every(x => x.value.k === 'array' && !x.value.isList && x.value.items.length === list[0].value.items.length)) return null;
  const items = list[0].value.items.map((_, i) => ({ get value() { return list.reduce((rest, x) => vm.merge(x.when, vm.read(x.value.items[i]), rest), UNSET); } }));
  return { k: 'array', items, parts: list.map(x => x.value) };
}

export function callMethod(vm, { object, key }, node, scope, args) {
  const whole = vm.notMissing(object, node.callee.object, 'a method of it is called'), method = nameOf(vm, key);
  const merged = whole.k === 'mixed' && ONLY_READS.has(method) && mergedArray(vm, whole);
  if (merged) return arrayMethod(vm, merged, method, args, node, whole);
  return vm.each(whole, o => {
    const name = nameOf(vm, key);
    switch (o.k) {
      case 'array': return arrayMethod(vm, o, name, args, node);
      case 'object': return objectMethod(vm, o, name, key, args, node);
      case 'inner': return innerMethod(vm, o.target, name, args, node);
      case 'picked': return pickedMethod(vm, o, name, args, node);
      case 'element': return elementMethod(vm, o.element, name, args, node);
      case 'member':
        if (o.name === 'classList') return classMethod(vm, o.element, name, args, node);
        if (o.name === 'style') return styleMethod(vm, o.element, name, args, node);
        return readOne(vm, o, key, node.callee);
      case 'native': return nativeMethod(vm, o.name, name, args, node, scope);
      case 'num': case 'bool': return numberMethod(vm, o, name, args, node);
      case 'str': case 'text': return stringMethod(vm, o, name, args, node);
      case 'event':
        if (/^stop/.test(name) && o.travels) vm.fail(node, `\`event.${name}()\` is not supported here, because an element around this button listens too.`, 'Use one listener, and decide in it what to do.');
        // Nothing happens by itself after these events, and nobody else listens.
        if (['preventDefault', 'stopPropagation', 'stopImmediatePropagation'].includes(name) && (name !== 'stopImmediatePropagation' || !o.shared)) return UNDEFINED;
        vm.fail(node, `\`event.${name}()\` is not supported.`, 'Remove it.'); break;
      case 'stale': return o;
    }
    return vm.call(readOne(vm, o, key, node.callee), args, node);
  });
}

function objectMethod(vm, object, name, key, args, node) {
  if (name === 'hasOwnProperty' && !object.keys.includes(name)) {
    const choices = keyChoices(vm, object, args[0] ?? UNDEFINED) ?? failKey(vm, key, node.arguments[0] ?? node);
    return bool(choices.reduce((sum, [k, when]) => (object.keys.includes(k) ? vm.or(sum, when) : sum), vm.zero));
  }
  return vm.call(readObject(vm, object, key, node.callee), args, node, object);
}

/** event.target of a button with elements inside: which one it is depends on where the person clicked. */
function innerMethod(vm, target, name, args, node) {
  if (name === 'closest') {
    return vm.each(target, ({ element: e }) => {
      const selector = selectorOf(vm, args[0], node), inside = vm.page.elements.filter(x => within(x, e));
      if (inside.some(x => fitsNow(vm, x, selector, node) !== vm.zero)) vm.fail(node, 'This can find an element inside the button.', 'Use event.currentTarget.');
      return closest(vm, e, selector, node);
    });
  }
  vm.fail(node.callee, '`event.target` can be an element inside the button.', "Use event.currentTarget, or event.target.closest('button').");
}

function elementMethod(vm, e, name, args, node) {
  switch (name) {
    case 'addEventListener': addListener(vm, e, args, node); return UNDEFINED;
    case 'removeEventListener': vm.fail(node, '`removeEventListener` is not supported.', 'Keep the listener, and use a variable to decide whether it does anything.'); break;
    case 'querySelector': return find(vm, e, args[0], false, node);
    case 'querySelectorAll': return find(vm, e, args[0], true, node);
    case 'getElementsByClassName': case 'getElementsByTagName': return findByName(vm, e, name, args, node);
    case 'closest': return closest(vm, e, selectorOf(vm, args[0], node), node);
    case 'matches': return bool(fitsNow(vm, e, selectorOf(vm, args[0], node), node));
    case 'hasAttribute': {
      const attribute = fixedText(vm, args[0] ?? UNDEFINED)?.toLowerCase() ?? '';
      if (!/^data-|^id$/.test(attribute)) vm.fail(node, 'Only data- attributes and the id can be read.', 'Use element.dataset.name.');
      return vm.boolean(e.attrs.has(attribute));
    }
    case 'getAttribute': {
      const s = args[0] && vm.asString(args[0]);
      const attribute = s?.k === 'str' && isConst(s.node) ? vm.strings[s.node.value].toLowerCase() : '';
      if (!/^data-|^id$/.test(attribute)) vm.fail(node, 'Only data- attributes and the id can be read.', 'Use element.dataset.name.');
      return e.attrs.has(attribute) ? vm.string(e.attrs.get(attribute)) : NULL;
    }
    case 'setAttribute': case 'removeAttribute': case 'toggleAttribute': {
      const attribute = fixedText(vm, args[0] ?? UNDEFINED), value = name === 'removeAttribute' ? null : fixedText(vm, args[1] ?? UNDEFINED);
      if (name !== 'toggleAttribute' && attribute !== null && (name === 'removeAttribute' || value !== null) && writeAttribute(vm, e, attribute, value, node)) return UNDEFINED;
      vm.fail(node, `\`${name}\` is not supported.`, 'Use .hidden, .disabled or classList.toggle.'); break;
    }
    case 'appendChild': case 'append': case 'prepend': {
      const children = args.map((a, i) => {
        const v = vm.resolve(a);
        if (v.k === 'element') return v.element;
        const s = name === 'appendChild' || v.k === 'newtext' ? v.s ?? null : fixedText(vm, v);
        return s ?? vm.fail(node.arguments[i] ?? node, `\`${name}\` needs an element${name === 'appendChild' ? '' : ' or a fixed text'}, but gets ${describe(v)}.`, 'Make it with document.createElement first.');
      });
      append(vm, e, children, name === 'prepend', node);
      return name === 'appendChild' ? args[0] : UNDEFINED;
    }
    case 'insertAdjacentHTML': {
      const where = fixedText(vm, args[0] ?? UNDEFINED)?.toLowerCase(), html = fixedText(vm, args[1] ?? UNDEFINED);
      if (!isBuilding(vm) || html === null || !['beforeend', 'afterbegin'].includes(where)) vm.fail(node, "`insertAdjacentHTML` is only supported while the page loads, with 'beforeend' or 'afterbegin' and a fixed text.", 'Put all elements in the HTML, and show or hide them with .hidden.');
      buildHtml(vm, e, html, where === 'beforeend' ? 'last' : 'first', node);
      return UNDEFINED;
    }
    case 'remove': case 'insertBefore': case 'replaceChildren': case 'removeChild':
      vm.fail(node, `\`${name}\` is not supported: elements cannot be added or removed.`, 'Put all elements in the HTML, and show or hide them with .hidden.'); break;
    case 'focus': case 'blur': case 'scrollIntoView': case 'select':
      vm.fail(node, `\`${name}()\` is not supported.`, 'Leave it out: without JavaScript only the person moves the focus and scrolls.'); break;
    case 'click': vm.fail(node, '`click()` is not supported.', 'Call the handler function directly.'); break;
  }
  vm.fail(node, `\`${name}()\` on an element is not supported.`, 'Supported: addEventListener, querySelector, querySelectorAll, getAttribute, classList.');
}

function classMethod(vm, e, method, args, node) {
  if (!['add', 'remove', 'toggle', 'contains', 'replace'].includes(method)) vm.fail(node, `\`classList.${method}\` is not supported.`, 'Use classList.add, remove, toggle, replace or contains.');
  let lastResult = UNDEFINED;
  if (method === 'replace') {
    if (args.length !== 2) vm.fail(node, 'classList.replace needs two names.', "Write classList.replace('old', 'new').");
    const had = classMethod(vm, e, 'contains', [args[0]], node);
    const swap = () => { classMethod(vm, e, 'remove', [args[0]], node); classMethod(vm, e, 'add', [args[1]], node); };
    const isOn = vm.truthy(had, node), d = vm.decide(isOn);
    if (d === undefined) { vm.enter(isOn); swap(); vm.leave(); } else if (d) swap();
    return had;
  }
  const list = (method === 'toggle' || method === 'contains' ? args.slice(0, 1) : args);
  const names = list.map((a, i) => {
    const s = vm.asString(vm.inside(a, node.arguments[i]?.type === 'SpreadElement' ? node : node.arguments[i] ?? node)), ids = s.k === 'str' && vm.choices(s.node);
    if (!ids) vm.fail(node.arguments[i] ?? node, 'The compiler cannot tell which class this is.', "Use one classList.toggle('name', condition) for each class.");
    if (isConst(s.node)) return vm.strings[s.node.value];
    // One of a few names: handle each on its own path.
    let result = UNSET;
    for (const id of ids) {
      const when = vm.equal(s.node, vm.graph.constant(id)), d = vm.decide(when);
      if (d === 0) continue;
      if (d === undefined) vm.enter(when);
      result = vm.merge(when, classMethod(vm, e, method, [vm.string(vm.strings[id]), ...(method === 'toggle' ? args.slice(1) : [])], node), result);
      if (d === undefined) vm.leave();
    }
    return { result };
  }).filter(name => { if (typeof name === 'string') return true; if (name.result !== UNSET) lastResult = name.result; return false; });
  if (list.length && !names.length) return lastResult;
  if (method !== 'contains' && names.length === list.length && names.every(n => n && !/[ \t\n\f\r]/.test(n)) && isOpen(vm, e)) {
    const force = args[1] && method === 'toggle' ? vm.truthy(args[1], node) : null;
    const on = method === 'add' || (method === 'toggle' && (force ? (isConst(force) ? Boolean(force.value) : null) : !e.classes.includes(names[0])));
    if (on !== null && writeClasses(vm, e, names, method, on)) return method === 'toggle' ? vm.boolean(on) : UNDEFINED;
  }
  if (!names.length) vm.fail(node, `classList.${method} needs a class name.`, "Write classList.toggle('name', condition).");
  for (const name of names) if (!name || /[ \t\n\f\r]/.test(name)) vm.fail(node, `"${name}" is not one class name.`, 'Use one name, without spaces.');
  if (method !== 'contains') for (const name of names) changeClass(vm, e, name, node);
  const cell = classSlot(vm, e, names[0], node);
  if (method === 'contains') return vm.read(cell);
  if (method === 'toggle') {
    // toggle('x', undefined) is a plain toggle.
    const force = args[1] && vm.resolve(args[1]).k !== 'undef' ? vm.truthy(args[1], node.arguments[1]) : vm.not(vm.truthy(vm.read(cell), node));
    writeSlot(vm, cell, bool(force), node);
    return bool(force);
  }
  for (const name of names) writeSlot(vm, classSlot(vm, e, name, node), vm.boolean(method === 'add'), node);
  return UNDEFINED;
}

function nativeMethod(vm, object, name, args, node, scope) {
  switch (object) {
    case 'Math': return callMath(vm, name, args, node);
    case 'Object': return objectFunction(vm, name, args, node);
    case 'Number': {
      const v = vm.resolve(args[0] ?? UNDEFINED);
      if (name === 'isNaN') return vm.boolean(false);
      if ((name === 'isInteger' || name === 'isFinite') && v.k !== 'mixed') {
        if (v.k !== 'num') return vm.boolean(false);
        if (name === 'isFinite') return vm.boolean(true);
        return vm.isWhole(v.node) ? vm.boolean(true) : bool(vm.equal(vm.graph.op('floor', v.node), v.node));
      }
      if (name === 'parseInt' || name === 'parseFloat') return callNative(vm, { name }, args, node);
      break;
    }
    case 'console': vm.warn(node, `console.${name} is left out of the compiled page.`, 'Remove it, or show the value in an element.'); return UNDEFINED;
    case 'Array':
      if (name === 'from') return arrayFrom(vm, node, scope);
      if (name === 'isArray') return vm.boolean(vm.resolve(args[0]).k === 'array' && !vm.resolve(args[0]).isList);
      break;
    case 'document': case 'window':
      if (name === 'addEventListener') {
        const event = eventName(vm, args, node);
        if (event === 'load' || (event === 'DOMContentLoaded')) { atLoad(vm, node); vm.whenLoaded.push(vm.resolve(args[1] ?? UNDEFINED)); return UNDEFINED; }
        if (event === 'click' && object === 'document') { addListener(vm, vm.page.elements.find(e => e.tag === 'html'), args, node); return UNDEFINED; }
        vm.fail(node, `Listening for \`${event}\` on the whole page is not supported.`, event === 'resize' ? 'Use @media in CSS.' : event === 'scroll' ? 'Use CSS, for example position: sticky.' : EVENT_HINTS[event] ?? 'Use buttons: each one can have its own click handler.');
      }
      if (object === 'window') return vm.call(readNative(vm, { name: 'window' }, name, node), args, node);
      if (name === 'getElementById') return byId(vm, args[0], node);
      if (name === 'querySelector') return find(vm, null, args[0], false, node);
      if (name === 'querySelectorAll') return find(vm, null, args[0], true, node);
      if (name === 'getElementsByClassName' || name === 'getElementsByTagName') return findByName(vm, null, name, args, node);
      if (name === 'createElement') return element(createElement(vm, fixedText(vm, args[0] ?? UNDEFINED), node));
      if (name === 'createDocumentFragment') return element(createFragment(vm, node));
      if (name === 'createTextNode' && isBuilding(vm) && fixedText(vm, args[0] ?? UNDEFINED) !== null) return { k: 'newtext', s: fixedText(vm, args[0]) };
      if (/^create/.test(name)) vm.fail(node, `\`${name}\` is not supported: elements cannot be added.`, 'Put all elements in the HTML, and show or hide them with .hidden.');
      vm.fail(node, `\`document.${name}\` is not supported.`, 'Use getElementById or querySelector.');
  }
  vm.fail(node, `\`${object}.${name}\` is not supported.`, 'See the list of supported features.');
}
function readNative(vm, object, name, node) {
  if (object.name === 'window') {
    const builtin = vm.builtins.get(name);
    if (builtin) return builtin;
    vm.fail(node, `\`window.${name}\` is not supported.`, hintForGlobal(name) ?? 'Use the variable by its own name, declared with let.');
  }
  if (object.name === 'document') {
    if (name === 'body' || name === 'documentElement') return element(vm.page.elements.find(e => e.tag === (name === 'body' ? 'body' : 'html')));
    vm.fail(node, `\`document.${name}\` is not supported.`, 'Use getElementById or querySelector.');
  }
  if (object.name === 'Math' && MATH_CONSTANTS.has(name)) return vm.number(Math[name]);
  if (object.name === 'Math' && !(name in MATH) && name !== 'random') callMath(vm, name, [], node);
  vm.fail(node, `\`${object.name}.${name}\` is not supported here.`, 'Call it directly.');
}

/** Number(...), String(...), setInterval(...) and so on. */
export function callNative(vm, f, args, node) {
  const [value] = args;
  switch (f.name) {
    case 'Number': return value ? vm.parseNumber(value, node.arguments[0]) : vm.number(0);
    case 'parseInt': {
      if (args.length > 1 && !(args[1].k === 'num' && args[1].node.value === 10)) vm.fail(node, 'parseInt is only supported for ordinary (base 10) numbers.', 'Write parseInt(text) or parseInt(text, 10).');
      const n = vm.parseNumber(value ?? UNDEFINED, node.arguments[0] ?? node, s => parseInt(s, 10));
      return num(vm.isWhole(n.node) ? n.node : vm.graph.op('trunc', n.node));
    }
    case 'String': return value ? vm.textValue(vm.toText(value, node.arguments[0])) : vm.string('');
    case 'Boolean': return bool(value ? vm.truthy(value, node) : vm.zero);
    case 'parseFloat': return vm.parseNumber(value ?? UNDEFINED, node.arguments[0] ?? node, parseFloat);
    case 'isNaN': vm.toNumber(value ?? UNDEFINED, node.arguments[0] ?? node); return vm.boolean(false);
    case 'structuredClone': return deepCopy(vm, value ?? UNDEFINED, node);
    case 'setInterval': return startTimer(vm, args, node);
    case 'clearInterval': vm.callNode = node; return stopTimer(vm, args);
    case 'Array': return emptyArray(vm, args, node);
  }
  vm.fail(node, `\`${f.name}\` cannot be called like this.`, 'See the list of supported features.');
}

function deepCopy(vm, value, node) {
  const seen = new Map();
  const copy = v => {
    const x = vm.resolve(v);
    if (isScalar(x) || x.k === 'undef' || x.k === 'null' || x.k === 'text') return x;
    if (!isContainer(x) || x.isList) vm.fail(node, `${describe(x)[0].toUpperCase()}${describe(x).slice(1)} cannot be copied.`, 'Copy only numbers, texts, arrays and objects.');
    if (seen.has(x)) return seen.get(x);
    const out = x.k === 'array' ? vm.newArray(x.items.map(c => copy(vm.read(c))), node.at) : vm.newObject(x.keys.map((key, i) => [key, copy(vm.read(x.items[i]))]), node.at);
    seen.set(x, out);
    return out;
  };
  return copy(value);
}

export function construct(vm, node, scope) {
  if (node.callee.type === 'Identifier' && node.callee.name === 'Array' && !scope.find('Array')) return emptyArray(vm, vm.args(node, scope), node);
  if (node.callee.type === 'Identifier' && ['Date', 'Map', 'Set', 'Promise'].includes(node.callee.name)) vm.evaluate(node.callee, scope);
  vm.fail(node, `\`new ${vm.code(node.callee)}\` is not supported.`, 'Use an object with functions in it: const game = { n: 0, add() { this.n++; } };');
}
function emptyArray(vm, args, node) {
  if (args.length !== 1 || args[0].k !== 'num') return vm.newArray(args, node.at);
  return vm.newArray(Array.from({ length: fixedLength(vm, args[0], node) }, () => UNDEFINED), node.at);
}
function fixedLength(vm, value, node) {
  const v = vm.resolve(value);
  if (v.k !== 'num' || !isConst(v.node) || !Number.isInteger(v.node.value) || v.node.value < 0 || v.node.value > 5000) {
    vm.fail(node, 'The length of an array must be a fixed number, at most 5000.', 'Write a number, such as Array(9).fill(0).');
  }
  return v.node.value;
}

function arrayFrom(vm, node, scope) {
  const [source, callback] = node.arguments;
  let values;
  if (source?.type === 'ObjectExpression') {
    const p = source.properties[0];
    if (source.properties.length !== 1 || p.key?.name !== 'length' || p.computed) vm.fail(source, 'Only { length: n } is supported here.', 'Write Array.from({ length: 9 }, () => 0).');
    values = Array.from({ length: fixedLength(vm, vm.evaluate(p.value, scope), source) }, () => UNDEFINED);
  } else values = vm.itemsOf(source ? vm.evaluate(source, scope) : UNDEFINED, source ?? node);
  if (!callback) return vm.newArray(values, node.at);
  const f = vm.evaluate(callback, scope);
  return vm.newArray(values.map((v, i) => vm.call(f, [v, vm.number(i)], node)), node.at);
}

function callMath(vm, name, args, node) {
  if (name === 'random') return random(vm);
  if (name === 'pow') return vm.binary('**', args[0] ?? UNDEFINED, args[1] ?? UNDEFINED, { ...node, left: node.arguments[0] ?? node, right: node.arguments[1] ?? node });
  if (name === 'sign') {
    const x = vm.toNumber(args[0] ?? UNDEFINED, node.arguments[0] ?? node);
    return num(vm.graph.op('-', vm.graph.op('lt', vm.zero, x), vm.graph.op('lt', x, vm.zero)));
  }
  if (!(name in MATH)) vm.fail(node, `\`Math.${name}\` is not supported.`, name === 'sqrt' ? 'For a distance, compare squares: x * x + y * y < 100. For small whole numbers, use a table of answers.' : 'Supported: floor, ceil, trunc, round, abs, sign, min, max, pow with a small fixed power, random, PI.');
  if (!args.length) vm.fail(node, `Math.${name} needs a number.`, `Write Math.${name}(x).`);
  const numbers = (MATH[name] === 1 ? args.slice(0, 1) : args).map((a, i) => vm.toNumber(a, node.arguments[i]?.type === 'SpreadElement' ? node : node.arguments[i] ?? node));
  if (MATH[name] === 2) return num(numbers.reduce((a, b) => vm.graph.op(name, a, b)));
  // Rounding a whole number changes nothing.
  return num(name !== 'abs' && vm.isWhole(numbers[0]) ? numbers[0] : vm.graph.op(name, numbers[0]));
}

/** seed = (seed * 1103 + 12345) % 99991, and the result is seed / 99991. */
function random(vm) {
  const g = vm.graph;
  const next = g.op('rem', g.op('+', g.op('*', vm.read(vm.seedCell()).node, g.constant(RANDOM.multiply)), g.constant(RANDOM.add)), g.constant(RANDOM.modulo));
  vm.assign(vm.seedCell(), num(next));
  return num(g.op('/', next, g.constant(RANDOM.modulo)));
}

// ---------------------------------------------------------------- arrays and strings

function arrayMethod(vm, array, name, args, node, self = array) {
  const { items } = array;
  const values = () => items.map(cell => vm.read(cell));
  const callback = (value, i) => vm.call(args[0] ?? UNDEFINED, [value, vm.number(i), self], node);
  const fresh = list => vm.newArray(list, node.at);
  if (array.isList && (name !== 'forEach' || array.isLive)) vm.fail(node, `\`${name}\` does not exist on a list of elements.`, 'Copy it first: [...list].');
  switch (name) {
    case 'forEach': { const n = items.length; for (let i = 0; i < n; i++) callback(vm.read(items[i]), i); return UNDEFINED; }
    case 'map': { const n = items.length, out = []; for (let i = 0; i < n; i++) out.push(callback(vm.read(items[i]), i)); return fresh(out); }
    case 'some': case 'every': case 'find': case 'findIndex': return search(vm, array, name, callback, node);
    case 'filter': {
      const kept = [];
      for (let i = 0, n = items.length; i < n; i++) { const value = vm.read(items[i]); kept.push({ value, when: vm.truthy(callback(value, i), node) }); }
      const list = picked(vm, kept);
      return list.items.every(x => x.when === vm.one) ? fresh(list.items.map(x => x.value)) : list;
    }
    case 'reduce': {
      let i = 0, total = args[1];
      if (!total) { if (!items.length) vm.fail(node, 'reduce needs a starting value for an empty array.', 'Write .reduce(f, 0).'); total = vm.read(items[i++]); }
      for (const n = items.length; i < n; i++) total = vm.resolve(vm.call(args[0], [total, vm.read(items[i]), vm.number(i), self], node));
      return total;
    }
    case 'includes': return bool(values().reduce((sum, v) => vm.or(sum, vm.same(v, args[0] ?? UNDEFINED, node, true)), vm.zero));
    case 'indexOf': return num(values().reduceRight((rest, v, i) => vm.select(vm.same(v, args[0] ?? UNDEFINED, node, true), vm.graph.constant(i), rest), vm.graph.constant(-1)));
    case 'join': {
      const separator = args[0] ? vm.toText(args[0], node) : { t: 'lit', s: ',' };
      return vm.textValue(vm.joinText(values().flatMap((v, i) => {
        const shown = vm.perAlternative(v, x => (x.k === 'undef' || x.k === 'null' ? vm.string('') : x));
        return i ? [separator, vm.toText(shown, node)] : [vm.toText(shown, node)];
      })));
    }
    case 'slice': {
      const bounds = args.map(a => vm.resolve(a));
      if (bounds.some(b => b.k !== 'num' || !isConst(b.node))) vm.fail(node, 'slice needs fixed numbers.', 'Use a for loop with if.');
      return fresh(values().slice(...bounds.map(b => b.node.value)));
    }
    case 'concat': return fresh([...values(), ...args.flatMap(a => (vm.resolve(a).k === 'array' && !vm.resolve(a).isList ? vm.itemsOf(a, node) : [a]))]);
    case 'fill':
      if (args.length > 1) vm.fail(node, 'fill with a start or end is not supported.', 'Use a for loop.');
      if (args[0] && isContainer(args[0]) && items.length > 1) vm.fail(node, `fill puts the same ${args[0].k} in every place.`, args[0].k === 'array' ? 'Use Array.from({ length: n }, () => [...]).' : 'Use Array.from({ length: n }, () => ({ ... })).');
      failFrozen(vm, array, node);
      for (const cell of items) vm.store(cell, args[0] ?? UNDEFINED, node);
      return array;
    case 'at': {
      const i = vm.toNumber(args[0] ?? vm.number(0), node.arguments[0] ?? node, 'an index');
      const place = vm.select(vm.graph.op('lt', i, vm.zero), vm.graph.op('+', i, vm.graph.constant(items.length)), i);
      return readIndex(vm, array, items, num(place), { property: node.arguments[0] ?? node, at: node.at, object: node });
    }
    case 'lastIndexOf': return num(values().reduce((rest, v, i) => vm.select(vm.same(v, args[0] ?? UNDEFINED, node, true), vm.graph.constant(i), rest), vm.graph.constant(-1)));
    case 'toString': return arrayMethod(vm, array, 'join', [], node);
    case 'entries': return fresh(values().map((v, i) => vm.newArray([vm.number(i), v], node.at)));
    case 'keys': return fresh(items.map((_, i) => vm.number(i)));
    case 'values': return fresh(values());
    case 'flat': case 'flatMap': {
      if (name === 'flat' && args.length) vm.fail(node, 'flat with a depth is not supported.', 'Write .flat().');
      const list = name === 'flat' ? values() : values().map((v, i) => vm.resolve(callback(v, i)));
      return fresh(list.flatMap(v => {
        const x = vm.resolve(v);
        if (x.k === 'mixed' && x.alternatives.some(a => a.value.k === 'array')) return vm.itemsOf(mergedArray(vm, x) ?? x, node);
        return x.k === 'array' && !x.isList ? x.items.map(cell => vm.read(cell)) : [x];
      }));
    }
    case 'reverse': {
      failFrozen(vm, array, node);
      const list = values().reverse();
      items.forEach((cell, i) => vm.store(cell, list[i], node));
      return self;
    }
    case 'toReversed': return fresh(values().reverse());
    case 'toSorted': case 'sort': {
      if (name === 'sort') failFrozen(vm, array, node);
      const list = sorted(vm, values(), args[0], node);
      if (name === 'toSorted') return fresh(list);
      items.forEach((cell, i) => vm.store(cell, list[i], node));
      return self;
    }
    case 'push':
      failFrozen(vm, array, node);
      if (!canGrow(vm, array)) failGrow(vm, node);
      for (const value of args) vm.addItem(array, value, node.at);
      return vm.number(items.length);
  }
  return readOne(vm, array, { k: 'name', name }, node.callee);          // explains what to write instead
}

const MOST_SORTED = 12;
/** Neighbours change places until everything is in order. Equal items keep their order, as in JavaScript. */
function sorted(vm, list, compare, node) {
  if (list.some(v => vm.decide(vm.isMissing(v, false)) !== 0)) vm.fail(node, 'Sorting a list with undefined in it is not supported.', 'Give every place a value.');
  if (!compare || vm.resolve(compare).k === 'undef') {
    const texts = list.map(v => (isScalar(vm.asString(v)) ? fixedText(vm, v) : null));
    if (texts.includes(null)) vm.fail(node, 'Without a function, sort puts numbers in the order of their text: 10 before 9. Here that is only supported for values that never change.', 'Write list.sort((a, b) => a - b).');
    return list.map((v, i) => [v, texts[i]]).sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)).map(x => x[0]);
  }
  // Browsers compare in an order of their own, so the function must do nothing but compare, and say 0 for equal items.
  const f = vm.resolve(compare), seedBefore = vm.seed?.value;
  const asNumber = (a, b) => {
    const order = vm.resolve(vm.call(f, [a, b], node));
    if (order.k !== 'num') vm.fail(node, `The function for sort must give a number, but gives ${describe(order)}.`, 'Write list.sort((a, b) => a - b).');
    return order.node;
  };
  const isZero = n => (isConst(n) ? n.value === 0 : n.op === '-' ? n.args[0] === n.args[1] : n.op === 'sel' && isZero(n.args[1]) && isZero(n.args[2]));
  let changes = false;
  if (f.node) walk(f.node, n => { if (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') changes = true; });
  const isPure = !changes && list.every(v => isZero(asNumber(v, v)));
  if (vm.seed?.value !== seedBefore) vm.fail(node, 'Sorting with Math.random() is not supported: every browser gives another result.', 'Shuffle with a loop: for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }');
  if (!isPure) vm.fail(node, 'The function for sort must give 0 for two equal items, and change nothing.', 'Write list.sort((a, b) => a - b).');
  const out = [...list];
  for (let end = out.length - 1; end > 0; end--) {
    for (let i = 0; i < end; i++) {
      const swap = vm.graph.op('lt', vm.zero, asNumber(out[i], out[i + 1])), d = vm.decide(swap);
      if (d === 0) continue;
      if (d === undefined && out.length > MOST_SORTED) vm.fail(node, `Sorting more than ${MOST_SORTED} values that change is not supported.`, 'Use a shorter list, or keep it in order while you change it.');
      [out[i], out[i + 1]] = d === 1 ? [out[i + 1], out[i]] : [vm.merge(swap, out[i + 1], out[i]), vm.merge(swap, out[i], out[i + 1])];
    }
  }
  return out;
}

/** some, every, find, findIndex: they stop calling the function at the first hit. */
function search(vm, array, name, callback, node) {
  const hits = [];
  let opened = 0;
  for (let i = 0, n = array.items.length; i < n; i++) {
    const value = vm.read(array.items[i]);
    let hit = vm.truthy(callback(value, i), node);
    if (name === 'every') hit = vm.not(hit);
    const d = vm.decide(hit);
    if (d === 0) continue;
    hits.push([d === 1 ? vm.one : hit, value, i]);
    if (d === 1) break;
    vm.enter(vm.not(hit)); opened++;
  }
  while (opened--) vm.leave();
  const any = hits.reduceRight((rest, [hit]) => vm.or(hit, rest), vm.zero);
  if (name === 'some') return bool(any);
  if (name === 'every') return bool(vm.not(any));
  if (name === 'find') return hits.reduceRight((rest, [hit, value]) => vm.merge(hit, value, rest), UNDEFINED);
  return num(hits.reduceRight((rest, [hit, , i]) => vm.select(hit, vm.graph.constant(i), rest), vm.graph.constant(-1)));
}

function numberMethod(vm, value, name, args, node) {
  if (name === 'toString' && !args.length) return vm.textValue(vm.toText(value, node.callee.object));
  if (name === 'toFixed' && value.k === 'num') {
    const digits = args.length ? vm.resolve(args[0]) : vm.number(0);
    if (digits.k !== 'num' || !isConst(digits.node) || !Number.isInteger(digits.node.value) || digits.node.value < 0 || digits.node.value > MOST_DIGITS) {
      vm.fail(node, `\`toFixed\` works with 0 to ${MOST_DIGITS} digits, written as a fixed number.`, 'Write x.toFixed(2).');
    }
    // (c ? a : b).toFixed(2): decide first which number it is.
    const show = n => (n.op === 'sel' && !vm.isWhole(n) ? vm.selectText(n.args[0], show(n.args[1]), show(n.args[2])) : toFixedText(vm, n, digits.node.value));
    return vm.textValue(show(value.node));
  }
  if (name === 'toLocaleString') vm.fail(node, '`toLocaleString` is not supported: its result depends on the language of the browser.', 'Use x.toFixed(2) for money, or put the number in the page as it is.');
  vm.fail(node, `\`${name}()\` on ${describe(value)} is not supported.`, 'Supported: toFixed, toString.');
}

/** What these give for a text with fixed arguments does not depend on anything else. */
const PURE = new Set(['toUpperCase', 'toLowerCase', 'trim', 'trimStart', 'trimEnd', 'charAt', 'at', 'slice', 'substring', 'includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf', 'repeat', 'replace', 'replaceAll', 'padStart', 'padEnd', 'concat']);
const CUTS = new Set(['charAt', 'at', 'slice', 'substring']);

/** How long is this text? Counts up to `most`, which is enough to know what must be added. */
function lengthOf(vm, t, most) {
  const g = vm.graph;
  switch (t.t) {
    case 'lit': return g.constant(Math.min(most, t.s.length));
    case 'num': {
      const size = g.op('abs', t.node);
      let n = g.op('+', vm.one, g.op('lt', t.node, vm.zero));
      for (let k = 1; k < most && k < 16; k++) n = g.op('+', n, g.op('le', g.constant(10 ** k), size));
      return n;
    }
    case 'str': { const n = vm.mapChoices(t.node, id => vm.number(Math.min(most, vm.strings[id].length))); return n && n.node; }
    case 'sel': { const a = lengthOf(vm, t.a, most), b = lengthOf(vm, t.b, most); return a && b && vm.select(t.cond, a, b); }
    default: { const parts = t.parts.map(p => lengthOf(vm, p, most)); return parts.every(Boolean) ? parts.reduce((a, b) => g.op('+', a, b)) : null; }
  }
}
/** String(n).padStart(2, '0') when n can be anything: choose how much to put in front. */
function pad(vm, value, name, args, node) {
  const target = vm.resolve(args[0] ?? UNDEFINED), filler = args[1] ? fixedText(vm, args[1]) : ' ';
  if (target.k !== 'num' || !isConst(target.node) || filler === null || !(target.node.value <= 40)) vm.fail(node, `\`${name}\` needs a fixed length (at most 40) and a fixed text.`, "Write String(n).padStart(2, '0').");
  const wanted = Math.trunc(target.node.value), t = vm.toText(value, node), length = lengthOf(vm, t, Math.max(1, wanted));
  if (!length) vm.fail(node, 'The compiler cannot tell how long this text is.', 'Pad the number by itself: String(n).padStart(2, \'0\').');
  const [low] = vm.range(length);
  let extra = { t: 'lit', s: '' };
  for (let missing = 1; missing <= wanted - Math.max(0, low); missing++) {
    extra = vm.selectText(vm.graph.op('le', length, vm.graph.constant(wanted - missing)), { t: 'lit', s: ''.padStart(missing, filler) }, extra);
  }
  return vm.textValue(vm.joinText(name === 'padStart' ? [extra, t] : [t, extra]));
}

function stringMethod(vm, value, name, args, node) {
  if (name === 'toString' && !args.length) return value;
  const s = vm.asString(value);
  if (PURE.has(name) && s.k === 'str') {
    const fixed = args.map(a => vm.asString(a));
    const isFixed = a => (isScalar(a) ? isConst(a.node) : a.k === 'undef');
    if (fixed.every(isFixed) && !(name.startsWith('replace') && fixed.some(a => a.k !== 'str' || vm.strings[a.node.value].includes('$')))) {
      const plain = fixed.map(a => (a.k === 'str' ? vm.strings[a.node.value] : a.k === 'bool' ? Boolean(a.node.value) : a.k === 'undef' ? undefined : a.node.value));
      if (name === 'repeat' && !(plain[0] >= 0 && plain[0] <= 1000)) vm.fail(node, 'repeat needs a number from 0 to 1000.', 'Check the number.');
      const result = vm.mapChoices(s.node, id => {
        const text = vm.strings[id];
        if (CUTS.has(name) && /[\ud800-\udfff]/.test(text)) vm.fail(node, 'This cuts emoji in half.', 'Use [...text], which keeps them whole.');
        const r = text[name](...plain);
        return typeof r === 'string' ? vm.string(r) : typeof r === 'number' ? vm.number(r) : typeof r === 'boolean' ? vm.boolean(r) : UNDEFINED;
      });
      if (result) return result;
    }
  }
  if (name === 'padStart' || name === 'padEnd') return pad(vm, value, name, args, node);
  if (name === 'split' && s.k === 'str' && isConst(s.node) && args.length === 1) {
    const by = vm.asString(args[0]);
    if (by.k === 'str' && isConst(by.node)) {
      const whole = vm.strings[s.node.value], separator = vm.strings[by.node.value];
      return vm.newArray((separator ? whole.split(separator) : splitLetters(vm, whole, node)).map(x => vm.string(x)), node.at);
    }
  }
  vm.fail(node, `\`${name}\` on text is not supported${name === 'split' ? ' here' : ''}.`, hintFor({ k: 'str' }, name) === 'See the list of supported features.' ? 'Prepare the texts you need as fixed strings.' : hintFor({ k: 'str' }, name));
}
