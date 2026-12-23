# Task 1c: joining the two halves

**Status.** `compile()`, the command line and the page assembly work. All nine apps compile without warnings. Eight match their originals for 300 events x 2 seeds. **The Snake gate at 4x slowdown is not passed: it failed in several runs, and not all of those failures are explained.**

## Built
| File | Job |
|---|---|
| `src/index.js` | `compile(html, options) -> { html, report }`, synchronous, no Node imports (bundled and run without Node globals in a test). `bytesGzip` is `null`; the command line fills it in. Also exports `originalSource(compiledHtml)`, which gives the embedded original back exactly. |
| `src/assemble.js` | CSS order, marks, text holders, wrappers, free names, source comment, check of the finished page |
| `bin/offscript.js` | command line: `-o --report --no-fallback --no-source --help --version`, `-` for standard input, refuses to overwrite its input |
| `test/prove.js`, `test/snake-gate.js` | the long runs; Snake with a player that plays well |
| `test/compile.test.js`, `cli.test.js`, `join.test.js` | tests; only the last needs a browser |

Changes elsewhere: `emit` takes `key` and `track` and returns `stateVars` and `wrapper`; `classes.js` takes `key`; `ranges.js`, `runtime.js`, `library.js`, the rig and `test/browser.js` as described below.

## Results
| What | Command | Result |
|---|---|---|
| total, calc, ttt, calculator, counter, memory, pizza, tictactoe | `node test/prove.js total calc ttt calculator counter memory pizza tictactoe` | 300 events x seeds 1 and 2 each, 4,800 events: no differences, no warnings (1) |
| Random programs | `node test/fuzz-browser.js --programs 100 --clicks 30 --seed 1` | 100 programs, 0 failures (1) |
| Snake 1x, random clicks | `node test/prove.js snake --events 300` | seed 1: 237 clicks (63 skipped by the rig), 634/634 ticks, no differences (1). **Seed 2: not finished**, I stopped it to repair the rig |
| Snake 1x, good player | `node test/snake-gate.js --ticks 100 --slowdown 1` | 100 clicks, 100/100 ticks, snake 16 long, no differences (2) |
| **Snake 4x, good player** | `node test/snake-gate.js --ticks 100 --slowdown 4` | **2 of 4 runs passed, 2 failed** (2; the first run used `--ticks 130`), see below |
| Snake 4x, random clicks | `node test/prove.js snake --events 60 --slowdown 4` | **not finished** |
| Reload, back, second visit | `test/join.test.js` | pass |
| `npm test` | | 580 tests, 580 pass, 0 skipped, 8 min 20 s, one file at a time (includes `test/docs.test.js`, a not yet committed file of another task) |

(1) Run before the last change to the rig. That change also swaps the order of the two clicks for apps without a timer (compiled page first). These long runs were not repeated after it.
(2) Run with the rig as committed.

`PLAYWRIGHT_BROWSERS_PATH=/tmp/brw` for all. Chromium only: Firefox and WebKit did not start in my runs, so the notice was seen only in Chromium with the boot event removed.

## Snake at 4x: what happened
All runs below use the rig as committed.

| Version | Run | Clicks | Ticks | Result |
|---|---|---|---|---|
| Real Snake | 1 (130 steps) | 96 | 210/210 | **fail**: finished picture of tick 42 never seen |
| | 2 | 84 | 153/154 | pass |
| | 3 | 83 | 161/162 | **fail**: tick 40 never seen |
| | 4 | 80 | 165/166 | pass |
| Colour fades removed (`--no-fades`) | 1 | 41 | not recorded | **fail**: a different game state |
| | 2 | 71 | not recorded | **fail**: a different game state |
| | 3 | 98 | 115/115 | pass |

- **Real Snake:** after the repair the game state never differed and ticks were not lost beyond the rig's allowance of 1 (2%). In two runs one picture was never seen. I guessed that the 0.15 s fade hides it while the page catches up. The runs without fades were meant to test that and do not settle it.
- **Without fades** two of three runs ended in a different game. Late clicks (item 7 of the rig list) are a possible cause: they still happen at 4x, and one late click changes the whole game. I did not keep the lines that would show whether a late click came just before, so **a real fault in the compiled page at 4x is not excluded**.
- Before the repair three 4x runs ended in a different game. In the two that I timed, the last click had crossed a tick.
- **Next step:** `node test/snake-gate.js --ticks 100 --slowdown 4 --no-fades --log`, and look for "arrived after the next tick" at the failing step.
- Until then, do not claim that Snake is exact on slow computers.

