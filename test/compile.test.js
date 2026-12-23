// The whole compiler, from page to page, without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { build } from 'esbuild';
import { CompileError, compile, originalSource } from '../src/index.js';
import { checkOutput } from '../src/assemble.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = (body, script, head = '') => `<!DOCTYPE html><html><head><meta charset="utf-8">${head}</head><body>${body}<script>${script}</script></body></html>`;
const COUNT = "let n = 0; const o = document.getElementById('o'); function add() { n++; draw(); } function draw() { o.textContent = n; } draw();";
const BUTTON = '<button id="b" onclick="add()">+</button><p id="o"></p>';
const page = html => html.slice(0, html.lastIndexOf('<!--'));           // without the source at the end

function* nodes(node) { yield node; for (const c of node.childNodes ?? []) yield* nodes(c); }
const find = (html, test) => [...nodes(parse(html))].filter(n => n.tagName && test(n));
const attr = (node, name) => node.attrs.find(a => a.name === name)?.value;
const byId = (html, id) => find(html, n => attr(n, 'id') === id)[0];
const styles = html => find(html, n => n.tagName === 'style').map(n => n.childNodes[0].value);

for (const dir of ['test/fixtures/', 'examples/']) for (const file of readdirSync(root + dir)) {
  test(`${file}: no JavaScript, no warnings, and the source is kept exactly`, () => {
    const source = readFileSync(root + dir + file, 'utf8'), { html, report } = compile(source, { filename: file });
    assert.deepEqual(report.warnings, []);
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(page(html), /<[^>]*\son\w+=/i);
    assert.equal(originalSource(html), source);
    assert.equal(report.bytesIn, Buffer.byteLength(source));
    assert.equal(report.bytesOut, Buffer.byteLength(html));
    assert.equal(report.bytesGzip, null);
    assert.ok(report.stateVars > 0 && report.longestChain > 0 && report.events > 0);
    assert.equal(report.timers, file === 'snake.html' ? 1 : 0);
  });
}

test('the options do what they say, and the same page gives the same result', () => {
  const source = app(BUTTON, COUNT);
  assert.equal(compile(source).html, compile(source).html);
  assert.match(compile(source).html, /<o-n>.*Chrome or Edge/);
  assert.doesNotMatch(compile(source, { fallback: false }).html, /o-n/);
  const bare = compile(source, { embedSource: false }).html;
  assert.doesNotMatch(bare, /original|<!--/);
  assert.equal(originalSource(bare), null);
  assert.throws(() => compile(undefined), TypeError);
  assert.equal(compile(`\ufeff${source}`).html, compile(source).html);
});

test('source with hyphens, comments and entities survives in the comment', () => {
  const source = app(`<!-- a -- b --><p>&amp;#45; &lt;script> &#45;&#45;> --!> -</p>${BUTTON}`, `${COUNT} /* n-->0 <!-- ----- <\\/script> &amp; */ function down() { n--; }`);
  const { html } = compile(source);
  assert.equal(originalSource(html), source);
  const all = [...nodes(parse(html))].filter(n => n.nodeName === '#comment');
  assert.equal(all.length, 2, 'the comment of the page, and ours');
  assert.doesNotMatch(all[1].data, /--/);
  assert.match(all[1].data, /^\nThis page contains no JavaScript/);
});

test('buttons, marks and attributes', () => {
  const { html } = compile(app(`<form><button id="b" type="button" class="x big" disabled onclick="add()">+</button></form><p id="o" hidden class="on">x</p>`,
    `${COUNT} function draw() { o.hidden = n > 2; o.classList.toggle('on', n > 1); document.getElementById('b').disabled = n > 5; }`, '<title>A &amp; B</title><meta name="description" content="d">'));
  const b = byId(html, 'b'), o = byId(html, 'o');
  assert.equal(attr(b, 'type'), 'button');
  assert.equal(attr(b, 'class'), 'x big');
  assert.ok(attr(b, 'popovertarget') && byId(html, attr(b, 'popovertarget')), 'the button has its switch');
  for (const [node, name] of [[b, 'disabled'], [b, 'onclick'], [o, 'hidden'], [o, 'class']]) assert.equal(attr(node, name), undefined, name);
  assert.match(html, /<title>A &amp; B<\/title><meta name="description" content="d">/);
});

