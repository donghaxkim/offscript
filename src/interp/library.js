// What the browser gives a program: document, elements, arrays, Math, timers. Anything not listed here is an error.
import { isConst } from '../graph.js';
import { textOf } from '../frontend.js';
import { matches, parseSelector } from './selectors.js';
import { UNDEFINED, NULL, UNSET, STALE, num, bool, str, text, mixed, isScalar, describe } from './values.js';

const native = name => ({ k: 'native', name });
const GLOBALS = ['document', 'window', 'globalThis', 'console', 'Math', 'Array', 'Number', 'String', 'Boolean', 'parseInt', 'setInterval'];
export const globals = () => new Map(GLOBALS.map(name => [name, native(name === 'globalThis' ? 'window' : name)]));

const MATH = { floor: 1, ceil: 1, trunc: 1, round: 1, abs: 1, min: 2, max: 2 };
export const RANDOM = { multiply: 1103, add: 12345, modulo: 99991, start: 12345 };
const MINIMUM_INTERVAL = 200;

// ---------------------------------------------------------------- names and indexes

/** The name in `x.name` or `x['name']`, or null for a number index. */
function nameOf(vm, key) {
  if (key.k === 'name') return key.name;
  const k = vm.asString(key);
  return k.k === 'str' && isConst(k.node) ? vm.strings[k.node.value] : null;
}

export function readMember(vm, object, key, node) {
  const o = vm.resolve(object);
  if (o.k !== 'mixed') return readOne(vm, o, key, node);
  const merged = nameOf(vm, key) === null && mergedArray(vm, o);
  if (merged) return readIndex(vm, merged, merged.items, key, node);
  let result = UNSET;
  for (const x of o.alternatives) {
    if (x.outside) { vm.checkInside(x, node.object, 'this'); continue; }
    result = vm.merge(x.when, readOne(vm, x.value, key, node), result);
  }
  return result;
}

function readOne(vm, object, key, node) {
  const name = nameOf(vm, key);
  switch (object.k) {
    case 'array':
      if (name === null) return readIndex(vm, object, object.items, key, node);
      if (name === 'length') return vm.number(object.items.length);
      if (key.k === 'str' && /^\d+$/.test(name)) return object.items[name] ? vm.read(object.items[name]) : UNDEFINED;
      break;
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
      if (object.name === 'dataset') {
        if (name === null) vm.fail(node, 'The name of this data attribute is not fixed.', 'Write element.dataset.name.');
        const value = object.element.attrs.get(`data-${name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`);
        return value === undefined ? UNDEFINED : vm.string(value);
      }
      break;
    case 'event':
      if (name === 'currentTarget' || name === 'target') {
        const target = object.target.get?.() ?? object.target;
        if (name === 'currentTarget') return target;
        // A click on something inside the button reports that inner element as the target.
        const inner = v => (v.k === 'mixed' ? v.alternatives.some(x => inner(x.value)) : v.element.hasChildElements && v.element.tag !== 'select');
        if (inner(target)) vm.fail(node, '`event.target` can be an element inside the button.', 'Use event.currentTarget.');
        return target;
      }
      if (name === 'type') return vm.string(object.type);
      vm.fail(node, `\`event.${name}\` is not supported.`, 'Only event.currentTarget and event.target are available.');
      break;
    case 'native': return readNative(vm, object, name, node);
    case 'undef': case 'null':
      vm.fail(node, `\`${vm.code(node.object)}\` ${object.missing ? 'finds nothing' : `can be ${describe(object)}`} here, so reading \`${name ?? 'an item'}\` from it fails.`,
        object.missing ?? 'Give it a value first, or check it with if.');
      break;
    case 'stale': return object;
  }
  if (name === 'toFixed') vm.fail(node, '`toFixed` is not supported.', 'Show whole numbers, for example Math.round(x).');
  vm.fail(node, `\`.${name ?? '[...]'}\` on ${describe(object)} is not supported.`, hintFor(object, name));
}

/** Emoji take two places in a JavaScript string. Splitting one in half shows garbage, so say so. */
function splitLetters(vm, s, node) {
  if (/[\ud800-\udfff]/.test(s)) vm.fail(node, 'This cuts emoji in half.', 'Use [...text], which keeps them whole.');
  return s.split('');
}

