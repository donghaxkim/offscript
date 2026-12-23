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
};
for (const [name, html] of Object.entries(PAGES)) test(`same look and behaviour: ${name}`, () => same(html, { clicks: 25 }));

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
