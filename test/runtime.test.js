// The runtime in a real browser with JavaScript disabled: does CSS really remember, whatever sets it off?
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as engines from './browser.js';
import { emit } from '../src/emit.js';
import { model, counter, snake, step, show, page, read, num, str, cat, lit, choose, dice } from './helpers/models.js';

const { chromium, openPage } = engines;
const dir = mkdtempSync(path.join(tmpdir(), 'offscript-'));
const browser = await chromium.launch();
test.after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Waits for a condition. The machine may be busy, so tests wait for results and not for a time. */
async function until(check, what, patience = 15000) {
  const end = Date.now() + patience;
  for (;;) {
    const x = await check();
    if (x) return x;
    if (Date.now() > end) assert.fail(`never happened: ${typeof what === 'function' ? await what() : what}`);
    await sleep(20);
  }
}
let files = 0;
async function open(m, body, { css = '', options, change = x => x, in: b = browser, ...rest } = {}) {
  const out = emit(m, options ?? { fallback: true }), file = path.join(dir, `${files++}.html`);
  writeFileSync(file, change(page(out, body, css)));
  const tab = await openPage(b, rest);
  await tab.goto(`file://${file}`);
  const see = () => read(tab, out);
  /** Waits until the state is `want`, then checks that it stays so. */
  const reach = async (want, label = '') => {
    await until(async () => String((await see()).state) === String(want), async () => `${label} state ${want}, got ${(await see()).state}`);
    await sleep(60);
    assert.deepEqual((await see()).state, want, label);
  };
  const ready = async () => { if (options?.fallback !== false) await until(() => tab.evaluate(() => getComputedStyle(document.querySelector('o-a')).getPropertyValue('--q1') === '1'), 'boot'); await sleep(250); };
  await ready();
  return { tab, out, see, reach, el: k => tab.locator(`[data-k="${k}"]`), close: () => tab.context().close() };
}
const counterBody = ({ a, t }) => `<button ${a('b0')}>+</button> <p data-k="out">${t('out')}</p>`;

