// Random apps: the AppModel must do exactly what the JavaScript does, after every event.
// To repeat one: SEED=1234 node --test test/interp-fuzz.test.js   (COUNT=... for more programs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { compare } from './helpers/sim.js';
import { randomNumbers, randomProgram } from './helpers/programs.js';

const EVENTS = 20;
const only = process.env.SEED ? Number(process.env.SEED) : null;
const first = only ?? Number(process.env.FIRST ?? 1), count = only === null ? Number(process.env.COUNT ?? 2000) : 1;

function check(seed) {
  const { html, timer } = randomProgram(seed);
  const next = randomNumbers(seed + 1e6);
  const choose = events => {
    if (timer) events.push(['tick'], ['tick']);
    events.push(['poke', 'e2']);                   // a click next to the buttons
    return Array.from({ length: EVENTS }, () => events[Math.floor(next() * events.length)]);
  };
  const where = `Repeat with SEED=${seed}\n${html.split('\n').map((l, i) => `${i + 1}  ${l}`).join('\n')}`;
  let difference;
  try { difference = compare(html, choose); }
  catch (e) {
    // The one refusal random programs may run into: the compiler could not prove that list[i] = [0, 0] leaves no
    // two places with the same array. That is an honest error, but it must stay rare.
    if (/ends up sharing its array/.test(e.message)) return 'refused';
    // A listener on <body> that also reacts to cells which are no buttons, next to buttons: refused by design.
    if (/next to its buttons would do something too/.test(e.message)) return 'by design';
    assert.fail(`${e.name} at line ${e.line}: ${e.message}\n${e.hint ?? e.stack}\n${where}`);
  }
  if (difference) { delete difference.model; assert.fail(`${JSON.stringify(difference)}\n${where}`); }
  return 'same';
}

test(`${count} random programs behave like their JavaScript`, t => {
  const answers = { same: 0, refused: 0, 'by design': 0 };
  for (let seed = first; seed < first + count; seed++) answers[check(seed)]++;
  t.diagnostic(`${count} programs from seed ${first}, ${EVENTS} events each: ${JSON.stringify(answers)}`);
  assert.ok(answers.refused <= count / 500, `${answers.refused} programs were refused`);
  assert.ok(answers['by design'] <= count / 50, `${answers['by design']} programs had a listener beside the buttons`);
});

// Programs that once went wrong, found by this test.
// null === null was false; a text id that is only a condition; changes to an array lost in a later branch;
// a page part that starts at random; looping over one of two arrays; arrays that multiplied until it hung.
// The generator has grown since, so these numbers now give other programs. The bugs themselves are tested by name
// in interp.test.js; these stay as extra samples.
for (const seed of only === null ? [6, 47, 444, 518, 996, 4107, 4540] : []) test(`regression: program ${seed}`, () => { assert.equal(check(seed), 'same'); });
