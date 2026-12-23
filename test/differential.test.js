// Proves the truth machine: it passes correct pages and fails every planted bug.
import test, { after, before } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fuzz, generateSpec, render, ownProgram } from './fuzz-browser.js';
import assert from 'node:assert/strict';
import { chromium } from './browser.js';
import { runDifferential, formatReport, stripCssRandom, scriptLeftovers, findTimer } from './differential.js';
import { compile } from '../src/index.js';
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

// ---- found when the rig met the real compiler

test('a timer page that appears late, and ticks that change nothing, do not stop the events', async () => {
  const originalHtml = `<!DOCTYPE html><button id="b">go</button><p id="o"></p><script>let on = false, n = 0; const o = document.getElementById('o');
    function draw() { o.textContent = n; } document.getElementById('b').onclick = () => { on = !on; draw(); };
    setInterval(() => { if (on) n++; draw(); }, 400); draw();</script>`;
  const late = html => html.replace('</head>', '<style>body{animation:late 1.5s step-end}@keyframes late{0%{visibility:hidden}}</style></head>');
  const r = await run({ originalHtml, compiledHtml: late(compile(originalHtml).html), clicks: 8, seed: 2 });
  assert.ok(r.ok, formatReport(r));
  assert.ok(r.events.length >= 5, `${r.events.length} of 8 events`);
  assert.ok(r.ticks.followed >= 8, JSON.stringify(r.ticks));
});

test('a control is not judged while nobody can see it, but is as soon as it shows', async () => {
  const page = bug => `<!DOCTYPE html><button id="b">b</button><div id="d"><button id="c">c</button></div><script>let n = 0;
    function draw() { document.getElementById('d').hidden = n % 2 === 0; document.getElementById('c').disabled = n % 3 !== ${bug}; }
    document.getElementById('b').onclick = () => { n++; draw(); }; draw();</script>`;
  const good = await run({ originalHtml: page(0), compiledHtml: compile(page(0)).html, clicks: 12 });
  assert.ok(good.ok, formatReport(good));
  const bad = await run({ originalHtml: page(0), compiledHtml: compile(page(1)).html, clicks: 12 });
  assert.equal(bad.mismatches[0]?.property, 'disabled');
});

test('ticks with CSS transitions: the end is compared, and a bug in one square is found', async () => {
  const page = bug => `<!DOCTYPE html><style>i{display:block;height:20px;transition:background-color .2s}.on{background-color:rgb(1,2,3)}</style><i></i><i></i><i></i>
    <script>let n = 0; const cells = document.querySelectorAll('i');
    function draw() { cells.forEach((c, i) => c.classList.toggle('on', i === n${bug})); } setInterval(() => { n = (n + 1) % 3; draw(); }, 500); draw();</script>`;
  const good = await run({ originalHtml: page(''), compiledHtml: compile(page('')).html, clicks: 0, watchMs: 4000 });
  assert.ok(good.ok, formatReport(good));
  const bad = await run({ originalHtml: page(''), compiledHtml: compile(page(' && n < 2')).html, clicks: 0, watchMs: 4000 });
  assert.equal(bad.ok, false);
  assert.match(formatReport(bad), /never saw tick 2,5/);
});

test('slow fades, inherited fades and moving parts do not disturb the comparison, from the first click on', async () => {
  const originalHtml = `<!DOCTYPE html><style>*{transition:all .7s ease-in}.box.on{color:red;transform:scale(1.4) rotate(9deg);width:200px}.box{color:blue;width:90px}i{animation:turn 1s infinite;display:inline-block}
    @keyframes turn{to{transform:rotate(1turn)}}.in{animation:come 2s}@keyframes come{from{opacity:0}}</style>
    <button id="b">b</button><div id="x" class="box">text <b>in <u>it</u></b> <span id="n">0</span></div><i>o</i><p class="in">p</p>
    <script>let n = 0; document.getElementById('b').onclick = () => { n++; document.getElementById('n').textContent = n; document.getElementById('x').classList.toggle('on', n % 2 === 1); };</script>`;
  const r = await run({ originalHtml, compiledHtml: compile(originalHtml).html, clicks: 15 });
  assert.ok(r.ok, formatReport(r));
});

test('trying a disabled button with the keyboard scrolls both pages alike', async () => {
  const html = `<!DOCTYPE html><button id="b">b</button><p id="s" style="position:sticky;top:0">sticky</p><div style="height:900px"></div><button id="c">c</button><div style="height:900px"></div>
    <script>document.getElementById('c').disabled = true;</script>`;
  const originalHtml = html.replace('</script>', " let n = 0; document.getElementById('b').onclick = () => { n++; document.getElementById('s').textContent = n; };</script>");
  const r = await run({ originalHtml, compiledHtml: compile(originalHtml).html, script: [{ target: 5, method: 'space', element: 'c' }, { target: 1, method: 'mouse', element: 'b' }], pixels: false });
  assert.ok(r.ok, formatReport(r));
});

test('a list is always set to another option', async () => {
  const originalHtml = `<!DOCTYPE html><select id="s"><option>a</option><option>b</option></select><p id="o"></p><script>let n = 0;
    function draw() { document.getElementById('o').textContent = n; } document.getElementById('s').onchange = () => { n++; draw(); }; draw();</script>`;
  const r = await run({ originalHtml, compiledHtml: compile(originalHtml).html, clicks: 12 });
  assert.ok(r.ok, formatReport(r));
  assert.deepEqual(r.script.map(e => e.option), Array.from({ length: 12 }, (_, i) => (i + 1) % 2));
});
