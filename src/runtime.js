// The machine that lets CSS remember.
//
//   o-k   sees which switches, checkboxes and timers changed, and adds them up into one number, --D0
//   o-d1  ... o-dN: each shows that number one drawn frame later than the one outside it
//   o-f   compares neighbours to learn how many frames ago something changed, and picks a phase
//   o-g, o-h  delay that by one more frame, so there is always an idle frame between two phases
//   o-a   the app: state, formulas, and two paused animations used as memory
//   o-b   the page's own content, apart from the notice, so that :first-child and gaps are not disturbed
//
// In phase 1 the animation `cap` runs for a moment and copies every next value (--n) into --m.
// In phase 2 `hold` runs and copies --m into --h, which the state (--s) reads. Because the two never run
// together, the loop s -> n -> m -> h -> s is never a cycle at any one moment.
//
// Each source of events has a live value p and the last value the app has dealt with, q. They differ
// exactly while an event waits, so nothing is lost when several happen together. q is stored with the state.
//
// Memory by paused animations is Jane Ori's idea ("CPU Hack"). Wrappers are display:contents and use tag
// names no page has, so the page's own CSS and layout do not notice them.

import { CompileError } from './errors.js';

const NONE = 9999;                          // --pk when nothing waits
const TICKS = 8;                            // a timer counts 0..7, so up to 7 ticks can wait their turn
const BOOT_DELAY = 50, NOTICE_DELAY = 2500; // milliseconds
const NOTICE = 'This page works without JavaScript by keeping its memory in CSS. ' +
  'This browser cannot do that yet, so the buttons will not work here. Please open it in a recent version of Chrome or Edge.';

const attr = s => `"${String(s).replace(/["\\]/g, '\\$&').replace(/</g, '\\3c ')}"`;
export const element = (el, key = 'data-k') => `[${key}~=${attr(el)}]`;
/** The mark of option number i (from 0, groups do not count) of a <select>. */
export const optionMark = (el, i) => `${el}-${i}`;
export const textOf = el => `o-t[data-t=${attr(el)}]::after`;

/**
 * @param model  AppModel
 * @param v      name => CSS variable name, such as 'p1' => '--p1'
 * @param isBig, isWhole   input name => whether its value needs two variables, or is never a fraction
 * @param halves whole number => [high, low]
 * @param key    the attribute that marks elements
 */