test('a click is counted, by mouse, Enter and Space, and shown', async () => {
  const p = await open(counter(), counterBody);
  assert.equal((await p.see()).texts.out, '0');
  let n = 0;
  for (let i = 0; i < 10; i++) { await p.el('b0').click(); await p.reach([++n], `mouse ${n}`); }
  await p.el('b0').focus();
  for (const key of ['Enter', 'Space']) for (let i = 0; i < 10; i++) { await p.tab.keyboard.press(key); await p.reach([++n], `${key} ${n}`); }
  assert.equal((await p.see()).texts.out, '30');
  await p.close();
});
test('a tap is counted', async () => {
  const p = await open(counter(), counterBody, { hasTouch: true });
  for (let n = 1; n <= 15; n++) { await p.el('b0').tap(); await p.reach([n], `tap ${n}`); }
  await p.close();
});
test('large, negative and repeated numbers survive, with a seventh digit', async () => {
  const m = model([['n', 1999999], ['k', 0]], ({ s: [n, k], op, on, arg }) => ({
    argCount: 1, sources: [{ kind: 'click', el: 'up', ev: 1, args: [1000001] }, { kind: 'click', el: 'down', ev: 1, args: [-1999999999] }],
    next: [on(n, { 1: op('+', n, arg(0)) }), on(k, { 1: op('+', k, 1) })], slots: [{ prop: 'text', el: 'o', text: num(n) }],
  }));
  const p = await open(m, ({ a, t }) => `<button ${a('up')}>up</button><button ${a('down')}>down</button><p>${t('o')}</p>`);
  let state = [1999999, 0];
  for (const i of [0, 0, 1, 1, 0]) {
    state = step(m, state, m.sources[i]);
    await p.el(['up', 'down'][i]).click(); await p.reach(state);
    if (Math.abs(state[0]) < 2147483647) assert.equal((await p.see()).texts.o, String(state[0]));
  }
  await p.close();
});
test('a fraction given to a handler keeps all its digits', async () => {
  const m = model([['n', 0]], ({ s: [n], op, on, arg }) => ({
    argCount: 1, sources: [1 / 3, 0.1, -2.5].map((v, i) => ({ kind: 'click', el: `b${i}`, ev: 1, args: [v] })),
    next: [on(n, { 1: op('floor', op('*', arg(0), 1000000000)) })],
  }));
  const p = await open(m, ({ a }) => [0, 1, 2].map(i => `<button ${a(`b${i}`)}>${i}</button>`).join(''));
  for (const [i, want] of [[0, 333333333], [1, 100000000], [2, -2500000000]]) { await p.el(`b${i}`).click(); await p.reach([want]); }
  await p.close();
});
test('several buttons, clicked quickly in turn, lose nothing', async () => {
  const m = model([['log', 0]], ({ s: [n], op, on, arg }) => ({
    argCount: 1, sources: [1, 2, 3].map(d => ({ kind: 'click', el: `b${d}`, ev: 1, args: [d] })),
    next: [on(n, { 1: op('rem', op('+', op('*', n, 7), arg(0)), 9973) })],
  }));
  const p = await open(m, ({ a }) => [1, 2, 3].map(d => `<button ${a(`b${d}`)}>${d}</button>`).join(''));
  let state = [0];
  const r = dice(3);
  let last = -1;
  for (let i = 0; i < 40; i++) {
    let k; do k = r.below(3); while (k === last);
    last = k;
    state = step(m, state, m.sources[k]);
    await p.el(`b${k + 1}`).click(); await sleep(110);
  }
  await p.reach(state);
  await p.close();
});
test('two listeners on one button both run, in order', async () => {
  const m = model([['a', 1], ['n', 0]], ({ s: [a, n], op, on }) => ({
    sources: [1, 2, 3, 4].map(ev => ({ kind: 'click', el: 'b0', ev, args: [] })).concat({ kind: 'click', el: 'b1', ev: 1, args: [] }),
    next: [on(a, { 1: op('+', a, 1), 2: op('*', a, 2), 3: op('-', a, 3), 4: op('rem', a, 1000) }), on(n, { 1: op('+', n, 1), 2: op('+', n, 1), 3: op('+', n, 1), 4: op('+', n, 1) })],
  }));
  const p = await open(m, ({ a }) => `<button ${a('b0')}>x</button><button ${a('b1')}>y</button>`);
  let s = [1, 0];
  for (let i = 0; i < 6; i++) {
    for (const source of m.sources.slice(0, 4)) s = step(m, s, source);
    await p.el('b0').click(); await p.reach(s, `click ${i}`);
    s = step(m, s, m.sources[0]);
    await p.el('b1').click(); await p.reach(s, `other ${i}`);
  }
  await p.close();
});
test('a timer ticks at its own pace, together with clicks', async () => {
  const m = model([['ticks', 0], ['clicks', 0]], ({ s: [t, c], op, on }) => ({
    sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }, { kind: 'timer', ms: 300, ev: 2, args: [] }],
    next: [on(t, { 2: op('+', t, 1) }), on(c, { 1: op('+', c, 1) })],
  }));
  const p = await open(m, ({ a }) => `<button ${a('b0')}>x</button>`);
  const [from] = (await p.see()).state, start = Date.now();
  for (let i = 0; i < 25; i++) { await p.el('b0').click(); await sleep(170); }
  const { state } = await p.see(), passed = (Date.now() - start) / 300;
  await sleep(300);
  assert.equal((await p.see()).state[1], 25);
  assert.ok(Math.abs(state[0] - from - passed) <= 2, `${state[0] - from} ticks in the time of ${passed.toFixed(1)}`);
  await p.close();
});
test('checkbox, radio and select: events and live values', async () => {
  const m = model([['tick', 0], ['size', 1], ['pick', 0], ['n', 0]], ({ s: [tick, size, pick, n], op, on, ev, control, arg }) => ({
    argCount: 1,
    controls: [{ id: 0, el: 'cb', kind: 'checkbox', init: 1, optionCount: 0 }, { id: 1, el: 'sel', kind: 'select', init: 2, optionCount: 4 },
      { id: 2, el: 'r1', kind: 'radio', init: 1, optionCount: 0 }, { id: 3, el: 'r2', kind: 'radio', init: 0, optionCount: 0 }],
    sources: [{ kind: 'change', control: 0, ev: 1, args: [] }, { kind: 'change', control: 1, ev: 2, args: [] },
      { kind: 'change', control: 2, ev: 3, args: [7] }, { kind: 'change', control: 3, ev: 3, args: [8] }, { kind: 'click', el: 'b0', ev: 4, args: [] }],
    // The last one counts events of every kind, so an extra event would show.
    next: [on(tick, { 1: control(0) }), on(size, { 2: control(1) }), on(pick, { 3: arg(0) }), op('sel', op('lt', 0, ev), op('+', n, 1), n)],
  }));
  const p = await open(m, ({ a }) => `<label><input type="checkbox" checked ${a('cb')}>c</label>
    <select ${a('sel')}><option data-k="sel-0">a<optgroup label="G"><option data-k="sel-1">b<option selected data-k="sel-2">c</optgroup><option data-k="sel-3">d</select>
    <input type="radio" name="r" checked ${a('r1')}><input type="radio" name="r" ${a('r2')}><button ${a('b0')}>x</button>`);
  await p.reach([0, 1, 0, 0], 'nothing happens by itself');
  await p.el('cb').click(); await p.reach([0, 1, 0, 1], 'off');
  await p.el('cb').click(); await p.reach([1, 1, 0, 2], 'on');
  for (const [i, k] of [[0, 3], [3, 4], [1, 5]]) { await p.el('sel').selectOption({ index: i }); await p.reach([1, i, 0, k], `select ${i}`); }
  await p.el('r2').click(); await p.reach([1, 1, 8, 6], 'second radio: one event, not two');
  await p.el('r1').click(); await p.reach([1, 1, 7, 7], 'first radio');
  await p.el('r2').click(); await p.reach([1, 1, 8, 8], 'second radio again');
  await p.el('sel').selectOption({ index: 2 }); await p.el('cb').click(); await p.el('b0').click();
  await p.reach([0, 2, 8, 11], 'three at once');
  await p.close();
});

