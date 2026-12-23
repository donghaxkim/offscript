// Turns a page into an AppModel: a formula for every value that can change, per event.
//
// 1. Run the scripts once, as the browser does on load.
// 2. Run every handler with unknown values for everything that can change. What can change is not known at first,
//    so this repeats: each round, whatever a handler changed becomes unknown in the next, until nothing new appears.
// 3. Find out which parts of the page are always up to date. Those are computed from the state; the others are
//    remembered as they were last written, so a forgotten render() gives the same old text as the original.
import { CompileError } from './errors.js';
import { Graph, evaluate, isConst } from './graph.js';
import { isInPage, walk } from './frontend.js';
import { isShadowedInAttribute } from './interp/attr-names.js';
import { Columns, groupListeners, runCode, runListeners } from './interp/events.js';
import { CannotShare, Interpreter, NotAView, SEED_STATE } from './interp/interpreter.js';
import { RANDOM, TABLE_PARTS, besideButtons, canBeCovered, control, isInForm, setListener, spreadDelegates } from './interp/library.js';
import { STRONG, cssName } from './interp/styles.js';
import { checkHolders, checkKept, guessHolds, guessHoldsAtLoad, isHeldAtLoad, isHeldNow, nextGuess, startValue, takeAsFacts } from './interp/timers.js';
import { CellRepresentation, OLD_TEXT, TextRepresentation } from './interp/representation.js';
import { STALE, Scope, UNDEFINED, UNSET, bool, describe, isContainer, text } from './interp/values.js';

const MAX_ROUNDS = 400;
const MANY_TEXTS = 80;

export function interpret(page) {
  const analysis = new Analysis(page);
  analysis.load();
  analysis.study();
  return analysis.model();
}

class Analysis extends Interpreter {
  constructor(page) {
    super(page);
    this.states = [];                    // { name, type, cell, role }, the index is the graph's state id
    this.representations = new Map();    // cell -> how it is remembered
    this.derived = new Map();            // page cell -> its value as a formula of the state
    this.newState({ name: 'random seed' }, 'value', 'int');
    this.fixedRanges.set(SEED_STATE, [0, RANDOM.modulo - 1]);
  }

  // ---------------------------------------------------------------- 1. loading

  load() {
    const { page } = this;
    const atLoad = [];
    for (const h of page.handlers) {
      this.checkNames(h);
      const value = { k: 'attribute', ast: h.ast };
      if (h.element.tag === 'body' && h.event === 'load') atLoad.push(value);
      else setListener(this, h.element, h.event, value, h);
    }
    for (const script of page.scripts) {
      this.loadedUpTo = script.element.offset;
      runCode(this, script.ast, this.globals, UNDEFINED, null);
    }
    this.loadedUpTo = Infinity;
    for (const f of [...this.whenLoaded, ...atLoad]) {
      if (f.k === 'attribute') runCode(this, f.ast, new Scope(this.globals), UNDEFINED, null);
      else this.call(f, [], page.scripts[0]?.element.offset ?? 0);
    }
    this.afterLoad();
  }

  /** onclick="clear()" calls document.clear, not the user's function. Browsers do this silently; we do not. */
  checkNames(handler) {
    const declared = new Set();
    for (const script of this.page.scripts) {
      for (const s of script.ast.body) {
        if (s.type === 'FunctionDeclaration') declared.add(s.id.name);
        if (s.type === 'VariableDeclaration') for (const d of s.declarations) if (d.id.name) declared.add(d.id.name);
      }
    }
    walk(handler.ast, node => {
      for (const name in node) {
        const child = node[name];
        if (child?.type !== 'Identifier' && !Array.isArray(child)) continue;
        if ((node.type === 'MemberExpression' && name === 'property' && !node.computed)) continue;
        for (const x of [child].flat()) {
          if (x?.type === 'Identifier' && declared.has(x.name) && isShadowedInAttribute(x.name, handler.element.tag, isInForm(handler.element))) {
            this.fail(x, `Inside on${handler.event}="", \`${x.name}\` means the browser's own \`${x.name}\`, not yours.`, 'Give yours another name.');
          }
        }
      }
    });
  }

  afterLoad() {
    if (this.lateErrors.length) throw this.lateErrors[0];
    this.loading = false;
    // What the program made or took out, and what is not in the page now, nobody can see or press.
    for (const [id, cell] of this.slots) if (!isInPage(this.page, cell.slot.element)) this.slots.delete(id);
    for (const e of [...this.listeners.keys()]) if (!isInPage(this.page, e)) this.listeners.delete(e);
    this.delegates = this.delegates.filter(d => isInPage(this.page, d.element));
    this.loadChecks = this.checks;
    this.loadCells = [...this.reachableCells(), ...this.timers.map(t => t.active)];
    for (const cell of [...this.loadCells, ...this.slots.values()]) {
      cell.loadValue = cell.value;
      cell.loadedAt = cell.lastWrite;
      if (this.seed) cell.seeded = !isFixed(cell.value);
    }
    if (this.seed) {
      this.seed.loadValue = this.seed.value;
      this.seed.seeded = true;
      this.representation(this.seed);
      for (const cell of this.slots.values()) if (cell.seeded && !isText(cell)) this.representation(cell);
    }
    for (const [element, lists] of this.listeners) if (lists.change.length) control(this, element, element.offset);
    this.persistent = new Set(this.loadCells);
    this.unkept.clear();
    this.checkResetButtons();
    spreadDelegates(this);
    this.groups = groupListeners(this);
  }