## Bugs found by the join
| Bug | Cause | Fix |
|---|---|---|
| Compiling tic-tac-toe did not end within two minutes | Range analysis followed conditions with shared parts again at every level, with a fresh budget each time | Work inside nested choices counts; at most 250 facts per expression. Regression test |
| `:first-child`, gaps and grid rows of the page disturbed | The notice stood among the page's own elements | Notice is a fixed bar at the bottom, outside a new wrapper `o-b` |
| Text could get the wrong colour with a rule such as `* { color: gray }` (found by reasoning) | The rule also matches our elements | Our elements inherit text styles with `!important`, tested |
| A button with `form="..."` outside its form was accepted | Only parents were checked | Error, tested |
| `:last-child` and `+` changed when scripts vanished | Scripts count as elements | An empty `<template>` stays, only when the CSS may count |

No wrong formula or wrong stored state was found in the examples or the random programs.

## Bugs found in the rig
Each of the first five has a regression test, and the planted-bug tests are kept.
1. It judged `disabled` on buttons inside hidden parts, which have no computed style.
2. When several equal ticks were waiting it stopped following, so Snake got **0 clicks and still said OK**.
3. It let a whole wrong tick pass if the next one was right. It now reports ticks it never saw. This made the rig stricter.
4. It photographed the original at the first moment of a CSS transition. Transitions of the original now end first.
5. It set lists to the option already chosen, which no person can do.
6. Keyboard tries on a disabled button scrolled only one page. (Tested.)
7. With a timer it clicked the original first, then the slow page. The second click could arrive after the next tick, so the two pages got different orders. Now the compiled page goes first, between ticks, and late clicks are listed. No regression test for this one.

## Speed
| | Before | After |
|---|---|---|
| ranges, ttt fixture | over 60 s, stopped | about 0.3 s |
| ranges, tictactoe | not measured with the old code; 28 s with a first partial fix | about 1.3 s |
| ranges, snake | about 0.3 s | about 0.3 s |

Whole compile, first run in a process: snake 1.0 to 1.4 s, tictactoe 1.8 to 2.7 s. **"Well under 1 s" for Snake is not reached.** The profile is flat, with no cheap win left.

## Sizes (bytes)
| App | In | Out | Compressed | Without source and notice | State | Helpers | Longest chain |
|---|---|---|---|---|---|---|---|
| counter | 1801 | 21004 | 4001 | 17899 | 2 | 0 | 1 |
| calculator | 4344 | 36913 | 6546 | 31237 | 7 | 13 | 5 |
| tictactoe | 5702 | 72338 | 11000 | 65310 | 27 | 225 | 34 |
| pizza | 11546 | 48347 | 8711 | 35480 | 9 | 13 | 7 |
| memory | 4975 | 78014 | 11776 | 72165 | 31 | 208 | 13 |
| snake | 7037 | 124941 | 15507 | 116596 | 73 | 273 | 9 |

## Seen by eye
Side by side at 360 px: calculator, pizza, tictactoe, memory, snake; at 1200 px: pizza. No visible difference, focus rings included. Pictures of the others were made but not looked at. Disabled buttons were compared by the rig (colours, opacity), not in a picture.

## For the lab notebook
- The first comparison of the compiled fixtures, counter and calculator matched at once. Most later failures were in the measuring tool.
- "OK: 0 events" was the most dangerous result: a pass that tested nothing.
- I expected `transition: all` to smear the stored numbers. Frame by frame, it does not in Chromium 159.
- The embedded source writes `<script` as `&lt;script`, so searching the page source for `<script` finds nothing.

## Doubts
- The 4x Snake gate, above.
- A disabled button can still get keyboard focus (decision of 1a). The original's cannot.
- Pages are always written as UTF-8, and say so.
- CSS in other files is not rewritten; there is a warning when classes change.
- `<iframe srcdoc>`, shadow DOM and `<frameset>` are refused.
