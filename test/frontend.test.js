import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePage } from '../src/frontend.js';

test('collects scripts, styles, handlers and elements', () => {
  const page = parsePage(`<!DOCTYPE html>
<html><head><style media="print">p{color:red}</style></head>
<body><p id="x" class="a  b">Hi <b>you</b></p>
<button onclick="go(1)">1</button>
<script>
let a = 1;</script><script type="application/json">{"not":"code"}</script></body></html>`);
  assert.equal(page.scripts.length, 1);
  assert.equal(page.scripts[0].code, '\nlet a = 1;');
  assert.deepEqual([page.scripts[0].line, page.scripts[0].column], [5, 9]);
  assert.deepEqual([page.styles[0].css, page.styles[0].media, page.styles[0].line], ['p{color:red}', 'print', 2]);
  const p = page.elements.find(e => e.id === 'x');
  assert.deepEqual([p.tag, p.classes, p.hasChildElements, p.parent.tag], ['p', ['a', 'b'], true, 'body']);
  assert.equal(page.byKey.get(p.key), p);
  assert.deepEqual([page.handlers[0].event, page.handlers[0].code], ['click', 'go(1)']);
});

test('every syntax node knows its place in the file', () => {
  const html = '<p>\r\n<script>\n  let abc = 1;\r  def();</script>';
  const { scripts: [{ ast }], position } = parsePage(html);
  const [first, second] = ast.body;
  assert.equal(html.slice(first.at, first.at + 3), 'let');
  assert.deepEqual(position(first.at), { line: 3, column: 3 });
  assert.deepEqual(position(second.at), { line: 4, column: 3 });
});

test('places inside attributes with entities', () => {
  const html = `<button title='x' onclick='say(&quot;a&amp;b&#39;&quot;, &lt 2, last)'>`.replace('&lt 2', '1 &lt; 2');
  const { handlers: [h] } = parsePage(html);
  assert.equal(h.code, `say("a&b'", 1 < 2, last)`);
  const last = h.ast.body[0].expression.arguments[2];
  assert.equal(html.slice(last.at, last.at + 4), 'last');
});

test('attributes without quotes, and a repeated attribute', () => {
  const html = '<button onclick=go() onclick=other()>';
  const { handlers } = parsePage(html);
  assert.equal(handlers.length, 1);
  assert.equal(html.slice(handlers[0].ast.body[0].at).startsWith('go()'), true);
});

test('the content of <template> is not part of the page', () => {
  assert.equal(parsePage('<template><button onclick="a b c">x</button></template>').handlers.length, 0);
});