const boot = () => model([['seed', 12345], ['card', 0], ['n', 0]], ({ s: [seed, card, n], op, on }) => {
  const next = op('rem', op('+', op('*', seed, 1103), 12345), 99991);
  const draw = op('floor', op('*', op('/', next, 99991), 1000));
  return { seed: 0, sources: [{ kind: 'boot', ev: 1, args: [] }, { kind: 'click', el: 'b0', ev: 2, args: [] }],
    next: [on(seed, { 1: next, 2: next }), on(card, { 1: draw, 2: draw }), on(n, { 1: op('+', n, 1), 2: op('+', n, 1) })] };
});
const generator = s => (s * 1103 + 12345) % 99991, body0 = ({ a }) => `<button ${a('b0')}>x</button>`;
test('load-time code runs once, and each visit has other random numbers', async () => {
  const seen = new Set();
  for (let i = 0; i < 3; i++) {
    const p = await open(boot(), body0);
    let [seed, card, n] = (await p.see()).state;
    assert.equal(n, 1);
    assert.equal(card, Math.floor(seed / 99991 * 1000));
    seen.add(seed);
    for (let k = 0; k < 3; k++) { seed = generator(seed); await p.el('b0').click(); await p.reach([seed, Math.floor(seed / 99991 * 1000), n + k + 1]); }
    await p.close();
  }
  assert.ok(seen.size > 1, `always ${[...seen]}`);
});
test('without random() the generator starts at 12345', async () => {
  // Once with the line removed, once as a browser that does not know the function would see it.
  for (const change of [h => h.replace(/--o-start:random\([^)]*\);/, ''), h => h.replace('--o-start:random(', '--o-start:unknown-function(')]) {
    const p = await open(boot(), body0, { change: h => { const x = change(h); assert.notEqual(x, h); return x; } });
    const seed = generator(12345);
    await p.reach([seed, Math.floor(seed / 99991 * 1000), 1]);
    await p.close();
  }
});

