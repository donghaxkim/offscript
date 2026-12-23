// Everything that is not supported must be an error that says what is wrong, where, and what to write instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';

const HEAD = `<!DOCTYPE html>
<body class="app">
<p id="out"></p><div id="box"><span>x</span></div><input id="text"><input type="checkbox" id="check">
<button id="a">a</button><button id="c">c</button><button id="b"><b>inner</b></button><select id="many" multiple><option>1</option></select><button class="cell">1</button><button class="cell">2</button>
<script>
const $ = id => document.getElementById(id);
let n = 0, s = 'a', list = [1, 2, 3];
$('c').onclick = () => { n++; if (n > 99) n = 0; s = s === 'a' ? 'b' : 'a'; };
`;
const page = script => `${HEAD}${script}\n</script>\n<p id="late"></p></body>`;
const click = code => `$('a').onclick = () => {\n  ${code}\n};`;

/** Checks the message, the hint, and that the position is exactly where `place` starts. */
function fails(html, place, message, hint) {
  let error;
  try { interpret(parsePage(html)); } catch (e) { error = e; }
  assert.ok(error, 'this should not compile');
  assert.equal(error.name, 'CompileError', error.stack);
  const line = html.split(/\r\n|\r|\n/)[error.line - 1] ?? '';
  assert.ok(line.slice(error.column - 1).startsWith(place), `points at "${line.slice(error.column - 1)}" (line ${error.line}), not at "${place}": ${error.message}`);
  assert.match(error.message, message);
  assert.match(error.hint, hint);
}

