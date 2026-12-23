# Task 1a: the CSS back end

Built: `src/ranges.js`, `src/emit.js`, `src/runtime.js`. `src/graph.js` and `src/errors.js` were not changed. No code from x86CSS or css-doom was read or copied. All numbers below are from Chromium 159 headless on the shared 2-core machine.

## What it does
- **ranges.js** finds the smallest and largest value of every expression over every possible run, and whether it is always whole. It narrows inside branches, looks at each side of a choice separately (`head + (up ? -8 : 1)`), and knows an event's arguments once it knows the event.
- **emit.js** writes the formulas. Small whole numbers use one variable, others two. Fractions are never stored. Expressions used once are written where they are used.
- **runtime.js** is the prototype's queue, scheduler and memory, rewritten, plus boot, seed, form controls, several listeners per button, and the notice.

## Evidence
Run: `PLAYWRIGHT_BROWSERS_PATH=/tmp/brw node --test --test-concurrency=1 test/ranges.test.js test/emit.test.js test/emit-fuzz.test.js test/runtime.test.js`. Together with the graph tests: 48 pass, 0 fail, about 170 s.

| Claim | Evidence |
|---|---|
| Formulas mean what JavaScript means | 55,000 random expressions per run, 3 sets of values each: 0 wrong. After the last fix, seeds 5000, 20000, 30000 and 40000 gave 460,000 expressions, 1,379,998 compared results and about 102,000 texts, 0 wrong. A third went through fractions. |
| The fuzz can fail | Four planted bugs, all caught: old `clamp` for `<` (65 wrong of 4,832), old `==` (27), rounding the high half down (886), `mod` for `rem` (1,094) |
| Ranges are sound | 4,000 random programs per run, up to 60 events each, every node checked at every step. One extra run of 25,001 other programs: no violation. |
| Snake is fast enough | 8x8, 500 ms, 4x slowdown, 25 s of play: 50 ticks, 49.5 expected, no impossible state |
| Notice | Shown in Firefox 155 and WebKit 26.6, not in Chromium |

Behaviour tests run with JavaScript disabled: mouse, tap, Enter, Space, timer with clicks, checkbox, radio, select, boot, seed (also with `random()` removed or unknown), disabled, hidden, classes, the page's own popover, hostile resets.

### Size of Snake
| Board | Helper variables | CSS | Main-thread time per tick, 1x / 4x |
|---|---|---|---|
| 8x8 | 267 | 74 KB | 69 / 275 ms |
| 10x10 | 413 | 106 KB | 85 / 320 ms |
| 10x10, length without an upper limit | 620 | 182 KB | 116 / 509 ms |

The review counted 1,351 helper variables for its 10x10 prototype. That was a slightly different program (mine is hand-written and limits the length), so read it as a rough comparison.

## Decisions
1. **Split at 1,000,000, not 10,000.** Measured: 999,999 survives storage exactly. Two variables are then exact to about 10^12, so products of two five-digit numbers stay right.
2. **`x == 5` is tested directly** as `style(--x:5)`, and `&&`, `||`, `!` use CSS `and`, `or`, `not` when used once. Other conditions stay 0/1 variables, as asked. This is where most of the saving comes from.
3. **`if()` chains are flattened** on both sides. Chromium rejected plain brackets nested 100 deep (50 worked), so inline depth is limited to 14 for whole numbers and 60 for fractions.
4. **The runtime sits in the first cascade layer with `!important`.** The common "reduce motion" reset (`* { animation-duration: .01ms !important }`) would otherwise erase the memory. Tested.
5. **The notice asks whether the boot event was ever remembered.** With `fallback:true` there is always a boot event, so this works for apps without one.
6. **Seed fallback is the variable's initial value.** Writing `--x:12345; --x:random(...)` does not work as a fallback: a browser without `random()` accepts the second line and then finds it invalid.
7. **Disabled buttons** look like real ones, lose to the page's own colours, and ignore the pointer. They can still get keyboard focus; making them inert would hide a played tic-tac-toe square from screen readers. Disabled checkboxes and selects are inert, because they would change by themselves.

## For the lab notebook
- **One wrong answer in 164,998.** The first full fuzz was clean, so I tried a second seed, and one text was wrong. In `c ? 0 : x`, range analysis had proven the result to be 0 or 1, because `c` rules out the case where `x` is 5. The emitter then treated it as `!c && x` and computed `max(0, x - c)`, which is 4 when x is 5. Being cleverer in one file broke an assumption in another. Fixed, and that seed is now a permanent test.
- **The snake's head would not stay on the board.** Proving 0..63 needs "not both going down and on the last row" to be kept as an open fact until the direction is known. It then still failed, because growth stopped at the wrong numbers; adding "last square of the board" (columns x rows - 1) as a stopping point fixed it.
- **Copying less did not make it faster.** Analysis of 8x8 took 5.5 s. Replacing copied facts with linked ones changed nothing, and limiting depth made it slower. Counting every noted fact against the work budget brought it to about 1 s.
- **Texts can double too.** Shared pieces of text, followed naively, hung the compiler for two minutes. They are now visited once, and refused if the written result is still huge.
- The 8,000-long chain that crashed the prototype's page did not crash here: 7,900 took 1.4 s per click. The cause of the difference is not known.

## For the other tasks
- **Assembler:** put this CSS before the page's own. Remove the original `hidden` and `disabled` attributes where there is a slot. `buttonAttrs` also has entries for form controls (`autocomplete="off"`) and sets `type="button"`, so replace an existing `type`.
- **Additions to the contract:** `emit(..., { prefix })` renames all variables; use it when the page's CSS already has names like `--s1` or `--n2`. The result also has `layout`, which says where each state is stored.
- **Snake example:** write `len = Math.min(len + 1, N)`. Without a limit the length is unbounded, and it and all squares are split.
- **Front end:** warnings for dividing by zero must come from there; ranges ignore NaN and Infinity. `analyse()` can tell whether a divisor may be 0. A `<select>` with `<optgroup>` is not handled and should be refused.

## Known doubts
- The page's own `button:disabled { ... }` rules do not apply to a button disabled by the app.
- Clicking the same button twice within about 60 ms still cancels out (from the review; not changed or retested).
- Pages with a select or radio plus any other event source, or with several listeners on one element, run extra rounds after every event. Correct, but slower; the cost was not measured.
- More than 3,000 state variables are refused, because that is the most I tried. 800 variables with 20,000 helpers crashed the prototype.
- Range analysis takes about 1 s for Snake 8x8, which a playground user will notice.
- Real phones, a visible window, and a random whole-program run in the browser were not tested here. The last is Task 2's job.
- During one test run the system killed a process for lack of memory. My tests all passed, and I do not know whose process it was.
