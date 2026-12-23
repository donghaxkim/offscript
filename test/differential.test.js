// Proves the truth machine: it passes correct pages and fails every planted bug.
import test, { after, before } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fuzz, generateSpec, render, ownProgram } from './fuzz-browser.js';
import assert from 'node:assert/strict';
import { chromium } from './browser.js';
import { runDifferential, formatReport, stripCssRandom, scriptLeftovers, findTimer } from './differential.js';
import { PLANTS, pair, plant } from './planted/index.js';

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser.close(); });

const run = o => runDifferential({ browser, gapMs: 110, ...o });

test('helpers', () => {
  assert.equal(stripCssRandom('<style>a{--s:1;--s:random(--x,1,calc(9 + 1),1);b:2}</style>Math.random()'),
    '<style>a{--s:1;b:2}</style>Math.random()');
  assert.deepEqual(scriptLeftovers('<!-- <script> onclick="x" --><button popovertarget=p>on=1</button>'), []);
  assert.equal(scriptLeftovers('<button onclick="x()"><script></script>').length, 2);
  assert.deepEqual(findTimer('<script>setInterval(() => f(a, 5), 200);</script>'), { ms: 200 });
  assert.equal(findTimer('<script>let a = 1;</script>'), false);
});

test('a correct page passes: class, text, hidden, disabled, big number, comparison', async () => {
  const r = await run({ ...await pair('kit'), clicks: 120, seed: 3 });
  assert.ok(r.ok, formatReport(r));
  assert.equal(r.events.length, 120);
  for (const method of ['mouse', 'tap', 'enter', 'space']) {
    assert.ok(r.events.some(e => e.startsWith(method)), `${method} was used`);
  }
});

test('a correct timer page passes and loses no ticks', async () => {
  const r = await run({ ...await pair('tick'), clicks: 8, seed: 1, watchMs: 2500 });
  assert.ok(r.ok, formatReport(r));
  assert.ok(r.ticks.followed >= 10, JSON.stringify(r.ticks));
});

test('real compiler output passes (feasibility-spike tic-tac-toe)', async () => {
  const r = await run({ ...await pair('spike-ttt'), clicks: 80, seed: 1 });
  assert.ok(r.ok, formatReport(r));
});

test('the original gets the same random numbers as a page without CSS random()', async () => {
  // 30104 is the first output of the shared generator started at 12345.
  const originalHtml = '<body><p id=r></p><script>document.getElementById("r").textContent = Math.round(Math.random() * 99991)</script>';
  const compiledHtml = '<style>@property --s{syntax:"<integer>";inherits:true;initial-value:0}' +
    'o-t{--s:12345;--s:random(--k,1,99990,1)}o-t::after{counter-reset:v mod(var(--s) * 1103 + 12345, 99991);content:counter(v)}</style>' +
    '<body><p id=r><o-t></o-t></p>';
  const r = await run({ originalHtml, compiledHtml, clicks: 0 });
  assert.ok(r.ok, formatReport(r));
});

for (const p of PLANTS) {
  test(`fails on a planted bug: ${p.name}`, async () => {
    const extra = p.base === 'tick' ? { clicks: 0, watchMs: 4000 } : { clicks: p.clicks ?? 80 };
    const r = await run({ ...await plant(p), seed: 3, ...extra });
    assert.equal(r.ok, false, 'the planted bug was not noticed');
    assert.match(formatReport(r), p.expect);
  });
}

test('the fuzzer writes apps that run without errors', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  for (let seed = 1; seed <= 100; seed++) {
    await page.goto('about:blank'); // fresh globals for the next program
    await page.setContent(render(generateSpec(seed)));
    await page.evaluate(() => { for (let i = 0; i < 5; i++) for (const b of document.querySelectorAll('button')) b.onclick(); });
    assert.deepEqual(errors, [], `program ${seed}`);
  }
  await page.close();
});

test('the fuzzer catches, shrinks and saves a broken compiler', async () => {
  const saveDir = await mkdtemp(path.join(tmpdir(), 'offscript-fuzz-'));
  // this "compiler" just deletes the script, so the page never even draws
  const compile = html => ({ html: html.replace(/<script>[\s\S]*<\/script>/, '') });
  const r = await fuzz({ compile, generate: ownProgram, programs: 1, clicks: 5, seed: 2, browser, saveDir, shrinkBudget: 40 });
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].kind, 'mismatch');
  const saved = await readFile(r.failures[0].file, 'utf8');
  assert.ok(saved.length < render(generateSpec(2)).length, 'statements were dropped');
  assert.equal(r.failures[0].script.length, 0, 'events were dropped');
  await rm(saveDir, { recursive: true, force: true });
});

test('the fuzzer can use the front end\'s random pages', async () => {
  const saveDir = await mkdtemp(path.join(tmpdir(), 'offscript-fuzz-'));
  const compile = html => html.replace(/<script>[\s\S]*<\/script>/, '');
  const r = await fuzz({ compile, programs: 2, clicks: 3, seed: 1, browser, saveDir, shrinkBudget: 5 });
  assert.equal(r.ran, 2);
  assert.ok(r.failures.every(f => f.kind === 'mismatch'), JSON.stringify(r.failures));
  await rm(saveDir, { recursive: true, force: true });
});