const hintFor = (object, name) => {
  if (['push', 'pop', 'shift', 'unshift', 'splice'].includes(name)) return 'Arrays keep their size. Use a fixed-size array and a variable that counts how much of it is used.';
  if (name === 'sort') return 'Swap items with two nested loops.';
  if (['padStart', 'padEnd'].includes(name)) return "Use a condition: (n < 10 ? '0' : '') + n.";
  if (object.k === 'array') return 'Use a for loop.';
  return 'See the list of supported features.';
};

/** list[i] with an index that may be unknown. */
function readIndex(vm, array, items, key, node) {
  const i = vm.toNumber(key, node.property, 'an index'), n = items.length;
  if (isConst(i)) return items[i.value] ? readItem(vm, array, items[i.value]) : UNDEFINED;
  const [low, high] = vm.range(i), whole = vm.isWhole(i);
  const first = Math.max(0, Math.ceil(low)), last = Math.min(n - 1, Math.floor(high));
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
  const both = vm.merge(isInside, value, UNDEFINED);
  if (both.k !== 'mixed') return both;
  const hasUndefined = value.k === 'mixed' && value.alternatives.some(x => x.value.k === 'undef');
  return mixed(both.alternatives.map(x => (x.value.k === 'undef' && !hasUndefined
    ? { ...x, outside: { node: node.property, length: n } } : { ...x, emptyElsewhere: sameKind })));
}
const readItem = (vm, array, cell) => (array ? vm.read(cell) : cell.value);

function remember(vm, array, what, index, node) {
  if (!vm.outside.has(array)) vm.outside.set(array, { reads: [], writes: [] });
  vm.outside.get(array)[what].push({
    path: vm.path(), inputs: new Map(vm.rangeOfInput), node,
    bad: vm.isWhole(index) ? vm.graph.op('lt', index, vm.zero) : vm.one,
  });
}

/** An array can still get longer in the same stretch of code that made it, before anything unknown happens. */
const canGrow = (vm, array) => !array.isList && array.branch === vm.branches.at(-1) && array.permanent === vm.loading;
const failGrow = (vm, node) => vm.fail(node, 'This changes the length of an array, which must stay fixed.', 'Make the array full-size at the start, and count in a variable how much of it is used.');

export function writeMember(vm, object, key, value, target, node) {
  vm.each(object, (o, alternative) => {
    if (alternative?.outside) { vm.checkInside(alternative, target.object, 'this'); return; }
    writeOne(vm, o, key, value, target, node);
  });
}

function writeOne(vm, object, key, value, target, node) {
  const name = nameOf(vm, key);
  switch (object.k) {
    case 'array': {
      if (name === 'length') failGrow(vm, target);
      if (name !== null) break;
      if (object.isList) vm.fail(target, 'A list of elements cannot be changed.', 'Copy it first: [...list].');
      writeIndex(vm, object, vm.toNumber(key, target.property, 'an index'), value, target, node);
      return;
    }
    case 'element': writeElement(vm, object.element, name, value, target, node); return;
    case 'native':
      if (object.name === 'window' && name === 'onload') { atLoad(vm, target); vm.whenLoaded.push(value); return; }
      vm.fail(target, `\`${vm.code(target)}\` cannot be changed.`, name === 'title' ? 'Write the title in the HTML.' : 'Change elements inside the page instead.');
      break;
    case 'undef': case 'null':
      vm.fail(target, `\`${vm.code(target.object)}\` ${object.missing ? 'finds nothing' : `can be ${describe(object)}`} here, so \`${name ?? 'its item'}\` cannot be set.`,
        object.missing ?? 'Give it a value first, or check it with if.');
      break;
    case 'member':
      vm.fail(target, `\`${object.name}\` cannot be changed.`, 'Keep changing values in a variable.');
  }
  vm.fail(target, `Setting \`.${name ?? '[...]'}\` on ${describe(object)} is not supported.`, 'Use variables and arrays.');
}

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

