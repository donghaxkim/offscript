// Elements that a script makes while the page loads become part of the HTML. Compared with the real JavaScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/index.js';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';
import { compare, possibleEvents } from './helpers/sim.js';
import { randomNumbers } from './helpers/programs.js';

const page = (script, html = '<div id="box"></div><p id="out">-</p>') => `<!DOCTYPE html>\n<body>\n${html}\n<script>\nconst $ = id => document.getElementById(id);\nconst show = x => { $('out').textContent = x; };\n${script}\n</script>\n</body>`;
/** The compiled page without the source in the comment, wrappers and marks: only what the page itself has. */
const bodyOf = html => compile(html, { embedSource: false, fallback: false }).html.replace(/[\s\S]*<body>/, '').replace(/<\/?o-[a-z]\d*[^>]*>/g, '').replace(/ (data-k|popovertarget|autocomplete)="[^"]*"/g, '');

const WORKS = {
  'a board of buttons': [`const cells = []; for (let i = 0; i < 9; i++) { const b = document.createElement('button'); b.className = 'cell'; b.dataset.index = i; b.classList.add('n' + i); b.setAttribute('aria-label', 'cell ' + i); b.addEventListener('click', () => { b.textContent = b.textContent2 ? '' : i; b.classList.toggle('on'); show(b.dataset.index); }); $('box').appendChild(b); cells.push(b); }`.replace("b.textContent2 ? '' : i", 'i'), /<button data-index="0" class="cell n0" aria-label="cell 0"/],
  'innerHTML from a list': [`const items = [{ n: 'tea & co', p: 3 }, { n: 'cake', p: 5 }]; let sum = 0; $('box').innerHTML = items.map((x, i) => \`<div class="row"><b>\${x.n.replace('&', '&amp;')}</b> <button data-i="\${i}">\${x.p}</button></div>\`).join(''); document.querySelectorAll('.row button').forEach(b => { b.onclick = () => { sum = (sum + items[b.dataset.i].p) % 50; b.parentElement.classList.toggle('on'); show(sum); }; });`, /<div class="row"><b>tea &amp; co<\/b> <button data-i="0"/],
  'onclick inside innerHTML': [`let n = 0; function add(k) { n = (n + k) % 30; show(n); } let html = ''; for (let i = 1; i < 4; i++) html += \`<button onclick="add(\${i})">+\${i}</button>\`; $('box').innerHTML = html;`, /<button[^>]*>\+3<\/button>/],
  'innerHTML += keeps what was there': [`$('box').innerHTML = '<i>a</i>'; $('box').innerHTML += '<button>b</button>'; let n = 0; document.querySelector('#box button').onclick = () => { n++; show(n); };`, /<i>a<\/i><button/],
  'text and elements together, and a fragment': [`const f = document.createDocumentFragment(); for (const s of ['x', 'y']) { const li = document.createElement('li'); li.append(s + ' ', document.createElement('b')); li.prepend('- '); f.append(li); } const ul = document.createElement('ul'); ul.append(f); $('box').append(ul, 'end'); let i = 0; const button = document.createElement('button'); button.textContent = 'go'; button.type = 'button'; button.onclick = () => { ul.children[i].firstElementChild.textContent = i; i = 1 - i; }; document.body.appendChild(button);`, /<ul><li>- x <b.*<\/ul>end/],
  'taking out what was there': [`$('box').innerHTML = ''; const b = document.createElement('button'); b.id = 'new'; b.innerHTML = 'n'; $('box').append(b); let n = 0; $('new').onclick = () => { n++; b.textContent = n; show($('old') === null); };`, /^\s*<div id="box"><button id="new"/, '<div id="box"><p id="old">x</p><button id="gone">y</button></div><p id="out">-</p>'],
  'options of a list': [`const s = document.createElement('select'); s.id = 's'; for (const x of ['red', 'green', 'blue']) { const o = document.createElement('option'); o.value = x[0]; o.textContent = x; if (x === 'green') o.selected = true; s.appendChild(o); } $('box').append(s); s.onchange = () => show(s.value + s.selectedIndex); show(s.value);`, /<option value="g" selected="">green/],
  'styles, moving, and a label with a checkbox': [`const make = (tag, props) => { const e = document.createElement(tag); if (props.id) e.id = props.id; if (props.text) e.textContent = props.text; return e; }; const c = make('input', { id: 'c' }); c.type = 'checkbox'; c.checked = true; const l = make('label', { text: 'on' }); l.htmlFor = 'c'; l.style.color = 'red'; l.style.marginLeft = '4px'; $('box').append(c, l); $('box').appendChild(c); c.onchange = () => { show(c.checked); l.style.color = c.checked ? 'red' : 'blue'; };`, /<label for="c"[^>]*>on<\/label><input id="c" type="checkbox" checked=""/],
};
for (const [name, [script, expected, html]] of Object.entries(WORKS)) test(`building: ${name}`, () => {
  const source = page(script, html), p = parsePage(source);
  interpret(p);
  const events = possibleEvents(p), next = randomNumbers(3);
  assert.ok(events.length);
  const difference = compare(source, Array.from({ length: 60 }, () => events[Math.floor(next() * events.length)]));
  if (difference) { delete difference.model; assert.fail(JSON.stringify(difference)); }
  assert.match(bodyOf(source).trim(), expected);
});

const REFUSED = {
  'making elements in a handler': [`$('box').innerHTML = '<button>a</button>'; document.querySelector('button').onclick = () => { $('box').appendChild(document.createElement('p')); };`, /while the page loads/],
  'HTML in a handler': [`$('box').innerHTML = '<button>a</button>'; document.querySelector('button').onclick = () => { $('out').innerHTML = '<b>x</b>'; };`, /without tags/],
  'a script': [`$('box').innerHTML = '<script>1<\\/script>';`, /<script> cannot be made/],
  'a javascript: link': [`$('box').innerHTML = '<a href="javascript:1">x</a>';`, /javascript:/],
  'elements that depend on chance': [`if (Math.random() < 0.5) $('box').append('x');`, /while the page loads/],
  'a click on a made picture': [`const d = document.createElement('img'); d.onclick = () => {}; $('box').append(d);`, /Clicks on <img>/],
  'an event as an attribute': [`const d = document.createElement('button'); d.setAttribute('onclick', 'go()'); $('box').append(d);`, /addEventListener|not supported/],
};
for (const [name, [script, message]] of Object.entries(REFUSED)) test(`building refused: ${name}`, () => {
  assert.throws(() => compile(page(script)), e => e.name === 'CompileError' && message.test(e.message + e.hint) && e.line > 1);
});