test('attributes that only the compiled page has stay unseen by the page\'s CSS', () => {
  const css = c => styles(compile(app(`${BUTTON}<input type="checkbox" id="c" onchange="add()">`, COUNT, `<style>${c}</style>`)).html)[1];
  assert.doesNotMatch(compile(app(BUTTON, COUNT)).html.split('<!--')[0], /type="button"/);
  assert.equal(css('button:not([type]){color:red}'), 'button:not([type]){color:red}');
  assert.equal(css('[popovertarget]{color:red}'), '[popovertarget]:not(:where([popovertarget^=offscript-p])){color:red}');
  assert.match(css('a, input[autocomplete="off" i]:hover{color:red}'), /^a,input\[autocomplete="off" i\]:not\(:where\(\[data-k~=e\d+\]\)\):hover\{color:red\}$/);
  const { report } = compile(app(BUTTON, COUNT, '<style>@scope ([popovertarget]) { p { color: red } }</style>'));
  assert.match(report.warnings[0].message, /adds the attribute `popovertarget`/);
});

test('clicks on elements that are no buttons: what is laid over them, and what is refused', () => {
  const page = (body, script, css = '') => compile(app(body, `${COUNT} ${script}`, css && `<style>${css}</style>`));
  const made = page('<ul id="u"><li id="a">a <b>b</b></li></ul><p id="o"></p>', "document.getElementById('a').onclick = add;").html;
  const labels = find(made, n => n.tagName === 'label');
  assert.equal(labels.length, 1, 'the <b> needs none of its own');
  assert.equal(labels[0].parentNode.tagName, 'li');
  assert.ok(byId(made, attr(labels[0], 'for')), 'the label has its button');
  for (const [body, message] of [
    ['<div id="a"><a href="x">l</a></div>', /there is a <a> inside/], ['<div id="a"><input type="checkbox"></div>', /<input> inside/],
    ['<a href="x"><span id="a">l</span></a>', /inside a <a>/], ['<label><i id="a">l</i></label>', /inside a <label>/], ['<img id="a">', /Clicks on <img>/],
  ]) assert.throws(() => page(`${body}<p id="o"></p>`, "document.getElementById('a').onclick = add;"), e => e instanceof CompileError && message.test(e.message) && e.hint.length > 20 && e.line > 0, body);
  assert.throws(() => page('<div id="a"><img alt="x"></div><p id="o"></p>', "document.getElementById('a').onclick = e => { if (e.target.tagName === 'DIV') add(); };"), /click on the <img> would do something else/);
  const hover = page('<div id="a"><b class="x">1</b></div><p id="o"></p>', "document.getElementById('a').onclick = add;", 'div:hover b{color:red} .x:hover{color:blue}').report.warnings;
  assert.equal(hover.length, 1);
  assert.match(hover[0].message, /:hover/);
});

test('dir="auto": fixed where the text itself is set, a warning where it is deeper', () => {
  const page = body => compile(app(body, "const o = document.getElementById('o'); document.getElementById('b').onclick = () => { o.textContent = 'שלום'; };"));
  assert.match(page('<button id="b">b</button><p id="o" dir="auto"></p>').html, /\[data-k~=e\d+\]\{unicode-bidi:plaintext\}/);
  const deep = page('<button id="b">b</button><div dir="auto"><p id="o"></p></div>').report.warnings;
  assert.match(deep[0].message, /dir="auto"/);
  assert.deepEqual(page('<button id="b">b</button><div dir="auto"><p id="o" dir="rtl"></p></div>').report.warnings, []);
});

