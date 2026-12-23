# Task 1b: front end (`frontend`, `interp`, `classes`)

## What was built
| File | Job |
|---|---|
| `src/frontend.js` | parse5 + acorn. Finds inline scripts, `on...=""` attributes, elements, `<style>`. Every syntax node gets `at`, its offset in the HTML file, also inside attributes with `&quot;`. |
| `src/interp.js` | Runs the load, then all handlers in rounds until nothing new can change; decides which page parts are derived; builds the AppModel. |
| `src/interp/machine.js` | The store with undo and merge, what is known on the current path, ranges. |
| `src/interp/interpreter.js` | The language: statements, expressions, functions, messages. |
| `src/interp/library.js`, `selectors.js` | `document`, elements, arrays, `Math`, timers. Anything not listed is an error. |
| `src/interp/events.js` | Groups listeners into events with arguments. |
| `src/interp/representation.js` | How null, mixed kinds, elements and texts are remembered as whole numbers. |
| `src/interp/attr-names.js` | Names that mean something else inside `onclick=""` (read from Chromium 159). |
| `src/classes.js` | CSS tokenizer and selector rewriting. |
| `test/helpers/sim.js`, `programs.js` | Model simulator, fake page for the real JavaScript, random program writer. |

`src/graph.js` was not changed.

## Evidence
All numbers are from runs on this machine (Node 22, Chromium 159).

| Check | Result |
|---|---|
| `errors`, `interp`, `frontend`, `classes`, `interp-fuzz` tests | 261 of 261 pass |
| Random programs in the test (seeds 1 to 2,000, 20 events each) | 2,000 the same as real JavaScript, 0 refused |
| Extra sweep, seeds 30,000 to 40,999 and 50,000 to 60,999 | 22,000 programs, 0 different, 11 refused with an error |
| Sweep before that, seeds 30,000 to 35,999 | found 1 real mismatch (see surprise 9), fixed before the sweep above |
| Fixtures `total`, `calc`, `ttt` | 300 random events each, the same, no warnings, unchanged files |
| Six files in `examples/` | 300 random events each, the same, no warnings, only program variables (and the random seed) in the state |
| CSS: 24 hand-written style sheets, each in 64 class combinations | same computed style as with real classes, in Chromium |
| CSS: 300 random style sheets | 282 the same in all 64 combinations, 18 refused with an error |

Of the 11 refusals in the sweep, 10 were "ends up sharing its array" and 1 was a wrong "can be undefined" on a path that never happens. The second is fixed; the 2,000 in the test and a new sweep (seeds 70,000 to 74,999: 0 different, 1 refused) ran after that.

**Do the tests catch bugs?** Nine bugs were planted, one at a time, plus one control without a bug (which passed). The fuzz test caught 7, six of them within the first 14 programs. It missed `+=` reading its old value too late, which a named test now catches. One is caught by nothing: surprise 8.

Sizes: `ttt` 11 states and 525 formulas; 8x8 snake 73 values and 1,261 formulas; memory 977 formulas. Compile time of the front end 0.01 to 0.5 s on a quiet machine.

## What the page join (1c) must do
1. **Take switched classes out of the HTML.** For every `class` slot, remove that name from the element's `class` attribute. `rewriteCss` relies on it. The same goes for a static `hidden` or `disabled` that has a slot.
2. Call `rewriteCss(css, { classVars, stateVars, wrapper: 'o-a', body: { id, classes }, position: o => page.position(style.start + o) })`. `body` makes `.page > main` work when `<body class="page">`.
3. **`:disabled`, `:enabled` and `[hidden]` in the page's CSS** only follow changes when `stateVars: [{ el, prop, cssVar }]` is passed. This is an addition to the contract. Without it `button:disabled { ... }` silently never applies to a button that the program disables.
4. `<noscript>` content would show in the output. Remove it.
5. Removing `<script>` elements can change what `:last-child` and `:nth-last-child` match. Not handled here.

## Contract
Followed, with harmless additions: the boot source has `args: []`, and `page` has `byKey`, `handlers`, `position()`. Lines and columns both count from 1.

## Supported
- **Values:** whole numbers, true/false, fixed texts, `null`, `undefined`; a variable may hold different kinds in turn, or one of several elements. Fractions during a calculation. Arrays of fixed length, nested ones included, also ones that change (the plan had cut those; they came for free).
- **Texts:** `who + ' wins'` can be stored and compared while it can only be one of at most 80 texts. Text with a changing number can only be shown.
- **Statements:** `let const var`, `if`, `for`, `for...of`, `while` and `do` when the compiler can see the end, `break`, `continue`, early `return`, array destructuring, swapping.
- **Operators:** `+ - * / %`, `**` on constants, comparisons, `=== !== == !=`, `&& || ! ??`, `?:`, `++ --`, all matching assignments, templates, spread.
- **Functions:** declarations, expressions, arrows, defaults, rest, closures (with private variables per button), callbacks.
- **Arrays:** index, `length`, `forEach map some every find findIndex reduce includes indexOf join slice concat fill`; `filter` when the length is known; `push` while an array is being made; `Array(n).fill`, `Array.from`, `[...x]`, `'a,b'.split(',')`.
- **Math:** `floor ceil trunc round abs min max random`. `Number parseInt String Boolean`, unary `+`.
- **Page:** `getElementById querySelector querySelectorAll` (tag, `#id`, `.class`, `[a=b]`, space, `>`, `,`), `textContent`, `hidden`, `disabled` (buttons), `classList.add/remove/toggle/contains`, `dataset`, `id`, `getAttribute('data-...')`, `checked`, `value`, `selectedIndex`.
- **Events:** `onclick=""`, `.onclick =`, `addEventListener` for `click` on `<button>` and `change` on checkbox, radio, select; `this`, `event.currentTarget`, `event.target`; one `setInterval` of at least 200 ms; `DOMContentLoaded`, `load`.

