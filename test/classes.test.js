// The rewritten CSS must style the page exactly as the original CSS does with real classes. Most of this file
// checks that in a real browser: one page with real classes, one with only variables, for every combination.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rewriteCss } from '../src/classes.js';
import { chromium, openPage } from './browser.js';

const VARS = [
  { el: 'e1', name: 'on', cssVar: '--v1' }, { el: 'e2', name: 'on', cssVar: '--v2' },
  { el: 'e1', name: 'hot', cssVar: '--v3' }, { el: 'e5', name: 'hot', cssVar: '--v4' }, { el: 'e3', name: 'a:b', cssVar: '--v5' },
];
const STATE_VARS = [{ el: 'e6', prop: 'disabled', cssVar: '--v6' }];
const rewrite = (css, more = {}) => rewriteCss(css, { classVars: VARS, stateVars: STATE_VARS, wrapper: 'o-a', body: { id: 'page', classes: ['app'] }, ...more });
const fails = (css, message, line, column) => assert.throws(() => rewrite(css), e => {
  assert.equal(e.name, 'CompileError');
  assert.match(e.message, message);
  assert.ok(e.hint.length > 5);
  if (line) assert.deepEqual([e.line, e.column], [line, column]);
  return true;
});

const CONTENT = `
<main class="row"><div class="card" data-k="e1"><b class="label">1</b></div><div class="card" data-k="e2"><b class="label">2</b></div><div class="card on" data-k="e9">fixed</div></main>
<p data-k="e3">p</p><section class="row"><div data-k="e5" class="card"><span>5</span></div></section><button data-k="e6">6</button><i class="hot">static hot</i>`;

/** Shows the same content twice: with real classes, and compiled. Returns the differences. */
async function differences(page, css) {
  const compiled = rewrite(css).css;
  return page.evaluate(({ css, compiled, CONTENT, all }) => {
    const properties = ['color', 'backgroundColor', 'outlineStyle', 'fontWeight'];
    const show = (style, wrap) => {
      document.head.innerHTML = '<style></style>';
      // The browser greys out disabled buttons by itself. That is the emitter's job, not part of the page's CSS.
      document.head.firstChild.textContent = `@layer base{button,button:disabled{color:black;background-color:white}} ${style}`;
      document.body.id = 'page'; document.body.className = 'app';
      document.body.innerHTML = wrap ? `<o-a id="outer" style="display:contents"><o-a id="inner" style="display:contents">${CONTENT}</o-a></o-a>` : CONTENT;
    };
    const read = () => [...document.querySelectorAll('body, body *:not(o-a)')].flatMap(e => properties.map(p => getComputedStyle(e)[p]).concat(getComputedStyle(e, '::before').content));
    const states = Array.from({ length: 64 }, (_, i) => i);
    show(css, false);
    const expected = states.map(s => {
      all.forEach((v, i) => {
        const e = document.querySelector(`[data-k=${v.el}]`), on = Boolean(s >> i & 1);
        if (v.name) e.classList.toggle(v.name, on); else e[v.prop] = on;
      });
      return read();
    });
    show(compiled, true);
    const outer = document.getElementById('outer');
    const actual = states.map(s => { all.forEach((v, i) => outer.style.setProperty(v.cssVar, s >> i & 1)); return read(); });
    const bad = states.filter(s => String(expected[s]) !== String(actual[s]));
    return { bad, matters: new Set(expected.map(String)).size > 1 };
  }, { css, compiled, CONTENT, all: [...VARS, ...STATE_VARS] });
}

const RED = '{color:red}';
const SAME_AS_BROWSER = {
  'a plain class': `.on${RED}`,
  'specificity does not change': `.card.on{color:red} .row .card{color:blue} div.card{color:green} .on{background:blue}`,
  'rule order does not change': `.on{color:red} .card{color:blue} .hot{color:green}`,
  'descendants of a changing element': `.card.on .label{color:red} .on > .label::before{content:"x"}`,
  'two changing classes in one selector': `.card.on.hot{color:red} .on.hot .label{background:blue}`,
  'two changing elements in one selector': `.on + .on{color:red} .row .on ~ .card{background:blue}`,
  ':not()': `.card:not(.on){color:red} .card{color:blue} div:not(.on){background:blue}`,
  ':not() with a list': `div:not(.on, .hot){color:red} b:not(.on):not(.label){color:blue}`,
  ':not() and a class together': `.on:not(.hot){color:red} .hot:not(.on) *{background:blue}`,
  ':has()': `.row:has(.on){color:red} main:has(> .on) .label{background:blue} section:not(.on):has(.hot){font-weight:700}`,
  ':is() and :where()': `:is(.on, .label){color:red} :where(.on) .label{background:blue} .card:is(.on, #none){background:green}`,
  'selector lists': `.on, .label, p{color:red} .none, .hot{background:blue}`,
  '@media, @supports and @layer': `@media (min-width:1px){.on{color:red}} @media (max-width:1px){.on{color:blue}} @supports (color:red){.hot{background:blue}} @layer a{.on{outline-style:solid}} @layer b{.card{outline-style:none}}`,
  'escaped names': `.a\\:b{color:red} .a\\3A b{background:blue}`,
  'comments and strings': `/* .on{color:blue} */ .card/* } */.on{color:red} .label::before{content:".on{}"} .on .label::before{content:"} \\" .hot"} .x{background:url(a;b{.on})} .hot{color:green}`,
  '!important': `.on{color:red!important} .card.on{color:blue}`,
  'nested rules': `.card{color:blue; &.on{color:red} .label{background:blue} &:not(.on){font-weight:700}} .on{--x:{a}; .label{color:green}}`,
  'pseudo-elements': `.on::before{content:"a"} .card:not(.on)::before{content:"b"}`,
  'body > x': `body > main{color:red} body>section .card{background:blue} html > body > p{color:green} body > .row > .on{color:blue}`,
  'body by class or id, and * >': `.app > p{color:red} #page > main{color:green} * > section{background:blue} * > .label{background:red} .row > .card{color:blue}`,
  'body in other places': `body:has(> main) p{color:red} body{ > p{background:blue} & > section{color:green} } :is(body > main){font-weight:700} body > p + section{outline-style:solid} body > main ~ p{outline-style:dotted}`,
  ':disabled and :enabled': `button:disabled{color:red} button[disabled]{background:blue} button:enabled{font-weight:700} button:not(:disabled){outline-style:solid} .card.on{color:green}`,
  'class names in other languages': `.ünï{color:red} .on{color:blue}`,
  'keyframes and font-face are left alone': `@keyframes k{from{color:red}to{color:blue}} @font-face{font-family:x;src:url(x.woff)} @property --q{syntax:"<number>";inherits:true;initial-value:0} .on{color:red}`,
};

