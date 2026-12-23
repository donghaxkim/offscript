# Task 3 report, part 1: the original apps

**Status:** six apps written and tested as ordinary JavaScript. **Nothing has been compiled yet**: the 300-click comparison, "no warnings" and the Snake speed gate belong to part 2.

| App | JS lines (without blanks) | What the test plays |
|---|---|---|
| counter | 6 (5) | add, subtract below zero, reset |
| calculator | 71 (61) | 17 key sequences: chaining, negative results, truncation, 8-digit limit, overflow, divide by zero |
| tictactoe | 87 (79) | a win, a loss and a draw with the score kept; clicks on taken squares and after the end |
| pizza | 59 (53) | total, deal, delivery, toppings drawn, receipt, limits of the quantity |
| memory | 64 (59) | shuffle, mismatch stays up, whole deck solved, same card twice |
| snake | 96 (86) | starts paused, U-turn refused, eats, wall, pause, restart, bites itself |

Command: `PLAYWRIGHT_BROWSERS_PATH=/tmp/brw node --test test/examples.test.js`: 13 tests, 13 pass. Six of them also check that nothing external is loaded and nothing overflows at 360 px. Screenshots at 360x740 and 1200x800 were reviewed and the designs revised twice. Emoji and fonts were only seen with this Linux machine's fonts.

## Decisions
- **Tic-tac-toe** wins, blocks, then prefers centre, corners, edges. Over every possible game: 12 player wins, 127 draws, 350 losses. The player wins with a fork (for example top left, bottom right, bottom left, middle left).
- **Snake** stores remaining life per square (0 to 64), head x and y, wanted and last direction, length, apple. Moving is "head square = length, every other square minus one". `clamp` bounds the head and also detects walls. If a new apple would land on the snake, none appears and the next tick tries again: one random number per tick, no search.
- **Memory** turns a mismatched pair back on the next click, so no `setTimeout`. It shuffles at load, so it needs the boot event.
- **Pizza** draws its toppings in CSS; classes switch the layers on.
- CSS avoids what the class rewriter may refuse: no two toggled classes in one selector, no `:not()`/`:has()` on a toggled class, no toggled class inside `@media`, no `[hidden]` rule, no `display` on elements that get hidden.

## Things for the compiler to handle
1. `calculator`: `Math.trunc(stored / shown)` is only reached when `shown !== 0`. It must not raise the divide-by-zero warning.
2. `calculator`: the product can reach about 10^16 before it is compared with `MAX`; only the comparison matters then.
3. `calculator`, `counter`: `digit()` is bounded by an `if`, not by `Math.min`; the counter is not bounded at all.
4. `snake`: about 197 class writes per tick. If the 4x slowdown gate fails, drop the separate `head` class first.
5. `snake`: `let length, x, y;` without values, set by `restart()` at load.
6. `pizza`: `const $ = id => document.getElementById(id)`, `forEach` over a state array, `hidden` in the HTML at start, `autocomplete=off` already present.
7. `counter`: `onclick="change(-count)"` has an argument that depends on state.
8. `for (const i of line)` over an inner constant array; early `return` inside `for...of`; `textContent` on an element inside a button.
