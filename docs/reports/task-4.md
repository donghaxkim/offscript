# Task 4: website and playground

**Status:** done, built locally, published nowhere.

`npm run build:site` writes `site/dist/` (not in git). Then open `site/dist/index.html` and `site/dist/playground.html`; both also work straight from disk.

| File | Job |
|---|---|
| `site/src/index.html` | Landing page: ordinary HTML, the unchanged script of `examples/tictactoe.html`, and 25 lines for the slowed-down press. Compiled by offscript. |
| `site/src/check.html` | Small page with one line of JavaScript that says whether JavaScript is on. |
| `site/src/playground.html`, `playground.js`, `worker.js` | The playground. The compiler runs in a worker. |
| `site/src/probe.html` | Compiled at build time; the playground runs it to test the visitor's browser. |
| `site/build.js` | Builds and prints sizes. `REPO` and `SITE` at the top are empty; links that need `REPO` are left out until it is filled in. `SITE` is not used yet. |
| `site/shots.js` | Retakes the pictures in `site/src/img`. Only needed when an example changes. |

## Decisions
- **The first screen is the board.** Its lines run off the edges of the window. Pink, navy and yellow come from the demos.
- **The page does not show whether JavaScript is on.** It cannot know, so it says that and links to `check.html`.
- **CSS excerpts are taken from the compiled pizza demo during the build.** The build fails if a line is gone, and a test checks that each excerpt really is in the demo.
- **The explanation of memory is itself a compiled app.** One press, four steps, with the real order: new value, copy, put back. It is a model of the mechanism, not a readout of the page's own variables.
- **The browser message in the playground is based on a test,** not a feature list: a small compiled page starts up in a corner, and its own notice tells.
- **Safety of links.** Code from a link goes to the worker (which analyses it and never runs it) and to a `sandbox=""` frame. The original runs only after a click, in `sandbox="allow-scripts"`, and a new link withdraws that. Unpacking stops at 1 million characters.

## Evidence (Chromium 159, headless, this machine)
- `test/site.test.js`: 13 of 13. A full game (win by a fork, board stays frozen, new game) with JavaScript off; no `<script` or `on...=`; excerpts and links are real; no sideways scroll at 360 px; all six examples compile in the playground; popover buttons work in the `sandbox=""` frame; error line, marking and jump; undo; link round trip; download; hash source not run; damaged and oversized links.
- Landing page against its own original, `test/differential.js`, 300 random events, seed 7: no differences. Run once by hand, not in the test file.
- Firefox and WebKit builds, by hand: compiled pages show their notice, the playground compiles and shows its message. One Firefox run hung for over a minute without a known cause; a second run of the same pages took seconds.
- Screenshots reviewed at 1280, 1920, 768 and 360 px, over three rounds.

## Bugs the tests found in the playground
1. A result for older text could arrive during the typing pause and switch Download back on, so it saved the previous page.
2. After opening a new link, the old original kept running until the next compile.
3. Undo and the first Tab started at the end of the text.

## Compiler problems found
None on these pages. The landing page compiled at the first attempt, without warnings. Two hints could be better:
- `b.onclick = ...` on an undeclared element id is refused with a good hint, but this style is common in small pasted apps.
- `price = 9.99` with `toFixed(2)`: the hint says `Math.round(x)`. "Count in cents" would help more.

Of 11 small apps written to imitate what people may paste, 5 compiled (tabs, countdown timer, rock-paper-scissors, an empty page, a page without a script) and 6 were refused, each with line and hint. Only compiling was checked, not their behaviour.

## Doubts
- Fonts: no fonts are loaded. "Arial Black" is on Windows and macOS; Android will show a heavy Roboto. Only seen with this machine's fonts.
- The links to GitHub could not be opened from here (403 by the proxy). The address of Pretext is from memory, not from the research. Handwired has no link. Check both by hand.
- The steps for Chrome's site settings were not checked in a real Chrome window.
- The page says the agents kept a notebook "of every decision". The link appears once `REPO` is set.
- Code that someone chooses to run with "Run the original" can still use the network or loop forever inside its frame.
- Pictures are PNG, about 0.7 MB together, loaded when scrolled to.
