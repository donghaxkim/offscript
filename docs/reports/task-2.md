# Task 2 report: the truth machine

## Status
The rig works and is proven on hand-written pages and on the feasibility spike's output.
**It has not judged the real compiler:** `src/index.js` did not exist when this was written.
So `test/fuzz-browser.js` has only been run against a deliberately useless "compiler".

## How it works
`node test/differential.js original.html compiled.html --clicks 300 --seed 1`
(also `--gap --slowdown --watch --no-pixels --no-geometry`; exit 0 same, 1 different)

- Original runs with JavaScript on, compiled with JavaScript off, both in Chromium, same window.
- Both are read the same way, with the DevTools `DOMSnapshot`: DOM plus layout in one atomic picture.
  Counter text comes out already resolved.
- Elements are paired by the shape of the DOM. `<o-...>` tags and empty `<i popover>` are looked through;
  any other extra element is treated as a wrapper.
- Per element: visible text, shown or not, position and size (1.5 px), disabled, checked, selected option,
  18 computed styles. A screenshot comparison at the end (not for timer apps).
- Events: mouse, touch tap, Enter, Space, checkbox, radio, label, select. About 8% go to disabled controls.
- After an event it waits until the pages are equal, then checks that they stay equal.
- `Math.random`: the original gets the compiled page's generator; CSS `random()` is removed from the compiled page.
- Timers: the original's clock is frozen and moved one tick at a time, following what the compiled page shows.
  Ticks are counted against real time.
- Also rejects `<script>`, `on...=` and `javascript:` in the compiled page.
- `fuzz-browser.js`: random small apps, compile, compare, shrink (events, then statements), save to
  `test/regressions/`. Uses `randomProgram` from `test/helpers/programs.js` (front-end author) when present,
  otherwise its own generator. Statement shrinking works only with its own generator; with theirs, only events
  are shrunk.

## Evidence (all run on 2026-12-23)
- `node --test test/differential.test.js`: 19 of 19 pass, about 2 minutes.
  11 planted bugs all fail with a message naming the element: old `clamp` comparison, dropped event,
  off-by-one, class never removed, stale text, hidden element shown, 1234567 shown as 1234570,
  disabled button still usable, leftover script, slow timer, fast timer.
- Spike compiler output, temp copy: `ttt.html` 3 x 200 events, `ttt`, `total`, `calc` 150 events each: no differences.
- Hand-written timer page, 3 seeds, 20 clicks each: 64/64, 62/62, 67/67 ticks. With 4x slowdown: 40/40.

## Blind spots
1. Only what reaches the screen. Wrong stored state shows up only if a later event makes it visible.
2. Flashes: a wrong value shown for a few frames and then corrected is not seen.
3. Events are at least about 110 ms apart. Fast double presses (known to cancel out) are never tried.
4. Hover, focus and active looks, and outlines, are not compared.
5. Styles of generated text itself and of `::before/::after` are checked only by the final screenshot,
   which ignores 1 px shifts and up to 20 pixels. Timer apps get no screenshot check.
6. Timers: clicks are placed 25 to 50% into a period, so click-against-tick races are untested.
   Lost ticks can only be counted if the screen changes; otherwise the report says "not observable".
   Allowance: 1 tick or 2%.
7. CSS `random()` is always stripped, so that path is never exercised.
8. `select` is set by Playwright, not by using the real menu. "Disabled" is inferred from
   `interactivity: inert` or `pointer-events: none`.
9. A compiled page that reshapes the DOM, or wraps with tags that happen to mirror the app's shape, could be
   reported wrongly (as missing elements).
10. Chromium only. No screen reader, text selection or copy.

## For the compiler authors
The rig will report a difference unless a disabled button also *looks* disabled (colour, background, border)
and cannot be focused (`pointer-events: none` alone still lets Enter press it).

## For the lab notebook
- **Taking a screenshot can wipe the memory.** Playwright's `animations: 'disabled'` cancels infinite
  animations, and the compiled page stores its state in paused ones. 60 clicks matched element by element,
  then the final picture showed a freshly loaded app.
- **The same text lands on different pixels** when it is generated content rather than a text node, although
  every box is identical. Exact screenshot equality fails on a correct page.
- `counter-reset: v var(--n)` with `--n` a registered `<number>` of 1234567 showed **0**;
  wrapped in `calc()` it showed **1234570**. Both are silent.
- A planted bug test that only asks "did it fail?" proves little: an early version of the good page had its
  own `inherits:false` mistake and several plants "failed" for that reason. Each plant now names the element
  and property it must be caught on.
- Chromium's `DOMSnapshot` splits one counter string into pieces (`"n="`, `"-42"`); they must be joined.
