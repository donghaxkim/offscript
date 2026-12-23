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
2. Every element the app will ever show is already in the HTML. The program shows, hides and fills elements. It does not create them.
3. People use it with buttons, checkboxes, radio buttons and dropdowns. They do not type.
4. It remembers whole numbers, true/false, and texts you wrote in the source.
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
| Text made of numbers and words, to show | `` $('out').textContent = `${n} points, ${word}`; `` |

At the top of the script:

<!-- check: top -->
| What | Works |
|---|---|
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
| `while` and `do` when the end can be seen | `let i = 0, sum = 0; while (i < 4) { sum += list[i]; i++; } $('out').textContent = sum;` |
| Functions, arrow functions, defaults, early `return` | `const kind = (x, limit = 5) => { if (x < limit) return 'small'; return 'big'; }; $('out').textContent = kind(n);` |
| Swapping and taking arrays apart | `[list[0], list[1]] = [list[1], list[0]]; $('out').textContent = list.join();` |
| Spread | `const all = [...COLOURS, 'black']; $('out').textContent = all[n % 4];` |

`let`, `const` and `var` all work. Functions may use variables of the function around them.

### Operators

| Group | Works |
|---|---|
| Calculating | `+` `-` `*` `/` `%`, `++`, `--`, and `**` between fixed numbers |
| Comparing | `<` `<=` `>` `>=` `===` `!==`, and `==` `!=` when both sides have the same type |
| Combining | `&&` `\|\|` `!` `??` `?:` |
| Assigning | `=` `+=` `-=` `*=` `/=` `%=` `&&=` `\|\|=` `??=` |

### Ready-made functions

| On | Works |
|---|---|
| `Math` | `floor` `ceil` `trunc` `round` `abs` `min` `max` `random` |
| Arrays | index, `length`, `forEach` `map` `some` `every` `find` `findIndex` `reduce` `includes` `indexOf` `join` `slice` `concat` `fill`; `filter` when the length of the result is known; `push` while the array is first being filled |
| Making arrays | `Array(n).fill(x)`, `Array.from({ length: n }, f)`, `[...list]`, `'a,b'.split(',')` |
| Converting | `Number` `parseInt` `String` `Boolean`, unary `+` |

`Math.random()` starts from CSS `random()`, so each visit is different. In a browser without CSS `random()` it still runs, with the same series on every visit.

### Finding elements

<!-- check: top -->
| What | Works |
|---|---|
| By id | `const out = document.getElementById('out');` |
| By a simple selector | `const inside = document.querySelector('#card > span');` |
| Several at once | `const all = document.querySelectorAll('button.tab, [data-size="2"]');` |

Simple selectors are: a tag, `#id`, `.class`, `[name=value]`, a space, `>` and `,`. Put the script after the elements it uses, at the end of `<body>`, or wait for `DOMContentLoaded` or `load`.

### Reacting to people

<!-- check: top -->
| What | Works |
|---|---|
| A click on a `<button>` | `tabs[0].addEventListener('click', () => { n++; $('note').textContent = n; });` |
| The same, shorter | `tabs[0].onclick = () => { n = 0; $('note').textContent = n; };` |
| Which button was it? | `const pick = event => { n = Number(event.currentTarget.dataset.size); $('note').textContent = n; }; tabs.forEach(tab => tab.addEventListener('click', pick));` |
| A checkbox | `$('check').onchange = () => { $('note').hidden = !$('check').checked; };` |
| Radio buttons | `$('big').addEventListener('change', () => { n = 8; }); $('small').addEventListener('change', () => { n = 2; });` |
| A dropdown | `$('menu').onchange = () => { $('note').textContent = $('menu').value === 'b' ? 'second' : 'first'; };` |
| One timer, 200 ms or slower | `setInterval(() => { n = (n + 1) % 60; $('note').textContent = n; }, 1000);` |

`onclick="..."` and `onchange="..."` in the HTML work too. Buttons can be used by mouse, touch, Enter and Space.

### Changing the page

<!-- check: click -->
| What | Works |
|---|---|
| Text | `$('out').textContent = 'Score: ' + n;` |
| Showing and hiding | `$('card').hidden = n > 5;` |
| Switching a button off | `$('other').disabled = n === 9;` |
| Classes | `$('card').classList.toggle('big', n > 5); $('out').classList.add('seen'); $('out').classList.remove('new');` |

Your own CSS decides what a class looks like. Transitions work.

## What does not, and what to write instead

In the last column, code that ends in `;` is tested too.