export function runtime(model, { v, fallback, isBig, isWhole, halves, key }) {
  const numbers = [], use = name => { numbers.push(v(name)); return v(name); };
  const get = name => `var(${v(name)})`;

  // ---- sources. Several listeners on one button share one switch, each with its own q.
  const boot = model.sources.find(s => s.kind === 'boot') ?? (fallback ? { kind: 'boot', ev: 0, args: [] } : null);
  const sources = [...(boot ? [boot] : []), ...model.sources.filter(s => s.kind !== 'boot')];
  if (sources.length >= NONE) throw new CompileError(`This page has ${sources.length} listeners. The limit is ${NONE - 1}.`);
  const signals = [], byKey = new Map(), buttonAttrs = new Map(), covers = new Map();
  /** The thing that changes when an event happens. Listeners on the same element share it. */
  const signal = (key, make) => {
    if (!byKey.has(key)) { const s = { listeners: 0, ...make(signals.length + 1) }; byKey.set(key, s); signals.push(s); }
    const s = byKey.get(key);
    s.listeners++;
    return s;
  };
  const waiting = sources.map((source, i) => {
    if (source.kind === 'click') {
      const s = signal(`click ${source.el}`, n => ({ name: use(`p${n}`), kind: 'click', id: `offscript-p${n}` }));
      if (source.cover) {
        // Not a button. A label is laid over the element, and pressing it presses a hidden button of ours. A label takes no
        // focus, as the element in the original, so Enter and Space afterwards do nothing.
        covers.set(source.el, { id: `offscript-b${s.id.slice(11)}`, target: s.id });
        return { source, signal: s, i: i + 1 };
      }
      // No type="button": the front end only accepts buttons in a form that have it already, and page CSS may look at it.
      buttonAttrs.set(source.el, `popovertarget="${s.id}"`);
      return { source, signal: s, i: i + 1 };
    }
    if (source.kind === 'change') {
      const c = model.controls.find(x => x.id === source.control);
      if (!c) throw new Error(`No control ${source.control}`);
      return { source, signal: signal(`control ${c.id}`, () => ({ name: v(`c${c.id}`), kind: c.kind, init: c.init })), i: i + 1 };
    }
    return { source, signal: signal(source, n => ({ name: use(`p${n}`), kind: source.kind, ms: source.ms })), i: i + 1 };
  });

  // ---- what the outermost wrapper sees
  let root = '';
  for (const s of signals) if (s.kind === 'click') root += `o-k:has(#${s.id}:popover-open){${s.name}:1}\n`;
  for (const c of model.controls) {
    const name = use(`c${c.id}`);
    if (c.kind === 'select') {
      // Each option carries its own mark. Counting them in CSS goes wrong as soon as there is an <optgroup>.
      for (let i = 1; i < c.optionCount; i++) root += `o-k:has(${element(optionMark(c.el, i), key)}:checked){${name}:${i}}\n`;
    } else root += `o-k:has(${element(c.el, key)}:checked){${name}:1}\n`;
    buttonAttrs.set(c.el, 'autocomplete="off"');   // a reload must not bring back an old choice
  }
  const animations = [];
  for (const s of signals) {
    if (s.kind === 'boot') {
      root += `@keyframes offscript-boot{to{${s.name}:1}}\n`;
      animations.push(`offscript-boot 1ms ${BOOT_DELAY}ms step-end both`);
    } else if (s.kind === 'timer') {
      const id = `offscript-timer${animations.length}`;
      const frames = Array.from({ length: TICKS }, (_, k) => `${k * 100 / TICKS}%{${s.name}:${k}}`).join('');
      root += `@keyframes ${id}{${frames}100%{${s.name}:0}}\n`;
      animations.push(`${id} ${s.ms * TICKS}ms step-end infinite`);
    }
  }

  // ---- phases
  const most = Math.max(1, ...signals.map(s => s.listeners));
  const extra = Math.max(2, most - 1);              // extra rounds when several events come together
  // One change is seen as an odd step. A select or a radio pair can make an even one, and hide a tick in the
  // same frame; several listeners always need several rounds. Then every change gets the extra rounds.
  const uneven = signals.some(s => s.kind === 'select' || s.kind === 'radio') && signals.length > 1;
  const phases = scheduler({ lanes: 7 + 4 * extra, extra, always: most > 1 || uneven, v });
  const sum = signals.map((s, i) => `${2 * i + 1}*var(${s.name})`).join(' + ') || '0';
  root += `o-k{${v('o-D0')}:calc(${sum})}\n`;

  // ---- queue
  const q = [], queue = [], captured = [], waits = [];
  for (const { i, signal: p } of waiting) {
    const now = `var(${p.name})`, seen = get(`q${i}`), first = p.init ?? 0;
    q.push(`${use(`q${i}`)}:var(${v(`hq${i}`)},${first})`);
    // A radio button that is switched off by its neighbour is no event; its q just follows.
    const waits1 = p.kind === 'radio' ? `max(0,${now} - ${seen})` : `min(1,abs(${now} - ${seen}))`;
    waits.push(`${i} + ${NONE}*(1 - ${waits1})`);
    const done = p.kind === 'timer' ? `mod(${seen} + 1,${TICKS})` : now;
    const other = p.kind === 'radio' ? `min(${now},${seen})` : seen;
    queue.push(`${use(`nq${i}`)}:if(style(${v('pk')}:${i}):${done};else:${other})`);
    captured.push({ next: v(`nq${i}`), kept: v(`mq${i}`), held: v(`hq${i}`), init: String(first), seen: v(`q${i}`) });
  }
  /** `if()` over the sources, grouping those that give the same value. */
  const table = values => {
    const groups = new Map();
    values.forEach((x, i) => { if (x !== '0') groups.set(x, [...(groups.get(x) ?? []), `style(${v('pk')}:${i + 1})`]); });
    return groups.size ? `if(${[...groups].map(([x, tests]) => `${tests.join(' or ')}:${x};`).join('')}else:0)` : '0';
  };
  const event = [`${use('pk')}:min(${[NONE, ...waits].join()})`, `${use('ev')}:${table(waiting.map(w => String(w.source.ev)))}`];
  for (let k = 0; k < model.argCount; k++) {
    const name = `a${k}`, values = waiting.map(w => (w.source.args[k] ?? 0) + 0);
    if (isBig(name)) {
      event.push(`${use(`${name}h`)}:${table(values.map(x => halves(x)[0]))}`, `${use(`${name}l`)}:${table(values.map(x => halves(x)[1]))}`);
    } else {
      // A fraction stays exact only in a variable that is not registered: that one is copied as text.
      event.push(`${isWhole(name) ? use(name) : v(name)}:${table(values.map(String))}`);
    }
  }

  // ---- markup. The layer comes first and its !important wins, so "reduce motion" resets cannot stop the memory.
  const tags = ['o-k', ...phases.tags, 'o-a'];
  const switches = signals.filter(s => s.kind === 'click').map(s => `<o-p popover="manual" id="${s.id}"></o-p>`).join('');
  const hidden = [...covers.values()].map(c => `<button type="button" id="${c.id}" popovertarget="${c.target}"></button>`).join('');
  const notice = fallback ? `<o-n>${NOTICE}</o-n>` : '';
  const wrapper = fallback ? 'o-b' : 'o-a';
  // A rule such as `* { color: gray }` also finds our elements. Text must look as if they were not there.
  // `unset` means: take over what text takes over from around it, and have nothing else. It does not reach these two.
  // Rules such as `*::before { content: "." }` must not draw anything on our elements either.
  const all = [...tags, 'o-b', 'o-t'], NEUTRAL = 'all:unset!important;direction:inherit!important;unicode-bidi:normal!important';
  const layer = `${all.join()},o-t::after{${NEUTRAL}}
${all.join()}{display:contents!important}
${all.flatMap(t => (t === 'o-t' ? [`${t}::before`] : [`${t}::before`, `${t}::after`])).join()}${fallback ? ',o-n::before,o-n::after' : ''}{content:none!important}
[${key}~=offscript]{display:none!important}
${covers.size ? coverRules([...covers.keys()], key) : ''}o-p{display:none!important}
o-k{animation:${animations.join() || 'none'}!important}
${phases.transitions}
o-a{animation:offscript-cap 1ms infinite,offscript-hold 1ms infinite!important;animation-play-state:paused,paused!important}
@container style(${v('o-ph')}:1){o-a{animation-play-state:running,paused!important}}
@container style(${v('o-ph')}:2){o-a{animation-play-state:paused,running!important}}
${fallback ? `o-n{display:block;position:fixed;z-index:2147483647;inset:auto 0 0;margin:0;box-sizing:border-box;height:0;overflow:hidden;visibility:hidden;font:16px/1.5 system-ui,sans-serif;animation:offscript-notice 1ms ${NOTICE_DELAY}ms forwards!important}
@container style(${v('q1')}:1){o-n{display:none!important}}` : ''}`;
  const css = `${root}${phases.css}${fallback ? '@keyframes offscript-notice{to{height:auto;visibility:visible;padding:12px 16px;background:#fff6d6;color:#222}}\n' : ''}`;
  return {
    numbers, local: phases.local, layer, css, buttonAttrs, covers, captured, wrapper,
    before: [...q, ...event], after: queue,
    open: `<${tags[0]}>${switches}${hidden && `<o-p>${hidden}</o-p>`}${tags.slice(1).map(t => `<${t}>`).join('')}${notice}${fallback ? '<o-b>' : ''}`,
    close: (fallback ? '</o-b>' : '') + tags.toReversed().map(t => `</${t}>`).join(''),
  };
}