const CANNOT_WRITE = {
  innerHTML: 'Put all elements in the HTML, and show or hide them with .hidden.',
  outerHTML: 'Put all elements in the HTML, and show or hide them with .hidden.',
  innerText: 'Use textContent.', outerText: 'Use textContent.',
  className: "Use classList.toggle('name', condition).",
  style: "Put the style in a CSS class and use classList.toggle('name', condition).",
  value: 'The page can read this but not set it. Put the starting value in the HTML.',
  checked: 'The page can read this but not set it. Put the starting value in the HTML.',
  selectedIndex: 'The page can read this but not set it. Put the starting value in the HTML.',
};

/** The cell for something the program can change on the page. */
export function slot(vm, e, prop, name, initial, node) {
  const id = name ? `${e.key} ${prop} ${name}` : `${e.key} ${prop}`;
  let cell = vm.slots.get(id);
  if (!cell) {
    const label = e.id ? `#${e.id}` : `<${e.tag}>`;
    cell = vm.newCell(initial(), { name: `${label} ${name ?? prop}`, at: node.at });
    Object.assign(cell, { slot: { el: e.key, element: e, prop, name }, born: 0, loadValue: cell.value, lastWrite: 0, written: false });
    vm.slots.set(id, cell);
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
    case 'textContent': case 'innerText': case 'innerHTML':
      vm.fail(node, `Reading \`${name}\` back from the page is not supported.`, 'Keep the value in a variable and read that.');
      break;
    case 'hidden': return vm.read(flagSlot(vm, e, 'hidden', node));
    case 'disabled': return vm.read(flagSlot(vm, e, 'disabled', node));
    case 'id': return vm.string(e.id);
    case 'dataset': case 'classList': return { k: 'member', name, element: e };
    case 'checked':
      if (isControl(e) && e.tag === 'input') return bool(live(vm, control(vm, e, node)));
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
      if (e.tag === 'input' || e.tag === 'textarea') vm.fail(node, 'Typed text cannot be read without JavaScript.', 'Use buttons, checkboxes or a <select>.');
      break;
    }
  }
  if (/^on[a-z]+$/.test(name ?? '')) vm.fail(node, `Reading \`${name}\` is not supported.`, 'Call the function by its own name.');
  vm.fail(node, `\`.${name}\` on an element is not supported.`, CANNOT_WRITE[name] ?? 'Supported: textContent, hidden, disabled, classList, dataset, checked, value.');
}
const optionValue = o => o.attrs.get('value') ?? textOf(o.node).replace(/[ \t\n\f\r]+/g, ' ').replace(/^ | $/g, '');

function writeElement(vm, e, name, value, target, node) {
  if (name === 'textContent') {
    if (!e.isHtml || NO_TEXT.has(e.tag)) vm.fail(target, `The text of <${e.tag}> cannot be changed.`, 'Put a <span> or <p> in the page and change its text.');
    if (e.hasChildElements) vm.fail(target, `<${e.tag}${e.id ? ` id="${e.id}"` : ''}> has elements inside, and setting its text would remove them.`, 'Put a <span> inside for the text that changes, and set the text of that.');
    // null and undefined show nothing here, although they would show their names inside a template.
    const shown = vm.perAlternative(value, x => (x.k === 'undef' || x.k === 'null' ? vm.string('') : x));
    writeSlot(vm, textSlot(vm, e, target), text(vm.toText(shown, node.right ?? node)), node);
    return;
  }
  if (name === 'hidden' || name === 'disabled') {
    if (name === 'hidden' && (PAGE_ONLY.has(e.tag) || !e.isHtml)) vm.fail(target, `<${e.tag}> cannot be hidden.`, 'Put the content in a <div> and hide that.');
    if (name === 'disabled' && e.tag !== 'button') vm.fail(target, 'Only buttons can be disabled while the page runs.', 'Ignore the value in your code instead, or hide the element.');
    if (['str', 'text'].includes(vm.resolve(value).k)) vm.fail(target, `\`${name}\` needs true or false.`, `Write .${name} = true or .${name} = false.`);
    writeSlot(vm, flagSlot(vm, e, name, target), bool(vm.truthy(value, node)), node);
    return;
  }
  if (/^on[a-z]+$/.test(name ?? '')) { setListener(vm, e, name.slice(2), value, target); return; }
  vm.fail(target, `Setting \`.${name}\` is not supported.`, CANNOT_WRITE[name] ?? 'Supported: textContent, hidden, disabled, classList.');
}