### Values

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| Remembering a fraction | `n = n / 2;` | Round it: `n = Math.round(n / 2);` For money, count in cents. |
| Showing a fraction | `$('out').textContent = n / 4;` | `$('out').textContent = Math.round(n / 4);` |
| `toFixed` | `$('out').textContent = (n / 100).toFixed(2);` | Show the two parts: `` $('out').textContent = `${Math.trunc(n / 100)}.${n % 100 < 10 ? '0' : ''}${n % 100}`; `` This is for numbers from 0 up. |
| `padStart` | `$('out').textContent = String(n).padStart(2, '0');` | `$('out').textContent = (n < 10 ? '0' : '') + n;` |
| Remembering a text with a changing number in it | `word = 'level ' + n;` | Keep the number, and build the text where you show it: `$('out').textContent = 'level ' + n;` |
| Changing a text with its methods | `word = word.toUpperCase();` | Write both texts: `word = n > 4 ? 'EASY' : 'HARD';` |
| Comparing a number with a text by `==` | `if (n == '3') n = 0;` | `if (n === 3) n = 0;` |
| Calculating with `null` | `n = first + 1;` | Check first: `if (first !== null) n = first + 1;` |
| Objects | `const player = { x: 1, y: 2 };` | Separate variables: `let playerX = 1, playerY = 2;` For many of the same kind, use one array per property. |
| Arrays that change length | `list.push(n);` | Make the array full-size at the start and keep a counter: `if (n < list.length) { list[n] = 1; n++; }` |
| `pop` `shift` `unshift` `splice` | `list.pop();` | The same counter: `if (n > 0) n--;` |
| `sort` | `list.sort();` | Two loops that swap: `for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) if (list[j] > list[j + 1]) [list[j], list[j + 1]] = [list[j + 1], list[j]];` |
| `filter` when the result can have any length | `$('out').textContent = list.filter(x => x > n).length;` | Count: `let found = 0; for (const x of list) if (x > n) found++; $('out').textContent = found;` |
| `Map` and `Set` | `const seen = new Set();` | An array of true and false: `const seen = [false, false, false];` |

### Statements, functions and operators

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| Loops with no end in sight | `while (n > 1) n -= 2;` | A fixed number of rounds: `for (let i = 0; i < 20; i++) if (n > 1) n -= 2;` |
| `switch` | `switch (n) { case 1: n = 5; }` | `if (n === 1) n = 5; else if (n === 2) n = 6;` |
| `for...in` | `for (const i in list) n += list[i];` | `for (let i = 0; i < list.length; i++) n += list[i];` |
| `try`, `throw` | `try { n++; } catch { n = 0; }` | Check before you act: `if (n < 9) n++;` |
| Labels | `outer: for (const x of list) { if (x === n) break outer; }` | Put the loops in a function and use `return`. |
| Classes | `class Player { }` | Variables and functions. |
| Functions that call themselves | `const f = x => x > 0 ? f(x - 1) : 0; n = f(n);` | A loop with a fixed number of rounds. |
| `async`, promises, generators | `const wait = async () => 1;` | A timer that counts ticks. |
| Bit operators | `n = n \| 0;` | `n = Math.trunc(n);` |
| `**` with changing numbers | `n = n ** 2;` | `n = n * n;` |
| `?.` | `$('card')?.classList.add('on');` | Leave it out if the element exists: `$('card').classList.add('on');` |
| `typeof` | `if (typeof n === 'number') n++;` | Leave the check out. |
| Regular expressions | `if (/ea/.test(word)) n++;` | Compare whole texts: `if (word === 'easy') n++;` |
| Other `Math` functions | `n = Math.floor(Math.sqrt(n));` | A table of answers, if the numbers are small: `const ROOTS = [0, 1, 1, 1, 2, 2, 2, 2, 2, 3]; n = ROOTS[n % 10];` |
| Changing `{ }` into variables | `const { length } = list;` | `const length = list.length;` |

### The page

<!-- check: click -->
| What | Refused | Write instead |
|---|---|---|
| `innerHTML` | `$('note').innerHTML = '<b>Hi</b>';` | Put both versions in the HTML and use `hidden`: `$('card').hidden = false;` |
| `innerText` | `$('note').innerText = 'Hi';` | `$('note').textContent = 'Hi';` |
| Adding elements | `document.createElement('li');` | Put as many as you will ever need in the HTML, and hide the ones not in use. |
| Removing elements | `$('note').remove();` | `$('note').hidden = true;` |
| `style` | `$('note').style.color = 'red';` | A class: `$('note').classList.toggle('red', n > 5);` |
| `className` | `$('note').className = 'red';` | `$('note').classList.add('red');` |
| Other attributes | `$('note').setAttribute('title', 'x');` | `hidden`, `disabled` or a class. |
| Classes on `<body>` or `<html>` | `document.body.classList.toggle('dark');` | Put one `<div>` around everything: `$('card').classList.toggle('dark');` |
| Text of an element that has elements in it | `$('card').textContent = 'New';` | Give the text its own `<span>`: `$('note').textContent = 'New';` |
| Reading text back from the page | `n = Number($('out').textContent);` | Read the variable that you showed there. |
| Setting a checkbox or dropdown | `$('check').checked = true;` | Set the starting value in the HTML. The program can only read it. |
| Switching off anything but a button | `$('check').disabled = true;` | Hide it: `$('check').hidden = true;` |
| The page title | `document.title = 'Done';` | Show it in the page: `$('out').textContent = 'Done';` |
| Selectors such as `:first-child` | `document.querySelector('p:first-child').hidden = true;` | Give the element an id. |

