// setInterval and clearInterval. The page has one CSS animation per timer and it always runs; whether a tick does
// anything is a true/false value, `active`. A variable that holds a timer holds one fixed thing, { k: 'timer' }, so
// everything here makes sure that this thing is always the newest one that JavaScript would have started.
import { isConst } from '../graph.js';
import { NotAView } from './interpreter.js';
import { Cell, Scope, UNDEFINED, bool, describe, isScalar } from './values.js';

const MINIMUM_INTERVAL = 200;

export function startTimer(vm, args, node) {
  if (vm.examining) throw new NotAView();
  if (vm.loading && vm.branches.length) vm.fail(node, 'This starts a timer only sometimes while the page loads.', 'Start it always, and use a variable to decide whether it does something.');
  const [f, delay] = [vm.resolve(args[0] ?? UNDEFINED), vm.resolve(args[1] ?? vm.number(0))];
  if (f.k !== 'function') vm.fail(node, `setInterval needs a function, but gets ${describe(f)}.`, 'Write setInterval(tick, 500), without () after the name.');
  if (args.length > 2) vm.fail(node, 'Extra arguments for setInterval are not supported.', 'Write setInterval(() => tick(1), 500).');
  if (delay.k !== 'num' || !isConst(delay.node)) vm.fail(node, 'The delay of setInterval must be a fixed number.', 'Write setInterval(tick, 500), and count ticks to go slower.');
  const ms = delay.node.value;
  if (!(ms >= MINIMUM_INTERVAL) || !Number.isInteger(ms)) vm.fail(node, `A timer of ${ms} ms is not supported.`, `Use a whole number of ${MINIMUM_INTERVAL} ms or more.`);
  const timer = vm.loading ? newTimer(vm, vm.timers.length, f, ms, node) : timerOfHandler(vm, f, ms, node);
  if (!vm.loading) {
    // Started twice, JavaScript has two timers.
    const running = timer.active.value.node;
    if (vm.decide(running) !== 0) vm.checks.push({
      path: vm.path(), bad: running, node, inputs: new Map(vm.rangeOfInput), refuse: true,
      message: 'This timer can be running already here. JavaScript would then start a second one, and everything would go twice as fast.',
      hint: 'Stop the old one first: clearInterval(id); id = setInterval(...). Or leave when it runs: if (id) return;',
    });
    vm.warn(node, `This timer starts in a handler. The page cannot restart its clock at that moment, so the first tick after a start can come up to ${ms} ms early. After that the ticks are ${ms} ms apart.`,
      'Nothing to do if that is fine. Counting in smaller steps makes the difference smaller.');
  }
  vm.assign(timer.active, bool(vm.one), node.at);
  const value = { k: 'timer', timer, fresh: true };
  vm.unkept.add(value);
  return value;
}

function newTimer(vm, key, f, ms, node) {
  const active = vm.newCell(vm.boolean(false), { name: 'timer runs', at: node.at });
  active.born = active.lastWrite = 0;
  active.loadValue = active.value;
  const timer = { id: vm.timers.length, key, value: f, ms, node, active, holders: new Set(), lost: false, atLoad: vm.loading, tried: new Set(), guess: null, isHeld: true };
  vm.timers.push(timer);
  return timer;
}

/**
 * A handler makes a new function each time it runs, and the same button can start its timer again and again. All of
 * these are one timer when the function does the same: when it uses nothing from inside the handler, or only things
 * that are always the same.
 */
function timerOfHandler(vm, f, ms, node) {
  let key = `${f.node.at} ${ms} ${f.permanent ? f.id : ''}`, value = f, isOwn = false;
  if (!f.permanent) {
    const captured = new Set();
    value = capture(vm, f, captured);
    isOwn = captured.size > 0;
    if (isOwn) key += ` ${vm.group?.key}`;
  }
  let timer = vm.timers.find(t => (t.atLoad ? f.permanent && t.value === f && t.ms === ms : t.key === key));
  if (!timer) {
    timer = newTimer(vm, key, value, ms, node);
    vm.loadCells.push(timer.active);
    vm.groups.push(timerGroup(timer));
    vm.grew = true;
  } else if (!f.permanent) {
    if (isOwn && timer.startedIn === vm.roundNumber) vm.fail(node, 'This timer is started in several ways.', 'Declare the function of the timer at the top, and start it by its name.');
    timer.value = value;
  }
  timer.startedIn = vm.roundNumber;
  return timer;
}
export const timerGroup = timer => ({ kind: 'timer', key: `timer ${timer.key}`, timer, members: [{ element: null, ms: timer.ms, listeners: [timer] }] });

