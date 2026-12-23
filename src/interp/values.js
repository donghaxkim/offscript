// The values the symbolic interpreter works with. Numbers, booleans and strings carry a graph node,
// because at compile time we may only know a formula for them.

export const UNDEFINED = { k: 'undef' };
export const NULL = { k: 'null' };
/** "Nobody can see this value": merging it with anything gives the other side. */
export const UNSET = { k: 'unset' };
/** What the page showed before a view function ran. If it survives, the function is not a pure view. */
export const STALE = { k: 'stale' };

export const num = node => ({ k: 'num', node });
export const bool = node => ({ k: 'bool', node });
export const str = node => ({ k: 'str', node });
export const text = t => ({ k: 'text', text: t });

/**
 * One of several values, when it depends on something unknown. The conditions never overlap and one of them
 * always holds. There is at most one entry per kind, so a merged value cannot grow without limit.
 * An entry with `outside` is the `undefined` you get from reading past the end of an array.
 */
export const mixed = alternatives => ({ k: 'mixed', alternatives });

/** Two values with the same kind can be merged into one formula. References are only equal to themselves. */
export function kindOf(value) {
  switch (value.k) {
    case 'array': return `array:${value.id}`;
    case 'object': return `object:${value.id}`;
    case 'picked': return `picked:${value.id}`;
    case 'timer': return `timer:${value.timer.id}`;
    case 'element': return `element:${value.element.key}`;
    case 'function': return `function:${value.id}`;
    case 'native': return `native:${value.name}`;
    case 'member': return `member:${value.name}:${value.element.key}`;
    default: return value.k;
  }
}
/** Things made of cells: an array, or an object with a fixed set of keys. Both have their cells in `items`. */
export const isContainer = value => value.k === 'array' || value.k === 'object';
export const isScalar = value => value.k === 'num' || value.k === 'bool' || value.k === 'str';

/** A place that holds a value: a variable, an array item or a property of an element. */
export class Cell {
  constructor(value, { name = '', born = 0, constant = false, ready = true, at = 0 } = {}) {
    this.value = value;
    this.name = name;             // for messages
    this.born = born;             // when it was made: a branch only undoes changes to older cells
    this.constant = constant;
    this.ready = ready;           // false until `let x` has run
    this.at = at;                 // where it was last assigned
    this.flags = null;            // flags to clear when this changes, see studyViews in interp.js
    this.lastWrite = 0;
  }
}

export class Scope {
  constructor(parent = null) { this.parent = parent; this.cells = new Map(); }
  find(name) {
    for (let scope = this; scope; scope = scope.parent) {
      const cell = scope.own(name);
      if (cell) return cell;
    }
    return null;
  }
  own(name) { return this.cells.get(name); }
}

/** Words for messages. */
export function describe(value) {
  switch (value.k) {
    case 'num': return 'a number';
    case 'bool': return 'true/false';
    case 'str': case 'text': return 'text';
    case 'undef': return 'undefined';
    case 'null': return 'null';
    case 'array': return value.isList ? 'a list of elements' : 'an array';
    case 'object': return 'an object';
    case 'timer': return 'a timer';
    case 'picked': return 'a list whose length changes';
    case 'element': return 'an element';
    case 'function': case 'native': return 'a function';
    case 'mixed': return [...new Set(value.alternatives.map(x => describe(x.value)))].join(' or ');
    default: return 'something that cannot be used as a value';
  }
}
