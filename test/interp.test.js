// Every supported feature, compared with really running the JavaScript.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePage } from '../src/frontend.js';
import { interpret } from '../src/interp.js';
import { compare, possibleEvents } from './helpers/sim.js';
import { randomNumbers } from './helpers/programs.js';

const page = script => `<!DOCTYPE html>
<body>
<p id="out">-</p><p id="two"></p><p id="three"></p>
<button id="a">a</button><button id="b" data-n="4" data-long-name="x">b</button>
<button class="cell"></button><button class="cell"></button><button class="cell"></button>
<input type="checkbox" id="check"><select id="menu"><option value="2">two</option><option selected>7</option></select>
<input type="radio" name="r" id="r1" value="one" checked><input type="radio" name="r" id="r2" value="two">
<script>
const $ = id => document.getElementById(id);
const show = x => { $('out').textContent = x; };
${script}
</script>
</body>`;

/** Clicks everything at random, 40 times. */
function same(html, more = [], options = {}) {
  const events = possibleEvents(parsePage(html)).concat(more), next = randomNumbers(5);
  const difference = compare(html, Array.from({ length: 40 }, () => events[Math.floor(next() * events.length)]), options);
  if (difference) { delete difference.model; assert.fail(JSON.stringify(difference)); }
  return interpret(parsePage(html));
}
const names = model => model.state.map(s => s.name);