let browser, page;
test.before(async () => { browser = await chromium.launch(); page = await openPage(browser, { scripts: true }); await page.setContent('<!DOCTYPE html><body></body>'); });
test.after(() => browser.close());

for (const [name, css] of Object.entries(SAME_AS_BROWSER)) {
  test(`same style as with real classes: ${name}`, async () => {
    const { bad, matters } = await differences(page, css);
    assert.ok(matters || !/\.(on|hot|a\\)|disabled/.test(css), 'this test should depend on the classes');
    assert.deepEqual(bad, [], rewrite(css).css);
  });
}

test('random selectors give the same style as real classes', async t => {
  let seed = 7;
  const next = n => (seed = (seed * 48271) % 2147483647) % n, pick = list => list[next(list.length)];
  const simple = () => pick(['.on', '.on', '.hot', '.card', 'div', '*', '.label', 'b', '.row', 'main', '.card.on', '.on.hot', 'div.hot', '.card:not(.on)', ':not(.hot)', 'div:not(.on,.hot)', ':is(.on,b)', ':where(.card.hot)', 'button:disabled', 'button:enabled', 'section:has(.hot)', 'div:has(b)', '.on:first-child', '.a\\:b', 'body', 'p']);
  const selector = () => Array.from({ length: 1 + next(3) }, simple).reduce((a, b) => `${a}${pick([' ', ' ', ' > ', ' + ', ' ~ '])}${b}`);
  let used = 0;
  for (let i = 0; i < 300; i++) {
    const css = Array.from({ length: 4 }, () => `${selector()}${next(4) ? '' : `, ${selector()}`}{${pick(['color:red', 'color:blue', 'color:green', 'background:blue', 'background:red', 'font-weight:700'])}}`).join('\n');
    let result;
    try { result = await differences(page, css); } catch (e) { if (e.name === 'CompileError') continue; throw e; }
    used++;
    assert.deepEqual(result.bad, [], `${css}\n----\n${rewrite(css).css}`);
  }
  t.diagnostic(`${used} of 300 stylesheets compared in 64 states each`);
  assert.ok(used > 200);
});

test('CSS without changing classes is not touched', () => {
  const css = 'a:hover , b{color:red}\n/* x */@media print{ p { margin:0 } }\n.y > .z{}';
  assert.equal(rewriteCss(css, { classVars: [], wrapper: 'o-a' }).css, css);
});
test('one copy per element, right behind the original', () => {
  assert.equal(rewriteCss('.c.on{x:y}', { classVars: [{ el: 'e3', name: 'on', cssVar: '--n7' }] }).css, '.c.on{x:y}@container style(--n7:1){.c[data-k~=e3]{x:y}}');
});
test('selectors that cannot be done faithfully are errors, at the right place', () => {
  fails('p{}\n  :not(.card.on){color:red}', /too complex/, 2, 3);
  fails(':not(:has(.on)){color:red}', /too complex/);
  fails('p{}\n[class~=on]{color:red}', /class attribute/, 2, 1);
  fails(':nth-child(2 of .on){color:red}', /nth-child/);
  fails('body:has(.on){color:red}', /<body> or <html>/);
  fails('html:has(.on){color:red}', /<body> or <html>/);
  fails(':root:has(.on){color:red}', /<body> or <html>/);
  fails('@scope (.on){p{color:red}}', /@scope/);
  fails('.card, p{&.on{color:red}}', /nested/);
  fails('svg|a.on{color:red}', /this selector/);
});
test('warns about :empty and @import', () => {
  const { warnings } = rewrite('@import "x.css";\np:empty{color:red}');
  assert.deepEqual(warnings.map(w => [w.line, w.column]), [[1, 1], [2, 2]]);
});
test('positions can be mapped to the HTML file', () => {
  assert.throws(() => rewriteCss('p{}:not(.a.on){}', { classVars: VARS, position: o => ({ line: 40, column: o }) }), { line: 40, column: 3 });
});