/** The function as it will be when the timer calls it, long after the handler has ended. */
function capture(vm, f, captured, seen = new Map()) {
  if (f.permanent) return f;
  if (seen.has(f)) return seen.get(f);
  const copy = { ...f, thisValue: UNDEFINED };
  seen.set(f, copy);
  copy.scope = new CapturedScope(vm, f.scope, captured, seen);
  // Which variables does it use? Looking at every name in it is careful enough.
  const visit = node => {
    if (node.type === 'Identifier') copy.scope.find(node.name);
    for (const name in node) if (name !== 'source') for (const child of [node[name]].flat()) if (child?.type) visit(child);
  };
  visit(f.node);
  return copy;
}

class CapturedScope extends Scope {
  constructor(vm, scope, captured, seen) {
    super(scope.parent && new CapturedScope(vm, scope.parent, captured, seen));
    Object.assign(this, { vm, scope, captured, seen, copies: new Map() });
  }
  own(name) {
    const cell = this.scope.own(name);
    if (!cell || this.vm.persistent.has(cell)) return cell;
    this.captured.add(cell);
    // Its value is read later: `const id = setInterval(() => { clearInterval(id); })` has none yet at this moment.
    if (!this.copies.has(name)) this.copies.set(name, new CapturedCell(this.vm, cell, this));
    return this.copies.get(name);
  }
}

/**
 * After `if (busy) return;` a const is "undefined, or its value": the first belongs to the path that left before.
 * The timer was not started on that path. This looks only at values that are never undefined by themselves.
 */
function certain({ value, constant, first }) {
  if (value.k !== 'mixed' || !constant || !first) return value;
  const name = first.type === 'CallExpression' && (first.callee.name ?? first.callee.property?.name);
  if (!/^(Literal|FunctionExpression|ArrowFunctionExpression)$/.test(first.type) && !['setInterval', 'getElementById', 'querySelector'].includes(name)) return value;
  const rest = value.alternatives.filter(x => x.value.k !== 'undef');
  return rest.length === 1 ? rest[0].value : value;
}

class CapturedCell extends Cell {
  constructor(vm, original, scope) {
    super(UNDEFINED, { name: original.name, at: original.at, constant: original.constant });
    delete this.value;
    let known = null;
    Object.defineProperty(this, 'value', {
      get: () => {
        if (known) return known;
        const v = certain(original);
        const say = () => vm.fail(original.at, `The timer uses \`${original.name}\`, which belongs to this handler.`, `Declare \`${original.name}\` at the top of the script, with let.`);
        if (v.k === 'function') return known = capture(vm, v, scope.captured, scope.seen);
        if (v.k === 'timer') return known = { k: 'timer', timer: v.timer };
        if (isScalar(v) ? !isConst(v.node) : !(['undef', 'null', 'element', 'native'].includes(v.k) || v.permanent)) say();
        return v;
      },
      set: () => vm.fail(original.at, `The timer changes \`${original.name}\`, which belongs to this handler.`, `Declare \`${original.name}\` at the top of the script, with let.`),
    });
  }
}

export function stopTimer(vm, args) {
  if (vm.examining) throw new NotAView();
  const value = vm.resolve(args[0] ?? UNDEFINED);
  for (const timer of vm.timers) {
    // When the variable holds no timer, none runs. Then the timer has stopped after this, whatever it held.
    const isIt = holds(vm, value, timer);
    if (isIt === vm.zero || isIt === vm.one) continue;
    vm.enter(vm.not(isIt));
    const stopped = vm.decide(timer.active.value.node) === 0;
    vm.leave();
    if (stopped) vm.assign(timer.active, bool(vm.zero));
  }
  vm.each(value, v => {
    if (v.k === 'timer') vm.assign(v.timer.active, bool(vm.zero));
    else if (!['undef', 'null', 'num', 'bool'].includes(v.k)) vm.fail(vm.callNode, `clearInterval needs a timer, but gets ${describe(v)}.`, 'Write id = setInterval(...); and later clearInterval(id);');
    return UNDEFINED;
  });
  return UNDEFINED;
}

/** Called when a value goes into a variable, an array or an object. */
export function keepTimer(vm, value, cell, at) {
  if (value.k === 'mixed') {
    if (!value.alternatives.some(x => x.value.k === 'timer')) return value;
    return { ...value, alternatives: value.alternatives.map(x => ({ ...x, value: keepTimer(vm, x.value, cell, at) })) };
  }
  if (value.k !== 'timer') return value;
  if (!value.fresh) {
    if (cell.value === value || cell.value?.k === 'mixed' && cell.value.alternatives.some(x => x.value === value)) return value;
    vm.fail(at, 'This copies the number of a timer to a second place, where it can become outdated.', 'Keep it in one variable, and use that variable everywhere.');
  }
  vm.unkept.delete(value);
  value.kept ??= { k: 'timer', timer: value.timer };
  value.timer.holders.add(cell);
  return value.kept;
}