/** The mark of what is laid over an element that can be clicked and is no button. */
export const COVER = 'offscript-c';
/** The mark of the elements under it. One with a z-index would stand above it, so the mouse must go through them. */
export const UNDER = 'offscript-u';
/**
 * The label finds the outside of its element by name. So the element itself keeps its own `position`, and whatever stands
 * in it at its place. Where that does not work, because the element is positioned, 0px is right: then the label
 * is placed inside it. The label is transparent.
 */
function coverRules(els, key) {
  const at = el => element(el, key), side = s => `${s}:anchor(${s},0px)!important`;
  return `[${key}~=${COVER}]{all:unset!important;display:block!important;position:absolute!important;${['top', 'right', 'bottom', 'left'].map(side).join(';')};align-self:stretch!important;justify-self:stretch!important;border-radius:inherit!important}
[${key}~=${COVER}]::before,[${key}~=${COVER}]::after{content:none!important}
[${key}~=${UNDER}]{pointer-events:none!important}
${els.map((el, i) => `${at(el)}{anchor-name:--offscript-a${i}!important}\n${at(el)}>[${key}~=${COVER}]{position-anchor:--offscript-a${i}!important}`).join('\n')}
`;
}

/**
 * Turns changes of --D0 into phases: 1 (copy), idle, 2 (keep), idle. One change gives one round; when several
 * come close together there are `extra` more. It counts drawn frames, never time, so slow computers only take longer.
 */
