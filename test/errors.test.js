// Everything that is not supported must be an error that says what is wrong, where, and what to write instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';

const HEAD = `<!DOCTYPE html>
<body class="app">
<p id="out"></p><div id="box"><span>x</span></div><input id="text"><input type="checkbox" id="check">
<button id="a">a</button><button id="c">c</button><div id="outer"><button id="b"><b>inner</b></button></div><select id="many" multiple><option>1</option></select><button class="cell">1</button><button class="cell">2</button>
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
  'a new property': ['const o = { x: 1 }; if (n) o.y = 2;', 'o.y', /new property, `y`/, /\{ y: 0 \}/],
  'an object that changes its properties': ['o = { x: 1, z: 2 };', 'o = { x: 1, z', /from \{ x, y \} to \{ x, z \}/, /\.\.\.old/, 'let o = { x: 1, y: 2 };'],
  'an object that starts as null': ['o = { x: 1 };', 'o = {', /without an object/, /all its properties/, 'let o = null;'],
  'sharing one object': ['const x = { a: n }; o = x; other = x;', 'o = x', /sharing its object/, /\{ \.\.\.other \}/, 'let o = { a: 1 }, other = { a: 2 };'],
  'showing an object': ["$('out').textContent = o;", 'o;', /object cannot be shown/, /player\.name/, 'const o = { x: 1 };'],
  'a name that is not known': ["n = o['x' + n];", "'x' + n", /which names/, /written in the program/, 'const o = { x1: 1 };'],
  'something every object has': ['n = o.toString;', 'o.toString', /every object has by itself/, /another name/, 'const o = { x: 1 };'],
  'a getter': ['const o = { get x() { return 1; } };', 'get x', /`get`/, /ordinary function/],
  'deleting a property': ['delete o.x;', 'delete o.x', /delete/, /empty value/, 'const o = { x: 1 };'],
  'changing a frozen object': ['o.x = 2;', 'o.x', /frozen/, /Object\.freeze/, 'const o = Object.freeze({ x: 1 });'],
  'JSON': ['JSON.stringify(list);', 'JSON', /JSON/, /\.\.\.list/],
  'an array that grows': ['list.push(1);', 'list.push(1)', /length of an array/, /count in a variable/],
  'writing past the end': ['list[3] = 1;', 'list[3]', /length of an array/, /full-size/],
  'a new array of another length': ['list = [1, 2];', 'list = [1, 2]', /from 3 to 2 items/, /full-size/],
  'setting length': ['list.length = 0;', 'list.length', /length of an array/, /full-size/],
  'pop, shift and splice': ['list.pop();', 'list.pop', /`\.pop`/, /fixed-size array/],
  'sort without a function': ['list[0] = n; list.sort();', 'list.sort', /order of their text/, /a - b/],
  'sort with chance': ['list.sort(() => Math.random() - 0.5);', 'list.sort', /Math\.random/, /Shuffle with a loop/],
  'a sort function that never says equal': ['list.sort((a, b) => a < b ? -1 : 1);', 'list.sort', /0 for two equal items/, /a - b/],
  'remembering a filtered list': ['list = list.filter(x => x > n);', 'list = list.filter', /length changes/, /mark in each item/],
  'taking a filtered list apart': ['const [x] = list.filter(x => x > n);', 'list.filter', /cannot be taken apart/, /forEach/],
  'the third item of a filtered list': ['n = list.filter(x => x > n)[2];', 'list.filter', /an index other than 0/, /length, \[0\]/],
  'null in a calculation': ['let x = null; n = x + 1;', 'x + 1', /`x` can be null/, /check it with if/],
  'undefined in a calculation': ['let x; if (n > 1) x = 2; n = x * 2;', 'x * 2', /`x` can be undefined/, /check it with if/],
  'text in a calculation': ['n = s * 2;', 's * 2', /`s` can be "a", which is not a number/, /whole numbers/],
  'comparing text with a number using ==': ["if (n == '1') n = 2;", "n == '1'", /a number with text using ==/, /===/],
  'comparing text by order': ["if (s < 'b') n = 2;", "s < 'b'", /needs a number/, /./],
  'storing text built from a number': ["s = 'n is ' + n;", "s = 'n is '", /`s` would have to remember text/, /where you set textContent/],
  'comparing text built from a number': ["if ('n' + n === s) n = 1;", "'n' + n === s", /cannot be compared/, /numbers themselves/],
  'the length of changing text': ['n = String(n).length;', 'String(n).length', /length of text/, /number variable/],
  'text methods on changing text': ["$('out').textContent = ('n' + n).toUpperCase();", "('n' + n).toUpperCase", /`toUpperCase` on text/, /fixed strings/],
  'toFixed with a changing number of digits': ["$('out').textContent = (n / 3).toFixed(n);", '(n / 3).toFixed', /0 to 3 digits/, /toFixed\(2\)/],
  'toLocaleString': ["$('out').textContent = n.toLocaleString();", 'n.toLocaleString', /language of the browser/, /toFixed\(2\)/],
  'padStart to a changing length': ["$('out').textContent = String(n).padStart(n, '0');", 'String(n).padStart', /fixed length/, /padStart\(2, '0'\)/],
  'half an emoji': ["$('out').textContent = '🍕🍔'[0];", "'🍕🍔'[0]", /cuts emoji in half/, /\[\.\.\.text\]/],
  'a function made in a handler and kept': ['later = () => 1;', 'later = ', /cannot remember a function/, /at the top/, 'let later = null;'],
  // statements
  'a loop without a known end': ['while (n > 0) n--;', 'n > 0', /cannot tell when this loop ends/, /fixed number of times/],
  'a loop that never ends': ['for (;;) {}', 'for (;;)', /more than 5000 times/, /shorter/],
  'a case that changes something': ['switch (n) { case n++: }', 'n++', /`case` calls something/, /else if/],
  'try': ['try { n++; } catch {}', 'try', /try/, /Remove/],
  'throw': ['throw 1;', 'throw', /throw/, /return/],
  'for...in over elements': ['for (const k in document) {}', 'document', /works on one object/, /for \(const x of list\)/],
  'a label on a block': ['outer: { break outer; }', 'outer:', /only supported on loops/, /return/],
  'classes': ['class A {}', 'class A', /Classes/, /functions/],
  // functions
  'recursion': ['f(3);', 'f(x - 1)', /`f` calls itself/, /loop/, 'function f(x) { return x ? f(x - 1) : 0; }'],
  'async': ['const f = async () => 1;', 'async', /Async/, /setInterval/],
  'generators': ['function* g() {}', 'function* g', /Generators/, /ordinary function/],
  'arguments': ['(function () { n = arguments[0]; })(1);', 'arguments[0]', /arguments/, /parameters/],
  'this in an arrow function': ['this.textContent = 1;', 'this', /`this` is nothing/, /currentTarget/],
  'taking nothing apart': ['const { x } = first;', 'first', /can be null/, /check it with if/i, 'let first = null;'],
  // operators
  'bit operators': ['n = n | 0;', 'n | 0', /`\|`/, /Math\.trunc/],
  '**': ['n = n ** n;', 'n ** n', /Powers/, /x \* x/],
  'in on a list': ['if (1 in list) n = 1;', '1 in list', /`in`/, /includes/],
  'a regular expression': ['/a/.test(s);', '/a/', /Regular expressions/, /===/],
  'new Date': ['new Date();', 'Date', /`Date`/, /time/],
  'other Math functions': ['n = Math.sqrt(n);', 'Math.sqrt(n)', /Math\.sqrt/, /table of answers/],
  'other numbers of Math': ['n = Math.floor(Math.TAU * n);', 'Math.TAU', /Math\.TAU/, /./],
  'dividing by a fixed 0': ['n = Math.floor(n / 0);', 'n / 0', /always divides by 0/, /!== 0/],
  // names
  'an unknown name': ['foo(1);', 'foo', /`foo` is not declared/, /spelling/],
  'an unknown variable': ['m = 1;', 'm = 1', /`m` is not declared/, /let m/],
  'changing a const': ['K = 2;', 'K = 2', /`K` is a const/, /let/, 'const K = 1;'],
  'using a variable too early': ['n = x; let x = 1;', 'x; let', /before it has a value/, /higher up/],
  'an element by its id only': ['out.textContent = 1;', 'out.textContent', /`out` is not declared/, /getElementById\('out'\)/],
  'alert': ['alert(1);', 'alert', /alert/, /textContent/],
  'localStorage': ["localStorage.setItem('a', 1);", 'localStorage', /localStorage/, /between visits/],
  'setTimeout': ['setTimeout(() => {}, 9);', 'setTimeout', /setTimeout/, /stops itself/],
  'clearInterval of something else': ["clearInterval('x');", "clearInterval('x')", /needs a timer/, /id = setInterval/],
  'fetch': ["fetch('x');", 'fetch', /fetch/, /in the page/],
  // finding elements
  'an id that does not exist': ["$('nope').hidden = true;", "$('nope')", /finds nothing/, /id "nope"/],
  'a complicated selector': ["document.querySelector('p:hover');", 'document.querySelector', /selector "p:hover"/, /simple selectors/],
  'an element by an unknown name': ["$(n > 1 ? 'o' + n : 'b').hidden = true;", 'document.getElementById(id)', /cannot tell which element/, /array at the top/],
  'a list that changes, by index': ["$('out').classList.toggle('x'); document.querySelectorAll('.x')[1].hidden = true;", "document.querySelectorAll('.x')[1]", /changes while the page runs/, /forEach/],
  'a live list that changes': ["$('out').classList.toggle('x');", "document.getElementsByClassName('x')", /class `x` changes/, /never changes/, "const marked = document.getElementsByClassName('x');"],
  // the page
  'reading back a text with a number in it': ["if ($('out').textContent === 'a') n = 1; $('out').textContent = 'n is ' + n;", "$('out').textContent = 'n is", /reads the text of #out back/, /variable/],
  'reading the text of an element with elements inside': ["if ($('box').textContent === 'x') n = 1;", "$('box').textContent", /elements inside/, /variable/],
  'a click next to the buttons that does something': ['n = 1;', "$('outer').onclick", /next to its buttons/, /closest\('button'\)/, "$('outer').onclick = () => { n++; };"],
  'stopping a click that an outer element waits for': ['n = 1;', 'e.stopPropagation()', /around this button listens too/, /one listener/, "$('b').onclick = e => { e.stopPropagation(); }; $('outer').onclick = e => { if (e.target.closest('button')) n++; };"],
  'innerHTML': ["$('out').innerHTML = '<b>';", "$('out').innerHTML", /innerHTML/, /\.hidden/],
  'innerText with a line break': ["$('out').innerText = 'x\\ny';", "$('out').innerText", /line breaks/, /pre-line/],
  'reading className': ["if ($('out').className === 'x') n = 1;", "$('out').className", /className/, /classList\.contains/],
  'a className that can be anything': ["$('out').className = 'x' + n;", "$('out').className", /which classes/, /classList\.toggle/],
  'a style that can be anything': ["$('out').style.width = n + 'px';", "$('out').style.width", /which values/, /array of texts/],
  'a style without a unit': ["$('out').style.width = 10;", "$('out').style.width", /"10" is not a value/, /'10px'/],
  'an unknown style': ["$('out').style.clipPath = 'none';", "$('out').style.clipPath", /clipPath/, /classList\.toggle/],
  'two styles that say the same': ["$('out').style.background = 'red'; $('out').style.backgroundColor = 'blue';", "$('out').style.backgroundColor", /on the same element/, /classList\.toggle/],
  'a style of <body>': ["document.body.style.color = 'red';", 'document.body.style.color', /<body>/, /<div> around everything/],
  'attributes': ["$('out').setAttribute('x', 1);", "$('out').setAttribute", /setAttribute/, /\.hidden/],
  'new elements': ["document.createElement('p');", 'document.createElement', /while the page loads/, /at the start/],
  'removing elements': ["$('out').remove();", "$('out').remove", /added or removed/, /\.hidden/],
  'text of an element with elements inside': ["$('box').textContent = 'x';", "$('box').textContent", /has elements inside/, /<span>/],
  'typed text': ["n = Number($('text').value);", "$('text').value", /Typed text/, /<select>/],
  'setting a checkbox': ["$('check').checked = true;", "$('check').checked", /checked/, /buttons that set a variable/],
  'disabling something else than a button': ["$('check').disabled = true;", "$('check').disabled", /Only buttons/, /hide/],
  'hiding with text': ["$('out').hidden = 'no';", "$('out').hidden", /true or false/, /= true/],
  'a class on <body>': ["document.body.classList.toggle('dark');", 'document.body.classList', /<body>/, /<div> around everything/],
  'a class name that is not fixed': ["$('out').classList.add('x' + n);", "'x' + n", /cannot tell which class/, /toggle/],
  'two class names in one': ["$('out').classList.add('x y');", "$('out').classList", /not one class name/, /without spaces/],
  'the page title': ["document.title = 'x';", 'document.title', /document\.title/, /HTML/],
  'event.target with elements inside the button': ['n = 1;', 'e.target', /inside the button/, /currentTarget/, "$('b').onclick = e => { n = e.target.id === 'b' ? 1 : 0; };"],
  'click()': ["$('b').click();", "$('b').click", /click\(\)/, /directly/],
  'adding listeners later': ["$('b').onclick = () => {};", "$('b').onclick", /while the page loads/, /out of the handler/],
  'starting a timer twice': ['id = setInterval(() => { n++; }, 500);', 'setInterval', /running already/, /clearInterval\(id\)/, 'let id = null;'],
  'a timer whose number is forgotten': ['id = setInterval(() => { n++; }, 500); id = null;', 'setInterval', /running already/, /if \(id\) return/, 'let id = null;'],
  'a timer in two variables': ['clearInterval(id); id = setInterval(() => { n++; }, 500); other = id;', 'other = id', /copies the number of a timer/, /one variable/, 'let id = null, other = null;'],
  'a timer that changes a variable of the handler': ['let left = 3; clearInterval(id); id = setInterval(() => { left--; n = left; }, 500);', '3; clearInterval', /The timer .*`left`/, /top of the script/, 'let id = null;'],
  'three timers': ['if (n > 5) { n = 0; }', 'setInterval(() => { n += 3', /3 timers/, /count ticks/, 'setInterval(() => { n++; }, 300); setInterval(() => { n += 2; }, 400);\nsetInterval(() => { n += 3; }, 500);'],
  'lists that allow several choices': ["n = $('many').selectedIndex;", "$('many').selectedIndex", /several choices/, /checkboxes/],
  'sharing one array': ['const x = [4, 5, 6]; list = x; other = x;', 'list = x', /sharing its array/, /slice/, 'let other = [0, 0, 0];'],
};
for (const [name, [code, place, message, hint, before = '']] of Object.entries(IN_A_HANDLER)) {
  test(`error: ${name}`, () => fails(page(`${before}\n${click(code)}`), place, message, hint));
}

const AT_LOAD = {
  'a click on the whole page': ["document.body.onclick = () => { $('out').textContent = 'x'; };", "document.body.onclick", /next to its buttons|click on the <body>/, /button|inside/],
  'typing': ["$('text').addEventListener('input', () => {});", "$('text').addEventListener", /Changes of <input>/, /<select>/],
  'keyboard': ["document.addEventListener('keydown', () => {});", 'document.addEventListener', /keydown/, /buttons/],
  'a click on a checkbox': ["$('check').onclick = () => {};", "$('check').onclick", /checkboxes/, /'change'/],
  'change around a text field': ["$('box').parentElement.addEventListener('change', () => {});", '<input id="text">', /around this <input>/, /checkboxes/],
  'change on a text field': ["$('text').onchange = () => {};", "$('text').onchange", /<input>/, /checkboxes/],
  'calling instead of passing a function': ["$('a').onclick = show();\nfunction show() {}", "$('a').onclick", /needs a function/, /without \(\)/],
  'listener options': ["$('a').addEventListener('click', () => {}, { once: true });", '{ once', /`once`/, /used = true/],
  'capture': ["$('a').addEventListener('click', () => {}, true);", 'true', /listener option/, /Remove/],
  'removeEventListener': ["$('a').removeEventListener('click', $);", "$('a').removeEventListener", /removeEventListener/, /variable/],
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
  'other events in attributes': ['<p>\n<input oninput="go()">', 'oninput', /<input>/, /<select>/],
  'a reset button for a control the program listens to': ['<form>\n<input type="checkbox" id="k"><button type="reset">x</button></form><script>document.getElementById("k").onchange = () => {};</script>', '<button', /tells the program nothing/, /reloading/],
  'onclick on a picture': ['<img onclick="go()">', 'onclick', /<img>/, /<div>/],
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