## Not supported: always an error with line, column and hint
Fractions in variables or on the page (unless fixed), objects, arrays that change length, `sort pop shift splice`, text methods, `toFixed padStart`, mixed-type `==`, null in calculations, loops without a visible end, `switch try throw class for...in` labels, async, generators, recursion, bit operators, `typeof`, `?.`, regular expressions, `Date`, storage, `fetch`, `setTimeout`, `clearInterval`, other `Math`, undeclared names, use of an element by its bare id, elements that come after the script, reading text back, `innerHTML innerText className style setAttribute`, adding or removing elements, text of an element that has elements inside, typed text, setting a control, disabling anything but a button, classes on `body`, clicks on anything but a button, `preventDefault`, a submitting button, listeners or timers added later, module or external scripts, `javascript:` links, names the browser takes over (`onclick="clear()"`, `var name`).
**CSS errors:** a switched class in `:not(.a.on)`, `:not(:has(...))`, `:nth-child(of)`, `[class~=]`, `@scope (...)`, or that styles `body`/`html`.

## Warnings
Division or `%` by something that can be 0; an array index that can be outside when it matters; `console.*` left out; `:empty`; `@import`. Never given when the compiler can prove the case away.
- Reading outside an array and only comparing or testing the result is exact, so it gives no warning.
- Code that is never reached is not checked.

## Design decisions
- **Rounds instead of a syntax scan.** What can change is found by running: assume nothing changes, run all handlers, whatever changed is unknown in the next round. Constants stay constants, also when they are declared with `let`.
- **Branches run directly on the store and are merged after.** A loop counter inside an unknown `if` stays a plain number. After an unknown `return` the rest of the block runs under "not returned".
- **Knowledge per path.** Inside `if (i < 9)`, `i` is known to be below 9. This proves indexes and removes most `undefined` cases.
- **Freshness (C4) as in the review, per page part and per formula.** A flag drops to 0 when something the view read changes, and rises to 1 when the view ran. A view may also read a checkbox or select, if every such control has a change handler.
- **Equal states are merged.** `count++; el.textContent = count` needs one remembered number, not two.
- **A new array in an old variable** is copied into the old array, if nobody else can see either.
- **Grouping is optimistic.** Handlers with the same code are tried as one event. If that fails for any reason, each button gets its own event.
- **A fraction in a local variable is fine.** The task text said "assigned to a variable: error". That would forbid `const r = Math.random()`. It is an error only when it would be remembered.

## Surprises and dead ends (for the notebook)
1. `null === null` was false: the comparison treated "nothing" as "nothing equals it". The first fuzz run found it at once.
2. Branch bookkeeping by depth was wrong. A cell made at depth 2 looked "new" to every later branch at depth 2, so its changes leaked out of them. Fixed with a birth time. It took a list replaced in one `if` and filled in another, about 1 program in 400, to show it.
3. `if (x) list = list.map(...)` inside loops doubled the number of possible arrays each time. One random program ran for minutes and grew to 780 MB. Reading methods now see one merged array.
4. A text id of 0 or 1 chosen by a condition folds into the condition itself, so a "text" can be a comparison node.
5. Texts were first learned round by round. The early rounds saw `n = 0` as a fixed text, which cost every page part an extra number for nothing. Programs cannot read page text, so it is now decided once, at the end.
6. Dead local variables of functions that ran at load still pointed at arrays, which made harmless programs look as if two variables shared an array. Now only what a handler can reach counts.
7. A discarded idea: comparing a view's formula with the page after every handler. An early `return` puts the `if` in another place in the formula, so equal things look different. The flags do not have this problem.
8. The planted bug "variables of different buttons are shown as one" was not caught by the tests. That guard is probably only needed when one handler changes such a variable through another closure and then reads it.
9. The most interesting one, 1 program in 6,000. A view was examined with a variable that is always `null` between events, and looked harmless. Halfway through one event the variable was not null, and then the view changed the very numbers it had just shown. The page kept the old numbers; ours showed the new ones. Now a view only counts as fresh if nothing it reads changed since it *started*, not since it ended.
10. The back end did not finish `ttt` within 60 seconds when it first met the real models. That was being fixed in `ranges.js` at the time of writing; in the shared tree it now takes half a second.

## Doubts
- Another agent was already editing `src/classes.js` and `src/interp/library.js` for task 1c while this report was written. Those edits (a configurable `key`, the `form` attribute check) are theirs and are not in my commits.
- `list[i] = [0, 0]` with an unknown `i` is sometimes refused ("ends up sharing its array") although it is safe. 10 of 22,000 random programs.
- Not tested against real browsers: the fake page in `sim.js` stands in for the DOM. The selector code is shared between the fake page and the compiler, so a mistake there would not show in the fuzz test.
- If a handler of the original throws an exception halfway, the compiled one does not stop there. The compiler reports the likely causes (null, outside an array) but does not imitate it.
- Limits: 5,000 rounds per loop, 300 with an unknown end, 3 million steps.
