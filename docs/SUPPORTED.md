# What works, and what to write instead

offscript handles a small part of JavaScript. If your page uses something outside it, the compiler stops, names the line and column, and suggests a change. It does not guess. The few cases where a page can still differ are listed under [Limits](#limits) and [Behaviour that differs](#behaviour-that-differs-from-an-ordinary-page).

**The code on this page is tested.** `node --test test/docs.test.js` takes every snippet out of these tables. Snippets that should work are compiled and compared with the real JavaScript. Snippets that should be refused must be refused.

- [Before you start](#before-you-start)
- [What works](#what-works)
- [What does not, and what to write instead](#what-does-not-and-what-to-write-instead)
- [CSS](#css)
- [Warnings](#warnings)
- [Limits](#limits)
- [Behaviour that differs from an ordinary page](#behaviour-that-differs-from-an-ordinary-page)
- [Browsers](#browsers)

## Before you start

The short version, for deciding whether your app fits:

1. One HTML file, with the JavaScript and the CSS inside it.
2. Every element the app will ever show is in the HTML, or the script makes it once while the page loads. After that the program shows, hides and fills elements. It does not add or remove them.
3. People use it with buttons, checkboxes, radio buttons and dropdowns. They do not type, and there are no sliders.
4. It remembers whole numbers, true/false, and texts you wrote in the source, in variables, arrays and objects. Arrays keep their length and objects keep their keys.
5. It can start again from zero when the page is reloaded.

Most snippets below are single statements. They are meant to stand in this page, in place of `/* top */` or `/* click */`:

<!-- check: frame -->
```html
<!DOCTYPE html>
<body>
<p id="out">Hello</p>
<div id="card"><h2>Card</h2><span id="note"></span></div>
<button id="go">Go</button> <button id="other">Other</button>
<button class="tab" data-size="1">One</button> <button class="tab" data-size="2">Two</button> <button class="tab" data-size="3">Three</button>
<input type="checkbox" id="check">
<input type="radio" name="size" id="small" checked> <input type="radio" name="size" id="big">
<select id="menu"><option value="a">A</option><option value="b">B</option></select>
<input type="text" id="typed">
<script>
const $ = id => document.getElementById(id);
const tabs = document.querySelectorAll('.tab');
const COLOURS = ['red', 'green', 'blue'];
const list = [3, 1, 2, 0];
let n = 0, word = 'easy', first = null;
$('other').onclick = () => { n = (n + 1) % 10; word = word === 'easy' ? 'hard' : 'easy'; };
/* top */
$('go').onclick = () => { /* click */ };
</script>
```

## What works

### Values

Inside a click handler:

<!-- check: click -->
| What | Works |
|---|---|
| Whole numbers | `n = n * 3 + 7; if (n > 9999) n = 0; $('out').textContent = n;` |
| True and false | `const even = n % 2 === 0; $('note').hidden = !even;` |
| Texts written in the source | `word = n > 4 ? 'high' : 'low'; $('out').textContent = word;` |
| `null` and `undefined` as "nothing yet" | `if (first === null) first = n; else first = null; $('out').textContent = first ?? 'none';` |
| Fractions during a calculation | `const third = n / 3; $('out').textContent = Math.round(third * 10);` |
| Money and other numbers with 0 to 3 digits behind the point | `$('out').textContent = '$' + (n * 2.75).toFixed(2);` |
| Fractions with a known end: a whole number divided by 2, 4, 5, 8, 10, 100 or 1000 | `$('out').textContent = Math.round(n * 1.37 * 10) / 10;` |
| Zeros in front | `` $('out').textContent = `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; `` |
| Text made of numbers and words, to show | `` $('out').textContent = `${n} points, ${word}`; `` |

At the top of the script:

<!-- check: top -->
| What | Works |
|---|---|
| Objects with a fixed set of keys | `const state = { score: 0, player: { name: 'Ann' } }; tabs[0].onclick = () => { state.score++; $('note').textContent = state.player.name + state.score; };` |
| Arrays of objects | `const items = [{ name: 'tea', price: 3 }, { name: 'cake', price: 5 }]; let at = 0; tabs[0].onclick = () => { at = 1 - at; const { name, price } = items[at]; $('note').textContent = name + price; };` |
| A new object in place of the old one | `let game = { round: 0, over: false }; tabs[0].onclick = () => { game = { ...game, round: game.round + 1 }; $('note').textContent = game.round; };` |
| A table looked up by name | `const PRICES = { easy: 5, hard: 9 }; tabs[0].onclick = () => { $('note').textContent = PRICES[word]; };` |
| Functions in an object, with `this` | `const counter = { n: 0, add(by) { this.n += by; } }; tabs[0].onclick = () => { counter.add(2); $('note').textContent = counter.n; };` |
| Arrays of a fixed length | `const scores = [0, 0, 0]; tabs.forEach((tab, i) => { tab.onclick = () => { scores[i]++; tab.textContent = scores[i]; }; });` |
| Arrays in arrays | `const grid = [[0, 0], [0, 0]]; tabs[0].onclick = () => { grid[1][0]++; $('note').textContent = grid[1].join(' '); };` |
| Larger arrays without typing them out | `const cells = Array(64).fill(0); const rows = Array.from({ length: 3 }, () => [0, 0, 0]);` |
| A variable that holds an element | `let chosen = null; tabs.forEach(tab => { tab.onclick = () => { if (chosen) chosen.classList.remove('on'); chosen = tab; chosen.classList.add('on'); }; });` |

A text can be stored and compared if the compiler can list everything it can be, up to 80 different texts. A text with a changing number in it can be shown but not stored.

### Statements and functions

<!-- check: click -->
| What | Works |
|---|---|
| `if`, `else`, `?:` | `if (n > 5) n = 0; else n++; $('out').textContent = n > 2 ? 'more' : 'less';` |
| `for`, `for...of`, `break`, `continue` | `let sum = 0; for (const x of list) { if (x === n) continue; if (x > 8) break; sum += x; } $('out').textContent = sum;` |
| `switch` | `switch (word) { case 'easy': n = 1; break; default: n = 2; } $('out').textContent = n;` |
| `for...in` on an object with fixed keys | `const prices = { tea: 3, cake: 5 }; let total = n; for (const name in prices) total += prices[name]; $('out').textContent = total;` |
| Labels on loops | `let found = -1; outer: for (const x of list) for (const y of list) if (x * y === n) { found = x; break outer; } $('out').textContent = found;` |
| `while` and `do` when the end can be seen | `let i = 0, sum = 0; while (i < 4) { sum += list[i]; i++; } $('out').textContent = sum;` |
| Functions, arrow functions, defaults, early `return` | `const kind = (x, limit = 5) => { if (x < limit) return 'small'; return 'big'; }; $('out').textContent = kind(n);` |
| Swapping, and taking arrays and objects apart | `[list[0], list[1]] = [list[1], list[0]]; const { length } = list; $('out').textContent = list.join() + length;` |
| Spread | `const all = [...COLOURS, 'black']; $('out').textContent = all[n % 4];` |

`let`, `const` and `var` all work. Functions may use variables of the function around them.

### Operators

| Group | Works |
|---|---|
| Calculating | `+` `-` `*` `/` `%`, `++`, `--`, and `**` with a fixed power |
| Comparing | `<` `<=` `>` `>=` `===` `!==`, and `==` `!=` when both sides have the same type |
| Combining | `&&` `\|\|` `!` `??` `?:` `?.` |
| Assigning | `=` `+=` `-=` `*=` `/=` `%=` `&&=` `\|\|=` `??=` |
| Asking | `typeof`, and `in` on an object |

### Ready-made functions

| On | Works |
|---|---|
| `Math` | `floor` `ceil` `trunc` `round` `abs` `sign` `min` `max` `random` `PI`, and `pow` of a whole number with a fixed power up to 4 |
| Arrays | index, `length`, `forEach` `map` `some` `every` `find` `findIndex` `reduce` `includes` `indexOf` `join` `slice` `concat` `fill` `at` `reverse` `flat` `flatMap` `entries`; `sort((a, b) => a - b)`; `filter`, whose result has `length`, `[0]`, `forEach` `map` `filter` `some` `every` `find` `includes` `reduce` `join`; `push` while the array is first being filled |
| `Object` | `keys` `values` `entries` `assign`; `freeze` while the page loads; `hasOwnProperty` on an object |
| Numbers | `toFixed` with 0 to 3 digits, `toString` |
| Texts that can only be one of a few | `toUpperCase` `toLowerCase` `trim` `charAt` `at` `slice` `substring` `includes` `startsWith` `endsWith` `indexOf` `repeat` `replace` `length` |
| Any text | `padStart` `padEnd` |
| Making arrays | `Array(n).fill(x)`, `Array.from({ length: n }, f)`, `[...list]`, `'a,b'.split(',')` |
| Converting | `Number` `parseInt` `parseFloat` `String` `Boolean` `isNaN`, unary `+` |

`Math.random()` starts from CSS `random()`, so each visit is different. In a browser without CSS `random()` it still runs, with the same series on every visit.

### Finding elements

<!-- check: top -->
| What | Works |
|---|---|
| By id | `const out = document.getElementById('out');` |
| By a simple selector | `const inside = document.querySelector('#card > span');` |
| Several at once | `const all = document.querySelectorAll('button.tab, [data-size="2"]');` |
| By class or tag | `const same = document.getElementsByClassName('tab'); same[0].onclick = () => { n = same.length; };` |
| From one element to another | `tabs[0].onclick = () => { tabs[0].nextElementSibling.classList.toggle('on'); tabs[0].closest('body').children[0].hidden = true; };` |
| By a class that changes | `tabs.forEach(tab => { tab.onclick = () => { tab.classList.toggle('on'); $('note').textContent = document.querySelectorAll('.tab.on').length; }; });` |
| The chosen radio button | `$('big').onchange = () => { $('note').textContent = document.querySelector('input[name="size"]:checked').id; };` |

Simple selectors are: a tag, `#id`, `.class`, `[name=value]`, `:checked`, `:first-child`, `:nth-child(2)`, `:not()` around one of these, a space, `>` and `,`. From element to element: `parentElement` `children` `firstElementChild` `lastElementChild` `nextElementSibling` `previousElementSibling` `closest` `matches` `querySelector` `querySelectorAll`. A list from `querySelectorAll` whose members change while the page runs has only `length` and `forEach`. Put the script after the elements it uses, at the end of `<body>`, or wait for `DOMContentLoaded` or `load`.

### Reacting to people

<!-- check: top -->
| What | Works |
|---|---|
| A click on a `<button>` | `tabs[0].addEventListener('click', () => { n++; $('note').textContent = n; });` |
| The same, shorter | `tabs[0].onclick = () => { n = 0; $('note').textContent = n; };` |
| Clicks on things that are no buttons, such as `<div>`, `<li>`, `<span>` and `<td>` | `$('card').onclick = () => { n++; $('note').textContent = n; };` |
| One listener for all the buttons inside an element | `document.body.addEventListener('click', event => { if (!event.target.matches('.tab')) return; n++; $('note').textContent = event.target.dataset.size; });` |
| Which button was it? | `const pick = event => { n = Number(event.currentTarget.dataset.size); $('note').textContent = n; }; tabs.forEach(tab => tab.addEventListener('click', pick));` |
| A checkbox | `$('check').onchange = () => { $('note').hidden = !$('check').checked; };` |
| Radio buttons | `$('big').addEventListener('change', () => { n = 8; }); $('small').addEventListener('change', () => { n = 2; });` |
| A dropdown | `$('menu').onchange = () => { $('note').textContent = $('menu').value === 'b' ? 'second' : 'first'; };` |
| A timer, 200 ms or slower | `setInterval(() => { n = (n + 1) % 60; $('note').textContent = n; }, 1000);` |
| Stopping it | `const timer = setInterval(() => { n++; if (n > 9) clearInterval(timer); }, 500); tabs[0].onclick = () => { clearInterval(timer); };` |

A timer can also start in a handler, and there can be two timers. Both give a warning: see [Time](#time). On a checkbox, radio button or dropdown the event `input` works like `change`.

`onclick="..."` and `onchange="..."` in the HTML work too. Buttons can be used by mouse, touch, Enter and Space.

### Changing the page

<!-- check: click -->
| What | Works |
|---|---|
| Text | `$('out').textContent = 'Score: ' + n;` |
| Reading a text back, when it is a whole number or one of a few texts | `$('note').textContent = Number($('note').textContent) + 1; if ($('out').textContent === 'Hello') $('out').textContent = 'Bye';` |
| Showing and hiding | `$('card').hidden = n > 5;` |
| Switching a button off | `$('other').disabled = n === 9;` |
| Classes | `$('card').classList.toggle('big', n > 5); $('out').classList.add('seen'); $('out').classList.remove('new');` |
| All classes at once | `$('note').className = 'badge ' + (n > 5 ? 'high' : 'low');` |
| One style, when it can only have a few values | `$('note').style.display = n > 5 ? 'none' : 'block'; $('out').style.color = COLOURS[n % 3];` |

While the page loads, a script can also make elements. They become part of the HTML:

<!-- check: top -->
| What | Works |
|---|---|
| `createElement` and `append` | `for (let i = 0; i < 3; i++) { const b = document.createElement('button'); b.textContent = i; b.onclick = () => { b.classList.toggle('on'); }; $('note').appendChild(b); }` |
| `innerHTML` with tags | `` $('note').innerHTML = COLOURS.map(c => `<button data-c="${c}">${c}</button>`).join(''); document.querySelectorAll('[data-c]').forEach(b => { b.onclick = () => { b.textContent = b.dataset.c.toUpperCase(); }; }); `` |

Your own CSS decides what a class looks like. Transitions work. `innerText` works for text without line breaks, and `innerHTML` for text without tags.

## What does not, and what to write instead

In the last column, code that ends in `;` is tested too.

### Values

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| Remembering a fraction | `n = n / 2;` | Round it: `n = Math.round(n / 2);` For money, count in cents and divide where you show it: `$('out').textContent = (n / 100).toFixed(2);` |
| Showing a fraction of any length | `$('out').textContent = n / 3;` | Say how many digits: `$('out').textContent = (n / 3).toFixed(2);` |
| `toLocaleString` | `$('out').textContent = n.toLocaleString();` | The result depends on the browser. `$('out').textContent = n.toFixed(2);` |
| Remembering a text with a changing number in it | `word = 'level ' + n;` | Keep the number, and build the text where you show it: `$('out').textContent = 'level ' + n;` |
| Changing a text that has a changing number in it | `$('out').textContent = ('level ' + n).toUpperCase();` | Change the fixed part only: `$('out').textContent = 'level '.toUpperCase() + n;` |
| Comparing a number with a text by `==` | `if (n == '3') n = 0;` | `if (n === 3) n = 0;` |
| Calculating with `null` | `n = first + 1;` | Check first: `if (first !== null) n = first + 1;` |
| Objects that get new keys | `const player = { x: 1 }; if (n > 2) player.y = 2;` | Give it all its keys from the start: `const player = { x: 1, y: 0 }; if (n > 2) player.y = 2;` |
| Two variables that share an object made in a handler | `const row = [0, 0, 0, 0]; for (const x of list) row[0] += x; COLOURS[0] = row;` | Make things that last at the top, and change their values. |
| Arrays that change length | `list.push(n);` | Make the array full-size at the start and keep a counter: `if (n < list.length) { list[n] = 1; n++; }` |
| `pop` `shift` `unshift` `splice` | `list.pop();` | The same counter: `if (n > 0) n--;` |
| `sort` without a function, on numbers that change | `list.sort();` | Say how to compare: `list.sort((a, b) => a - b);` This works for up to 12 values that change. |
| Remembering what `filter` leaves | `first = list.filter(x => x > n);` | Use it at once: `$('out').textContent = list.filter(x => x > n).length;` Or mark each item: `const items = [{ name: 'tea', gone: false }]; items[0].gone = n > 3;` |
| `Map` and `Set` | `const seen = new Set();` | An array of true and false: `const seen = [false, false, false];` |

### Statements, functions and operators

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| Loops with no end in sight | `while (n > 1) n -= 2;` | A fixed number of rounds: `for (let i = 0; i < 20; i++) if (n > 1) n -= 2;` |
| `try`, `throw` | `try { n++; } catch { n = 0; }` | Check before you act: `if (n < 9) n++;` |
| Classes | `class Player { }` | Variables and functions. |
| Functions that call themselves | `const f = x => x > 0 ? f(x - 1) : 0; n = f(n);` | A loop with a fixed number of rounds. |
| `async`, promises, generators | `const wait = async () => 1;` | A timer that counts ticks. |
| Bit operators | `n = n \| 0;` | `n = Math.trunc(n);` |
| A power that changes | `n = 2 ** n;` | A loop: `let power = 1; for (let i = 0; i < 10; i++) if (i < n) power *= 2; n = power % 100;` |
| Regular expressions | `if (/ea/.test(word)) n++;` | Compare whole texts: `if (word === 'easy') n++;` |
| Other `Math` functions | `n = Math.floor(Math.sqrt(n));` | A table of answers, if the numbers are small: `const ROOTS = [0, 1, 1, 1, 2, 2, 2, 2, 2, 3]; n = ROOTS[n % 10];` |

### The page

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| `innerHTML` with tags in a handler | `$('note').innerHTML = '<b>Hi</b>';` | Put both versions in the HTML and use `hidden`: `$('card').hidden = false;` |
| Adding elements in a handler | `document.createElement('li');` | Make as many as you will ever need at the start, and hide the ones not in use. |
| Removing elements | `$('note').remove();` | `$('note').hidden = true;` |
| A style that can have many values | `$('note').style.width = n + '%';` | A few steps: `$('note').style.width = ['0%', '25%', '50%', '75%', '100%'][Math.min(4, Math.floor(n / 2))];` |
| Unusual styles | `$('note').style.clipPath = 'none';` | A class: `$('note').classList.toggle('flat', n > 5);` |
| Reading `className` | `if ($('note').className === 'red') n++;` | `if ($('note').classList.contains('red')) n++;` |
| Other attributes | `$('note').setAttribute('title', 'x');` | `hidden`, `disabled` or a class. |
| Classes on `<body>` or `<html>` | `document.body.classList.toggle('dark');` | Put one `<div>` around everything: `$('card').classList.toggle('dark');` |
| Text of an element that has elements in it | `$('card').textContent = 'New';` | Give the text its own `<span>`: `$('note').textContent = 'New';` |
| Reading back a text with a changing number in it | `$('out').textContent = 'level ' + n; if ($('out').textContent === 'level 3') n = 0;` | Look at the variable: `$('out').textContent = 'level ' + n; if (n === 3) n = 0;` |
| Setting a checkbox or dropdown, also from a Reset button | `$('check').checked = true;` | Nothing: only the person can change it. If the program must change it too, use a button and a variable instead: `n = n ? 0 : 1; $('other').textContent = n ? 'Sound: on' : 'Sound: off';` |
| Switching off anything but a button | `$('check').disabled = true;` | Hide it: `$('check').hidden = true;` |
| The page title | `document.title = 'Done';` | Show it in the page: `$('out').textContent = 'Done';` |
| Selectors such as `:last-child` | `document.querySelector('p:last-child').hidden = true;` | Give the element an id. |

### Input and events

<!-- check: top -->
| What | Refused | Write instead |
|---|---|---|
| Typed text and sliders | `$('typed').oninput = () => { n++; };` | Buttons, checkboxes or a `<select>`. No way to read free text or `<input type="range">` without JavaScript was found. |
| Keys | `document.addEventListener('keydown', () => { n++; });` | Buttons on the page. They can be focused and pressed with Enter or Space. |
| Mouse position, dragging, hovering | `$('go').onmousemove = () => { n++; };` | Buttons. For hovering, use `:hover` in CSS. |
| Clicks on a picture or a text field, or on something with links or controls inside | `$('typed').onclick = () => { n++; };` | Listen on a `<div>` around the picture, or on a part without the link. |
| `click` on a checkbox or dropdown | `$('check').onclick = () => { n++; };` | `$('check').onchange = () => { n++; };` |
| A click next to the buttons | `document.addEventListener('click', () => { n++; });` | Only look at buttons: `document.addEventListener('click', event => { if (event.target.closest('button')) n++; });` |
| `removeEventListener` | `$('go').removeEventListener('click', $);` | A variable that says whether the click counts: `let open = true; tabs[0].onclick = () => { if (!open) return; open = false; n++; };` |
| A form that is sent | `document.querySelector('p').onsubmit = () => { n++; };` | `<button type="button">` with a click handler. |

### Time

<!-- check: top -->
| What | Refused | Write instead |
|---|---|---|
| A timer faster than 200 ms | `setInterval(() => { n++; }, 100);` | `setInterval(() => { n++; }, 200);` |
| Three timers | `setInterval(() => { n++; }, 500); setInterval(() => { n = 0; }, 5000); setInterval(() => { n = 2; }, 900);` | One timer that counts: `let ticks = 0; setInterval(() => { ticks++; n++; if (ticks === 10) { ticks = 0; n = 0; } }, 500);` |
| `setTimeout` | `tabs[0].onclick = () => { setTimeout(() => { n = 0; }, 2000); };` | A timer that counts down. It always runs, so the wait is right to within half a second: `let left = 0; tabs[0].onclick = () => { left = 4; }; setInterval(() => { if (left > 0) { left--; if (left === 0) n = 0; } }, 500);` |
| Starting a timer that may be running already. JavaScript would then have two. | `let timer; tabs[0].onclick = () => { timer = setInterval(() => { n++; }, 500); };` | Stop the old one first, or leave when it runs. See below. |
| A timer that changes a variable of the handler | `let timer = null; tabs[0].onclick = () => { let left = 3; clearInterval(timer); timer = setInterval(() => { left--; }, 500); };` | Declare `left` at the top. |
| The date and the time | `const now = new Date();` | Nothing. A page without JavaScript cannot ask for the time. |

A timer that starts in a handler works, with a warning. The page cannot restart its clock at the moment of the click, so the first tick after a start can come up to one interval early. After that the ticks are regular. If that matters, count in smaller steps.

<!-- check: top -->
| What | Warns |
|---|---|
| Start and stop | `let timer = null; tabs[0].onclick = () => { if (timer) return; timer = setInterval(() => { n++; $('note').textContent = n; }, 1000); }; tabs[1].onclick = () => { clearInterval(timer); timer = null; };` |
| Start again | `let timer; const tick = () => { n++; $('note').textContent = n; }; tabs[0].onclick = () => { clearInterval(timer); timer = setInterval(tick, 500); };` |
| Two timers: when both are due at the same moment, their order can differ | `setInterval(() => { n++; }, 500); setInterval(() => { $('note').textContent = n; }, 5000);` |

### Outside the page

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| Loading data | `fetch('prices.json');` | Put the data in the page. |
| Saving between visits | `localStorage.setItem('n', 1);` | Nothing. A reload starts again. |
| `alert` | `alert('Done');` | `$('out').textContent = 'Done';` |
| `confirm`, `prompt` | `if (confirm('Sure?')) n = 0;` | Two buttons that you show and hide. |

### Scripts and HTML

<!-- check: page -->
| What | Refused | Write instead |
|---|---|---|
| A script in another file | `<script src="app.js"></script>` | Copy it into the page. Several scripts in one page are fine. |
| Modules, `import`, npm packages | `<script type="module">let a = 1;</script>` | `<script>let a = 1;</script>` |
| `javascript:` links | `<a href="javascript:go()">Go</a>` | A button. |
| A button that also sends a form | `<form><button onclick="go()">Go</button></form><script>function go() {}</script>` | `<form><button type="button" onclick="go()">Go</button></form><script>function go() {}</script>` |
| Names the browser already uses in `onclick` | `<button onclick="clear()">C</button><script>function clear() {}</script>` | `<button onclick="clearAll()">C</button><script>function clearAll() {}</script>` |
| Using an element by its bare id | `<p id="box"></p><script>box.textContent = 'Hi';</script>` | `<p id="box"></p><script>document.getElementById('box').textContent = 'Hi';</script>` |
| Frameworks (React, Vue, Svelte and so on) | | Plain JavaScript. A framework needs most of the things on this list. |

JavaScript with a type check or TypeScript has to be turned into plain JavaScript first.

## CSS

Your CSS is kept. Rules for classes that the program changes are rewritten, with the same priority as before. A few are refused:

In this table `on` is a class that the program changes.

<!-- check: css -->
| What | Refused | Write instead |
|---|---|---|
| `:not()` with more than the class | `div:not(.card.on) { color: red; }` | `div:not(.on) { color: red; }` |
| `:has()` inside `:not()` | `div:not(:has(.on)) { color: red; }` | A class on the outer element too. |
| `:nth-child(... of ...)` | `div:nth-child(1 of .on) { color: red; }` | `div.on { color: red; }` |
| `@scope` | `@scope (.on) { b { color: red; } }` | `.on b { color: red; }` |
| The class attribute | `[class~="on"] { color: red; }` | `.on { color: red; }` |
| `<body>` or `<html>` | `body:has(.on) { background: red; }` | One `<div>` around everything, and style that: `div:has(.on) { background: red; }` |

CSS files that you link to are kept as they are and not checked. If they style classes that change, copy them into a `<style>`.

## Warnings

A warning means the page was written, and one case may differ. If the compiler can prove that the case never happens, it says nothing.

<!-- check: click -->
| What | Warns | No warning |
|---|---|---|
| Dividing by something that can be 0. JavaScript gives Infinity or NaN; CSS gives another number. | `if (Math.floor(100 / n) > 20) word = 'hard';` | `if (n !== 0 && Math.floor(100 / n) > 20) word = 'hard';` |
| Asking for an element by a class that perhaps no element has. JavaScript stops with an error; the page goes on. | `$('note').classList.toggle('on'); document.querySelector('.on').hidden = true;` | `$('note').classList.toggle('on'); const found = document.querySelector('.on'); if (found) found.hidden = true;` |
| Using something that can be `null`. JavaScript stops with an error; the page goes on. | `if (n > 5) first = tabs[0]; first.hidden = true;` | `if (n > 5) first = tabs[0]; if (first) first.hidden = true;` |
| Writing past the end of an array. JavaScript makes it longer; the page ignores it. | `list[n] = 5;` | `if (n < 4) list[n] = 5;` |
| `console.log` is left out. | `console.log(n);` | `$('out').textContent = n;` |

There are also warnings for `@import`, for linked stylesheets, for `:empty` in CSS, for `:hover` on something inside an element that listens to clicks, for `dir="auto"` around text that the app sets, for the character `\0`, for numbers that can get too large, and for apps that need more than 1,500 intermediate values.

## Limits

| Limit | Value |
|---|---|
| Largest number shown exactly | 2,000,000,000 above or below zero. There is a warning when an app can really pass it, by multiplying or in large steps. A counter that goes up by one gets no warning. |
| Largest number for `toFixed` | 500,000,000 above or below zero |
| Timers | 2 |
| Intermediate values per event | warning above 1,500, refused above 8,000 |
| Remembered values | refused above 3,000. A large number counts as two. |
| Rounds of one loop | 5,000. When the end depends on something unknown: 300 |
| Length of an array made with `Array(n)` | 5,000 |
| Different texts one variable can hold when they are put together from parts | 80 |

`--report` shows how many values your app uses. The snake example, an 8 by 8 board, uses 273 intermediate values and 73 remembered ones.

## Behaviour that differs from an ordinary page

| What you may notice | Why |
|---|---|
| Something that is no button but listens to clicks cannot be selected with the mouse, and its inner elements see no `:hover` | A transparent layer lies over it, and that takes the click. For an inline element whose text continues on the next line, the layer covers the whole rectangle around both lines. Two edges are not covered: the border of an element that has a `position` in your CSS, and text that sticks out of round corners. |
| Pressing the same button twice quickly can lose both presses | A button flips a switch. If the second flip comes before the first press is handled, nothing seems to have changed. On a fast computer the gap is about 60 ms: 20 of 20 presses counted at 100 ms apart, and 6 of 20 at 60 ms. With the browser slowed down 4 times, presses 124 to 921 ms apart were lost in tic-tac-toe. |
| Different buttons pressed quickly may be handled in another order | All events wait in one queue. The one whose button comes first in the page goes first, not the one that was pressed first. On a fast computer this needs presses within roughly 50 to 75 ms. Slowed down 4 times, tic-tac-toe swapped presses that were up to 2.4 seconds apart. |
| A click may be handled before a timer tick that was already due | Timers go last in the queue. In Snake the longest gap was 43 ms at normal speed and 619 ms slowed down 4 times. |
| On a very slow computer a timer falls behind | Seven ticks can wait. After that they are lost. Snake lost none at normal speed or slowed down 4 times. Slowed down 8 times it lost 208 of 517 in one run and 72 of 382 in another. |
| A screen reader may say "collapsed" or "expanded" at a button | The browser sees each button as something that opens a hidden panel. No screen reader was tested. |
| Text that the program sets cannot be selected or copied | It is generated by CSS. |
| Reloading starts again | The memory is in the page. Nothing is saved. |
| The page does not stop halfway a handler when the original would throw an error | Likely causes are reported by the compiler. The error itself is not imitated. |
| A few frames pass before a click shows | The value is stored first. |
| Your rules for `button:disabled` follow the program, but a disabled button can still get keyboard focus | It is a styled button, not a truly disabled one. |

The numbers for slowed-down computers are from [this report](reports/task-8-trace.md). In those runs no stored value was wrong. What can differ is which events are handled, and when.

## Browsers

Chrome and Edge are the target. The tests ran in Chromium 159, the browser that both are built on. Chrome, Edge, and real phones have not been tested yet.

Firefox and Safari do not work. The memory was tried in Firefox 155 and WebKit 26.6 (the engine of Safari) and does not hold there. Compiled pages show a message in those browsers. The message needs no JavaScript.
