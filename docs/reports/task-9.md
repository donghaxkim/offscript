# Task 9: more ordinary apps compile

## Hit rate
Twenty small apps were written first, before any document about the limits was read, and never edited (`test/wild/`). The task text had already named the planned features, so they are not fully blind.

| Set | Before | This task alone | Now, with the click layer of the back end | After doing what the message says | Can never work |
|---|---|---|---|---|---|
| 20 wild apps (`test/wild/`) | 2 | 11 | **15** | 17 | 3 |
| 10 more, written at the end by someone who knew the tool (`test/wild/second/`) | 2 | 8 | **8** | 9 | 1 |
| The checker's 8 (`/home/claude/check-tmp/a`, first versions) | 1 | 6 | **6** | not tried again | |

The other agent made clicks on `<li>`, `<div>` and `<span>` work during this task. That gave the last four.

- "Before" for the second ten means: with all the features that were asked for already in. Then I added what those ten needed. So the 8 of 10 says little about apps nobody has seen; **the 2 of 10 is the honest warning**. The truth now lies in between and has not been measured.
- `test/wild.test.js` records the result of each app, and fails when one changes.

| App | Before: refused because of | Now |
|---|---|---|
| 01 todo | click on `<li>` | works, through the click layer |
| 02 stopwatch | timer started in a handler | works, with the early-tick warning |
| 03 BMI, 19 dimmer | `input` on a slider | **never**: CSS cannot read a slider |
| 04 currency | object | works, warning: `.cur.active` may find nothing |
| 05 quiz | array of objects | works, warning: index can be outside |
| 06 tabs, 10 dice | (worked) | works |
| 07 accordion | `getElementsByClassName` | works |
| 08 star rating | click on `<span>` | works, through the click layer |
| 09 theme picker, 12 rock paper scissors, 18 wizard | object | works |
| 11 hangman | `createElement` | refused: `guessed.push()` in a handler; works with 26 true/false |
| 13 pomodoro | object | refused: class on `<body>`; works with a `<div>` |
| 14 shopping cart | object | works |
| 15 traffic light | object | works, with the early-tick warning |
| 16 seat picker, 20 connect four | click on `<div>`, `createElement` | works, through the click layer |
| 17 guest list | `submit` | **never**: typed text |

The changed versions are in `test/wild/hinted/` and are tested too. Of the second ten, the calculator (`eval` on a text field) can never work, and the memory game needs `setTimeout`; it works with a timer that stops itself. Of the checker's eight, the settings page sets checkboxes from a button (impossible), and the cart calls a function `remove` in `onclick`, which the browser itself does not do either.

**What would help most now:** lists that grow in a handler (`push`), `setTimeout`, and classes on `<body>`. Each stops one of the 30.

## Added
| Asked for | Done |
|---|---|
| 1. Objects | Everything asked, with `this`, `Object.assign/freeze`, `in`, `structuredClone`. Aliasing as for arrays: by reference, and refused when a replaced object is shared. |
| 2. Number text | `toFixed(0..3)` of any number, exactly; `padStart/padEnd` with fixed arguments; `n / 2, 4, 5, 8, 10 ... 1000` without rounding. |
| 3. Timers | Start and stop in handlers, two timers. Starting one that may already run is refused. |
| 4. DOM reach | Everything asked. `style.x` with a few values becomes a class slot plus a rule that counts like an inline style. Unknown properties and values are refused. |
| 5. Statements | `switch`, `?.`, `for...in`, labels on loops, tables of functions. |
| 6. Hints | About 100 refusals tried as a newcomer. A Reset button that must set controls: the message says it cannot be done. |

Not asked, but the wild apps needed them:
- elements made while the page loads (`createElement`, `innerHTML` with tags) become part of the HTML
- `querySelector('.on')`, `:checked`, `filter` with an unknown length
- page text read back when it is a whole number or one of a few texts
- one click or change listener on an element around the buttons or controls
- `sort((a, b) => ...)`, `reverse`, `at`, `flat`, `typeof`, powers

## Evidence
| Check | Result |
|---|---|
| Random programs with all new features, seeds 600,000 to 605,999, final version with the click layer | 6,000: 0 different, 63 refused (62 of them a listener on `<body>` that also reacts to a `<div>`, refused on purpose) |
| The same before the click layer, seeds 500,000 to 507,999 | 8,000: 0 different, 1 refused |
| Earlier sweeps during the work | about 35,000: 0 different. The very first runs did find two mistakes (timers that never ticked, a crash when an array is replaced twice). |
| `toFixed` as plain arithmetic: middles, their neighbours, prices, quotients | 141,500,000 numbers, 0 different from JavaScript |
| `toFixed` in Chromium: 30 formulas, 300 events | no difference |
| 16 bugs planted one at a time | all found: 15 by the named tests, 10 by 400 random programs |
| The six examples | same number of remembered values and formulas as before (pizza and snake a few fewer) |
| Wild apps in the simulator, up to 400 random events each | no difference |
| In Chromium (`test/differential.js`, 100 events): 15 wild apps, 8 of the second ten, 7 changed ones, 6 of the checker's | no difference in any (the carousel with its 4-second timer: 40 events). The stopwatch, seven of the second ten, six of the changed ones and five of the checker's ran before the click layer was in and were not repeated. |

## Surprises
1. **`Math.round(x * 100)` is not `toFixed(2)`**, in either direction. The exact answer needs only ordinary arithmetic, if the number is cut into two parts first (`src/interp/numbers.js`).
2. **"Is the timer running?" needs no memory.** The program nearly always has a variable for it already. The compiler guesses which (`id`, `running`, a disabled button), checks the guess after every handler, and drops it when it is wrong. That same guess proves that `if (id) return;` prevents a second timer.
3. **The simulator had to learn to build pages** as well. It shares the code that inserts nodes with the compiler, so a mistake there shows only in the browser.
4. The first ten extra apps gave a crash and seven refusals after 20,000 random programs without one. Apps written by people find other things than random programs do.
5. The browser run found what no simulator could: a tap on a disabled button pressed the button next to it, because the disabled one let the finger through. The back end no longer does that.
6. Reading `a || b` as a condition, instead of as a value that is then tested, made one proof possible and formulas shorter.

## Doubts
- **The first tick after a start can be up to one interval early.** The warning says so. In a memory game with an 800 ms pause, the cards can turn back at once.
- `x.y` where `x` can be `null` was an error and is now a warning. JavaScript stops there; the page goes on.
- Two timers due at the same moment can run in another order than in the original. There is a warning, but `test/differential.js` cannot follow two timers, so this was only tried in the simulator.
- `toFixed` is proven up to 500,000,000. There is no warning above that.
- Not handled in one place: comparing two changing texts by order (`a < b`), and a filtered list as arguments (`Math.max(...list.filter(f))`). Both are refused.
- The other agent found a mistake of mine that my tests had missed: variables that only a listener on an outer element uses were not seen as variables. It is fixed, and there is a test for it.