const parts = () => model([['on', 0]], ({ s: [on1], op, on }) => ({
  // The emitter only knows from this list that `cb` is no button, and has to be switched off by the browser.
  controls: [{ id: 0, el: 'cb', kind: 'checkbox', init: 0, optionCount: 0 }],
  sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }], next: [on(on1, { 1: op('not', on1) })],
  slots: [...['i', 'f', 'g'].map(el => ({ prop: 'hidden', el, node: on1 })), { prop: 'disabled', el: 'b1', node: on1 },
    { prop: 'disabled', el: 'cb', node: on1 }, { prop: 'hidden', el: 'own', node: on1 },
    { prop: 'class', el: 'c', name: 'red', node: on1 }, { prop: 'class', el: 'c', name: 'blue', node: op('not', on1) }, { prop: 'class', el: 'c', name: 'always', node: op('eq', 1, 1) }],
}));
test('hidden keeps inline, flex and grid, and loses to the page\'s own display as in real HTML', async () => {
  const p = await open(parts(), ({ a }) => `<button ${a('b0')}>x</button> a <span data-k="i">i</span><div class="flex" data-k="f"><b>1</b><b>2</b></div><ul data-k="g"><li>1</ul>
    <div class="own" data-k="own">stays</div><button data-k="b1">b</button><button id="real" disabled>b</button><input type="checkbox" data-k="cb">`,
  { css: '.wrap{display:flex}.own{display:flex}' });
  const display = () => p.tab.evaluate(() => ['i', 'f', 'g', 'own'].map(k => getComputedStyle(document.querySelector(`[data-k=${k}]`)).display).join());
  assert.equal(await display(), 'inline,block,block,flex');
  await p.el('b0').click(); await p.reach([1]);
  assert.equal(await display(), 'none,none,none,flex');
  // disabled looks like a real disabled button, and does not react
  const look = s => p.tab.evaluate(s => { const c = getComputedStyle(document.querySelector(s)); return [c.color, c.backgroundColor, c.borderTopColor, c.cursor].join(' '); }, s);
  assert.equal(await look('[data-k=b1]'), await look('#real'));
  await p.el('cb').click({ force: true });
  assert.equal(await p.el('cb').isChecked(), false);
  await p.el('b0').click(); await p.reach([0]);
  assert.equal(await display(), 'inline,block,block,flex');
  assert.notEqual(await look('[data-k=b1]'), await look('#real'));
  await p.el('cb').click();
  assert.equal(await p.el('cb').isChecked(), true);
  await p.close();
});
test('class variables are exactly 1 when the class is on', async () => {
  const m = parts(), vars = Object.fromEntries(emit(m).classVars.map(c => [c.name, c.cssVar]));
  const css = Object.entries(vars).map(([n, v]) => `@container style(${v}:1){.box[data-k~=c]{--${n}:yes}}`).join('');
  const p = await open(m, ({ a }) => `<button ${a('b0')}>x</button><i class="box" data-k="c"></i>`, { css });
  const on = () => p.tab.evaluate(() => { const s = getComputedStyle(document.querySelector('.box')); return ['red', 'blue', 'always'].filter(n => s.getPropertyValue(`--${n}`) === 'yes').join(); });
  assert.equal(await on(), 'blue,always');
  await p.el('b0').click(); await p.reach([1]);
  assert.equal(await on(), 'red,always');
  await p.close();
});
test('the page\'s own popover, a strict page style and "reduce motion" resets do no harm', async () => {
  const css = `*{margin:0;box-sizing:border-box;transition:all .3s}*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;animation-play-state:running!important}
    i,o,p{display:flex;color:red}@layer page{*{transition:none!important;animation:none!important}:not([id=mine]){display:block!important}}`;
  const p = await open(counter(), ({ a, t }) => `<button ${a('b0')}>+</button><span>${t('out')}</span><button type="button" popovertarget="mine" id="opener">o</button><div popover id="mine">hello</div>`, { css });
  for (let n = 1; n <= 5; n++) { await p.el('b0').click(); await p.reach([n]); }
  await p.tab.click('#opener');
  assert.ok(await p.tab.locator('#mine').isVisible());
  await p.el('b0').focus(); await p.tab.keyboard.press('Enter');
  await p.reach([6]);
  assert.ok(await p.tab.locator('#mine').isVisible(), 'our switches do not close it');
  await p.tab.keyboard.press('Escape');
  assert.ok(!await p.tab.locator('#mine').isVisible());
  await p.el('b0').click(); await p.reach([7]);
  await p.close();
});
test('wrappers do not change the layout', async () => {
  const body = `<h1>Title</h1><div class="card"><p>One</p><p>Two</p></div>`, css = 'body{display:grid;gap:10px;margin:8px}.card{padding:5px}';
  const p = await open(model([['n', 0]], () => ({})), () => body, { css });
  const boxes = tab => tab.evaluate(() => [...document.querySelectorAll('h1,.card,p')].map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); }).join(' '));
  const plain = await openPage(browser);
  await plain.setContent(`<!DOCTYPE html><style>${css}</style>${body}`);
  assert.equal(await boxes(p.tab), await boxes(plain));
  await plain.context().close(); await p.close();
});
test('text is shown exactly, and an empty text takes no room', async () => {
  const words = ['"', '\\', '\\a b', 'a\nb', '</style><script>', '😀 é 日本', "it's", '1 2', 'counter(x)', ''];
  const m = model([['n', 0], ['w', 0, 'str']], ({ s: [n, w], op, on, text, strings }) => {
    const id = i => words.reduceRight((rest, x, j) => op('sel', op('eq', i, j), text(x), rest), text(''));
    const next = op('rem', op('+', n, 1), words.length);
    return { sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }], next: [on(n, { 1: next }), on(w, { 1: id(next) })],
      slots: [{ prop: 'text', el: 'stored', text: str(w) }, { prop: 'text', el: 'direct', text: str(id(n)) },
        { prop: 'text', el: 'mix', text: cat(lit('"n" = '), num(op('-', 3, n)), lit(' of '), num(op('*', n, 1000003)), choose(op('lt', 4, n), cat(lit(', '), str(w)), lit(''))) }] };
  });
  const p = await open(m, ({ a, t }) => `<button ${a('b0')}>x</button><p>${t('stored')}</p><p>${t('direct')}</p><p id="mix">${t('mix')}</p>`);
  const cdp = await p.tab.context().newCDPSession(p.tab);
  /** The text as laid out, which is what a person sees. */
  const drawn = async () => { const s = await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [] }); return s.documents[0].layout.text.map(i => s.strings[i] ?? '').join(''); };
  let state = [0, 0];
  for (let i = 0; i < words.length + 1; i++) {
    const { texts } = await p.see();
    for (const slot of m.slots) assert.equal(texts[slot.el], show(m, slot.text, state), `${slot.el} at ${state}`);
    if (!words[state[0]].includes('\n')) assert.ok((await drawn()).includes(words[state[0]]), `drawn ${words[state[0]]}`);
    state = step(m, state, m.sources[0]);
    await p.el('b0').click(); await p.reach(state);
  }
  await p.close();
});
test('variable names can be moved out of the way of the page', async () => {
  const p = await open(counter(), counterBody, { options: { fallback: false, prefix: 'x-' }, css: ':root{--s0:4px;--s0h:4px;--n0h:red;--D0:1;--q1:2;--p1:9;--ev:7}' });
  await sleep(300);
  for (let n = 1; n <= 3; n++) { await p.el('b0').click(); await p.reach([n]); }
  await p.close();
});
test('Snake 8x8 matches JavaScript tick by tick on a computer 4 times slower', async t => {
  const m = snake(8, 500), p = await open(m, ({ a, t }) => `${[0, 1, 2, 3].map(d => `<button ${a(`d${d}`)}>${d}</button>`).join('')}<button ${a('go')}>go</button>${t('score')}${t('msg')}<i data-k="x0"></i>`,
    { change: h => h.replace(/--o-start:random\([^)]*\);/, '') });
  const cdp = await p.tab.context().newCDPSession(p.tab);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const N = 64, [HEAD, LEN, WANT, FOOD, DEAD] = [N, N + 1, N + 3, N + 4, N + 5], tick = m.sources.at(-1), go = m.sources[4];
  let state = (await p.see()).state, first = null, last = null, ticks = 0, clicks = 0, deaths = 0, eaten = 0, waiting = [];
  /** A person who plays reasonably: turns toward the food if that is not deadly. */
  const decide = s => {
    if (s[DEAD]) return go;
    const far = x => Math.abs(x[HEAD] % 8 - s[FOOD] % 8) + Math.abs((x[HEAD] >> 3) - (s[FOOD] >> 3));
    const options = [0, 1, 2, 3].map(d => { const a = step(m, s, m.sources[d]), b = step(m, a, tick); return { d, ok: a[WANT] === d && !b[DEAD], far: far(b) }; }).filter(x => x.ok);
    options.sort((x, y) => x.far - y.far);
    return options.length && options[0].d !== s[WANT] ? m.sources[options[0].d] : null;
  };
  for (const end = Date.now() + 25000; Date.now() < end; await sleep(40)) {
    const now = (await p.see()).state;
    if (String(now) !== String(state)) {
      // Every state must be one JavaScript tick, or the click we are waiting for, or both, after the one before.
      const paths = [[tick], ...(waiting.length ? [waiting, [...waiting, tick], [tick, ...waiting], [tick, ...waiting, tick]] : []), [tick, tick]];
      const path = paths.find(x => String(x.reduce((s, e) => step(m, s, e), state)) === String(now));
      assert.ok(path, `an impossible state after ${ticks} ticks:\n${state}\n${now}`);
      if (path.length > 1 || path[0] !== tick) if (path.includes(waiting[0])) waiting = [];
      first ??= Date.now(); last = Date.now();
      ticks += path.filter(x => x === tick).length;
      if (now[LEN] > state[LEN]) eaten++;
      state = now;
      const choice = waiting.length ? null : decide(state);
      if (choice) { if (choice === go) { deaths++; ticks++; } waiting = [choice]; clicks++; await p.el(choice.el).click(); }
    }
  }
  const expected = (last - first) / 500 + 1;
  t.diagnostic(`4x slower: ${ticks} ticks, ${expected.toFixed(1)} expected, ${clicks} clicks, ${eaten} eaten, ${deaths} deaths`);
  assert.ok(Math.abs(ticks - expected) <= 2 + deaths, `${ticks} ticks in the time of ${expected.toFixed(1)}`);
  assert.ok(ticks > 30 && clicks > 5);
  await p.close();
});
test('a chain of 3000 dependent values is worked out correctly', async () => {
  const m = model([['x', 1]], ({ s: [x], op, on }) => {
    let v = x; for (let i = 0; i < 3000; i++) v = op('rem', op('+', op('*', v, 3), op('+', v, i % 50)), 9973);
    return { sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }], next: [on(x, { 1: v })] };
  });
  const p = await open(m, ({ a }) => `<button ${a('b0')}>x</button>`);
  let s = [1];
  for (let i = 0; i < 2; i++) { s = step(m, s, m.sources[0]); await p.el('b0').click(); await p.reach(s); }
  await p.close();
});
test('other browsers get a polite notice, Chromium does not', async t => {
  const visible = tab => tab.locator('o-n').isVisible();
  const p = await open(counter(), counterBody);
  await sleep(3000);
  assert.equal(await visible(p.tab), false);
  await p.close();
  const none = await open(counter(), counterBody, { options: { fallback: false } });
  assert.equal(await none.tab.locator('o-n').count(), 0);
  await none.close();
  for (const name of ['firefox', 'webkit']) {
    let b;
    try { b = await engines[name].launch(); } catch { t.diagnostic(`${name} did not start: skipped`); continue; }
    const out = emit(counter()), tab = await openPage(b);
    await tab.setContent(page(out, counterBody));
    assert.equal(await visible(tab), false, `${name}: not at once`);
    await until(() => visible(tab), `${name} shows the notice`);
    const box = await tab.locator('o-n').boundingBox();
    assert.ok(box.height > 20 && box.width > 200, `${name}: readable`);
    t.diagnostic(`${name}: notice shown, ${Math.round(box.width)}x${Math.round(box.height)}`);
    await b.close();
  }
});
test('the first drawn frame already shows the starting state', async () => {
  // In the first style pass both memory animations start at once. That is a cycle, and every variable in it falls back
  // to its registered initial value. When that was 0, Snake opened with "Apples: -3" and an empty board.
  const m = model([['n', 5], ['big', 7000123], ['flag', 1]], ({ s: [n, big, flag], op, on }) => {
    const twice = op('+', op('*', n, 2), 1);        // shown and stored, so it needs a helper variable
    return { sources: [{ kind: 'click', el: 'b0', ev: 1, args: [] }, { kind: 'timer', ms: 60000, ev: 2, args: [] }],
      next: [on(n, { 1: op('rem', twice, 50) }), on(big, { 1: op('+', big, twice) }), on(flag, { 1: op('-', 1, flag) })],
      slots: [{ prop: 'text', el: 'o', text: cat(num(twice), lit(' '), num(big)) }, { prop: 'hidden', el: 'h', node: op('lt', twice, 11) }] };
  });
  const out = emit(m, { fallback: true }), file = path.join(dir, `${files++}.html`);
  writeFileSync(file, page(out, ({ a, t }) => `<button ${a('b0')}>x</button><p>${t('o')}</p><i data-k="h">i</i>`));
  const tab = await openPage(browser, { scripts: true });
  await tab.addInitScript(() => {
    window.seen = [];
    const look = () => {
      const app = document.querySelector('o-a'), text = document.querySelector('o-t'), i = document.querySelector('i');
      if (app && text && i) {
        const s = getComputedStyle(app), names = [...document.styleSheets[0].cssRules].filter(r => /^--(s\d|t\d)/.test(r.name ?? '')).map(r => r.name);
        window.seen.push([...names.map(n => `${n}=${s.getPropertyValue(n)}`), getComputedStyle(text, '::after').counterReset, getComputedStyle(i).display].join(' '));
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await tab.goto(`file://${file}`);
  const seen = await until(() => tab.evaluate(() => window.seen.length > 30 && window.seen), 'thirty frames');
  assert.match(seen.at(-1), /--t0=/, 'the test needs a helper variable');
  assert.match(seen.at(-1), /offscript-0 11 offscript-1 7000123 inline$/);
  assert.deepEqual([...new Set(seen)], [seen.at(-1)]);
  await tab.context().close();
});