const IN_A_HANDLER = {
  // values
  'a fraction in a variable': ['n = n / 3;', 'n = n / 3', /`n` would have to remember a fraction/, /Math\.floor/],
  'a fraction in an array': ['list[1] = n * 0.5;', 'list[1] = ', /`list\[1\]`.*fraction/, /Math\.floor/],
  'showing a fraction': ["$('out').textContent = n / 3;", 'n / 3', /fraction/, /Math\.round/],
  'an object': ['const o = { x: 1 };', '{ x: 1 }', /Objects/, /separate variables or arrays/],
  'an array that grows': ['list.push(1);', 'list.push(1)', /length of an array/, /count in a variable/],
  'writing past the end': ['list[3] = 1;', 'list[3]', /length of an array/, /full-size/],
  'a new array of another length': ['list = [1, 2];', 'list = [1, 2]', /from 3 to 2 items/, /full-size/],
  'setting length': ['list.length = 0;', 'list.length', /length of an array/, /full-size/],
  'pop, shift and splice': ['list.pop();', 'list.pop', /`\.pop`/, /fixed-size array/],
  'sort': ['list.sort();', 'list.sort', /`\.sort`/, /nested loops/],
  'a filter with unknown length': ['list.filter(x => x > n);', 'list.filter', /length of this filtered array/, /for loop/],
  'null in a calculation': ['let x = null; n = x + 1;', 'x + 1', /`x` can be null/, /check it with if/],
  'undefined in a calculation': ['let x; if (n > 1) x = 2; n = x * 2;', 'x * 2', /`x` can be undefined/, /check it with if/],
  'text in a calculation': ['n = s * 2;', 's * 2', /`s` is text here/, /number variables/],
  'comparing text with a number using ==': ["if (n == '1') n = 2;", "n == '1'", /a number with text using ==/, /===/],
  'comparing text by order': ["if (s < 'b') n = 2;", "s < 'b'", /needs a number/, /./],
  'storing text built from a number': ["s = 'n is ' + n;", "s = 'n is '", /`s` would have to remember text/, /where you set textContent/],
  'comparing text built from a number': ["if ('n' + n === s) n = 1;", "'n' + n === s", /cannot be compared/, /numbers themselves/],
  'the length of changing text': ['n = String(n).length;', 'String(n).length', /length of text/, /number variable/],
  'text methods': ['s = s.toUpperCase();', 's.toUpperCase()', /`toUpperCase` on text/, /fixed strings/],
  'toFixed': ["$('out').textContent = n.toFixed(2);", 'n.toFixed', /toFixed/, /Math\.round/],
  'padStart': ["$('out').textContent = String(n).padStart(2, '0');", 'String(n).padStart', /padStart/, /n < 10/],
  'half an emoji': ["$('out').textContent = '🍕🍔'[0];", "'🍕🍔'[0]", /cuts emoji in half/, /\[\.\.\.text\]/],
  'a function made in a handler and kept': ['later = () => 1;', 'later = ', /cannot remember a function/, /at the top/, 'let later = null;'],
  // statements
  'a loop without a known end': ['while (n > 0) n--;', 'n > 0', /cannot tell when this loop ends/, /fixed number of times/],
  'a loop that never ends': ['for (;;) {}', 'for (;;)', /more than 5000 times/, /shorter/],
  'switch': ['switch (n) {}', 'switch', /switch/, /else if/],
  'try': ['try { n++; } catch {}', 'try', /try/, /Remove/],
  'throw': ['throw 1;', 'throw', /throw/, /return/],
  'for...in': ['for (const k in list) {}', 'for (const k in', /for\.\.\.in/, /list\.length/],
  'labels': ['outer: for (;;) break outer;', 'outer:', /Labels/, /return/],
  'classes': ['class A {}', 'class A', /Classes/, /functions/],
  // functions
  'recursion': ['f(3);', 'f(x - 1)', /`f` calls itself/, /loop/, 'function f(x) { return x ? f(x - 1) : 0; }'],
  'async': ['const f = async () => 1;', 'async', /Async/, /setInterval/],
  'generators': ['function* g() {}', 'function* g', /Generators/, /ordinary function/],
  'arguments': ['(function () { n = arguments[0]; })(1);', 'arguments[0]', /arguments/, /parameters/],
  'this in an arrow function': ['this.textContent = 1;', 'this', /`this` is not an element/, /currentTarget/],
  'taking objects apart': ['const { x } = list;', '{ x }', /Taking objects apart/, /arrays/],
  // operators
  'bit operators': ['n = n | 0;', 'n | 0', /`\|`/, /Math\.trunc/],
  '**': ['n = n ** 2;', 'n ** 2', /`\*\*`/, /x \* x/],
  'typeof': ["if (typeof n === 'number') n = 1;", 'typeof n', /typeof/, /one type/],
  '?.': ['list?.join();', 'list?.join', /\?\./, /if first/],
  'a regular expression': ['/a/.test(s);', '/a/', /Regular expressions/, /===/],
  'new Date': ['new Date();', 'Date', /`Date`/, /time/],
  'other Math functions': ['n = Math.sqrt(n);', 'Math.sqrt(n)', /Math\.sqrt/, /floor/],
  'Math.PI': ['n = Math.floor(Math.PI * n);', 'Math.PI', /Math\.PI/, /./],
  'dividing by a fixed 0': ['n = Math.floor(n / 0);', 'n / 0', /always divides by 0/, /!== 0/],
  // names
  'an unknown name': ['foo(1);', 'foo', /`foo` is not declared/, /spelling/],
  'an unknown variable': ['m = 1;', 'm = 1', /`m` is not declared/, /let m/],
  'changing a const': ['K = 2;', 'K = 2', /`K` is a const/, /let/, 'const K = 1;'],
  'using a variable too early': ['n = x; let x = 1;', 'x; let', /before it has a value/, /higher up/],
  'an element by its id only': ['out.textContent = 1;', 'out.textContent', /`out` is not declared/, /getElementById\('out'\)/],
  'alert': ['alert(1);', 'alert', /alert/, /textContent/],
  'localStorage': ["localStorage.setItem('a', 1);", 'localStorage', /localStorage/, /between visits/],
  'setTimeout': ['setTimeout(() => {}, 9);', 'setTimeout', /setTimeout/, /setInterval/],
  'clearInterval': ['clearInterval(1);', 'clearInterval', /clearInterval/, /return early/],
  'fetch': ["fetch('x');", 'fetch', /fetch/, /in the page/],
  // finding elements
  'an id that does not exist': ["$('nope').hidden = true;", "$('nope')", /finds nothing/, /id "nope"/],
  'a complicated selector': ["document.querySelector('p:first-child');", 'document.querySelector', /selector "p:first-child"/, /simple selectors/],
  'an element by an unknown name': ["$(n > 1 ? 'o' + n : 'b').hidden = true;", 'document.getElementById(id)', /cannot tell which element/, /array at the top/],
  'finding elements by a class that changes': ["$('out').classList.toggle('x'); document.querySelectorAll('.x');", 'document.querySelectorAll', /class `x` changes/, /at the top/],
  // the page
  'reading text back': ["n = Number($('out').textContent);", "$('out').textContent", /Reading `textContent`/, /variable/],
  'innerHTML': ["$('out').innerHTML = '<b>';", "$('out').innerHTML", /innerHTML/, /\.hidden/],
  'innerText': ["$('out').innerText = 'x';", "$('out').innerText", /innerText/, /textContent/],
  'className': ["$('out').className = 'x';", "$('out').className", /className/, /classList\.toggle/],
  'style': ["$('out').style.color = 'red';", "$('out').style", /style/, /classList\.toggle/],
  'attributes': ["$('out').setAttribute('x', 1);", "$('out').setAttribute", /setAttribute/, /\.hidden/],
  'new elements': ["document.createElement('p');", 'document.createElement', /createElement/, /in the HTML/],
  'removing elements': ["$('out').remove();", "$('out').remove", /added or removed/, /\.hidden/],
  'text of an element with elements inside': ["$('box').textContent = 'x';", "$('box').textContent", /has elements inside/, /<span>/],
  'typed text': ["n = Number($('text').value);", "$('text').value", /Typed text/, /<select>/],
  'setting a checkbox': ["$('check').checked = true;", "$('check').checked", /checked/, /starting value/],
  'disabling something else than a button': ["$('check').disabled = true;", "$('check').disabled", /Only buttons/, /hide/],
  'hiding with text': ["$('out').hidden = 'no';", "$('out').hidden", /true or false/, /= true/],
  'a class on <body>': ["document.body.classList.toggle('dark');", 'document.body.classList', /<body>/, /<div> around everything/],
  'a class name that is not fixed': ["$('out').classList.add('x' + n);", "'x' + n", /class name must be a fixed/, /toggle/],
  'two class names in one': ["$('out').classList.add('x y');", "$('out').classList", /not one class name/, /without spaces/],
  'the page title': ["document.title = 'x';", 'document.title', /document\.title/, /HTML/],
  'event.target with elements inside the button': ['n = 1;', 'e.target', /inside the button/, /currentTarget/, "$('b').onclick = e => { n = e.target.id === 'b' ? 1 : 0; };"],
  'preventDefault': ['n = 1;', 'e.preventDefault()', /preventDefault/, /type="button"/, "$('b').onclick = e => { e.preventDefault(); };"],
  'click()': ["$('b').click();", "$('b').click", /click\(\)/, /directly/],
  'adding listeners later': ["$('b').onclick = () => {};", "$('b').onclick", /while the page loads/, /out of the handler/],
  'starting a timer later': ['setInterval(() => {}, 500);', 'setInterval', /Timers must be set up once/, /variable/],
  'lists that allow several choices': ["n = $('many').selectedIndex;", "$('many').selectedIndex", /several choices/, /checkboxes/],
  'sharing one array': ['const x = [4, 5, 6]; list = x; other = x;', 'list = x', /sharing its array/, /slice/, 'let other = [0, 0, 0];'],
};
for (const [name, [code, place, message, hint, before = '']] of Object.entries(IN_A_HANDLER)) {
  test(`error: ${name}`, () => fails(page(`${before}\n${click(code)}`), place, message, hint));
}