// ---------------------------------------------------------------- listeners

function atLoad(vm, node, what = 'Listeners') {
  if (!vm.loading || vm.branches.length) vm.fail(node, `${what} must be set up once, while the page loads.`, 'Move this out of the handler, and use a variable to decide what happens.');
}
const EVENT_HINTS = {
  input: "Use 'change'.", click: 'Use a <button>, which also works with the keyboard.',
  change: 'Only checkboxes, radio buttons and <select> report changes without JavaScript.',
  submit: 'Use <button type="button"> with a click handler.',
};

/** Checks that this element can report this event at all. */
export function checkEvent(vm, e, event, node) {
  if (event === 'click') {
    if (e.tag !== 'button') vm.fail(node, isControl(e) ? 'Clicks on checkboxes, radio buttons and lists are not supported.' : `Clicks on <${e.tag}> are not supported.`, isControl(e) ? "Use 'change'." : EVENT_HINTS.click);
    for (const a of ['popovertarget', 'commandfor']) if (e.attrs.has(a)) vm.fail(e.offset, `A button with ${a} cannot also have a click handler.`, 'Use two buttons.');
    const type = (e.attrs.get('type') ?? '').toLowerCase();
    if (type !== 'button' && isInForm(e)) vm.fail(e.offset, 'This button submits its form, which loads a new page.', 'Add type="button" to the button.');
  } else if (event === 'change') {
    if (!isControl(e)) vm.fail(node, `Changes of <${e.tag}> are not supported.`, EVENT_HINTS.change);
  } else {
    vm.fail(node, `The event \`${event}\` is not supported.`, EVENT_HINTS[event] ?? "Use 'click' on buttons, 'change' on checkboxes and lists, or setInterval.");
  }
}
export const isInForm = e => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'form') return true; return false; };

const listenersOf = (vm, e, event) => {
  if (!vm.listeners.has(e)) vm.listeners.set(e, { click: [], change: [] });
  return vm.listeners.get(e)[event];
};
/** element.onclick = f. There is one such place per element, and an onclick="" attribute uses it too. */
export function setListener(vm, e, event, value, node) {
  atLoad(vm, node);
  checkEvent(vm, e, event, node);
  const list = listenersOf(vm, e, event), v = value.k === 'attribute' ? value : vm.resolve(value);
  const old = list.findIndex(x => x.isProperty);
  if (v.k === 'null') { if (old >= 0) list.splice(old, 1); return; }
  if (v.k !== 'function' && v.k !== 'attribute') vm.fail(node, `This needs a function, but gets ${describe(v)}.`, 'Write () => name() or just the function name, without ().');
  const entry = { value: v, isProperty: true, node };
  if (old >= 0) list[old] = entry; else list.push(entry);
}
function addListener(vm, e, args, node) {
  atLoad(vm, node);
  if (args.length > 2) vm.fail(node.arguments[2], 'Listener options are not supported.', 'Remove the third argument.');
  const event = eventName(vm, args, node);
  checkEvent(vm, e, event, node);
  const f = vm.resolve(args[1] ?? UNDEFINED);
  if (f.k !== 'function') vm.fail(node, `addEventListener needs a function, but gets ${describe(f)}.`, 'Write () => name() or just the function name, without ().');
  const list = listenersOf(vm, e, event);
  if (!list.some(x => !x.isProperty && x.value === f)) list.push({ value: f, node });
}
function eventName(vm, args, node) {
  const v = args[0] && vm.asString(args[0]);
  if (v?.k !== 'str' || !isConst(v.node)) vm.fail(node, 'The name of the event must be a fixed text.', "Write addEventListener('click', ...).");
  return vm.strings[v.node.value];
}