const SAME = {
  // values
  'whole numbers': `let n = 7; $('a').onclick = () => { n = n * 3 % 50 - 11; show(n); };`,
  'negative numbers round and divide as in JavaScript': `let n = 3; $('a').onclick = () => { n = -n - 2; if (n < -40) n = 5; show(Math.floor(n / 2) + ' ' + Math.trunc(n / 2) + ' ' + Math.ceil(n / 4) + ' ' + Math.round(n / 2) + ' ' + n % 3); };`,
  'fractions in between': `let n = 1; $('a').onclick = () => { n++; const third = n / 3; if (third > 1.5 && third * 2 < 9.1) show('mid'); else show(Math.round(third * 10)); };`,
  'fixed fractions can be shown': `const TAX = 0.25; let on = false; $('a').onclick = () => { on = !on; show(on ? TAX : 1.5); };`,
  'text from a fixed set': `const NAMES = ['Ann', 'Bob', 'it\\'s "q" \\\\ </b> é✓🍕']; let i = 0, name = ''; $('a').onclick = () => { i = (i + 1) % 3; name = NAMES[i]; show(name); }; $('b').onclick = () => { show(name === 'Bob' ? 'yes' : name || 'none'); };`,
  'text put together from fixed texts can be stored and compared': `let who = 'X', status = ''; $('a').onclick = () => { who = who === 'X' ? 'O' : 'X'; status = who + ' to move'; show(status); }; $('b').onclick = () => { if (status === 'O to move') show('it is O'); };`,
  'null as "nothing yet"': `let first = null; $('a').onclick = () => { if (first === null) first = 3; else { show(first * 2); first = null; } }; $('b').onclick = () => { show(\`\${first}\`); if (first == null) show(first); };`,
  'undefined until the first event': `let last; $('a').onclick = () => { if (last === undefined) show('first'); else show(last + 1); last = 4; };`,
  'an element in a variable': `let chosen = null; document.querySelectorAll('.cell').forEach(c => { c.onclick = () => { if (chosen) chosen.classList.remove('on'); chosen = c; chosen.classList.add('on'); }; });`,
  'a number or a text in one variable': `let x = 1; $('a').onclick = () => { x = x === 1 ? 'one' : 1; show(x); };`,
  // truthiness and operators
  '&& and || give their operands': `let n = 0, s = ''; $('a').onclick = () => { n = (n + 1) % 3; show(n || 'zero'); }; $('b').onclick = () => { s = s ? '' : 'word'; show((n && s) || (s && 5) || 'none'); };`,
  '?? only skips null and undefined': `let n = null; $('a').onclick = () => { show(n ?? 'nothing'); n = n === null ? 0 : null; };`,
  'numbers and texts as conditions': `let n = 5; $('a').onclick = () => { n--; if (n < -2) n = 5; show(n ? 'yes' : 'no'); $('two').textContent = !n; $('three').textContent = !!''; };`,
  'side effects behind && and || and ?:': `let n = 0, calls = 0; const f = x => { calls++; return x; }; $('a').onclick = () => { n++; n % 2 && f(1); n % 3 || f(1); n % 5 ? f(1) : calls += 10; if (n > 9) { n = 0; calls = 0; } show(calls); };`,
  '=== never mixes types': `let n = 1; $('a').onclick = () => { n = 1 - n; show([n === '1', n === true, n === 1, '1' === '1', null === undefined, null == undefined].join()); };`,
  'true counts as 1 in calculations': `let on = false; $('a').onclick = () => { on = !on; show(on + on + 1); $('two').textContent = on * 5; };`,
  '+ joins from left to right': `let n = 0; $('a').onclick = () => { n = (n + 1) % 4; show(n + 1 + 'x' + n + 1); };`,
  'order of evaluation': `let n = 1; const list = [0, 0, 0]; $('a').onclick = () => { n = n + (n = 2) * n; if (n > 90) n = 1; let i = 0; list[i++] = i; list[i] = i++ + i; show(list.join() + n); };`,
  'x++ and ++x and x += ': `let n = 0, m = 0; $('a').onclick = () => { m = n++ + ++n; m -= 2; m *= 2; m %= 7; if (n > 20) n = 0; show(m); };`,
  'x += f() where f changes x': `let n = 1; const list = [1, 2]; const f = () => { n = (n + 3) % 20; list[0]++; return 2; }; $('a').onclick = () => { n += f(); n -= n = 2; list[0] += f() + list[0]; if (list[0] > 90) list[0] = 0; show(n + ':' + list[0]); };`,
  '||= and &&= and ??=': `let a = 0, b = 5, c = null; $('a').onclick = () => { a ||= 3; b &&= b - 1; c ??= 7; show(a + b + c); }; $('b').onclick = () => { a = 0; c = null; };`,
  // statements
  'early return, nested': `let n = 0; function kind(x) { if (x < 3) return 'low'; if (x < 6) { if (x === 4) return 'four'; x += 10; } else return 'high'; return 'mid' + (x > 14 ? '!' : ''); } $('a').onclick = () => { n = (n + 1) % 9; show(kind(n)); };`,
  'break and continue under unknown conditions': `let n = 0; $('a').onclick = () => { n = (n + 1) % 7; let sum = 0; for (let i = 0; i < 6; i++) { if (i === n) continue; if (i + n > 7) break; sum += i; } show(sum); };`,
  'break leaves only the inner loop': `let n = 0; $('a').onclick = () => { n = (n + 1) % 5; let k = 0; for (let i = 0; i < 3; i++) { for (let j = 0; j < 4; j++) { if (j === n) break; k++; } k += 10; } show(k); };`,
  'return from inside loops': `const list = [4, 8, 2]; let want = 8; function find(x) { for (let i = 0; i < 3; i++) for (const y of [0, 1]) if (list[i] + y === x) return i * 10 + y; return -1; } $('a').onclick = () => { want = (want + 1) % 10; show(find(want)); };`,
  'while, do-while and loops with an unknown end': `let n = 3; $('a').onclick = () => { let i = 0; while (i < 5 && i !== n) i++; let j = 0; do { j += 2; } while (j < 5); n = (n + 2) % 7; show(i * 100 + j); };`,
  'var is one variable for the whole function': `$('a').onclick = () => { x = 2; if (x) { var x = x + 1; } for (var i = 0; i < 3; i++) {} show(x * 10 + i); }; var g = 1; $('b').onclick = () => { g++; show(g); };`,
  'shadowing': `let x = 1; $('a').onclick = () => { x++; { let x = 50; x++; show(x); } $('two').textContent = x; const f = x => x + 1; $('three').textContent = f(9); if (x > 20) x = 0; };`,
  'destructuring and swapping': `let list = [1, 2, 3]; const LINES = [[0, 1], [1, 2]]; $('a').onclick = () => { [list[0], list[2]] = [list[2], list[0]]; let [p, q = 5, ...rest] = list; [p, q] = [q, p]; for (const [i, j] of LINES) p += list[i] * list[j]; show([p, q, rest.length].join()); };`,
  // functions
  'closures keep their own variables': `function counter() { let n = 0; return () => ++n; } const c1 = counter(), c2 = counter(); $('a').onclick = () => show(c1()); $('b').onclick = () => { c2(); $('two').textContent = c2(); };`,
  'functions as values, default and rest parameters': `const apply = (f, x = 3) => f(x); const total = (...all) => all.reduce((s, x) => s + x, 0); let n = 0; $('a').onclick = () => { n++; show(apply(x => x * n) + total(n, 2, ...[3, 4])); if (n > 9) n = 0; };`,
  'functions used before they are written': `$('a').onclick = go; let n = 0; function go() { n++; later(); } function later() { show(n); }`,
  // arrays
  'reading and writing by an unknown index': `const list = [5, 6, 7]; let i = 0; $('a').onclick = () => { i = (i + 1) % 3; list[i] += i; if (list[i] > 40) list[i] = 0; show(list[i] + ':' + list.join('-')); };`,
  'reading outside an array is undefined': `const g = [0, 1, 0]; let i = -2; $('a').onclick = () => { i++; if (i > 5) i = -3; show([g[i] === 0, g[i] === 1, g[i] === undefined, g[i] ? 'on' : 'off', !g[i]].join()); $('two').textContent = g[i]; $('three').textContent = 'v' + g[i]; };`,
  'a new array changed in a later branch': `let list = [1, 2, 3], n = 0; $('a').onclick = () => { n = (n + 1) % 5; if (n > 1) list = [n, n, n]; if (n > 2) { if (n === 3) return; list.fill(7); } show(list.join()); };`,
  'looping over one of two arrays, again and again': `let list = [1, 2, 3], n = 0; $('a').onclick = () => { n = (n + 1) % 5; for (let k = 0; k < 12; k++) if (n > k % 4) list = list.map(x => (x + k) % 7); let sum = 0; for (const x of list) sum += x; show(sum); };`,
  'a text variable with two values': `let s = ''; $('a').onclick = () => { s = s === '' ? 'only' : ''; show(s + '!'); $('two').textContent = s; };`,
  'two-dimensional arrays': `const grid = [[1, 2], [3, 4]]; let r = 0; $('a').onclick = () => { r = 1 - r; grid[r][1 - r] += r + 1; if (grid[r][1 - r] > 50) grid[r] = [0, 0]; show(grid[0].join() + '|' + grid[1].join()); };`,
  'a new array in the old variable': `let list = [1, 2, 3]; $('a').onclick = () => { list = list.map(x => x * 2 % 11); show(list.join()); }; $('b').onclick = () => { if (list[0] > 4) list = [7, 7, 7]; list[1] = 0; show(list[0]); };`,
  'array methods': `let list = [3, 9, 4]; $('a').onclick = () => { list[1] = (list[1] + 5) % 12; show([list.includes(4), list.indexOf(4), list.some(x => x > 8), list.every(x => x < 12), list.findIndex(x => x > 3), list.find(x => x > 3), list.reduce((a, b) => a + b), list.slice(1).length, list.concat([1], 2).join('')].join(' ')); };`,
  'some and find stop at the first hit': `let list = [3, 9, 4], calls = 0; $('a').onclick = () => { list[0] = (list[0] + 4) % 11; calls = 0; list.some(x => { calls++; return x > 5; }); list.find(x => { calls += 10; return x === 9; }); show(calls); };`,
  'arrays made at load': `const a = [], b = Array(3).fill(0), c = Array.from({ length: 3 }, (_, i) => i * i), d = [...'xyz'], e = 'p,q'.split(','); for (let i = 0; i < 3; i++) { a.push(i); a[a.length] = 9; } $('a').onclick = () => { b[1]++; if (b[1] > 5) b.fill(1); show([...a, ...b, ...c, ...d, ...e].join()); };`,
  'the same array under two names': `const a = [1, 2], b = a; $('a').onclick = () => { b[0]++; if (a[0] > 5) a[0] = 0; show(a[0]); };`,
  'an array argument is not copied': `const list = [0, 0]; const bump = (xs, i) => { xs[i]++; if (xs[i] > 5) xs[i] = 0; }; $('a').onclick = () => { bump(list, 1); show(list.join()); };`,
  'a grid copied row by row': `let grid = [[1, 2], [3, 4]]; $('a').onclick = () => { const next = grid.map(row => row.slice()); next[0][1] = grid[1][0]; next[1][0] = grid[0][1] + 1; if (next[1][0] > 60) next[1][0] = 0; grid = next; show(grid.map(r => r.join()).join('|')); };`,
  'an array changed while looping over it': `let list = [1, 2, 3]; $('a').onclick = () => { let k = 0; list.forEach((x, i) => { list[2] = (list[2] + x) % 50; k += x; }); for (const x of list) { list = list.map(y => (y + 1) % 40); k += x; } show(k + ':' + list.join()); };`,
  'indexes with side effects': `const list = [1, 2, 3]; let i = 0; $('a').onclick = () => { list[i++ % 3]++; list[i % 3] = i = (i + 1) % 6; list[i % 3] += (i = 2); for (let j = 0; j < 3; j++) if (list[j] > 60) list[j] = 0; show(list.join() + i); };`,
  'values of two kinds from && and ||': `let n = 0, x = 0; $('a').onclick = () => { n = (n + 1) % 4; x = n > 1 && n; show(x); $('two').textContent = x === false; $('three').textContent = x + 1; };`,
  'an array in an array by an unknown index': `const LINES = [[0, 1, 2], [2, 1, 0]], cells = [5, 6, 7]; let k = 0; $('a').onclick = () => { k = 1 - k; const [p, , q] = LINES[k]; cells[p] = (cells[p] + 1) % 10; show(LINES[k].map(i => cells[i]).join() + q + LINES[k][k + 1]); };`,
  // page
  'handlers in a loop': `const cells = document.querySelectorAll('.cell'); const on = [false, false, false]; cells.forEach((c, i) => c.addEventListener('click', () => { on[i] = !on[i]; c.textContent = on[i] ? i : ''; c.classList.toggle('x', on[i]); }));`,
  'loops over elements with for and for-of': `const cells = document.querySelectorAll('.cell'); let n = 0; for (let i = 0; i < cells.length; i++) cells[i].onclick = () => { n = i; render(); }; function render() { let k = 0; for (const c of cells) c.textContent = k++ === n ? '*' : k; } render();`,
  'separate counters per button': `document.querySelectorAll('.cell').forEach(c => { let n = 0; c.addEventListener('click', () => { n++; c.textContent = n; }); });`,
  'a variable per button that something else changes': `const all = []; document.querySelectorAll('.cell').forEach(c => { let n = 0; c.onclick = () => { c.textContent = n; }; all.push(() => { n++; }); }); $('a').onclick = () => all[1](); $('b').onclick = () => all.forEach(f => f());`,
  'this, event.currentTarget and dataset': `$('b').addEventListener('click', function (e) { show(this.dataset.n + e.currentTarget.dataset.longName + e.target.id + e.type); }); $('a').onclick = e => show(Number(e.currentTarget.dataset.n ?? 9) + 1);`,
  'two listeners run in order': `let n = 1; const twice = () => { n *= 2; }; $('a').addEventListener('click', twice); $('a').addEventListener('click', twice); $('a').addEventListener('click', () => { n = n % 13 + 1; show(n); });`,
  'hidden and disabled': `let n = 0; $('a').onclick = () => { n = (n + 1) % 4; $('out').hidden = n > 2; $('b').disabled = n % 2; $('two').hidden = !$('two').hidden; if ($('b').disabled) $('three').textContent = n; }; $('b').onclick = () => { n = 0; };`,
  'a disabled button does nothing': `let n = 0; $('a').onclick = () => { n++; $('a').disabled = n > 2; show(n); }; $('b').onclick = () => { $('a').disabled = false; n = 0; };`,
  'classes': `$('a').onclick = () => { const on = $('out').classList.toggle('x'); $('out').classList.add('y', 'z'); if (!on) $('out').classList.remove('y'); show($('out').classList.contains('y')); };`,
  'checkbox, select and radio': `$('check').onchange = e => show(e.target.checked ? 'on' : 'off'); $('menu').addEventListener('change', function () { $('two').textContent = Number(this.value) * 2 + ' ' + $('menu').value + $('menu').selectedIndex; }); $('a').onclick = () => { $('three').textContent = ($('r1').checked ? $('r1').value : 'other') + $('check').checked; };`,
  'a view that reads controls directly': `function render() { show(($('check').checked ? 10 : 0) + parseInt($('menu').value)); } $('check').onchange = render; $('menu').onchange = render; render();`,
  'a view that misses one of the controls': `function render() { show(($('check').checked ? 10 : 0) + parseInt($('menu').value)); } $('check').onchange = render; render(); $('a').onclick = () => render();`,
  'an element chosen by a condition or an index': `let i = 0; const parts = [$('out'), $('two'), $('three')]; $('a').onclick = () => { parts[i].textContent = 'was'; i = (i + 1) % 3; parts[i].textContent = 'now'; (i ? $('b') : $('a')).classList.toggle('x'); };`,
  'waiting for DOMContentLoaded': `let n = 5; document.addEventListener('DOMContentLoaded', () => { n = 6; $('a').onclick = () => { n++; show(n); }; });`,
  'a loop variable that each button changes for itself': `const cells = document.querySelectorAll('.cell'); for (let i = 0; i < 3; i++) cells[i].onclick = () => { i += 2; if (i > 9) i = 0; cells[i % 3].textContent = i; };`,
  'an array of its own for each button': `document.querySelectorAll('.cell').forEach((c, i) => { const mine = [i, 0]; c.onclick = () => { mine[1]++; mine[0] = (mine[0] + mine[1]) % 9; c.textContent = mine.join('/'); }; });`,
  'onclick set twice, and in the HTML': `let n = 0; $('a').onclick = () => { n += 100; }; $('a').onclick = () => { n++; show(n); }; $('b').onclick = () => show('never'); $('b').onclick = null;`,
  'a helper that gets the element or the index': `const paint = (el, i) => { el.textContent = i * 2; el.hidden = i === 1; }; let k = 0; const cells = [...document.querySelectorAll('.cell')]; $('a').onclick = () => { k = (k + 1) % 3; paint(cells[k], k); }; cells.forEach((c, i) => c.addEventListener('click', () => paint(c, i)));`,
  'elements found inside handlers by a fixed set of names': `let k = 1; $('a').onclick = () => { k = k === 1 ? 2 : 1; const name = k === 1 ? 'out' : 'two'; document.getElementById(name).textContent = k; document.querySelector('#three').textContent = document.querySelectorAll('.cell').length; };`,
  'one option in the class and data of an element': `const buttons = document.querySelectorAll('.cell'); let k = 0; for (const b of buttons) b.addEventListener('click', e => { k = [...buttons].indexOf(b); show(k); });`,
  // stale pages
  'a handler that forgets render()': `let n = 0; function render() { show(n); } $('a').onclick = () => { n++; render(); }; $('b').onclick = () => { n += 10; }; render();`,
  'a view that is only sometimes called': `let n = 0; function render() { show('n' + n); } $('a').onclick = () => { n++; if (n % 3) render(); }; render();`,
  'a view that returns early': `let n = 0, over = false; function render() { if (over) { show('over'); return; } show(n); $('two').textContent = n * 2; } $('a').onclick = () => { n++; over = n % 4 === 0; render(); }; render();`,
  'a view that changes what it shows, but only halfway through an event': `let n = 0, dirty = null; function render() { show(n); if (dirty === null) return; dirty = null; n = 2; } $('a').onclick = () => { n = (n + 5) % 9; dirty = 1; render(); }; $('b').onclick = () => { n++; render(); }; render();`,
  'no render at load': `let n = 0; function render() { show(n); } $('a').onclick = () => { n++; render(); };`,
  'state changed after render': `let n = 0; function render() { show(n); n++; } $('a').onclick = render; let word = 'a'; $('b').onclick = () => { $('two').textContent = word; word = 'b'; };`,
  'a new array changed after render': `let list = [1, 2]; function render() { show(list.join()); } $('a').onclick = () => { const fresh = [3, 4]; list = fresh; render(); fresh[0] = 9; }; $('b').onclick = render; render();`,
  'text from a constant changed during load': `let label = 'a'; function render() { show(label + n); } let n = 0; render(); label = 'b'; $('a').onclick = () => { n++; }; $('b').onclick = render;`,
  // random
  'Math.random() in a handler': `let n = 0; $('a').onclick = () => { n = Math.floor(Math.random() * 6) + 1; show(n); if (Math.random() < 0.5) $('two').textContent = n; };`,
  'a shuffle at load': `const deck = [1, 2, 3, 4, 5, 6]; for (let i = 5; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; } let i = 0; $('a').onclick = () => { i = (i + 1) % 6; show(deck[i]); }; show(deck.join());`,
  'sort, reverse and friends': `let list = [5, 1, 4, 1]; let k = 0; $('a').onclick = () => { k = (k + 3) % 7; list[k % 4] = k; list.sort((a, b) => b - a); show(list.join() + list.at(-1) + list.at(k % 4) + list.lastIndexOf(1) + ['b', 'a', 'B'].sort().join('') + [10, 9].sort().join()); }; $('b').onclick = () => { list.reverse(); show(list.toReversed().toString() + [[1], [k]].flat().join() + list.flatMap(x => [x, k]).length); for (const [i, x] of list.entries()) if (x > 3) list[i] = i; };`,
  'powers, signs and kinds': `let n = -5, x = null; $('a').onclick = () => { n += 3; if (n > 30) n = -20; x = x === null ? n : null; show(n ** 2 + Math.pow(n, 3) + ' ' + Math.sign(n) + typeof x + typeof 'a' + typeof n + typeof show + Number.isInteger(n / 2) + isNaN(n) + (Math.PI * n).toFixed(2)); };`,
  'in, and a deep copy': `const o = { a: 1, in: { b: [1, 2] } }; let k = 'a'; $('a').onclick = () => { const c = structuredClone(o); c.in.b[0]++; o.a = (o.a + c.in.b[0]) % 7; k = k === 'a' ? 'q' : 'a'; show(o.a + ' ' + o.in.b[0] + (k in o)); };`,
  // objects
  'an object as the state of the app': `const state = { score: 0, name: 'Ann', over: false, best: null }; function render() { show(\`\${state.name}: \${state['score']} \${state.best ?? '-'}\${state.over ? '!' : ''}\`); } $('a').onclick = () => { state.score += 2; state.over = state.score > 7; if (state.over) { state.best = Math.max(state.best || 0, state.score); state.score = 0; } render(); }; $('b').onclick = () => { state.name = state.name === 'Ann' ? 'Bob' : 'Ann'; render(); }; render();`,
  'objects in objects and arrays': `const game = { size: { w: 2, h: 3 }, players: [{ name: 'x', wins: 0 }, { name: 'y', wins: 5 }] }; let turn = 0; $('a').onclick = () => { const p = game.players[turn]; p.wins++; game.size.w = (game.size.w + p.wins) % 7; turn = 1 - turn; show(p.name + p.wins + game.size.w); }; $('b').onclick = () => { game.players[1 - turn].wins = 0; show(game.players.map(p => p.name + p.wins).join()); };`,
  'replacing the state object': `let state = { n: 0, list: [1, 2], word: 'a' }; function set(change) { state = { ...state, ...change }; show(state.n + state.word + state.list.join()); } $('a').onclick = () => set({ n: state.n + 1 }); $('b').onclick = () => set({ word: state.word === 'a' ? 'b' : 'a', list: state.list.map(x => (x + state.n) % 9) });`,
  'two names for one object': `const a = { x: 1 }, b = a, list = [a, { x: 5 }]; let pick = list[1]; $('a').onclick = () => { b.x++; pick.x += 2; show(a.x + ' ' + list[0].x + ' ' + pick.x + ' ' + (pick === a)); }; $('b').onclick = () => { pick = pick === a ? list[1] : a; };`,
  'a copy is not the original': `const a = { x: 1, in: { y: 1 } }; $('a').onclick = () => { const c = { ...a }; c.x = 9; c.in.y++; show(a.x + ' ' + a.in.y + ' ' + c.x); a.x = (a.x + c.in.y) % 8; };`,
  'taking objects apart': `const box = { w: 2, h: 3, at: [7, 8] }; const area = ({ w, h = 9, deep = 1 }) => w * h * deep; $('a').onclick = () => { const { w, at: [, y], none = 'no', ...rest } = box; box.w = (w + y) % 11; for (const { a, b } of [{ a: 1, b: w }, { a: 2, b: y }]) box.h = (box.h + a * b) % 13; show(area(box) + none + Object.keys(rest).join() + rest.h); let h; ({ h } = box); $('two').textContent = h; };`,
  'keys, values and entries': `const cart = { tea: 0, cake: 2, 10: 1, 2: 4 }; $('a').onclick = () => { cart.tea++; for (const key in cart) if (key !== 'tea' && cart[key] > 0) cart[key]--; let sum = 0; for (const [name, n] of Object.entries(cart)) if (n > 1) sum += n * name.length; show(Object.keys(cart).join() + Object.values(cart).join() + sum); };`,
  'a table looked up by a changing name': `const PRICE = { s: 1, m: 2, l: 4 }, count = { s: 0, m: 0, l: 0 }; let size = 's'; $('a').onclick = () => { size = size === 's' ? 'm' : size === 'm' ? 'l' : 's'; count[size]++; show(PRICE[size] * 3 + size + count[size] + (PRICE['x' + size] ?? 'none')); }; $('b').onclick = () => { show(count[$('menu').value] === undefined); };`,
  'a table with numbers as names': `const NAMES = { 0: 'none', 1: 'one', 3: 'three' }; let n = 0; $('a').onclick = () => { n = (n + 1) % 5; show(NAMES[n] || 'other'); NAMES[3] = NAMES[3] === 'three' ? 'tree' : 'three'; };`,
  'functions in a table': `const ops = { '+': (a, b) => a + b, '-': (a, b) => a - b, 'x'(a, b) { return a * b; } }; const fs = [x => x + 1, x => x * 2]; let op = '+', i = 0; $('a').onclick = () => { op = op === '+' ? '-' : op === '-' ? 'x' : '+'; i = 1 - i; show(ops[op](7, 3) + ' ' + fs[i](5)); };`,
  'methods that use this': `const counter = { n: 0, step: 2, add() { this.n += this.step; if (this.n > 20) this.reset(); return this; }, reset() { this.n = 0; } }; $('a').onclick = () => { counter.add().add(); show(counter.n); }; $('b').onclick = () => { counter.step = 5 - counter.step; counter.reset(); };`,
  'Object.assign, hasOwnProperty and freeze': `const SIZE = Object.freeze({ w: 4 }), o = { a: 1, b: 2 }; let k = 'a'; $('a').onclick = () => { Object.assign(o, { b: o.a + SIZE.w }, { a: o.b % 9 }); k = k === 'a' ? 'z' : 'a'; show(o.a + ' ' + o.b + o.hasOwnProperty(k)); };`,
  'finding an object in a list': `const items = [{ id: 'x', n: 1 }, { id: 'y', n: 2 }, { id: 'z', n: 3 }]; let at = 0; $('a').onclick = () => { at = (at + 1) % 3; const item = items.find(i => i.id === 'xyz'[0] || i.n === at + 1); item.n = (item.n + 1) % 5; show(items.map(i => i.n).join('') + items.reduce((s, i) => s + i.n, 0) + items.findIndex(i => i.n === at)); };`,
  'a new list of objects': `let todos = [{ t: 'a', done: false }, { t: 'b', done: true }]; const all = () => show(todos.map(t => t.t + (t.done ? '+' : '-')).join(' ')); document.querySelectorAll('.cell').forEach((c, i) => { c.onclick = () => { todos = todos.map((t, j) => (i === j ? { ...t, done: !t.done } : t)); all(); }; }); all();`,
  'filter with any length': `let list = [3, 8, 1, 6], k = 0; $('a').onclick = () => { k = (k + 3) % 10; const big = list.filter(x => x > k); show(big.length + ':' + big.map(x => x * 2).join('+') + big.some(x => x === 6) + big.every(x => x > 5) + big.reduce((s, x, i) => s + x * i, 0) + (big[0] ?? 'none') + big.includes(8) + (big.find(x => x % 2 === 0) ?? '-') + big.filter(x => x < 8).length); big.forEach((x, i) => { list[i] = (list[i] + i) % 9; }); };`,
  'indexes that are texts': `const names = ['x', 'y', 'z'], n = [0, 0, 0]; const cells = document.querySelectorAll('.cell'); $('b').onclick = e => { n[e.target.dataset.n % 3]++; show(n.join()); }; for (const i in names) cells[i].onclick = () => { n[i]++; show(names[i] + n[i]); };`,
  'one listener for all controls': `document.body.addEventListener('change', e => { show(e.target.id + e.type + $('menu').value); }); document.body.oninput = e => { $('two').textContent = e.target.checked === true ? 'on' : 'off'; };`,
  // reading the page, and clicks that travel
  'a counter that lives in the page': `$('out').textContent = '0'; $('a').onclick = () => { $('out').textContent = parseInt($('out').textContent) + 1; if ($('out').textContent === '12') $('out').textContent = 0; }; $('b').onclick = () => { $('two').textContent = Number($('out').textContent) > 5 ? 'many' : $('out').textContent; };`,
  'a button that reads its own text': `$('a').onclick = () => { $('a').textContent = $('a').textContent === 'a' ? 'b' : 'a'; if ($('a').innerHTML === 'a') show('back'); }; $('b').onclick = e => { e.target.innerText = e.target.innerText === 'Show' ? 'Hide' : 'Show'; };`,
  'tic-tac-toe without an array': `let turn = 'X'; const cells = document.querySelectorAll('.cell'); cells.forEach(c => c.addEventListener('click', () => { if (c.textContent !== '') return; c.textContent = turn; turn = turn === 'X' ? 'O' : 'X'; const all = [...cells].map(x => x.textContent); show(all.every(x => x) ? 'full ' + (all[0] === all[1]) : turn); })); $('a').onclick = () => cells.forEach(c => { c.textContent = ''; });`,
  'text that is a word or a number': `let n = 0; $('a').onclick = () => { n++; $('out').textContent = n % 3 ? n : 'none'; if (n > 20) n = 0; }; $('b').onclick = () => { $('two').textContent = $('out').textContent + ($('out').textContent === 'none') + ($('out').textContent === '4') + ($('out').textContent ? 1 : 2); };`,
  'a variable that only an outer listener can reach': `{ let k = 0; document.body.addEventListener('click', e => { if (!e.target.closest('button')) return; k++; show(k); }); }`,
  'one listener for all buttons': `let n = 0; document.body.addEventListener('click', e => { if (!e.target.matches('.cell')) return; n++; e.target.classList.toggle('on'); show(n + e.currentTarget.tagName); }); $('a').onclick = () => { n = 10; };`,
  'listeners from the inside out': `let s = ''; document.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; show(s + b.id); s = ''; }); document.body.onclick = e => { if (e.target.tagName === 'BUTTON') s = s + '!'; }; $('a').onclick = () => { s = s === '' ? 'a' : ''; }; $('b').onclick = () => { s = 'b'; };`,
  // numbers as text
  'toFixed': `let n = -7; $('a').onclick = () => { n += 3; if (n > 60) n = -61; show([(n / 100).toFixed(2), (n / 3).toFixed(1), (n * 1.15).toFixed(2), (n / 8).toFixed(2), (n * 0.35).toFixed(1), n.toFixed(1), (n / 7).toFixed(3), (n / 4).toFixed(), (n * 0.005).toFixed(2)].join(' ')); };`,
  'fractions with a known end': `let n = -9; $('a').onclick = () => { n += 2; if (n > 40) n = -41; show(n / 2 + ' ' + n / 4 + ' ' + n / 10 + ' ' + n * 0.125 + ' ' + Math.round(n / 7 * 100) / 100); };`,
  'padStart and padEnd': `let n = -13; $('a').onclick = () => { n += 9; if (n > 1200) n = -13; else if (n > 30) n *= 3; show(String(n).padStart(3, '0') + n.toString().padStart(5, 'ab') + \`\${n}\`.padEnd(4, '.') + ('n' + n).padStart(6) + 'x'.padStart(2, '-') + n.toFixed(1).padStart(6, '*')); };`,
  'methods of texts': `let word = 'apple'; $('a').onclick = () => { word = word === 'apple' ? ' Kiwi' : 'apple'; show(word.charAt(1).toUpperCase() + word.slice(1) + word.trim().length + word.includes('pp') + word.indexOf('i') + word.replace('p', 'b') + word.startsWith(' ')); };`,
  // statements
  'switch': `let n = 0; const word = x => { switch (x) { case 1: return 'one'; case 2: case 3: return 'some'; default: return 'many'; } }; $('a').onclick = () => { n = (n + 1) % 6; let out = ''; switch (n) { case 0: out += 'zero'; break; case 1: out += 'a'; case 2: { out += 'b'; if (n === 1) break; } default: out += 'd'; case 4: out += 'e'; } show(out + word(n)); };`,
  'switch in a loop': `let n = 0; $('a').onclick = () => { n = (n + 1) % 5; let sum = 0; for (let i = 0; i < 5; i++) { switch (i === n ? 'same' : i % 2) { case 'same': continue; case 1: sum += 10; break; case 0: if (i > n) break; sum += i; } sum++; } show(sum); };`,
  'switch (true)': `let n = 0; $('a').onclick = () => { n = (n + 7) % 30; switch (true) { case n < 10: show('low'); break; case n < 20: show('mid'); break; default: show('high'); } };`,
  'labels': `let n = 0; $('a').onclick = () => { n = (n + 1) % 7; let sum = 0; outer: for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) { if (i * j === n) break outer; if (j > n) continue outer; sum += i + j; } sum += 100; } show(sum); };`,
  '?.': `let who = null; const people = [{ name: 'Ann', pet: null }, { name: 'Bob', pet: { name: 'Rex', call: s => s + '!' } }]; let i = 0; $('a').onclick = () => { i = (i + 1) % 3; who = people[i - 1] ?? null; show('' + who?.name + who?.pet?.name + (who?.pet?.call('x').length ?? 'no') + who?.none?.()); };`,
  'a side effect behind ?.': `let f = null, n = 0; const double = { go: x => x * 2 }; $('a').onclick = () => { f = f ? null : double; const r = f?.go(++n); show(n + ' ' + r); };`,
  // the page
  'moving from element to element': `$('a').onclick = e => { const el = e.target; el.nextElementSibling.classList.toggle('x'); el.parentElement.children[0].textContent = el.parentElement.firstElementChild.id; el.previousElementSibling.hidden = !el.previousElementSibling.hidden; show(el.closest('body').tagName + el.matches('button') + (el.closest('.no') === null)); }; const cells = document.getElementsByClassName('cell'); for (let i = 0; i < cells.length; i++) cells[i].addEventListener('click', function () { this.textContent = i; }, false);`,
  'className': `let i = 0; $('a').onclick = () => { i = (i + 1) % 4; $('out').className = 'box' + (i > 1 ? ' on' : ''); $('two').className = ['red', 'green big', ''][i % 3]; }; $('b').onclick = () => { $('out').classList.toggle('extra'); $('out').classList.toggle('on'); };`,
  'classList with a changing name': `const NAMES = ['red', 'green']; let i = 0; $('a').onclick = () => { $('out').classList.remove(...NAMES); $('out').classList.add(NAMES[i]); i = 1 - i; show($('out').classList.contains(NAMES[i])); }; $('b').onclick = () => { show($('out').classList.replace('red', 'blue')); $('two').classList.toggle(NAMES[i], i === 1); };`,
  'style': `let i = 0; $('a').onclick = () => { i = (i + 1) % 3; $('out').style.display = i ? '' : 'none'; $('two').style.color = ['red', '#00f', ''][i]; $('two').style.fontSize = (i === 1 ? 15 : 10) + 'px'; if ($('out').style.display === 'none') show('hidden'); $('three').style.setProperty('background-color', i ? 'gold' : 'white'); };`,
  'innerText and innerHTML of plain text': `let n = 0; $('a').onclick = () => { n++; $('out').innerHTML = 'n = ' + n; $('two').innerText = n % 2 ? 'odd' : 'even'; if (n % 5 === 0) $('out').innerHTML = ''; };`,
  'asking for elements by a class that changes': `document.querySelectorAll('.cell').forEach(c => { c.onclick = () => { c.classList.toggle('on'); show(document.querySelectorAll('.cell.on').length + ' ' + document.querySelectorAll('button:not(.on)').length); const first = document.querySelector('.on'); if (first) first.textContent = 'first'; }; }); $('a').onclick = () => { document.querySelectorAll('.on').forEach((c, i) => { c.textContent = i; c.classList.remove('on'); }); };`,
  'the chosen radio button': `const update = () => show(document.querySelector('input[name="r"]:checked').value + document.querySelectorAll('input:checked').length); $('r1').onchange = update; $('r2').onchange = update; $('check').addEventListener('input', update); update();`,
  'input comes before change': `let s = ''; $('check').addEventListener('change', e => { show(s + e.type); s = ''; }); $('check').addEventListener('input', e => { s = e.type + ' '; });`,
  'random at load, never used again': `if (Math.random() < 0.5) show('heads'); else show('tails'); let n = 0; $('a').onclick = () => { n++; $('two').textContent = n; };`,
};
for (const [name, script] of Object.entries(SAME)) test(name, () => { same(page(script)); });