### Input and events

<!-- check: top -->
| What | Refused | Write instead |
|---|---|---|
| Typed text | `$('typed').oninput = () => { n++; };` | Buttons, checkboxes or a `<select>`. No way to read free text without JavaScript was found. |
| Keys | `document.addEventListener('keydown', () => { n++; });` | Buttons on the page. They can be focused and pressed with Enter or Space. |
| Mouse position, dragging, hovering | `$('go').onmousemove = () => { n++; };` | Buttons. For hovering, use `:hover` in CSS. |
| Clicks on something that is not a button | `$('card').onclick = () => { n++; };` | Make it a `<button>`, and style it as you like. |
| `click` on a checkbox or dropdown | `$('check').onclick = () => { n++; };` | `$('check').onchange = () => { n++; };` |
| Listeners for the whole page | `document.addEventListener('click', () => { n++; });` | A listener on each button: `tabs.forEach(tab => { tab.onclick = () => { n++; }; });` |
| `removeEventListener` | `$('go').removeEventListener('click', $);` | A variable that says whether the click counts: `let open = true; tabs[0].onclick = () => { if (!open) return; open = false; n++; };` |
| A form that is sent | `document.querySelector('p').onsubmit = () => { n++; };` | `<button type="button">` with a click handler. |

### Time

<!-- check: top -->
| What | Refused | Write instead |
|---|---|---|
| A timer faster than 200 ms | `setInterval(() => { n++; }, 100);` | `setInterval(() => { n++; }, 200);` |
| Two timers | `setInterval(() => { n++; }, 500); setInterval(() => { n = 0; }, 5000);` | One timer that counts: `let ticks = 0; setInterval(() => { ticks++; n++; if (ticks === 10) { ticks = 0; n = 0; } }, 500);` |
| `setTimeout` | `tabs[0].onclick = () => { setTimeout(() => { n = 0; }, 2000); };` | A countdown: `let left = 0; tabs[0].onclick = () => { left = 4; }; setInterval(() => { if (left > 0) { left--; if (left === 0) n = 0; } }, 500);` |
| Stopping a timer | `const timer = setInterval(() => { n++; }, 500); tabs[0].onclick = () => { clearInterval(timer); };` | Let it run and do nothing: `let running = true; setInterval(() => { if (!running) return; n++; }, 500); tabs[0].onclick = () => { running = false; };` |
| The date and the time | `const now = new Date();` | Nothing. A page without JavaScript cannot ask for the time. |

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
| A handler on something that is not a button | `<div onclick="go()">Go</div><script>function go() {}</script>` | `<button onclick="go()">Go</button><script>function go() {}</script>` |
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
| Dividing by something that can be 0. JavaScript gives Infinity or NaN; CSS gives another number. | `n = Math.floor(100 / n);` | `if (n !== 0) n = Math.floor(100 / n);` |
| Writing past the end of an array. JavaScript makes it longer; the page ignores it. | `list[n] = 5;` | `if (n < 4) list[n] = 5;` |
| `console.log` is left out. | `console.log(n);` | `$('out').textContent = n;` |

There are also warnings for `@import`, for linked stylesheets, for `:empty` in CSS, and for apps that need more than 1,500 intermediate values.

## Limits

| Limit | Value |
|---|---|
| Largest number shown exactly | 2,000,000,000 above or below zero. There is no warning when an app goes past it. |
| Intermediate values per event | warning above 1,500, refused above 8,000 |
| Remembered values | refused above 3,000. A large number counts as two. |
| Rounds of one loop | 5,000. When the end depends on something unknown: 300 |
| Length of an array made with `Array(n)` | 5,000 |
| Different texts one variable can hold when they are put together from parts | 80 |

`--report` shows how many values your app uses. The snake example, an 8 by 8 board, uses 273 intermediate values and 73 remembered ones.

## Behaviour that differs from an ordinary page

| What you may notice | Why |
|---|---|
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