  /** A reset button changes checkboxes and lists without telling the program. The compiled page would notice it. */
  checkResetButtons() {
    const formOf = e => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'form') return p; return null; };
    for (const e of this.page.elements) {
      if ((e.tag !== 'button' && e.tag !== 'input') || (e.attrs.get('type') ?? '').toLowerCase() !== 'reset') continue;
      if (this.listeners.get(e)?.click.length) continue;                // reported as a button that does something else already
      const form = e.attrs.has('form') ? this.page.elements.find(f => f.tag === 'form' && f.id === e.attrs.get('form')) : formOf(e);
      const inForm = c => (c.attrs.has('form') ? c.attrs.get('form') === form.id && form.id : formOf(c) === form);
      if (form && [...this.listeners].some(([c, x]) => x.change.length && inForm(c))) {
        this.fail(e.offset, 'This reset button changes controls that the program listens to, and tells the program nothing about it.', 'Leave the reset button out. The page cannot set controls back; reloading does.');
      }
    }
  }

  /** The variables and array items that a handler can still get at. Locals of finished functions are gone. */
  reachableCells() {
    const cells = new Set(), seen = new Set();
    const visitScope = scope => {
      for (; scope && !seen.has(scope); scope = scope.parent) {
        seen.add(scope);
        for (const cell of scope.cells.values()) visitCell(cell);
      }
    };
    const visitCell = cell => { if (!cells.has(cell)) { cells.add(cell); visitValue(cell.value); } };
    const visitValue = value => {
      if (value.k === 'mixed') for (const x of value.alternatives) visitValue(x.value);
      else if (value.k === 'function') visitScope(value.scope);
      else if (isContainer(value)) for (const item of value.items) visitCell(item);
    };
    visitScope(this.globals);
    for (const { click, change } of this.listeners.values()) for (const x of [...click, ...change]) visitValue(x.value);
    for (const timer of this.timers) visitValue(timer.value);
    for (const d of this.delegates) visitValue(d.value);
    return [...cells];
  }

  // ---------------------------------------------------------------- 2. handlers

  newState(cell, role, type) {
    this.states.push({ cell, role, type });
    const id = this.states.length - 1;
    if (type === 'bool') this.booleans.add(this.graph.state(id).id);
    return id;
  }
  representation(cell) {
    let r = this.representations.get(cell);
    if (!r) {
      r = new CellRepresentation(this, cell);
      this.representations.set(cell, r);
      if (cell === this.seed) r.places.set('value:int', SEED_STATE);
      this.grew = true;
      // Encoding the starting value also notes its kind and its texts.
      r.encode(cell.loadValue);
    }
    return r;
  }
  onSeededRead(cell) { if (!this.representations.has(cell)) this.representation(cell); }

  /** Remembers which texts a text variable can hold, so that `name + ' wins'` can be one of a few fixed texts. */
  noteTexts(state, root) {
    const all = this.valuesOfState.get(state);
    if (all === null) return;
    const found = new Set(all), seen = new Set(), stack = [root];
    let known = true;
    while (stack.length && known) {
      const n = stack.pop();
      if (seen.has(n)) continue;
      seen.add(n);
      if (isConst(n)) found.add(n.value);
      else if (n.op === 'sel') stack.push(n.args[1], n.args[2]);
      else {
        const more = this.possibleValues(n);
        if (more) for (const v of more) found.add(v);
        else known = false;
      }
    }
    if (known && found.size <= MANY_TEXTS && found.size === all?.size) return;
    this.valuesOfState.set(state, known && found.size <= MANY_TEXTS ? found : null);
    this.grew = true;
  }

  study() {
    let settled = false;
    for (let round = 0; ; round++) {
      this.roundNumber = round;
      if (round > MAX_ROUNDS) this.fail(0, 'This program keeps finding new kinds of values.', 'Use numbers and a few fixed texts.');
      this.grew = false;
      const problem = this.round();
      if (this.grew) continue;
      const notHeld = this.timers.filter(t => !isHeldAtLoad(this, t) || this.results.some(r => r.held.get(t) === false));
      if (notHeld.length) { for (const t of notHeld) t.isHeld = false; continue; }
      const wrongGuesses = this.timers.filter(t => !guessHoldsAtLoad(this, t) || this.results.some(r => r.guesses.get(t) === false));
      if (wrongGuesses.length) { for (const t of wrongGuesses) nextGuess(this, t); continue; }
      if (problem) {
        if (problem.group?.members.length > 1) { this.split(problem.group); continue; }
        throw problem.error;
      }
      if (this.lateErrors.length) throw this.lateErrors[0];
      checkHolders(this);
      if (settled) {
        // The derived parts were assumed fresh in this round. Check that they still are.
        const wrong = [...this.derived.keys()].filter(cell => !this.freshViews.get(cell));
        if (!wrong.length) return;
        for (const cell of wrong) { this.derived.delete(cell); this.neverDerive.add(cell); }
        continue;
      }
      for (const [cell, value] of this.freshViews) if (!this.neverDerive?.has(cell)) this.derived.set(cell, value);
      this.neverDerive ??= new Set();
      settled = true;
    }
  }
  split(group) {
    this.groups.splice(this.groups.indexOf(group), 1, ...group.members.map((m, i) => ({ ...group, key: `${group.key} ${i}`, members: [m] })));
  }

  /** Runs every handler once with what we know now. Returns the first problem, if any. */
  round() {
    this.checks = [];
    this.lateErrors = [];
    this.outside.clear();
    this.results = [];
    for (const cell of [...this.loadCells, ...this.slots.values(), ...(this.seed ? [this.seed] : [])]) {
      cell.flags = null;
      cell.value = isText(cell) ? text(OLD_TEXT) : this.derived.get(cell) ?? this.representations.get(cell)?.current() ?? cell.loadValue;
    }
    for (const t of this.timers) t.active.value = startValue(this, t);
    this.studyViews();
    let problem = null;
    for (const group of [...this.groups]) {
      try { this.results.push(this.runGroup(group)); }
      catch (error) {
        this.calls = []; this.literals = null;
        this.columns?.close(); this.columns = null;
        if (error instanceof CannotShare) { this.split(group); this.grew = true; continue; }
        if (!(error instanceof CompileError)) throw error;
        problem ??= { error, group };
      }
    }
    if (!problem && !this.grew) problem = this.lookBesideButtons();
    this.freshViews = this.findFreshViews();
    return problem;
  }

  /** A click listener on a board also hears clicks next to its buttons. The compiled page does not, so those must do nothing. */
  lookBesideButtons() {
    for (const { element, target, value, node, type } of besideButtons(this)) {
      const at = e => ({ k: 'element', element: e });
      try {
        const changes = this.rehearse(() => {
          takeAsFacts(this);
          this.call(value, [{ k: 'event', target: at(target), current: at(element), type, beside: true }], node, at(element));
          this.unkept.clear();
        });
        for (const [cell, v] of changes) if (!cell.flag && cell.value !== v && !(v.node && cell.value.k === v.k && cell.value.node === v.node)) {
          this.fail(node, `A click in <${element.tag}> next to its buttons would do something too, which is not supported when there are buttons inside.`, "Start the handler with: const button = event.target.closest('button'); if (!button) return; and give the other elements a listener of their own.");
        }
      } catch (error) {
        this.calls = [];
        if (!(error instanceof CompileError)) throw error;
        return { error };
      }
    }
    return null;
  }

  runGroup(group) {
    this.group = group;
    this.unkept.clear();
    const guesses = new Map(), held = new Map();
    const columns = this.columns = new Columns(this, group.members.length);
    const changes = Object.assign(new Map(), { places: new Map() }), texts = new Map(), stale = new Set();
    const depth = this.branches.length;
    const run = () => {
      const log = this.branches.at(-1).log;
      takeAsFacts(this);
      if (group.kind === 'click') {
        // A disabled button does not react.
        const off = columns.pick(group.members.map(m => this.isDisabled(m.element)));
        const d = this.decide(off.node);
        if (d === undefined) { this.enter(this.not(off.node)); runListeners(this, group, columns); this.leave(); }
        else if (d === 0) runListeners(this, group, columns);
      } else if (group.kind === 'timer') {
        const runs = group.timer.active.value.node, d = this.decide(runs);
        if (d === undefined) { this.enter(runs); runListeners(this, group, columns); this.leave(); }
        else if (d === 1) runListeners(this, group, columns);
      } else {
        this.controlsChanged(group.members.map(m => m.element));
        runListeners(this, group, columns);
      }
      checkKept(this);
      this.settleArrays([...log.keys()]);
      for (const t of this.timers) { guesses.set(t, guessHolds(this, t)); held.set(t, isHeldNow(this, t)); }
      for (const cell of [...log.keys()]) {
        if (cell.flag) { if (this.decide(cell.value.node) !== 1) stale.add(cell.flag); continue; }
        if (this.derived.has(cell) || cell.value === log.get(cell)) continue;
        if (this.timers.some(t => t.active === cell && t.guess?.kind !== 'own')) continue;   // follows from something else
        if (isText(cell)) { texts.set(cell, cell.value); continue; }
        for (const [state, node] of this.representation(cell).encode(cell.value)) { changes.set(state, node); changes.places.set(state, cell.at); }
      }
    };
    this.rehearse(() => { try { run(); } catch (error) {
      // The handler may only fail with the values the program starts with. Whatever it changed so far can change,
      // so look again with those unknown.
      if (error instanceof CompileError) {
        for (const b of this.branches.slice(depth)) for (const cell of b.log.keys()) if (cell.loadValue && !isText(cell) && !this.derived.has(cell) && !this.timers.some(t => t.active === cell)) this.representation(cell);
      }
      throw error;
    } });
    columns.close();
    this.columns = null;
    return { group, columns, changes, texts, stale, guesses, held, inputs: new Map(this.rangeOfInput) };
  }

  isDisabled(element) {
    if (this.page.covered.has(element)) return this.boolean(false);       // only buttons and controls can be
    for (let p = element.parent; p; p = p.parent) if (p.tag === 'fieldset' && p.attrs.has('disabled')) return this.boolean(true);
    return this.slots.get(`${element.key} disabled`)?.value ?? this.boolean(element.attrs.has('disabled'));
  }

  /**
   * `cells = [0, 0, 0]` makes a new array. Nobody else can see the old one, so instead of remembering which array
   * the variable points to, copy the new items into the old array.
   */
  settleArrays(changed) {
    const listOf = value => (value.k === 'mixed' ? value.alternatives : [{ when: this.one, value }]);
    const isNew = v => isContainer(v) && !v.permanent;
    const queue = changed.filter(cell => !cell.flag && listOf(cell.value).some(x => isNew(x.value)));
    if (!queue.length) return;
    const holders = array => [...this.loadCells].filter(c => listOf(c.value).some(x => x.value === array));
    while (queue.length) {
      const cell = queue.shift();
      const list = listOf(cell.value), home = cell.loadValue;
      const say = (message, hint) => this.fail(cell.at, message, hint);
      const wanted = list.find(x => isNew(x.value))?.value ?? home;
      if (!home || home.k !== wanted.k) {
        if (wanted.k === 'object') say(`\`${cell.name}\` starts without an object and gets one later.`, 'Give it an object with all its properties at the start.');
        say(`\`${cell.name}\` starts without an array and gets one later.`, 'Give it an array of full size at the start.');
      }
      const n = home.items.length;
      for (const { value, when } of list) {
        if (value.k !== home.k) say(`\`${cell.name}\` can be ${describe(home)} or something else.`, `Always keep ${describe(home)} in it.`);
        if (home.k === 'object') {
          if (String(value.keys) !== String(home.keys)) say(`\`${cell.name}\` changes from { ${home.keys.join(', ')} } to { ${value.keys.join(', ')} }. An object must keep the same properties, in the same order.`, 'Write all the properties every time, or copy the old ones first: { ...old, name: value }.');
        } else if (value.items.length !== n) say(`\`${cell.name}\` changes from ${n} to ${value.items.length} items. Arrays must keep their length.`, 'Make the array full-size at the start, and count in a variable how much of it is used.');
        const isShared = () => holders(value).some(c => c !== cell && listOf(c.value).some(x => x.value === value && !this.neverBoth(x.when, when)));
        if (value !== home && (value.permanent || isShared())) say(`\`${cell.name}\` ends up sharing its ${home.k} with another variable.`, home.k === 'array' ? 'Copy the values: other.slice().' : 'Copy the object: { ...other }.');
      }
      if (this.loadCells.some(c => c !== cell && listOf(c.loadValue).concat(listOf(c.value)).some(x => x.value === home))) {
        say(`\`${cell.name}\` gets a new ${home.k}, but another variable still uses the old one.`, `Change the values in it instead of making a new ${home.k}.`);
      }
      const items = home.items.map((_, i) => list.reduce((rest, x) => this.merge(x.when, x.value.items[i].value, rest), UNSET));
      this.put(cell, home);
      home.items.forEach((item, i) => {
        item.at = cell.at;
        this.put(item, items[i]);
        if (listOf(items[i]).some(x => isNew(x.value))) queue.push(item);
      });
    }
  }

  /** list[i] = [0, 0] puts the new array in one place, although it may be any place. */
  neverBoth(a, b, before = [], depth = 8) {
    const d = this.decideUnder([...before, [a, 1]], b, 2);
    if (d === 0 || d === 'never') return true;
    if (d === 1 || a.op !== 'sel' || !depth) return false;
    // "c ? p : q" is true: look at both ways this can happen.
    const [c, p, q] = a.args;
    return this.neverBoth(p, b, [...before, [c, 1]], depth - 1) && this.neverBoth(q, b, [...before, [c, 0]], depth - 1);
  }

  // ---------------------------------------------------------------- 3. which parts of the page are always fresh?

  /**
   * A view is a function without parameters that only writes to the page. Running it on unknown state gives a
   * formula for what it shows. That formula is right as long as nothing it read has changed since the view last
   * ran. Two flags per page part track this. `unread`: nothing the view reads has changed since it last started.
   * `written`: nobody else has written to this page part since it last finished.
   */
  studyViews() {
    this.viewResults = new Map();
    this.flags = new Map();              // "slot + formula" -> flag
    for (const f of this.views) {
      const shown = this.examine(f);
      if (!shown) continue;
      const flags = [];
      for (const [cell, value] of shown.values) {
        const key = `${this.slotIndex(cell)} ${signature(value)}`;
        let flag = this.flags.get(key);
        if (!flag) {
          const make = () => Object.assign(this.newCell(bool(this.one), { name: 'freshness' }), { born: 0 });
          flag = { unread: make(), written: make(), freshness: { cell, value, reads: new Set(), controls: new Set(), views: [] } };
          flag.unread.flag = flag.written.flag = flag;
          this.flags.set(key, flag);
        }
        flag.freshness.views.push(f);
        for (const read of shown.reads) flag.freshness.reads.add(read);
        for (const c of shown.controls) flag.freshness.controls.add(c);
        flags.push(flag);
      }
      this.viewResults.set(f, { flags, reads: shown.reads });
    }
    for (const flag of this.flags.values()) {
      (flag.freshness.cell.flags ??= new Set()).add(flag.written);
      for (const cell of flag.freshness.reads) (cell.flags ??= new Set()).add(flag.unread);
    }
  }
  slotIndex(cell) { return `${cell.slot.el} ${cell.slot.prop} ${cell.slot.name ?? ''}`; }

  examine(f) {
    const saved = { checks: this.checks, late: this.lateErrors, warnings: this.warnings, outside: this.outside };
    Object.assign(this, { checks: [], lateErrors: [], warnings: new Map(), outside: new Map(), examining: true, reading: new Set() });
    let changes = null;
    const reads = this.reading;
    try {
      changes = this.rehearse(() => {
        for (const cell of this.slots.values()) this.put(cell, STALE);
        this.call(f, [], f.node);
      });
    } catch (error) {
      this.calls = [];
      if (!(error instanceof NotAView || error instanceof CompileError)) throw error;
    }
    Object.assign(this, { checks: saved.checks, lateErrors: saved.late, warnings: saved.warnings, outside: saved.outside, examining: false, reading: null });
    if (!changes || [...changes.keys()].some(cell => !cell.slot)) return null;
    // A control changes by itself. That only works when every change also runs a handler, which may run the view.
    const controls = [...reads].filter(c => c.isControl);
    if (controls.some(c => this.connected(c).some(e => !this.listeners.get(e)?.change.length))) return null;
    const values = [...changes].filter(([, value]) => ['text', 'bool', 'str', 'num'].includes(value.k));
    return { values, controls, reads: [...reads].filter(c => c.loadValue !== undefined) };
  }

  controlsChanged(elements) {
    for (const flag of this.flags.values()) {
      if ([...flag.freshness.controls].some(c => this.connected(c).some(e => elements.includes(e)))) this.put(flag.unread, bool(this.zero));
    }
  }
  /** The elements that change together with a control: choosing one radio button clears the others. */
  connected({ kind, element }) {
    if (kind !== 'radio') return [element];
    const name = element.attrs.get('name');
    return this.page.elements.filter(e => e === element || (name && e.tag === 'input' && e.attrs.get('type')?.toLowerCase() === 'radio' && e.attrs.get('name') === name));
  }

  /** Called at the start and at the end of every function call. */
  started(f) {
    // Set at the start, so that a view that changes what it reads itself does not count as fresh afterwards.
    if (!this.loading && !this.examining) for (const flag of this.viewResults.get(f)?.flags ?? []) this.put(flag.unread, bool(this.one));
  }
  finished(f, start) {
    if (this.loading) { if (!this.branches.length) f.lastRun = { start, end: ++this.clock }; return; }
    if (!this.examining) for (const flag of this.viewResults.get(f)?.flags ?? []) this.put(flag.written, bool(this.one));
  }

  findFreshViews() {
    const fresh = new Map(), stale = new Set(this.results.flatMap(r => [...r.stale]));
    for (const flag of this.flags.values()) {
      const { cell, value } = flag.freshness;
      if (!stale.has(flag) && !fresh.has(cell) && this.freshAtStart(flag)) fresh.set(cell, value);
    }
    return fresh;
  }
  /** Does the page show this formula right after loading? */
  freshAtStart({ freshness: { cell, value, views, reads } }) {
    const isRandom = [cell, ...reads].some(c => c.seeded);
    if (!isRandom) {
      const state = this.startingState();
      const input = Object.fromEntries(this.controls.map(c => [`c${c.id}`, c.init]));
      const show = v => (v.k === 'text' ? readText(v.text, state, this.strings, input) : `${v.k} ${evaluate(v.node, { state, input })}`);
      if (cell.loadValue.k === 'mixed') return false;
      return show(cell.loadValue) === show(value);
    }
    // With a random start there are many first pages, so prove it from the order of things during the load.
    return views.some(({ lastRun }) => lastRun && cell.loadedAt <= lastRun.end && [...reads].every(c => c.loadedAt < lastRun.start));
  }

  /** The value of every state after loading, when the random generator starts at its default. */
  startingState() {
    const seeds = { state: [RANDOM.start] }, out = this.states.map(() => 0);
    out[SEED_STATE] = RANDOM.start;
    for (const cell of this.representations.keys()) {
      if (cell === this.seed) continue;
      for (const [state, node] of this.representations.get(cell).encode(cell.loadValue)) out[state] = evaluate(node, seeds);
    }
    return out;
  }

  // ---------------------------------------------------------------- 4. warnings that need the whole picture

  /** The smallest and largest value each state can have. Grows from the starting values; jumps when it keeps growing. */
  findRanges(start) {
    const steps = [...new Set(this.graph.nodes.filter(isConst).flatMap(n => [n.value - 1, n.value, n.value + 1]))].filter(Number.isInteger).sort((a, b) => a - b);
    const ranges = start.map(v => [v, v]);
    ranges[SEED_STATE] = this.fixedRanges.get(SEED_STATE);
    this.rangeOfState = new Map(ranges.map((r, i) => [i, r]));
    const boot = this.seed ? this.bootChanges() : new Map();
    const all = [...this.results, { changes: boot, inputs: new Map() }];
    for (let round = 0, changed = true; changed; round++) {
      changed = false;
      for (const { changes, inputs } of all) {
        this.rangeOfInput = inputs;
        for (const [state, node] of changes) {
          const old = this.rangeOfState.get(state) ?? [Infinity, -Infinity];
          let [low, high] = this.range(node);
          if (low >= old[0] && high <= old[1]) continue;
          low = Math.min(low, old[0]); high = Math.max(high, old[1]);
          if (round > 3) {
            if (low < old[0]) low = round > 25 ? -Infinity : steps.findLast(s => s <= low) ?? -Infinity;
            if (high > old[1]) high = round > 25 ? Infinity : steps.find(s => s >= high) ?? Infinity;
          }
          this.rangeOfState.set(state, [low, high]);
          changed = true;
        }
      }
    }
  }

  settleChecks(start) {
    const pairs = [...this.outside.values()].filter(x => x.reads.length && x.writes.length);
    const checks = [...this.loadChecks, ...this.checks];
    for (const { reads, writes } of pairs) {
      // A write before the first item only matters when it can happen and be read back.
      const say = { message: 'This index can be below 0 or not whole. JavaScript would keep the value in a hidden place, and it is read back elsewhere.', hint: 'Check the index first: if (i >= 0).' };
      for (const w of writes) checks.push({ ...w, ...say, needs: reads });
    }
    if (!checks.length) return;
    const fails = c => {
      this.rangeOfInput = c.inputs;
      const d = this.decideUnder(c.path, c.bad);
      return d !== 0 && d !== 'never';
    };
    this.findRanges(start);
    for (const c of checks) if (fails(c) && (!c.needs || c.needs.some(fails))) (c.refuse ? this.fail(c.node, c.message, c.hint) : this.warn(c.node, c.message, c.hint));
  }

  // ---------------------------------------------------------------- 5. the AppModel

  bootChanges() {
    const out = new Map();
    for (const [cell, r] of this.representations) if (cell.seeded && !this.derived.has(cell)) for (const [state, node] of r.encode(cell.loadValue)) out.set(state, node);
    return out;
  }

  /** Decides how each text that can be out of date is remembered, now that everything it can show is known. */
  rememberTexts() {
    for (const cell of this.slots.values()) {
      const writers = this.results.filter(r => r.texts.has(cell));
      if (!isText(cell) || this.derived.has(cell) || !(writers.length || cell.seeded)) continue;
      const r = new TextRepresentation(this, cell);
      r.learn([...writers.map(w => w.texts.get(cell).text), cell.loadValue.text]);
      this.representations.set(cell, r);
      for (const w of writers) for (const [state, node] of r.encode(w.texts.get(cell))) w.changes.set(state, node);
    }
  }

  model() {
    const { page } = this;
    this.rememberTexts();
    const start = this.startingState();
    this.settleChecks(start);
    this.rangeOfInput = new Map();

    // Keep the states that are in use, in a fixed order, and number them from 0.
    const kept = [];
    for (const [cell, r] of this.representations) if (!this.derived.has(cell)) for (const id of r.used) kept.push(id);
    const order = new Map([...new Set(kept)].sort((a, b) => a - b).map((id, i) => [id, i]));
    if (!this.seed) order.delete(SEED_STATE);

    const graph = new Graph(), copy = copier(graph, id => order.get(id)), copyText = t => mapText(t, copy);

    const state = [];
    for (const [id, i] of order) {
      const { cell, role, type } = this.states[id];
      state[i] = { id: i, name: role === 'value' || (role === 'part 1' && this.representations.get(cell).templates?.length === 1) ? cell.name : `${cell.name} (${role})`, init: start[id], type, at: cell.at === undefined ? null : this.page.position(cell.at) };
    }

    // Events. An event that changes nothing needs no source either.
    const events = [], sources = [];
    const boot = this.seed ? this.bootChanges() : new Map();
    if ([...boot].some(([id]) => order.has(id))) {
      events.push(boot);
      sources.push({ kind: 'boot', ev: events.length, args: [] });
    }
    for (const kind of ['click', 'change', 'timer']) {
      const found = [];
      for (const { group, columns, changes } of this.results.filter(r => r.group.kind === kind)) {
        const real = [...changes].filter(([id, node]) => order.has(id) && !(node.op === 'state' && node.value === id));
        if (!real.length) continue;
        events.push(new Map(real));
        const ev = events.length;
        for (const [id] of real) if (changes.places.has(id)) (state[order.get(id)].places ??= {})[ev] = this.page.position(changes.places.get(id));
        group.members.forEach((m, row) => {
          const args = columns.list.map(c => c[row]);
          if (kind === 'timer') found.push({ kind, ms: m.ms, ev, args });
          else if (kind === 'change') found.push({ kind, control: this.controlOf(m.element), ev, args, order: m.element.order });
          else if (!this.alwaysDisabled(m.element)) found.push({ kind, el: m.element.key, ev, args, order: m.element.order });
        });
      }
      if (kind === 'click') this.settleCovers(found, events);
      if (kind === 'timer') { this.checkTimerCount(found); sources.push(...found); }
      else sources.push(...found.sort((a, b) => a.order - b.order).map(({ order: _, ...source }) => source));
    }
    const ev = graph.input('ev');
    const next = state.map((s, i) => graph.state(i));
    events.forEach((changes, i) => {
      for (const [id, node] of changes) {
        const k = order.get(id);
        if (k !== undefined) next[k] = graph.op('sel', graph.op('eq', ev, graph.constant(i + 1)), copy(node), next[k]);
      }
    });

    const shownBy = this.mergeEqualStates(graph, state, next, [...order.keys()].map(id => Boolean(this.states[id].cell.slot)));

    const slots = [];
    for (const cell of [...this.slots.values()].sort((a, b) => a.slot.element.order - b.slot.element.order)) {
      if (!cell.written || !isInPage(page, cell.slot.element)) continue;
      const value = this.derived.get(cell) ?? this.representations.get(cell)?.current() ?? cell.loadValue;
      const { prop, el, name } = cell.slot;
      if (prop === 'text') slots.push({ prop, el, text: copyText(this.toText(value, cell.at)), at: this.page.position(cell.at ?? 0) });
      else if (prop === 'style') slots.push(...this.styleClasses(cell).map(([className, id]) => ({ prop: 'class', el, name: className, node: copy(this.equal(value.node, this.graph.constant(id))) })));
      else if (prop === 'class') slots.push({ prop, el, name, node: copy(value.node) });
      else slots.push({ prop, el, node: copy(value.node) });
    }

    // Drop the states that turned out to be copies, and number the rest again.
    const model = renumber({ state, next, slots }, shownBy, this.seed ? order.get(SEED_STATE) : null);
    return {
      ...model, strings: this.strings,
      argCount: Math.max(0, ...sources.map(s => s.args?.length ?? 0)),
      controls: this.controls.map(c => ({ id: c.id, el: c.element.key, kind: c.kind, init: c.init, optionCount: c.options.length })),
      sources, warnings: [...this.warnings.values()],
    };
  }
  /**
   * After `count++; el.textContent = count;` the page part and the variable are the same number forever. Finds such
   * pairs: start by assuming that all states with the same start are equal, and split them until every event
   * keeps equal states equal. Returns for each state the one that stands for it. Variables always stay.
   */
  mergeEqualStates(graph, state, next, isPagePart) {
    const best = (a, b) => (isPagePart[a] === isPagePart[b] ? a - b : isPagePart[a] - isPagePart[b]);
    let groups = new Map(), leader = [];
    const divide = keyOf => {
      groups = new Map();
      state.forEach((_, i) => { const k = keyOf(i); groups.set(k, [...(groups.get(k) ?? []), i]); });
      const out = [];
      for (const list of groups.values()) { const first = [...list].sort(best)[0]; for (const i of list) out[i] = first; }
      const same = out.every((x, i) => x === leader[i]);
      leader = out;
      return !same;
    };
    divide(i => `${state[i].type} ${state[i].init}`);
    for (;;) {
      const copy = copier(graph, id => leader[id]);
      if (!divide(i => `${leader[i]} ${copy(next[i]).id}`)) break;
    }
    return leader.map((x, i) => (isPagePart[i] ? x : i));
  }
  checkTimerCount(found) {
    if (found.length < 2) return;
    const used = this.timers.filter(t => this.results.some(r => r.group.timer === t && r.changes.size)), second = used[1] ?? this.timers[1];
    if (found.length > 2) this.fail((used[2] ?? second).node, `This page has ${found.length} timers. At most 2 are supported.`, 'Do everything in one timer, and count ticks for the slower parts.');
    this.warn(second.node, 'This page has two timers. When both are due at the same moment, their order can differ from the original.', 'If they change the same things, use one timer and count its ticks.');
  }

  /** Gives every value of element.style.x a class and a rule. Returns [class name, text id] for each. */
  styleClasses(cell) {
    const { page } = this, { element, name } = cell.slot, css = cssName(name);
    if (!page.styleRules) {
      if (page.styles.some(s => /\[\s*style/i.test(s.css))) this.fail(cell.at, 'The CSS of this page looks at the style attribute, so the program cannot change styles.', 'Use a class.');
      const head = page.elements.find(e => e.tag === 'head');
      const node = { nodeName: 'style', tagName: 'style', attrs: [], namespaceURI: head.node.namespaceURI, childNodes: [], parentNode: head.node };
      const style = { key: `e${page.nextKey++}`, order: page.elements.length, node, tag: 'style', attrs: new Map(), parent: head, id: '', classes: [], offset: 0, isHtml: true, hasChildElements: false };
      head.node.childNodes.push(node);
      page.elements.push(style);
      page.byKey.set(style.key, style);
      page.styles.push({ css: '', start: 0, line: 1, column: 1, element: style, media: '' });
      page.styleRules = { sheet: page.styles.at(-1), names: new Map() };
    }
    // The part that was in style="" is a starting value now.
    const attribute = element.node.attrs.find(a => a.name === 'style');
    if (attribute) attribute.value = attribute.value.split(';').filter(d => d.trim() && d.split(':')[0].trim().toLowerCase() !== css).join(';');
    return [...cell.values].filter(Boolean).map(value => {
      const { sheet, names } = page.styleRules, known = `${name}: ${value}`;
      if (!names.has(known)) {
        names.set(known, `offscript-style-${names.size + 1}`);
        sheet.css += `.${names.get(known)}${STRONG} { ${css}: ${value} }\n`;
      }
      return [names.get(known), this.intern(value)];
    });
  }
  controlOf(element) { return this.controls.find(c => c.element === element).id; }
  /**
   * Clicks on elements that are no buttons. An element that reacts just like the one around it needs nothing of its own.
   * One that does nothing, inside one that does something, must catch the click: that is an event 0.
   */
  settleCovers(found, events) {
    const { covered } = this.page, reaction = new Map();       // element -> what a click on it does, as text
    const meaning = events.map(changes => [...changes].map(([id, node]) => `${id}=${node.id}`).join());
    const own = e => JSON.stringify(found.filter(s => s.el === e.key).map(s => [meaning[s.ev - 1], s.args]));
    for (const e of [...covered].sort((a, b) => a.order - b.order)) {
      let outer = e.parent;
      while (outer && !reaction.has(outer)) outer = outer.parent;
      const mine = own(e), around = outer ? reaction.get(outer) : '[]';
      const drop = () => { for (let i = found.length - 1; i >= 0; i--) if (found[i].el === e.key) found.splice(i, 1); };
      if (mine === around || TABLE_PARTS.has(e.tag)) { drop(); continue; }
      const { node } = this.listeners.get(e).click[0];
      if (!canBeCovered(e)) this.fail(node, `A click on the <${e.tag}> would do something else than a click around it, and it cannot be told apart without JavaScript.`,
        e.tag === 'body' || e.tag === 'html' ? 'Listen to an element inside <body>.' : 'Use event.currentTarget instead of event.target, or put it in an element of its own.');
      reaction.set(e, mine);
      if (mine === '[]') found.push({ kind: 'click', el: e.key, ev: 0, args: [], order: e.order });
      for (const s of found) if (s.el === e.key) s.cover = true;
    }
  }
  alwaysDisabled(element) {
    const v = this.isDisabled(element);
    return isConst(v.node) && v.node.value === 1;
  }
}