test('rows moved around in a grid', () => {
  // The state belongs to the rows, not to their place in the grid, so names such as grid[0][1] do not match here.
  same(page(`let grid = [[1, 1], [2, 2], [3, 3]]; const all = () => show(grid.map(r => r.join('')).join('|')); $('a').onclick = () => { [grid[0], grid[2]] = [grid[2], grid[0]]; grid[0][1] = (grid[0][1] + 1) % 10; all(); }; $('b').onclick = () => { grid[1][0] = (grid[1][0] + 4) % 9; all(); };`), [], { names: () => false });
});

test('sorting a list of objects', () => {
  same(page(`const people = [{ n: 'b', p: 2 }, { n: 'a', p: 2 }, { n: 'c', p: 1 }]; let k = 0; $('a').onclick = () => { k = (k + 3) % 7; people[k % 3].p = k % 4; people.sort((a, b) => a.p - b.p); show(people.map(x => x.n + x.p).join('')); }; $('b').onclick = () => { const top = [...people].sort((a, b) => b.p - a.p)[0]; top.p = (top.p + 1) % 5; show(top.n); };`), [], { names: () => false });
});

test('onclick in the HTML', () => {
  same(`<button onclick="n++; show(this.dataset.x); return false; n = 0" data-x="q">1</button><button onclick="if (n > 2) return; n += 2; show(event.currentTarget.value)" value="w">2</button>
<button onclick="pick('one', true)">3</button><button onclick="pick('two', false)">4</button><fieldset disabled><button onclick="n = 50">5</button></fieldset><button disabled onclick="n = 60">6</button>
<p id="one"></p><p id="two"></p><script>let n = 0; const show = x => { document.getElementById('one').textContent = x + n; }; function pick(id, on) { document.getElementById(id).textContent = on ? n : 'off'; if (!on) n = 0; }</script>`.replace(/<fieldset.*fieldset>/, ''));
  const m = interpret(parsePage('<fieldset disabled><button onclick="n = 5">5</button></fieldset><script>let n = 0;</script>'));
  assert.equal(m.sources.length, 0);
});