/** At the end of a handler: which timers were started without keeping their number? */
export function checkKept(vm) {
  for (const { timer } of vm.unkept) timer.lost = true;
  vm.unkept.clear();
}
/** clearInterval(id) stops the newest timer here, so `id` may never hold the number of an older one. */
export function checkHolders(vm) {
  for (const { holders, lost, node } of vm.timers) {
    const lasting = [...holders].filter(c => vm.persistent.has(c));
    if (lasting.length > 1 || (lasting.length && lost)) {
      vm.fail(node, lost ? 'This timer is kept in a variable in one place and started without that in another.' : 'This timer is kept in more than one variable.', 'Always write the same: id = setInterval(...);');
    }
  }
}

// ---------------------------------------------------------------- is it running?

/**
 * Most programs already have a variable that says whether the timer runs: `id` is null when it does not, or there is
 * a `running`. Then `active` needs no place of its own, and `if (id) return;` proves that the timer is not started
 * twice. So this guesses a connection and checks after every handler that it still holds. A wrong guess is dropped.
 */
export const holds = (vm, value, timer) => {
  if (value.k === 'timer') return value.timer === timer ? vm.one : vm.zero;
  if (value.k !== 'mixed') return vm.zero;
  return value.alternatives.reduce((sum, x) => (x.value.k === 'timer' && x.value.timer === timer ? vm.or(sum, x.when) : sum), vm.zero);
};
const boolOf = cell => (cell.value.k === 'bool' ? cell.value.node : null);
const GUESS = {
  is: (vm, t, c) => holds(vm, c.value, t),
  yes: (vm, t, c) => boolOf(c),
  no: (vm, t, c) => boolOf(c) && vm.not(boolOf(c)),
};

/** What `active` is now according to the guess; null when it does not follow from anything else. */
export function guessed(vm, timer) {
  const { guess } = timer;
  return guess && GUESS[guess.kind] ? GUESS[guess.kind](vm, timer, guess.cell) : null;
}
export function nextGuess(vm, timer) {
  const cells = vm.loadCells.filter(c => c.loadValue?.k === 'bool' && vm.representations.has(c) && !vm.timers.some(t => t.active === c));
  // Or a button is disabled while the timer runs.
  for (const cell of vm.slots.values()) if (cell.loadValue.k === 'bool' && cell.written) cells.push(cell);
  const options = [
    ...[...timer.holders].filter(c => vm.persistent.has(c)).map(cell => ({ kind: 'is', cell })),
    ...cells.flatMap(cell => [{ kind: 'yes', cell }, { kind: 'no', cell }]),
    { kind: 'own', cell: null },
  ];
  const next = options.find(o => ![...timer.tried].some(t => t.kind === o.kind && t.cell === o.cell));
  timer.tried.add(next);
  timer.guess = next;
  timer.isHeld = true;
}
/** The variable that holds the number of this timer. */
const holderOf = (vm, timer) => [...timer.holders].find(c => vm.persistent.has(c));
/** "While the timer runs, its variable holds its number." Then clearInterval(id) certainly stops it. */
const heldNow = (vm, timer, valueOf = c => c.value, now = timer.active.value.node) => {
  const holder = holderOf(vm, timer);
  return holder ? vm.or(vm.not(now), holds(vm, valueOf(holder), timer)) : vm.one;
};
export function takeAsFacts(vm) {
  for (const t of vm.timers) if (t.isHeld) { const fact = heldNow(vm, t); if (!isConst(fact)) vm.takeAsFact(fact); }
}
/** Is the guess still right with the values as they are now? */
export function guessHolds(vm, timer) {
  const { guess, active } = timer, now = active.value.node;
  if (!guess) return now === active.loadValue.node;
  if (guess.kind === 'own') return true;
  const same = guessed(vm, timer);
  if (!same) return false;
  return same === now || (vm.neverBoth(now, vm.not(same)) && vm.neverBoth(same, vm.not(now)));
}
export function isHeldNow(vm, timer) {
  const holder = holderOf(vm, timer), now = timer.active.value.node;
  return !timer.isHeld || !holder || vm.neverBoth(now, vm.not(holds(vm, holder.value, timer)));
}
export const isHeldAtLoad = (vm, timer) => !timer.isHeld || heldNow(vm, timer, c => c.loadValue, timer.active.loadValue.node) === vm.one;
export function guessHoldsAtLoad(vm, { guess, active, id }) {
  if (!guess || guess.kind === 'own') return true;
  const { cell } = guess, now = active.loadValue.node;
  const timer = vm.timers[id];
  if (guess.kind === 'is') return holds(vm, cell.loadValue, timer) === now;
  return (guess.kind === 'yes' ? cell.loadValue.node : vm.not(cell.loadValue.node)) === now;
}
/** The value of `active` at the start of a handler. */
export function startValue(vm, timer) {
  const { guess, active } = timer;
  if (!guess) return active.loadValue;
  const own = vm.representations.get(active)?.current() ?? active.loadValue;
  if (guess.kind === 'own') return own;
  return bool(guessed(vm, timer) ?? vm.zero);
}