const AT_LOAD = {
  'a click on something that is not a button': ["$('out').onclick = () => {};", "$('out').onclick", /Clicks on <p>/, /<button>/],
  'typing': ["$('text').addEventListener('input', () => {});", "$('text').addEventListener", /`input`/, /'change'/],
  'keyboard': ["document.addEventListener('keydown', () => {});", 'document.addEventListener', /keydown/, /buttons/],
  'a click on a checkbox': ["$('check').onclick = () => {};", "$('check').onclick", /checkboxes/, /'change'/],
  'change on a text field': ["$('text').onchange = () => {};", "$('text').onchange", /<input>/, /checkboxes/],
  'calling instead of passing a function': ["$('a').onclick = show();\nfunction show() {}", "$('a').onclick", /needs a function/, /without \(\)/],
  'listener options': ["$('a').addEventListener('click', () => {}, { once: true });", '{ once', /Objects/, /./],
  'removeEventListener': ["$('a').removeEventListener('click', $);", "$('a').removeEventListener", /removeEventListener/, /variable/],
  'two timers': ['setInterval(() => {}, 500); setInterval(() => {}, 900);', 'setInterval(() => {}, 900)', /Only one/, /count ticks/],
  'a fast timer': ['setInterval(() => {}, 50);', 'setInterval', /50 ms/, /200 ms/],
  'an element after the script': ["$('late').hidden = true;", "$('late')", /finds nothing/, /comes after this script/],
  'a clash with the browser': ['var name = 1;', 'name = 1', /window\.name/, /let/],
  'a name that belongs to the browser': ['let top = 1;', 'top = 1', /belongs to the browser/, /another name/],
  'import': ["import('x');", "import('x')", /import/, /one <script>/],
  'broken JavaScript': ['let x = ;', ';', /not valid JavaScript/, /syntax/],
  'a very large program': ['for (let i = 0; i < 4999; i++) for (let j = 0; j < 4999; j++) n += i;', '', /too large/, /smaller/],
};
for (const [name, [code, place, message, hint]] of Object.entries(AT_LOAD)) test(`error: ${name}`, () => fails(page(code), place, message, hint));