function startTimer(vm, args, node) {
  atLoad(vm, node, 'Timers');
  const [f, delay] = [vm.resolve(args[0] ?? UNDEFINED), vm.resolve(args[1] ?? vm.number(0))];
  if (f.k !== 'function') vm.fail(node, `setInterval needs a function, but gets ${describe(f)}.`, 'Write setInterval(tick, 500), without () after the name.');
  if (args.length > 2) vm.fail(node, 'Extra arguments for setInterval are not supported.', 'Write setInterval(() => tick(1), 500).');
  if (delay.k !== 'num' || !isConst(delay.node)) vm.fail(node, 'The delay of setInterval must be a fixed number.', 'Write setInterval(tick, 500).');
  const ms = delay.node.value;
  if (!(ms >= MINIMUM_INTERVAL) || !Number.isInteger(ms)) vm.fail(node, `A timer of ${ms} ms is not supported.`, `Use a whole number of ${MINIMUM_INTERVAL} ms or more.`);
  if (vm.timers.length) vm.fail(node, 'Only one setInterval is supported.', 'Do everything in one timer, and count ticks for the slower parts.');
  vm.timers.push({ value: f, ms, node });
  return { k: 'timer' };
}

// ---------------------------------------------------------------- finding elements

function find(vm, root, selector, all, node) {
  const s = selector && vm.asString(selector);
  if (s?.k !== 'str') vm.fail(node, 'The selector must be a fixed text.', "Write querySelector('#name').");
  const search = id => {
    const parsed = parseSelector(vm.strings[id], message => vm.fail(node, message, 'Use simple selectors: tag, #id, .class, [data-x="1"], and spaces or > between them.'));
    const hasClass = (e, name) => {
      if (vm.loading) {
        const cell = vm.slots.get(`${e.key} class ${name}`);
        if (cell) return Boolean(cell.value.node.value);
      } else if (vm.changingClasses.has(name)) {
        vm.fail(node, `The class \`${name}\` changes while the page runs, so it cannot be used to find elements here.`, 'Find the elements once at the top, and remember the state in an array.');
      }
      return e.classes.includes(name);
    };
    const found = [];
    for (const e of vm.page.elements) {
      if (vm.loading && e.offset >= vm.loadedUpTo) break;
      if ((!root || within(e, root)) && matches(e, parsed, hasClass)) { found.push(e); if (!all) break; }
    }
    if (all) { const list = vm.newArray(found.map(element), node.at); list.isList = true; return list; }
    return found[0] ? element(found[0]) : missing(vm, `No element matches "${vm.strings[id]}".`, node, e => matches(e, parsed, hasClass));
  };
  return vm.mapChoices(s.node, search) ?? vm.fail(node, 'The compiler cannot tell which element this finds.', 'Put the elements in an array at the top, and use the array here.');
}
function byId(vm, argument, node) {
  const s = argument && vm.asString(argument);
  if (!s || s.k === 'num') vm.fail(node, 'getElementById needs the id as text.', "Write getElementById('name').");
  const search = id => {
    const name = vm.strings[id];
    const e = vm.page.elements.find(x => x.id === name && name);
    if (e && !(vm.loading && e.offset >= vm.loadedUpTo)) return element(e);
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
  const whole = vm.resolve(object), method = nameOf(vm, key);
  const merged = whole.k === 'mixed' && ONLY_READS.has(method) && mergedArray(vm, whole);
  if (merged) return arrayMethod(vm, merged, method, args, node, whole);
  return vm.each(object, (o, alternative) => {
    if (alternative?.outside) { vm.checkInside(alternative, node.callee.object, 'this'); return UNSET; }
    const name = nameOf(vm, key);
    switch (o.k) {
      case 'array': return arrayMethod(vm, o, name, args, node);
      case 'element': return elementMethod(vm, o.element, name, args, node);
      case 'member': return o.name === 'classList' ? classMethod(vm, o.element, name, args, node) : readOne(vm, o, key, node.callee);
      case 'native': return nativeMethod(vm, o.name, name, args, node, scope);
      case 'num': case 'bool': if (name === 'toString' && !args.length) return vm.textValue(vm.toText(o, node.callee.object)); break;
      case 'str': case 'text': return stringMethod(vm, o, name, args, node);
      case 'event': vm.fail(node, `\`event.${name}()\` is not supported.`, 'Remove it. For a button inside a form, add type="button".'); break;
      case 'stale': return o;
    }
    return vm.call(readOne(vm, o, key, node.callee), args, node);
  });
}

function elementMethod(vm, e, name, args, node) {
  switch (name) {
    case 'addEventListener': addListener(vm, e, args, node); return UNDEFINED;
    case 'removeEventListener': vm.fail(node, '`removeEventListener` is not supported.', 'Keep the listener, and use a variable to decide whether it does anything.'); break;
    case 'querySelector': return find(vm, e, args[0], false, node);
    case 'querySelectorAll': return find(vm, e, args[0], true, node);
    case 'getAttribute': {
      const s = args[0] && vm.asString(args[0]);
      const attribute = s?.k === 'str' && isConst(s.node) ? vm.strings[s.node.value].toLowerCase() : '';
      if (!/^data-|^id$/.test(attribute)) vm.fail(node, 'Only data- attributes and the id can be read.', 'Use element.dataset.name.');
      return e.attrs.has(attribute) ? vm.string(e.attrs.get(attribute)) : NULL;
    }
    case 'setAttribute': case 'removeAttribute': case 'toggleAttribute':
      vm.fail(node, `\`${name}\` is not supported.`, 'Use .hidden, .disabled or classList.toggle.'); break;
    case 'appendChild': case 'append': case 'prepend': case 'remove': case 'insertBefore': case 'insertAdjacentHTML': case 'replaceChildren': case 'removeChild':
      vm.fail(node, `\`${name}\` is not supported: elements cannot be added or removed.`, 'Put all elements in the HTML, and show or hide them with .hidden.'); break;
    case 'click': vm.fail(node, '`click()` is not supported.', 'Call the handler function directly.'); break;
  }
  vm.fail(node, `\`${name}()\` on an element is not supported.`, 'Supported: addEventListener, querySelector, querySelectorAll, getAttribute, classList.');
}

function classMethod(vm, e, method, args, node) {
  if (!['add', 'remove', 'toggle', 'contains'].includes(method)) vm.fail(node, `\`classList.${method}\` is not supported.`, 'Use classList.add, remove, toggle or contains.');
  const names = (method === 'toggle' ? args.slice(0, 1) : args).map((a, i) => {
    const s = vm.asString(a);
    if (s.k !== 'str' || !isConst(s.node)) vm.fail(node.arguments[i] ?? node, 'The class name must be a fixed text.', "Use one classList.toggle('name', condition) for each class.");
    return vm.strings[s.node.value];
  });
  if (!names.length) vm.fail(node, `classList.${method} needs a class name.`, "Write classList.toggle('name', condition).");
  for (const name of names) if (!name || /[ \t\n\f\r]/.test(name)) vm.fail(node, `"${name}" is not one class name.`, 'Use one name, without spaces.');
  if (method !== 'contains') {
    if (PAGE_ONLY.has(e.tag) || !e.isHtml) vm.fail(node, `Classes on <${e.tag}> cannot change.`, 'Put a <div> around everything inside <body>, and put the class on that.');
    for (const name of names) if (!vm.changingClasses.has(name)) { vm.changingClasses.add(name); vm.grew = true; }
  }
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
    case 'console': vm.warn(node, `console.${name} is left out of the compiled page.`, 'Remove it, or show the value in an element.'); return UNDEFINED;
    case 'Array':
      if (name === 'from') return arrayFrom(vm, node, scope);
      if (name === 'isArray') return vm.boolean(vm.resolve(args[0]).k === 'array' && !vm.resolve(args[0]).isList);
      break;
    case 'document': case 'window':
      if (name === 'addEventListener') {
        const event = eventName(vm, args, node);
        if (event === 'load' || (event === 'DOMContentLoaded')) { atLoad(vm, node); vm.whenLoaded.push(vm.resolve(args[1] ?? UNDEFINED)); return UNDEFINED; }
        vm.fail(node, `Listening for \`${event}\` on the whole page is not supported.`, 'Use buttons: each one can have its own click handler.');
      }
      if (object === 'window') return vm.call(readNative(vm, { name: 'window' }, name, node), args, node);
      if (name === 'getElementById') return byId(vm, args[0], node);
      if (name === 'querySelector') return find(vm, null, args[0], false, node);
      if (name === 'querySelectorAll') return find(vm, null, args[0], true, node);
      if (name === 'getElementsByClassName' || name === 'getElementsByTagName') vm.fail(node, `\`${name}\` is not supported.`, 'Use querySelectorAll.');
      if (/^create/.test(name)) vm.fail(node, `\`${name}\` is not supported: elements cannot be added.`, 'Put all elements in the HTML, and show or hide them with .hidden.');
      vm.fail(node, `\`document.${name}\` is not supported.`, 'Use getElementById or querySelector.');
  }
  vm.fail(node, `\`${object}.${name}\` is not supported.`, 'See the list of supported features.');
}
function readNative(vm, object, name, node) {
  if (object.name === 'window') {
    const builtin = vm.builtins.get(name);
    if (builtin) return builtin;
    vm.fail(node, `\`window.${name}\` is not supported.`, 'Use the variable by its own name, declared with let.');
  }
  if (object.name === 'document') {
    if (name === 'body' || name === 'documentElement') return element(vm.page.elements.find(e => e.tag === (name === 'body' ? 'body' : 'html')));
    vm.fail(node, `\`document.${name}\` is not supported.`, 'Use getElementById or querySelector.');
  }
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
    case 'setInterval': return startTimer(vm, args, node);
    case 'Array': return emptyArray(vm, args, node);
  }
  vm.fail(node, `\`${f.name}\` cannot be called like this.`, 'See the list of supported features.');
}