test('a character that CSS cannot show gives a warning', () => {
  const { warnings } = compile(app(BUTTON, `${COUNT}\nfunction draw() { o.textContent = n > 2 ? 'a\\0b' : 'x'; }`)).report;
  assert.deepEqual(warnings.map(w => [w.line, /CSS cannot show/.test(w.message)]), [[2, true]]);
});

test('our CSS stands before the page\'s own, wherever that is', () => {
  const css = styles(compile(app(BUTTON, COUNT, '<title>x</title><style>p{color:red}</style><style media="print">p{color:blue}</style>')).html);
  assert.equal(css.length, 3);
  assert.match(css[0], /@layer offscript/);
  assert.deepEqual(css.slice(1), ['p{color:red}', 'p{color:blue}']);
  const linked = compile(app(BUTTON, COUNT, '<link rel="stylesheet" href="a.css">')).html;
  assert.ok(linked.indexOf('@layer offscript') < linked.indexOf('a.css'));
});

test('the page says it is UTF-8, near the start, whatever it said before', () => {
  for (const head of ['', '<title>x</title>', '<meta charset="latin1">', '<title>x</title><style>p{}</style><meta http-equiv="Content-Type" content="text/html; charset=latin1">']) {
    const { html } = compile(`<!DOCTYPE html>${head}<body>${BUTTON}<script>${COUNT}</script>`, { embedSource: false });
    assert.equal(find(html, n => n.tagName === 'meta').length, 1);
    assert.ok(html.indexOf('<meta charset="utf-8">') >= 0 && html.indexOf('<meta charset="utf-8">') < 100, head);
  }
});

test('a page without doctype stays without; body attributes stay; a line break after <pre> stays', () => {
  const { html } = compile(`<body id="top" class="a b" bgcolor="red" onload="add()"><pre>\n\nx</pre>${BUTTON}<script>${COUNT}</script>`);
  assert.doesNotMatch(html, /doctype/i);
  const body = find(html, n => n.tagName === 'body')[0];
  assert.deepEqual(body.attrs, [{ name: 'id', value: 'top' }, { name: 'class', value: 'a b' }, { name: 'bgcolor', value: 'red' }]);
  assert.equal(find(html, n => n.tagName === 'pre')[0].childNodes[0].value, '\nx');
});

test('variable names and data-k of the page are left alone', () => {
  for (const css of ['p{--s0:red;color:var(--s0)}', ':root{--o-ph:1}', 'p{--offscript-:1;--m3:2}']) {
    const { html } = compile(app(BUTTON, COUNT, `<style>${css}</style>`), { embedSource: false }), [ours, own] = styles(html);
    assert.equal(own, css);
    const names = new Set(css.match(/--[\w-]+/g));
    for (const name of ours.match(/--[\w-]+(?=[:){])/g)) assert.ok(!names.has(name), name);
  }
  assert.ok(styles(compile(app(`${BUTTON}<p style="color:var(--s0)">`, COUNT)).html)[0].includes('--offscript-s0h:'));
  assert.ok(styles(compile(app(BUTTON, COUNT)).html)[0].includes('--s0h:'));
  const { html } = compile(app('<button id="b" data-k="7" onclick="add(this.dataset.k)">+</button><p id="o"></p>', COUNT, '<style>[data-k="7"]{color:red}</style>'));
  assert.equal(attr(byId(html, 'b'), 'data-k'), '7');
  assert.ok(attr(byId(html, 'b'), 'data-offscript'));
  assert.ok(!styles(html)[0].includes('data-k'));
});

