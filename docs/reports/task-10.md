# Task 10: findings of the final check, and clicks on anything

## Fixes
Every fix has a test that failed before it.

| Finding | Cause | Fix |
|---|---|---|
| **C1** crash with 17 buttons that toggle a class, `every()` over 16 | `count()` asks for some inputs only as a test. When the whole test got too long, `write()` stored the *formula*, which needs those inputs as numbers. | It stores the test itself: `if(test:1;else:0)`. Same mistake looked for elsewhere: a condition or text number held in two halves was read by a name it does not have; it now gets one variable. |
| (found with it) 150 toggles needed 1,639 helper variables | "not button 3, but button 5" was written out for every pair | `graph.js` knows that this is just "button 5": 22 variables |
| **C2** true/false widened to infinity | Rounds were counted for the whole program. A state that first changes after 20 rounds jumped at once. | Rounds are counted per state, and `bool` and `str` states have fixed limits. |
| **C3** `<optgroup>` | `>option:nth-of-type(n)` | Each option carries a mark with its number. |
| **I1** too large numbers | no check | `src/growth.js`: ranges first, then the program is played, always choosing the event that makes the number largest. Warns when a shown number passes 2,000,000,000, or a remembered one 10^12 (up to there memory is exact), within 20,000 events. |
| **I2** `[type]`, `[popovertarget]` in page CSS | attributes we add | `type="button"` was never needed. Rules on attributes that only we add skip our elements, with the same weight. |
| **I3** `*::before`, `dir="auto"` | our elements matched; CSS text does not count for `dir="auto"` | `all: unset` and no generated content on our elements. `unicode-bidi: plaintext` where the text itself is set; a warning where it is deeper. |
| **I4** licences | | `site/dist/licenses.txt`, linked from the playground. The test asks esbuild what is in the bundle. |
| **Rig** and fades | pictures halfway a transition | Both pages end their own transitions and animations before each look. Two more planted bugs: a wrong colour with a transition, and a class that never arrives behind a 9 s fade. Both are found. |
| **New: a finger on a disabled button pressed the button next to it** (found by the final random programs, seed 7) | `pointer-events: none`: the browser finds nothing under the finger and takes the nearest button. In tic-tac-toe, a tap on a taken square could play another. | Removed. The program ignores presses of a disabled button by itself. |
| `*{display:block}` | our `<style>` became visible | hidden |
| Random numbers that repeat | start 74,483 leads to itself | that start is replaced |
| Pages in `data:` addresses, `javascript:` in a refresh or an SVG animation | not looked at | refused |
| `"\0"` | CSS cannot show it | warning |
| npm package | | has the documents, examples and picture that the README links to, tested. `JOURNEY.md` is left out, so that link is dead on npm until `repository` is set. |
| Paths of this machine | | gone from code and documents; some reports still mention `/tmp`. `test/browser.js` now reads **`OFFSCRIPT_PLAYWRIGHT`** instead of `/opt/...`: set it when Playwright is not installed in the project. |

**Compile time.** Range analysis worked everything out again when one counter grew. It now follows exactly what depends on it. First compile in a process: tic-tac-toe 2.1 to 0.75 s, memory 0.45 to 0.3 s. Snake stays at 1.0 to 1.4 s: there everything depends on everything. The check for large numbers costs the calculator 0.15 s.

## Clicks on `<li>`, `<div>`, `<span>`, `<td>` ...
A transparent `<label>` lies over the element. Pressing it presses a hidden button of ours, and from there the old way.

**Why not a transparent button, as suggested:** it takes the focus when it is clicked, so Enter or Space afterwards would press it again. A label does not.
**Why no `position: relative`:** the label finds the outside of its element with CSS anchor positioning. The element, and whatever is placed inside it, stays as it was, and borders are covered.

- A click hits the innermost element, so the model works out each one inside. Only those that react differently get a label; one that does nothing inside one that does something gets a label that catches the click.
- `:first-child`, `:nth-child()`, `* + *` and so on skip the labels, with the same weight.
- Refused with a hint: pictures, links or controls inside, inside a link, `<body>` itself, and a listener around real buttons that also reacts beside them.
- Warned: `:hover` on something under a label.
- **Checked:** two pages with awkward layouts, every pixel of 420 x 600 compared for what a click hits. Differences: single rows at edges, and elements that react the same as what is around them.

**It does not do:** the border of an element that has its own `position`; text that sticks out of round corners; an inline element over two lines is covered as one rectangle; a finger near an edge can pick a neighbour (the browser corrects taps in its own way). The first three are in `SUPPORTED.md`.

**Hit rate now: 15 of the 20 wild apps compile unchanged, 2 more after following the message, 3 can never work.**

## Changes in the front end
`interp.js`: optional `at` and `places` (where a state was last set) for warnings; `settleCovers`. `library.js`, `events.js`: listeners on other elements. Also a crash fixed: variables that only a listener *around* buttons uses were not found.

## Mistakes the checks found in this work
1. The first warning for large numbers fired for the counter and the calculator. Ranges cannot know that a negative number never reaches `* 10`; playing the program can.
2. `Math.max` as a table entry got a third argument, `undefined`, and returned NaN, so a large constant got no warning.
3. Clicking at random points and not in the middle showed that a label must have the round corners of its element (Connect Four).
4. Finishing *all* animations also finished a hand-written page's memory. Animations of variables only are left alone.

## Final results
Chromium 159, 23 December 2026, `PLAYWRIGHT_BROWSERS_PATH` and `OFFSCRIPT_PLAYWRIGHT` set. `src/` is the same in all of them (commit e37a71a and later).

| Command | Result |
|---|---|
| `npm test` | 782 tests, 782 pass |
| `node test/prove.js total calc ttt calculator counter memory pizza tictactoe` | 300 events x 2 seeds each, 4,800 events: no differences, no warnings |
| `node test/fuzz-browser.js --programs 100 --clicks 30 --seed 7` | 100 programs, 0 failures |
| `node test/trace.js snake` | 590 steps, 0 wrong; 289 clicks and 300 ticks, none lost |
| `node test/trace.js snake --slowdown 4` | 578 steps, 0 wrong |

- **The run before this one had 1 failure of 782**, in `runtime.test.js`, "hidden keeps inline, flex and grid". The test was out of date: its hand-written model disabled a checkbox without listing it as a control, and passed only because disabled *buttons* used to ignore the mouse. The front end refuses to disable anything but a button, so no page can get there. The model in the test now lists the control.
- The first run of the random programs found the disabled-button fault above; the result in the table is after the fix.

## What remains
- The limits of the click layer above, and a listener around real buttons that also reacts beside them (refused).
- The warning for large numbers can miss growth that needs a long, special order of events, or that is slower than 20,000 events.
- `:active` rules of the page may now show on a disabled button while it is pressed. Not compared.
- The page's own endless animations are compared standing still, at their start.
- `repository` in `package.json` is for the owner, and with it the link to `JOURNEY.md` on npm.