const IN_THE_HTML = {
  'module scripts': ['<p>\n<script type="module">1</script>', '<script', /Module/, /type="module"/],
  'external scripts': ['<p>\n  <script src="a.js"></script>', '<script', /External/, /Copy the code/],
  'javascript: links': ['<a\n href="javascript:go()">x</a>', 'href', /javascript:/, /<button/],
  'other events in attributes': ['<p>\n<input oninput="go()">', 'oninput', /`input`/, /change/],
  'onclick on a <div>': ['<div onclick="go()">x</div>', 'onclick', /<div>/, /<button>/],
  'a button that submits a form': ['<form>\n<button onclick="go()">x</button></form><script>function go() {}</script>', '<button', /submits/, /type="button"/],
  'a button that already opens a popover': ['<button popovertarget="x" onclick="go()">x</button>', '<button', /popovertarget/, /two buttons/],
  'errors inside an attribute': ['<p></p>\n<button title="a &gt; b" onclick="go(&quot;é&quot;, nope)">x</button><script>function go() {}</script>', 'nope', /`nope` is not declared/, /spelling/],
  'a function name the browser already uses': ['<button onclick="clear()">x</button><script>function clear() {}</script>', 'clear()', /browser's own `clear`/, /another name/],
  'broken JavaScript in an attribute': ['<button onclick="go(">x</button>', '">x', /not valid/, /syntax/],
  'the second script': ['<script>let a = 1;</script>\n<p>\n<script>\n\n  a = b;</script>', 'b;', /`b` is not declared/, /spelling/],
  'Windows line ends': ['<p>\r\n<script>\r\nlet a = 1;\r\n  a = b;</script>', 'b;', /`b` is not declared/, /spelling/],
};
for (const [name, [html, place, message, hint]] of Object.entries(IN_THE_HTML)) test(`error: ${name}`, () => fails(html, place, message, hint));

test('code that never runs is not judged', () => {
  interpret(parsePage(page(`function unused() { fetch('x'); }\n${click('if (false) alert(1); n++;')}`)));
});
