// Compiled pages against their originals in a real browser: awkward pages, a few events for every example, and
// what happens on reload and "back". For the long runs, see test/prove.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, openPage } from './browser.js';
import { compile } from '../src/index.js';
import { formatReport, runDifferential } from './differential.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const browser = await chromium.launch();
const dir = mkdtempSync(path.join(tmpdir(), 'offscript-join-'));
test.after(async () => { await browser.close(); rmSync(dir, { recursive: true, force: true }); });

async function same(originalHtml, options) {
  const { html, report } = compile(originalHtml);
  const r = await runDifferential({ originalHtml, compiledHtml: html, browser, clicks: 20, ...options });
  assert.ok(r.ok, formatReport(r));
  return { ...r, report };
}

for (const folder of ['test/fixtures/', 'examples/']) for (const file of readdirSync(root + folder)) {
  test(`${file} plays like the original`, async () => {
    const r = await same(readFileSync(root + folder + file, 'utf8'), { seed: 7, clicks: file === 'snake.html' ? 12 : 25 });
    assert.ok(r.events.length >= 6, `${r.events.length} events`);
  });
}

const COUNT = 'let n = 0; const $ = id => document.getElementById(id);';
const PAGES = {
  'flex body, counting selectors, own data-k, other letters, no doctype, two styles': `<!-- top -- with > odd --><title>Tïtle – “quotes” 😀</title>
<style media="screen">body{display:flex;flex-direction:column;gap:20px;min-height:100vh;justify-content:center;--s1:3px}body>*{border:1px solid red;margin:0}body>*+*{border-color:blue}
p:first-child{background:#eee}section:last-child{background:pink}div:nth-child(2n){letter-spacing:2px}[hidden]{display:none!important}</style>
<style>button:disabled{opacity:.3;border-style:dashed}button:enabled{outline:1px solid green}.ü.on::before{content:"→"}#a:not(.on){font-style:italic}[data-k="5"]{font-weight:bold}</style>
<body class="app main" id="top" bgcolor="#fefefe" onload="n=2;draw()">
<p>one é</p><div class="ü on" id="a">two <!-- c --></div><noscript>NO</noscript>
<form action="/x" id="f"><button type="button" id="b" class="q" data-k="5" onclick="n++;draw()">add</button><button type=button id="c" disabled hidden onclick='n = 0; draw()'>zero</button></form>
<pre id="pre">

two blank lines</pre><section><span id="t">x</span> <em id="u" hidden>é "q" \\ &lt;/style&gt; 😀</em><table><tr><td id="td"></td></tr><script>/* in a table */</script></table></section>
<section>S<b>last?</b></section>
<script>${COUNT}
function draw() {
  $('t').textContent = \`</style> "\${n}" \\\\ é € 😀 日本語\`; $('td').textContent = n > 3 ? 'a--b-->c' : "'<script>";
  $('u').hidden = n < 2; $('c').disabled = n === 0; $('c').hidden = n > 6; $('a').classList.toggle('on', n % 2 === 0);
}
draw();</script>`,
  'rules for every element: colour, font and transition': `<!DOCTYPE html><style>*{transition:all .2s;color:#444;font-size:15px;text-transform:none}.t{color:red;font-size:22px;text-transform:uppercase}.box.on{background:gold}.box .in{color:green}.box.on .in{color:purple}</style>
<button id="b">Go <span id="n" class="t">0</span></button><div class="box" id="x"><p id="m" class="t">5</p><i class="in">inner</i></div>
<script>${COUNT}function r(){$('n').textContent=n;$('m').textContent=n>9?'many':'few';$('x').classList.toggle('on',n%2===1)}$('b').onclick=()=>{n+=5;r()};r()</script>`,
  'a disabled button inside something hidden': `<!DOCTYPE html><button id="b">b</button><div id="d"><button id="c">c</button></div>
<script>${COUNT}function r(){$('d').hidden=n%2===1;$('c').disabled=n%3===1}$('b').onclick=()=>{n++;r()};$('c').onclick=()=>{n+=2;r()};r()</script>`,
  'lists with groups: nested, disabled and preselected options': `<!DOCTYPE html><style>option{color:navy}</style><p id="o">-</p><p id="k">0</p>
<select id="s"><option value="">none</option><optgroup label="G"><option>one</option><option value="2">two</option></optgroup><option>three</option><optgroup label="H" disabled><option>four</option></optgroup><optgroup label="I"><option disabled>five</option><option>six</option></optgroup></select>
<select id="t"><optgroup label="G"><option>a</option><option selected>b</option></optgroup><option>c</option></select>
<select id="u"><optgroup label="G" disabled><option>off</option></optgroup><optgroup label="H"><option disabled>x</option><option>first</option><option>second</option></optgroup></select>
<script>${COUNT}const at = id => id + ':' + $(id).value + ' ' + $(id).selectedIndex; function r() { n++; $('k').textContent = n; $('o').textContent = at('s') + ', ' + at('t') + ', ' + at('u'); }
$('s').onchange = r; $('t').onchange = r; $('u').onchange = r;</script>`,
  'clicks on things that are no buttons: borders, padding, layers, table cells, a scrolling list, lines of text': `<!DOCTYPE html><style>body{font:16px sans-serif;margin:6px}
li{padding:6px 12px;border:5px solid gray;margin:4px}li b{position:relative;z-index:3;background:gold}li:first-child{color:green}li:last-child{color:blue}li>:first-child{font-style:italic}li>:last-child{text-decoration:underline}li>:only-child{letter-spacing:2px}
li *+*{font-size:20px}li>:nth-child(2){opacity:.5}.on{background:pink}.pos{position:absolute;right:10px;top:10px;width:60px;height:40px;background:#eee}.box{height:70px;overflow:auto;position:relative}.center{display:flex;align-items:center;justify-content:center;height:60px;border:1px solid}
td{border:1px solid;padding:4px 10px}.round{border-radius:50%;width:70px;height:70px;border:4px solid}.mid{padding:8px;transform:rotate(3deg)}label{color:red;padding:30px}</style>
<ul><li><b>one</b></li><li>two <i>x</i> <u>y</u></li><li></li></ul><div class="pos k">pos</div><div class="box"><p class="k">p1</p><p class="k">p2</p><p class="k">p3</p></div>
<div class="round k"></div><div class="center k"><span>middle</span></div><table><tr><td>a</td><td>b <b>c</b></td></tr></table><p>text <span class="k mid">inline</span> text <span class="k">more text to click</span></p><p id="o"></p>
<script>${COUNT}const said = x => { n++; $('o').textContent = n + ' ' + x; }; document.querySelectorAll('li').forEach((li, i) => li.addEventListener('click', () => { li.classList.toggle('on'); said('li' + i); }));
document.querySelectorAll('.k').forEach((e, i) => { e.onclick = function () { this.classList.toggle('on'); said('k' + i); }; });
document.querySelectorAll('td').forEach((e, i) => e.addEventListener('click', event => said('td' + i + event.target.tagName)));</script>`,
  'clicks that go outwards: one in the other, one that does nothing, a list around': `<!DOCTYPE html><style>div{padding:14px;border:2px solid}#a{background:#eef}.on{color:red}.cell{display:inline-block;width:40px;height:40px;padding:0}.off{opacity:.4}</style>
<div id="a" onclick="a++;draw()">outer <div id="b">inner <span>deep</span></div><div id="quiet">quiet</div></div><div id="grid"><div class="cell" data-n="1">1</div><div class="cell off" data-n="2">2</div><div class="cell" data-n="3"><b>3</b></div></div><p id="o"></p>
<script>let a = 0, b = 0, last = '-', order = 0; const $ = id => document.getElementById(id); function draw() { $('o').textContent = a + ' ' + b + ' ' + last + ' ' + order; }
$('b').addEventListener('click', () => { b++; order = a; draw(); }); $('grid').addEventListener('click', e => { const c = e.target.closest('.cell'); if (!c || c.classList.contains('off')) return; last = c.dataset.n; c.classList.toggle('on'); draw(); }); draw();</script>`,
  'rules for ::before and ::after of everything': `<!DOCTYPE html><style>*::before{content:"."}body *::after{content:"x";color:red;border:2px solid blue;padding:3px;font-size:30px;position:relative;top:5px}button{min-width:40px}</style>
<button id="b">b</button><p id="m">-</p><div><span id="n">0</span> end</div><script>${COUNT}$('b').onclick=()=>{n++;$('n').textContent=n;$('m').textContent=n%3?'some text':''}</script>`,
  'rules that look at attributes of buttons': `<!DOCTYPE html><style>button:not([type]){background:yellow}[type=button]{background:tomato}[popovertarget]{color:red}button:not([popovertarget]){font-size:20px}[autocomplete]{opacity:.5}</style>
<button id="b">b</button><form><button type="button" id="c">c</button><select id="s"><option>1<option>2</select></form><p id="n"></p><script>${COUNT}$('b').onclick=()=>{n++;$('n').textContent=n};$('c').onclick=()=>{n+=2;$('n').textContent=n};$('s').onchange=()=>{n=9;$('n').textContent=n}</script>`,
  'dir="auto" with text of the app': `<!DOCTYPE html><style>p{border:1px solid;font:20px sans-serif}</style><button id="b">b</button><p id="t" dir="auto">start</p><div>a <bdi id="u">x</bdi> 1 2</div>
<script>${COUNT}$('b').onclick=()=>{n++;$('t').textContent=n%2?'שלום, עולם!':'hello, world!';$('u').textContent=n%3?'שלום!':'ok!'}</script>`,
  'Lights Out 5x5: more classes than fit in one formula': `<!DOCTYPE html><style>.c.on{background:gold}.c{width:30px;height:30px}</style>${Array.from({ length: 25 }, (_, i) => `<button class="c">${i % 10}</button>`).join('')}<p id="o"></p>
<script>const o = document.getElementById('o'), cells = document.querySelectorAll('.c'); let g = [${Array.from({ length: 25 }, (_, i) => i < 3)}];
function draw() { cells.forEach((b, i) => b.classList.toggle('on', g[i])); o.textContent = g.every(x => !x) ? 'solved' : g.some((x, i) => x && i > 9) ? 'below' : 'above'; o.hidden = g.every((x, i) => x === (i < 3 || i === 7)); }
cells.forEach((b, i) => b.onclick = () => { for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = i % 5 + dx, y = Math.floor(i / 5) + dy; if (x >= 0 && x < 5 && y >= 0 && y < 5) g[y * 5 + x] = !g[y * 5 + x]; } draw(); }); draw();</script>`,
  '20 buttons that each toggle a class': `<!DOCTYPE html><style>.on{color:red}</style>${'<button class="c">x</button>'.repeat(20)}<script>document.querySelectorAll('.c').forEach(b => b.onclick = () => b.classList.toggle('on'));</script>`,
  'true/false that first changes late in a timer': `<!DOCTYPE html><style>.pause{color:red}</style><h1 id="mode">x</h1><button id="start">s</button><p id="t"></p>
<script>let seconds = 12, running = true, pause = false; const $ = id => document.getElementById(id);
function render() { $('mode').classList.toggle('pause', pause); $('start').textContent = running ? 'Pause' : 'Start'; $('t').textContent = seconds; }
$('start').addEventListener('click', () => { running = !running; render(); });
setInterval(() => { if (running) seconds--; if (seconds < 0) { pause = !pause; seconds = pause ? 3 : 5; } render(); }, 400); render();</script>`,
};
for (const [name, html] of Object.entries(PAGES)) test(`same look and behaviour: ${name}`, () => same(html, { clicks: 25 }));

