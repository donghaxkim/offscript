// The checker of test/trace.js: does it see planted faults, and are short real recordings clean? The long runs, up to
// 8 times slower, are done by hand: node test/trace.js snake --slowdown 4
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from './browser.js';
import { apply, check, describe, inspect, snakePlayer, trace } from './trace.js';

const read = name => readFileSync(new URL(`../examples/${name}.html`, import.meta.url), 'utf8');
const snake = inspect(read('snake')), START = 5;          // source 1 is the page's own, 2 to 5 the arrows
const start = snake.model.state.map(s => s.init);

/** A recording as a perfect page would give it. Steps: 'tick', or the index of a source that is clicked. */
function recording(steps) {
  const { sources } = snake, q = [1, 0, 0, 0, 0, 0, 0], p = [...q], out = [];
  let state = start, t = 0, due = 0;
  const look = () => out.push({ t, state: [...state], q: [...q], m: [...q], p: [...p], due: [due] });
  look();
  for (const step of steps) {
    const i = step === 'tick' ? 6 : step;
    if (step === 'tick') { t += 500; due += 500; p[6] = (p[6] + 1) % 8; } else { t += 20; out.push({ click: sources[i].el, t }); p[i] = 1 - p[i]; }
    look();
    t += 60; due += 0;
    q[i] = p[i];
    state = apply(snake.model, state, sources[i]);
    look();
  }
  return out;
}
const STEPS = [START, 'tick', 1, 'tick', 4, 'tick', 'tick'];
const what = records => check(snake, records).faults.map(f => f.what);

test('a perfect recording has no faults, and everything is counted', () => {
  const r = check(snake, recording(STEPS));
  assert.deepEqual(r.faults, []);
  assert.deepEqual([r.processed, r.ticks, r.ticksLost, r.cancelled.length, r.single, r.composed], [3, 4, 0, 0, 7, 0]);
});
test('planted faults are found', () => {
  const x = snake.model.state.findIndex(s => s.name === 'x'), last = list => list.findLast(r => r.state);
  const wrong = recording(STEPS); last(wrong).state[x]++;
  assert.deepEqual(what(wrong), ['not what the model gives'], 'one wrong variable');

  const half = recording(STEPS), end = last(half), before = half.at(-2);
  half.splice(-1, 0, { ...end, state: end.state.map((v, i) => (i < 8 ? v : before.state[i])) });
  assert.deepEqual(what(half), ['not what the model gives', 'the state changed without an event'], 'half the variables one frame late');

  const alone = recording(STEPS); alone.push({ ...last(alone), t: 9999, state: start });
  assert.deepEqual(what(alone), ['the state changed without an event'], 'memory lost');

  const zero = recording(STEPS); zero[0] = { ...zero[0], state: start.map(() => 0) };
  assert.ok(what(zero).some(w => w.startsWith('starts with length = 0')), 'a wrong first frame');
});
test('lost clicks and ticks are counted', () => {
  // The same button twice before the page has looked: both presses are gone.
  const twice = recording([START, 'tick']), at = twice.at(-1).t, el = snake.sources[1].el;
  twice.push({ click: el, t: at + 10 }, { click: el, t: at + 160 }, { ...twice.at(-1), t: at + 200 });
  assert.deepEqual(check(snake, twice).cancelled, [150]);
  const once = recording([START, 'tick']);
  once.push({ click: el, t: at + 10 }, { ...once.at(-1), t: at + 200 });
  assert.deepEqual(what(once), ['clicks do not add up']);
  const late = recording([START, 'tick']), l = late.at(-1);
  late.push({ ...l, t: l.t + 4000, due: [l.due[0] + 4000] });
  assert.equal(check(snake, late).ticksLost, 8);
});

test('real pages: every step is one the model allows', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const [name, options] of [['snake', { ticks: 40, gap: [150, 450], player: snakePlayer }], ['snake', { ticks: 40, slowdown: 4, gap: [150, 450], player: snakePlayer }],
    ['calculator', { clicks: 40, slowdown: 4 }], ['tictactoe', { clicks: 40, slowdown: 4 }]]) {
    const r = await trace(read(name), { browser, ...options });
    assert.ok(!r.faults.length && !r.waitingClicks && r.transitions >= 30, `${name}: ${describe(r)}`);
    // Lost ticks and cancelled presses depend on how busy this machine is, so only the full speed run is held to them loosely.
    if (options.ticks && !options.slowdown) assert.equal(r.ticksLost, 0, describe(r));
  }
});