test('a timer', () => {
  const model = same(page(`let n = 0, on = true; const id = setInterval(() => { if (!on) return; n++; show(n); }, 250); $('a').onclick = () => { on = !on; };`), [['tick'], ['tick'], ['tick']]);
  assert.deepEqual(model.sources.filter(s => s.kind === 'timer'), [{ kind: 'timer', ms: 250, ev: 2, args: [] }]);
});

const EARLY = /first tick after a start can come up to \d+ ms early/;
const TIMERS = {
  'a stopwatch with an id': `let id = null, n = 0; $('a').onclick = () => { if (id) return; id = setInterval(() => { n++; show(n); }, 500); }; $('b').onclick = () => { clearInterval(id); id = null; };`,
  'starting again after stopping first': `let id, n = 0; const tick = () => { n++; show(n); }; $('a').onclick = () => { clearInterval(id); id = setInterval(tick, 500); }; $('b').onclick = () => { clearInterval(id); };`,
  'a variable that says whether it runs': `let id = 0, on = false, n = 0; const tick = () => { n++; show(n); }; $('a').onclick = () => { if (on) { clearInterval(id); on = false; } else { id = setInterval(tick, 500); on = true; } $('a').textContent = on ? 'stop' : 'start'; };`,
  'a button that is off while it runs': `let id = null, left = 3; const end = () => { clearInterval(id); $('a').disabled = false; show('end'); }; $('a').onclick = () => { left = 3; $('a').disabled = true; id = setInterval(() => { left--; show(left); if (left === 0) end(); }, 500); };`,
  'the other way round': `const state = { paused: true, id: null, n: 0 }; const tick = () => { state.n++; show(state.n); }; $('a').onclick = () => { state.paused = !state.paused; if (state.paused) clearInterval(state.id); else state.id = setInterval(tick, 500); };`,
  'a countdown that stops itself': `let left = 5, busy = false; $('a').onclick = () => { if (busy) return; busy = true; left = 5; show(left); const id = setInterval(() => { left--; show(left); if (left === 0) { clearInterval(id); busy = false; show('done'); } }, 500); };`,
  'running from the start, stopped and started again': `let n = 0; const tick = () => { n++; show(n); }; let id = setInterval(tick, 500); $('a').onclick = () => { if (id) { clearInterval(id); id = null; } else id = setInterval(tick, 500); };`,
  'started in two places': `let id = null, n = 0; const tick = () => { n++; show(n); if (n % 4 === 0) stop(); }; function start() { if (id === null) id = setInterval(tick, 500); } function stop() { clearInterval(id); id = null; } $('a').onclick = start; $('b').onclick = () => { if (id) stop(); else start(); }; $('check').onchange = start;`,
};
for (const [name, script] of Object.entries(TIMERS)) test(`timer: ${name}`, () => {
  const model = same(page(script), Array(10).fill(['tick']));
  assert.ok(model.warnings.length && model.warnings.every(w => EARLY.test(w.message)), JSON.stringify(model.warnings));
});
test('timer: whether it runs is not remembered twice', () => {
  for (const name of ['a stopwatch with an id', 'a variable that says whether it runs', 'the other way round']) {
    assert.deepEqual(names(interpret(parsePage(page(TIMERS[name])))).filter(n => /runs/.test(n)), [], name);
  }
});
test('timer: two of them', () => {
  const model = same(page(`let n = 0, m = 0, id = null; setInterval(() => { n++; show(n); }, 300); $('a').onclick = () => { if (id) return; id = setInterval(() => { m++; $('two').textContent = m; }, 700); }; $('b').onclick = () => { clearInterval(id); id = null; };`),
    [['tick', 300], ['tick', 700], ['tick', 300], ['tick', 700]]);
  assert.ok(model.warnings.some(w => /two timers/.test(w.message)));
});
test('a style="" attribute gives way to what the program sets', () => {
  const html = '<body><p id="o" style="color: red; display:none">x</p><button onclick="go()">b</button><script>function go() { const s = document.getElementById("o").style; s.display = s.display === "none" ? "block" : "none"; }</script></body>';
  same(html);
  const p = parsePage(html), m = interpret(p);
  assert.equal(p.elements.find(e => e.id === 'o').node.attrs.find(a => a.name === 'style').value, 'color: red');
  assert.deepEqual(m.slots.map(s => s.prop), ['class', 'class']);
  assert.match(p.styles.at(-1).css, /\.offscript-style-1:not\(#.*\) \{ display: none \}/);
});

for (const f of ['total', 'calc', 'ttt']) {
  test(`fixture ${f}.html: 300 random events`, t => {
    const html = readFileSync(new URL(`./fixtures/${f}.html`, import.meta.url), 'utf8');
    const events = possibleEvents(parsePage(html)), next = randomNumbers(9);
    assert.equal(compare(html, Array.from({ length: 300 }, () => events[Math.floor(next() * events.length)])), null);
    const model = interpret(parsePage(html));
    assert.deepEqual(model.warnings, []);
    assert.ok(model.state.every(s => /^[a-z]/i.test(s.name)), 'the page is computed, so only variables are remembered');
    t.diagnostic(`${model.state.length} states, ${model.graph.nodes.length} formulas`);
  });
}

// ---------------------------------------------------------------- the shape of the model

test('buttons with the same code share one event, and what differs is an argument', () => {
  const html = '<button onclick="add(-1, \'x\')">-</button><button onclick="add(1, \'y\')">+</button><p id="o"></p><script>let n = 0; function add(d, s) { n += d; document.getElementById("o").textContent = s; }</script>';
  const m = interpret(parsePage(html));
  assert.deepEqual(m.sources.map(s => s.ev), [1, 1]);
  assert.deepEqual(m.sources.map(s => [s.args[0], m.strings[s.args[1]]]), [[-1, 'x'], [1, 'y']]);
  assert.equal(m.argCount, 2);
});
test('listeners made in a loop share one event', () => {
  const m = interpret(parsePage(page(`const v = [0, 0, 0]; document.querySelectorAll('.cell').forEach((c, i) => c.addEventListener('click', () => { v[i] = 1; c.textContent = v[i]; }));`)));
  assert.deepEqual(m.sources.map(s => [s.ev, s.args]), [[1, [0]], [1, [1]], [1, [2]]]);
});
test('variables that never change are not state, and copies on the page are not remembered twice', () => {
  const m = interpret(parsePage(page(`let size = 3, n = 0; $('a').onclick = () => { n += size; show(n); }; show(n);`)));
  assert.deepEqual(names(m), ['n']);
});
test('a page part is only remembered when it can be out of date', () => {
  const fresh = interpret(parsePage(page(`let n = 0; function render() { show('n = ' + n * 2); } $('a').onclick = () => { n++; render(); }; render();`)));
  assert.deepEqual(names(fresh), ['n']);
  const stale = interpret(parsePage(page(`let n = 0; function render() { show('n = ' + n * 2); } $('a').onclick = () => { n++; render(); }; $('b').onclick = () => { n++; }; render();`)));
  assert.equal(stale.state.length, 2);
});
test('random at load: a boot event, and starting values for seed 12345', () => {
  const m = interpret(parsePage(page(`let n = Math.floor(Math.random() * 100); $('a').onclick = () => { n++; show(n); };`)));
  const seed = (12345 * 1103 + 12345) % 99991;
  assert.equal(m.sources[0].kind, 'boot');
  assert.equal(m.sources.filter(s => s.kind === 'boot').length, 1);
  assert.equal(m.state[m.seed].init, 12345);
  assert.equal(m.state.find(s => s.name === 'n').init, Math.floor(seed / 99991 * 100));
  assert.equal(interpret(parsePage(page(`let n = 0; $('a').onclick = () => { n++; };`))).seed, null);
});
test('the model has the promised form', () => {
  const m = interpret(parsePage(readFileSync(new URL('./fixtures/ttt.html', import.meta.url), 'utf8')));
  assert.equal(m.strings[0], '');
  m.state.forEach((s, i) => { assert.equal(s.id, i); assert.ok(['int', 'bool', 'str'].includes(s.type)); assert.ok(Number.isInteger(s.init)); });
  assert.equal(m.next.length, m.state.length);
  for (const s of m.sources) assert.ok(s.ev > 0 && s.args.every(Number.isInteger));
});

// ---------------------------------------------------------------- warnings

const warnings = script => { const html = page(script); return interpret(parsePage(html)).warnings.map(w => ({ ...w, text: html.split('\n')[w.line - 1].slice(w.column - 1) })); };
const WARNS = {
  'dividing by something that can be 0': [`let a = 6, b = 2; $('a').onclick = () => { b--; }; $('b').onclick = () => { show(Math.floor(a / b)); };`, /^a \/ b/, /can be 0/],
  '% by something that can be 0': [`let b = 2; $('a').onclick = () => { b = Math.max(0, b - 1); show(7 % b); };`, /^7 % b/, /can be 0/],
  'using an item that can be outside the array': [`const g = [1, 2]; let i = 0; $('a').onclick = () => { i++; show(g[i] + 1); };`, /^i\] \+ 1/, /outside the array/],
  'writing after the end of an array': [`const g = [1, 2]; let i = 0; $('a').onclick = () => { i++; g[i] = 5; show(g[0]); };`, /^g\[i\] = 5/, /longer/],
  'writing before the start and reading it back': [`const g = [1, 2]; let i = 0; $('a').onclick = () => { i = Math.max(-3, i - 1); g[i] = 5; show(g[i] === 5); };`, /^g\[i\] = 5/, /hidden place/],
  'asking for an element that may not be there': [`$('a').onclick = () => { document.querySelector('.on').hidden = true; }; $('b').onclick = () => { $('out').classList.toggle('on'); };`, /^document\.querySelector/, /finds nothing/],
  'console.log': [`$('a').onclick = () => { console.log(1); show(1); };`, /^console/, /left out/],
};
for (const [name, [script, place, message]] of Object.entries(WARNS)) {
  test(`warning: ${name}`, () => {
    const list = warnings(script);
    assert.equal(list.length, 1, JSON.stringify(list));
    assert.match(list[0].text, place); assert.match(list[0].message, message); assert.ok(list[0].hint);
  });
}
const NO_WARNING = {
  'a check before dividing': `let a = 6, b = 2; $('a').onclick = () => { b = (b + 1) % 3; if (b !== 0) show(Math.floor(a / b)); };`,
  'a check inside another function': `let op = 0, b = 2; const go = () => op === 1 ? Math.trunc(9 / b) : b; $('a').onclick = () => { op = (op + 1) % 3; b = (b + 1) % 4; if (op === 1 && b === 0) show('no'); else show(go()); };`,
  'an index kept in range by the program': `const g = [1, 2, 3]; let i = 0; $('a').onclick = () => { i = (i + 1) % 3; show(g[i] + 1); g[i] = 4; }; $('b').onclick = () => { if (i > 0) i--; show(g[i] * 2); };`,
  'an index checked with if': `const g = [1, 2, 3]; let i = 0; $('a').onclick = () => { i += 2; if (i < 3) g[i]++; if (i > 50) i = 0; show(g.join()); };`,
  'a random index': `const g = [1, 2, 3]; $('a').onclick = () => { const i = Math.floor(Math.random() * g.length), j = Math.floor(Math.random() * g.length); show(g[i] + g[j]); };`,
  'only comparing what may be outside': `const g = [1, 0, 1]; let i = 0; $('a').onclick = () => { i = (i + 1) % 3; show(g[i - 1] === 1 || g[i + 1] === 1); };`,
};
for (const [name, script] of Object.entries(NO_WARNING)) test(`no warning: ${name}`, () => { same(page(script)); assert.deepEqual(warnings(script), []); });