test('a finger on a disabled button does not press the button next to it', async () => {
  const originalHtml = `<!DOCTYPE html><p id="o">0</p><button id="x">x</button><button id="b">b</button>
<script>${COUNT}const r = () => { $('o').textContent = n; $('x').disabled = n < 90; }; $('x').onclick = () => { n += 10; r(); }; $('b').onclick = () => { n += 100; r(); }; r();</script>`;
  await same(originalHtml, { script: ['tap', 'mouse', 'tap', 'enter', 'space'].map(method => ({ target: 2, method, element: 'x' })) });
});

test('a rule that shows every element does not show our CSS', async () => {
  const file = path.join(dir, 'block.html');
  writeFileSync(file, compile(`<!DOCTYPE html><style>*{display:block}</style><button id="b">b</button><p id="o">0</p><script>${COUNT}$('b').onclick = () => { n++; $('o').textContent = n; };</script>`).html);
  const tab = await openPage(browser);
  await tab.goto(pathToFileURL(file).href);
  assert.ok((await tab.locator('#b').boundingBox()).y < 100);
  await tab.context().close();
});

test('reload starts again, "back" works, and a second visit has other random numbers', async () => {
  const file = path.join(dir, 'app.html'), other = path.join(dir, 'other.html');
  writeFileSync(file, compile(`<!DOCTYPE html><button id="b">b</button><input type="checkbox" id="c"><p id="o"></p><p id="r"></p><script>${COUNT}
    let on = false; const lucky = Math.floor(Math.random() * 90000);
    function draw() { $('o').textContent = n + (on ? ' on' : ' off'); $('r').textContent = lucky; }
    $('b').onclick = () => { n++; draw(); }; $('c').onchange = () => { on = $('c').checked; draw(); }; draw();</script>`).html);
  writeFileSync(other, '<p>other');
  const tab = await openPage(browser), cdp = await tab.context().newCDPSession(tab);
  /** The visible text, read from outside: the page itself runs no JavaScript. */
  const text = async () => {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    return nodes.filter(x => x.role?.value === 'StaticText').map(x => x.name.value).join('|');
  };
  const wait = async want => {
    for (let i = 0; i < 200; i++) { if (want.test(await text())) return; await new Promise(r => setTimeout(r, 30)); }
    assert.fail(`never ${want}: ${await text()}`);
  };
  const lucky = async () => (await text()).split('|').at(-1);
  await tab.goto(pathToFileURL(file).href);
  await wait(/0.*off/);
  const seen = new Set();
  for (const go of [() => {}, () => tab.reload(), async () => { await tab.goto(pathToFileURL(other).href); await tab.goBack(); }]) {
    await go();
    await wait(/\d.*(on|off)/);
    // After "back" the browser may show the page as it was left, or load it again. Both are right. Mixed is not.
    const start = Number(/(\d+)\D*(?:on|off)/.exec(await text())[1]), checked = await tab.locator('#c').isChecked();
    await wait(checked ? /\bon/ : /off/);
    await tab.locator('#b').click();
    await wait(new RegExp(`${start + 1}\\D`));
    await tab.locator('#c').click();
    await wait(checked ? /off/ : /\bon/);
    seen.add(await lucky());
  }
  assert.ok(seen.size >= 2, `random numbers: ${[...seen]}`);
  await tab.context().close();
});