// ---------------------------------------------------------------- helpers

/** Copies formulas into another graph, with other state numbers. Shared parts stay shared. */
function copier(graph, stateId) {
  const copies = new Map();
  return root => {
    const stack = [root];
    while (stack.length) {
      const n = stack[stack.length - 1];
      if (copies.has(n)) { stack.pop(); continue; }
      const waiting = n.args.filter(x => !copies.has(x));
      if (waiting.length) { stack.push(...waiting); continue; }
      copies.set(n, isConst(n) ? graph.constant(n.value) : n.op === 'input' ? graph.input(n.value)
        : n.op === 'state' ? graph.state(stateId(n.value)) : graph.op(n.op, ...n.args.map(x => copies.get(x))));
      stack.pop();
    }
    return copies.get(root);
  };
}
function mapText(t, f) {
  switch (t.t) {
    case 'lit': return t;
    case 'cat': return { t: 'cat', parts: t.parts.map(p => mapText(p, f)) };
    case 'sel': return { t: 'sel', cond: f(t.cond), a: mapText(t.a, f), b: mapText(t.b, f) };
    default: return { t: t.t, node: f(t.node) };
  }
}
function renumber({ state, next, slots }, leader, seed) {
  const kept = state.map((_, i) => i).filter(i => leader[i] === i), graph = new Graph();
  const copy = copier(graph, id => kept.indexOf(leader[id]));
  return {
    graph, state: kept.map((i, id) => ({ ...state[i], id })), next: kept.map(i => copy(next[i])),
    seed: seed === null || seed === undefined ? null : kept.indexOf(seed),
    slots: slots.map(s => (s.text ? { ...s, text: mapText(s.text, copy) } : { ...s, node: copy(s.node) })),
  };
}