test(':disabled and [hidden] in the page\'s CSS follow the program', () => {
  const script = `${COUNT} function draw() { o.hidden = n > 2; document.getElementById('b').disabled = n > 5; }`;
  const css = 'button:disabled{opacity:.5}p[hidden]{display:none!important}';
  assert.match(styles(compile(app(BUTTON, script, `<style>${css}</style>`)).html)[1],
    /^button:disabled\{.*\}@container style\(--\w+:1\)\{button\[data-k~=\w+\]\{opacity:.5\}\}p\[hidden\]\{.*\}@container style\(--\w+:1\)\{p\[data-k~=\w+\]\{display:none!important\}\}$/);
});

test('scripts leave an empty place only when the CSS may count elements', () => {
  const holes = css => find(compile(app(`${BUTTON}<noscript><b>no</b></noscript>`, COUNT, `<style>${css}</style>`)).html, n => n.tagName === 'template').length;
  assert.equal(holes('p{color:red}'), 0);
  assert.equal(holes('p:last-child{color:red}'), 2);
  assert.equal(holes('p + p{color:red}'), 2);
  assert.doesNotMatch(compile(app(`${BUTTON}<noscript><b>no</b></noscript><template><script>x</script></template>`, COUNT)).html.split('<!--')[0], /<b>no|script>/);
});

test('warnings come in the order of the file, from the program and from the CSS', () => {
  const { report } = compile(app(BUTTON, `${COUNT}\nfunction draw() { o.classList.toggle('on', n > 2); console.log(n); }`, '<link rel="stylesheet" href="a.css">\n<style>\n@import "b.css";</style>'));
  assert.deepEqual(report.warnings.map(w => [w.line, /another file|@import|console/.exec(w.message)?.[0]]), [[1, 'another file'], [3, '@import'], [4, 'console']]);
  for (const w of report.warnings) assert.ok(w.column > 0 && w.hint);
});

test('things that could hide JavaScript are errors with a place', () => {
  for (const [body, message] of [
    ['<iframe srcdoc="<script>1</script>"></iframe>', /srcdoc/],
    ['<div><template shadowrootmode="open"><script>1</script></template></div>', /Shadow DOM/],
    ['<meta http-equiv="Refresh" content="0;url=javascript:alert(1)">', /refresh/],
    ['<iframe src="data:text/html,<script>1</script>"></iframe>', /data: address/],
    ['<iframe src=" DATA:image/svg+xml,<svg>"></iframe>', /data: address/],
    ['<object data="data:text/html,x"></object>', /data: address/],
    ['<svg><a><animate attributeName="href" values="x;javascript:alert(1)"/></a></svg>', /javascript: links/],
    ['<button type="submit" form="f" onclick="add()">+</button>', /submits its form/],
  ]) assert.throws(() => compile(app(`\n${body}${BUTTON}`, COUNT)), e => e instanceof CompileError && message.test(e.message) && e.line === 2 && e.hint !== '', body);
  assert.throws(() => compile('<frameset><frame src="a.html"></frameset>'), /frameset/);
});

test('the check of the finished page finds everything that could run', () => {
  checkOutput('<!-- <script> --><p title="onclick=x">javascript:</p><textarea><script></textarea>');
  for (const bad of ['<script></script>', '<svg><script>1</script></svg>', '<p ONCLICK=x>', '<a href=" java&#10;script:1">', '<template><script></script></template>',
    '<noscript><p onclick=x></noscript>', '<svg><a xlink:href="javascript:1"></a></svg>',
    '<meta http-equiv=refresh content="0;url=javascript:1">', '<iframe src="data:text/html,1"></iframe>']) assert.throws(() => checkOutput(bad), /Internal error/, bad);
});

test('compiling needs nothing from Node, so it runs in a browser', async () => {
  const out = await build({ entryPoints: [`${root}src/index.js`], bundle: true, write: false, format: 'iife', globalName: 'offscript', platform: 'browser' });
  const { compile: inBrowser } = new Function('process', 'require', 'Buffer', `${out.outputFiles[0].text};return offscript`)();
  const source = app(BUTTON, COUNT);
  assert.equal(inBrowser(source).html, compile(source).html);
});