export function construct(vm, node, scope) {
  if (node.callee.type === 'Identifier' && node.callee.name === 'Array' && !scope.find('Array')) return emptyArray(vm, vm.args(node, scope), node);
  if (node.callee.type === 'Identifier' && ['Date', 'Map', 'Set', 'Promise'].includes(node.callee.name)) vm.evaluate(node.callee, scope);
  vm.fail(node, `\`new ${vm.code(node.callee)}\` is not supported.`, 'Use variables, arrays and functions.');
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
  if (!(name in MATH)) vm.fail(node, `\`Math.${name}\` is not supported.`, name === 'pow' ? 'Multiply instead: x * x.' : 'Supported: floor, ceil, trunc, round, abs, min, max, random.');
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
  if (array.isList && name !== 'forEach') vm.fail(node, `\`${name}\` does not exist on a list of elements.`, 'Copy it first: [...list].');
  switch (name) {
    case 'forEach': { const n = items.length; for (let i = 0; i < n; i++) callback(vm.read(items[i]), i); return UNDEFINED; }
    case 'map': { const n = items.length, out = []; for (let i = 0; i < n; i++) out.push(callback(vm.read(items[i]), i)); return fresh(out); }
    case 'some': case 'every': case 'find': case 'findIndex': return search(vm, array, name, callback, node);
    case 'filter': {
      const kept = [];
      for (let i = 0, n = items.length; i < n; i++) {
        const value = vm.read(items[i]), d = vm.decide(vm.truthy(callback(value, i), node));
        if (d === undefined) vm.fail(node, 'The length of this filtered array is not fixed.', 'Count or handle the matching items in a for loop with if.');
        if (d) kept.push(value);
      }
      return fresh(kept);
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
      if (args[0]?.k === 'array' && items.length > 1) vm.fail(node, 'fill puts the same array in every place.', 'Use Array.from({ length: n }, () => [...]).');
      for (const cell of items) vm.store(cell, args[0] ?? UNDEFINED, node);
      return array;
    case 'push':
      if (!canGrow(vm, array)) failGrow(vm, node);
      for (const value of args) vm.addItem(array, value, node.at);
      return vm.number(items.length);
  }
  return readOne(vm, array, { k: 'name', name }, node.callee);          // explains what to write instead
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

function stringMethod(vm, value, name, args, node) {
  if (name === 'toString' && !args.length) return value;
  const s = vm.asString(value);
  if (name === 'split' && s.k === 'str' && isConst(s.node) && args.length === 1) {
    const by = vm.asString(args[0]);
    if (by.k === 'str' && isConst(by.node)) {
      const whole = vm.strings[s.node.value], separator = vm.strings[by.node.value];
      return vm.newArray((separator ? whole.split(separator) : splitLetters(vm, whole, node)).map(x => vm.string(x)), node.at);
    }
  }
  vm.fail(node, `\`${name}\` on text is not supported${name === 'split' ? ' here' : ''}.`, hintFor({ k: 'str' }, name) === 'See the list of supported features.' ? 'Prepare the texts you need as fixed strings.' : hintFor({ k: 'str' }, name));
}