function scheduler({ lanes: N, extra, always, v: name }) {
  // Not numbered like the rest, so they get a prefix no page uses.
  const v = x => name(`o-${x}`);
  const at = [...Array(N).keys()], get = name => `var(${v(name)})`, D = i => get(`D${i}`);
  const inherit = names => names.map(n => `${v(n)}:inherit;`).join('');
  const upTo = k => Array.from({ length: k }, (_, j) => `D${j}`);
  const lane = i => `o-d${i}`, lag = name => `transition:${v(name)} 0s 1ms!important`;
  let css = '', transitions = '';
  for (let i = 1; i <= N; i++) {
    css += `${lane(i)}{${inherit(upTo(i))}${v(`D${i}`)}:${D(i - 1)}}\n`;
    transitions += `${lane(i)}{${lag(`D${i}`)}}\n`;
  }
  transitions += `o-g{${lag('b1')}}`;
  const rules = [
    // x_i: something changed i frames ago.  y_i: something changed in the last i+1 frames.
    ...at.map(i => [`x${i}`, `min(1,abs(${D(i)} - ${D(i + 1)}))`]),
    ...at.map(i => [`y${i}`, i ? `max(${get(`y${i - 1}`)},${get(`x${i}`)})` : get('x0')]),
    // m_i: that change belongs to the newest group (gaps of less than 4 frames).
    ...at.map(i => [`g${i}`, i ? `calc(${get(`x${i}`)}*min(1,1 - ${get(`y${i - 1}`)}${[1, 2, 3].filter(k => k <= i).map(k => ` + ${get(`g${i - k}`)}`).join('')}))` : get('x0')]),
    // Frames since the newest change, and since the first change of its group.
    ['since', `calc(${at.map(i => `1 - ${get(`y${i}`)}`).join(' + ')})`],
    ['first', `max(${at.map(i => `${i}*${get(`g${i}`)}`).join()})`],
    ['many', always ? '1' : `min(1,max(0,${at.map(i => get(`x${i}`)).join(' + ')} - 1) + ${at.map(i => `(1 - mod(abs(${D(i)} - ${D(i + 1)}),2))*${get(`x${i}`)}`).join(' + ')})`],
    ['on', `clamp(0,4 + ${4 * extra}*${get('many')} - ${get('since')},1)`],
    ['b', `calc(${get('on')}*clamp(0,2 - mod(${get('first')},4),1))`],
  ];
  css += `o-f{${inherit(upTo(N + 1))}\n${rules.map(([n, x]) => `${v(n)}:${x};`).join('\n')}}\n`;
  css += `o-g{${inherit(['on', 'b'])}${v('b1')}:${get('b')}}\n`;
  css += `o-h{${inherit(['on', 'b', 'b1'])}${v('ph')}:calc(${get('on')}*(${get('b')}*${get('b1')} + 2*(1 - ${get('b')})*(1 - ${get('b1')})))}\n`;
  const own = [...upTo(N + 1), ...rules.map(r => r[0]), 'b1'].map(v);
  return { css, transitions, tags: [...at.map(i => lane(i + 1)), 'o-f', 'o-g', 'o-h'], local: [...own, v('ph')] };
}
