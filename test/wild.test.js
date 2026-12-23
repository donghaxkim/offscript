// Twenty ordinary small apps, written before anyone looked at what the compiler can do, and not changed since.
// This keeps the record: which compile, and what the others are told. An app that starts to work must be moved to
// WORKS here, and docs/reports/task-9.md has the count from before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CompileError, compile } from '../src/index.js';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';
import { compare, possibleEvents } from './helpers/sim.js';
import { randomNumbers } from './helpers/programs.js';

const EARLY = /first tick after a start can come up to/, NOTHING = /finds nothing when no element matches/;
/** What the CSS hides (nobody can press that), and the warnings that belong to this app. */
const WORKS = {
  '02-stopwatch': { warns: [EARLY] },
  '04-currency': { warns: [NOTHING] },
  '05-quiz': { hides: '.hidden', warns: [/can be outside the array/] },
  '06-tabs': {},
  '07-accordion': {},
  '09-theme-picker': {},
  '10-dice': {},
  '12-rock-paper-scissors': {},
  '15-traffic-light': { warns: [EARLY] },
  '18-wizard': { hides: '.step:not(.active)' },
};
/** Refused: the message, and whether anything could be done about it. */
const REFUSED = {
  '01-todo': [/Clicks on <li>/, 'can be done with <button>'],
  '03-bmi': [/Changes of <input>/, 'never: a slider cannot be read without JavaScript'],
  '08-star-rating': [/Clicks on <span>/, 'can be done with <button>'],
  '11-hangman': [/createElement/, 'elements made by the program, and a list that grows'],
  '13-pomodoro': [/Classes on <body>/, 'can be done with a <div> around everything'],
  '14-shopping-cart': [/innerHTML/, 'elements made by the program'],
  '16-seat-picker': [/Clicks on <div>/, 'can be done with <button>'],
  '17-guest-names': [/`submit`/, 'never: typed text'],
  '19-dimmer': [/Changes of <input>/, 'never: a slider cannot be read without JavaScript'],
  '20-connect-four': [/createElement/, 'elements made by the program, and clicks on <div>'],
};

const files = readdirSync(new URL('./wild/', import.meta.url)).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5)).sort();
const read = name => readFileSync(new URL(`./wild/${name}.html`, import.meta.url), 'utf8');

test('every app is in one of the two lists', () => assert.deepEqual([...Object.keys(WORKS), ...Object.keys(REFUSED)].sort(), files));

for (const [name, { hides = '', warns = [] }] of Object.entries(WORKS)) test(`${name} compiles, and 200 random events give the same`, () => {
  const html = read(name), page = parsePage(html), { sources } = interpret(page);
  const { warnings } = compile(html).report;
  assert.equal(warnings.length, warns.length, JSON.stringify(warnings));
  warnings.forEach((w, i) => { assert.match(w.message, warns[i]); assert.ok(w.line > 0 && w.hint); });
  const events = possibleEvents(page), next = randomNumbers(11);
  for (const s of sources) if (s.kind === 'timer') events.push(...Array(events.length).fill(['tick', s.ms]));
  const difference = compare(html, Array.from({ length: 400 }, () => events[Math.floor(next() * events.length)]), { hides });
  if (difference) { delete difference.model; assert.fail(JSON.stringify(difference)); }
});

for (const [name, [message, why]] of Object.entries(REFUSED)) test(`${name} is refused with a place and a hint (${why})`, () => {
  assert.throws(() => compile(read(name)), e => e instanceof CompileError && e.line > 0 && e.hint.length > 10 && message.test(e.message));
});

test('the hit rate', t => { t.diagnostic(`${Object.keys(WORKS).length} of ${files.length} compile as they are`); });