/** Page text that no handler reads back. */
const isText = cell => cell.slot?.prop === 'text' && !cell.isRead;

/** Every graph node directly inside a value. */
function nodesOf(value) {
  if (value.node?.op) return [value.node];
  if (value.k === 'mixed') return value.alternatives.flatMap(x => [x.when, ...nodesOf(x.value)]);
  return value.k === 'text' ? nodesOfText(value.text) : [];
}
function nodesOfText(t) {
  switch (t.t) {
    case 'lit': case 'old': return [];
    case 'cat': return t.parts.flatMap(nodesOfText);
    case 'sel': return [t.cond, ...nodesOfText(t.a), ...nodesOfText(t.b)];
    default: return [t.node];
  }
}
/** False when the value depends on the random generator's starting point. */
const isFixed = value => nodesOf(value).every(isConst);

/** Equal formulas give equal text here. */
function signature(value) {
  const show = t => (t.t === 'lit' ? JSON.stringify(t.s) : t.t === 'cat' ? `[${t.parts.map(show)}]`
    : t.t === 'sel' ? `?${t.cond.id}(${show(t.a)}|${show(t.b)})` : `${t.t}${t.node.id}`);
  return value.k === 'text' ? show(value.text) : String(value.node.id);
}

/** What a Text shows for a given state. */
export function readText(t, state, strings, input = {}, memo = new Map()) {
  const value = n => evaluate(n, { state, input }, memo);
  switch (t.t) {
    case 'lit': return t.s;
    case 'num': return String(value(t.node));
    case 'str': return strings[value(t.node)];
    case 'sel': return readText(value(t.cond) ? t.a : t.b, state, strings, input, memo);
    default: return t.parts.map(p => readText(p, state, strings, input, memo)).join('');
  }
}
