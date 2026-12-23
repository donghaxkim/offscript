# Task 8: is a stored state ever wrong on a slow computer?

**After the page has started: no.** In 21 recorded runs, up to 8 times slower, every step was exactly what the model gives, and no state was ever half updated.
**At the start: yes, and it is fixed.** The first drawn frame showed zeros at any speed: "Apples: -3", an empty board, the apple in a corner.

The answer to the question behind it is "neither": the differences in `test/snake-gate.js` need no wrong state, but they are not only the test's timing either. The compiled page handles a waiting click before a tick that was already due.

## Method
`test/trace.js` records all state variables of one compiled page, plus the runtime's own counters, and checks every change against `model.next`. A click is counted when it reaches a button, a tick when the timer's animation is due. The page has no scripts; only the observer has. To see whether the observer matters, each case also ran with a look every 400 ms instead of every frame. There several events fall between two looks, so the checker searches for an order that fits; that is weaker evidence.

Unit tests plant faults in a recording: a wrong variable, half the variables one frame late, memory lost, a wrong first frame, lost clicks, lost ticks. All are found.

## Results
Chromium headless, 2 cores. Command: `node test/trace.js <app> --slowdown N`, and `--every 400 --seed 2` for the runs with few looks. Snake: a player that steers well, with needless presses in between, clicks at least 150 ms apart. The others: random buttons 100 to 200 ms apart.

| App | Slowdown | Looks | Steps checked | Wrong | Clicks: sent / processed / cancelled | Ticks: due / processed / lost |
|---|---|---|---|---|---|---|
| Snake | 1x | every frame | 598 | 0 | 297 / 297 / 0 | 300 / 300 / 0 |
| Snake | 1x | 400 ms | 354 | 0 | 291 / 291 / 0 | 302 / 302 / 0 |
| Snake | 4x | every frame | 604 | 0 | 303 / 301 / 2 | 302 / 302 / 0 |
| Snake | 4x | 400 ms | 330 | 0 | 279 / 279 / 0 | 303 / 303 / 0 |
| Snake | 8x | every frame | 600 | 0 | 312 / 296 / 16 | 517 / 305 / **208** (4 waiting) |
| Snake | 8x | 400 ms | 362 | 0 | 251 / 247 / 4 | 382 / 306 / **72** (4 waiting) |
| Calculator | 4x | every frame | 301 | 0 | 300 / 300 / 0 | |
| Calculator | 4x | 400 ms | 108 | 0 | 300 / 300 / 0 | |
| Tic-tac-toe | 4x | every frame | 291 | 0 | 300 / 292 / 8 | |
| Tic-tac-toe | 4x | 400 ms | 103 | 0 | 300 / 298 / 2 | |

A "step" is one change; with few looks it can hold several events. The snake moved in most ticks (289 of 302 at 4x) and got 32 long.

The table is the last set of runs, with the final checker. Eleven earlier runs (same apps and speeds, and Snake 4x with seed 3) had no wrong step either, with two remarks:
- With few looks at 4x and 8x the Snake player got stuck after a cancelled press and mostly watched a paused game. Those two prove little. Repaired.
- With few looks at 1x the checker reported one fault that was its own mistake: the random start and the start-up event fell in one look. Repaired.

## What is not perfect on a slow computer
None of these is a wrong state, but a user can notice them.

| What | 1x | 4x | 8x |
|---|---|---|---|
| A click handled before a tick that was already due: times, longest gap | 7 to 12, 43 ms | 28 to 34, **619 ms** | 213 to 256, 3.6 s |
| Two different clicks swapped, longest gap | none | Snake none, calculator none, tic-tac-toe 20 to 110 times in 300 clicks, **up to 2.4 s** | 1.2 s |
| Event to stored state, middle / 95% (Snake, every frame) | 64 / 83 ms | 133 / 274 ms | 542 / 3164 ms |

Numbers from all sets, except the runs in which the player was stuck.

- **Order.** When several events wait, the first in the page goes first and timers go last. A button late in the page can be passed again and again while others are pressed. `docs/SUPPORTED.md` says "within roughly 50 to 75 ms". That is only true on a fast computer. **I did not change this**: it is the documented design, and a queue in order of arrival needs more remembered values and more work per event.
- **Same button twice.** Both presses are lost if the second comes before the first is processed. At 4x this happened after 120 to 1,700 ms in tic-tac-toe and once after 164 ms in Snake.
- **8x is too slow for Snake.** Ticks are lost eight at a time, because the timer can hold only 7 waiting ticks. The game then runs slower than it should, by 12% to 40% in three runs.

I did not go back to the failed snake-gate runs, so I cannot say which cause made which one fail.

## The fault and its fix
- **Seen:** the first look read 0 for every variable. A film of the page with JavaScript off showed the same picture, for one frame, so it was not the observer.
- **Cause:** in the first style pass both memory animations start at once. That closes the circle state -> next -> copy -> state, and a browser gives every variable in a circle its registered initial value, which was 0. Evidence: with either animation removed the first frame is right; with the initial value of one variable set, that one is right.
- **Fix** (`src/emit.js`, one field in `src/runtime.js`): states, their helper variables and the counters are registered with their value at the start.
- **Test:** "the first drawn frame already shows the starting state" in `test/runtime.test.js`. It failed before the fix.

## Cost of Snake, no observer, JavaScript off
`node test/trace.js snake --cost [--slowdown 4]`. Main-thread milliseconds per tick:

| | 1x | 4x |
|---|---|---|
| Playing (30 ticks) | **64**, of which style 51 | 241, of which style 208 |
| Paused (20 ticks) | 54, of which style 45 | 209, of which style 181 |

A tick comes every 500 ms, so at 4x half of the time is used. At 8x, twice that is nearly all of it, before any click.

## Changed
- `src/emit.js`, `src/runtime.js`: the fix
- `test/runtime.test.js`: its regression test
- `test/trace.js`, `test/trace.test.js`: new
- `test/snake-gate.js`: says that `test/trace.js` is the authority for slow computers

`npm test` with all of this: 585 pass, 0 fail (it includes `runtime.test.js`, `emit.test.js` and the uncommitted `docs.test.js` of another task). `test/snake-gate.js` itself was not run again.

## For others
- `docs/SUPPORTED.md` (not committed yet, not mine): the two rows about quick presses need the slow-computer numbers above.
- `test/trace.js` does not handle form controls, or pages whose variables get a prefix.
- Slowdown is Chromium's own throttling. No real slow phone was tested.
