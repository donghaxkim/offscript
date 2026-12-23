# Final independent check

Checked: commit 05e1dbe, packed tarball `offscript-0.1.0.tgz`, Chromium 159.0.8154.112 headless on Linux, 23 December 2026. The checker built none of it.

## Verdict: NOT ready for the owner's gates

Two compiler crashes hit ordinary small apps, and a `<select>` with `<optgroup>` gives wrong results without any message. The launch asks people to "paste your own small app", and the promise is "it does the same, or it refuses". C1 to C3 break both. Fix those three and I1 to I4, then the gates can start.

## Hit rate

Eight apps, written as ordinary JavaScript before looking at the tool's limits. "Same" means 220 random events in `test/differential.js` without a difference.

| App | First try | What happened | End result |
|---|---|---|---|
| Rock paper scissors (direct DOM updates, dataset) | **ran** | | same |
| Tip calculator (`let` + `render()`) | refused: `toFixed` | Right line. The hint in the error (`Math.round`) loses the cents; SUPPORTED.md has the useful answer | same, after a rewrite in cents |
| Tabs + accordion | refused: `.parentElement` | Right line. The hint lists supported properties but no way out; SUPPORTED.md does not mention it | same, using an index |
| Settings (checkboxes, select, theme on a wrapper) | refused: object literal | Right line, useful hint | same, but the Reset button can no longer reset the controls |
| Quiz with score | refused: array of objects | Right line, useful hint | same; one array-bounds warning |
| Cart (inline `onclick`) | refused: function called `remove` | Right line, very good hint | same |
| Lights Out 5x5 | **compiler crashed** (C1) | No line, no hint | same, only after I guessed that `every()` had to become a counting loop |
| Pomodoro (`setInterval`) | refused: `padStart`, then a timer started in a handler | Both hints useful | **compiler crashed** (C2); no workaround found |

- First try: **1 of 8**
- After following hints or SUPPORTED.md: **5 more**, one of them with a feature lost
- Crashed: **2 of 8**. One ran after a guess, one never ran
- None was silently wrong

## Critical

### C1. Crash: 17 or more buttons that each toggle a class
```html
<!DOCTYPE html><body>
<button class="c">1</button> <!-- 17 of these -->
<script>
document.querySelectorAll('.c').forEach(b => b.onclick = () => b.classList.toggle('on'));
</script></body>
```
- Expected: a page, or a refusal with a line. Got: `This is a mistake in offscript ... TypeError: Cannot read properties of undefined (reading 'text')` at `src/emit.js:224`. The playground says "The compiler itself broke on this page."
- 16 buttons work; 17, 18, 20, 25, 40 and 150 crash. Also with an accordion, and with a boolean array plus `toggle('on', g[i])`. Disabling or hiding 40 buttons works.
- Same crash without classes: `g.every(x => x)` on an array of booleans. It compiles at 12 elements and crashes at 16.
- Cause, from reading: `count()` asks for some inputs only as conditions. `write()` then finds the test longer than `LONG`/`DEEP` and calls `store()`, which needs those inputs as values.
- Any 5x5 grid is likely to hit this.

### C2. Crash: a boolean flipped in a timer that also drives a class
```html
<style></style><h1 id="mode">x</h1><button id="start">s</button><button id="reset">r</button>
<script>
let seconds = 1500, running = false, onBreak = false;
const modeEl = document.getElementById('mode'), startBtn = document.getElementById('start');
function render() { modeEl.classList.toggle('onbreak', onBreak); startBtn.textContent = running ? 'Pause' : 'Start'; }
function tick() { seconds--; if (seconds < 0) { onBreak = !onBreak; } }
startBtn.addEventListener('click', () => { running = !running; });
document.getElementById('reset').addEventListener('click', () => { render(); });
setInterval(tick, 1000);
</script>
```
- This is an automatic reduction of the pomodoro app, with the markup tidied by hand.
- Got: `TypeError: Cannot read properties of undefined (reading 'startsWith')` at `src/classes.js:44`.
- Cause, confirmed with a debug print: range analysis widens the 0/1 state to `[0, Infinity]`, so it is stored in two variables, and `variable()` in `emit.js` returns `undefined`.

### C3. Silently wrong: `<select>` with `<optgroup>`
```html
<p id="o">-</p>
<select id="s"><optgroup label="G"><option>one</option><option>two</option></optgroup><option>three</option></select>
<script>const s = document.getElementById('s');
s.onchange = () => { document.getElementById('o').textContent = s.value + ' ' + s.selectedIndex; };</script>
```
- Choose "three". Expected `three 2`, got `-`. No warning. With a preselected option inside a group, the change handler also fires on load.
- `src/runtime.js:79` matches `>option:nth-of-type(n)`, which cannot see grouped options.
- **Already known**: `docs/reports/task-1a.md` line 52 says optgroup "is not handled and should be refused". Nobody did it, and SUPPORTED.md does not mention it.

## Important

### I1. Silently wrong above 2,147,483,647
`let n = 1; b.onclick = () => { n *= 7; out(n); };` Expected `9805926501` (after 14 random events on ×7 and ×3 buttons), got `2147483647`. The CLI reports "Warnings none". With `m = 1000000; m = m * m`, one click is enough: expected `1000000000000`.
README and SUPPORTED.md admit this, but PLAN.md says "Never silently wrong ... Known precision or size risks are warnings", and the site says "It does not guess". Warn at least when a value grows by multiplication, or refuse to show it.

### I2. Silently wrong: CSS that looks at `type` on buttons
The compiler adds `type="button"` to buttons, so `button:not([type]) { background: yellow }` stops matching (expected yellow, got the default grey) and `[type=button] { background: tomato }` starts matching. `[popovertarget]` rules match too. No warning.

### I3. Silently wrong: universal pseudo-element rules, and `dir="auto"`
- `*::before { content: "." }` prints about 21 extra dots, one per wrapper element. `body *::after { content: "x" }` does the same. (`content: ""` is fine.)
- `<div id="t" dir="auto">` with app-set Hebrew text: the original aligns right, the compiled page aligns left with the punctuation on the wrong side. Explicit `dir="rtl"` is fine.

### I4. The website ships dependencies without their licences
`site/dist/playground.js` bundles acorn (MIT), parse5 (MIT) and entities (BSD-2-Clause). `site/build.js` sets `legalComments: 'none'`, and no licence file is copied to `site/dist`. All three licences require the notice to travel with copies. Add a `licenses.txt`. The npm tarball is not affected; it does not bundle them.

### I5. Claims that are wrong or stale
| Where | Claim | Fact |
|---|---|---|
| README, "How it is tested" | 586 of 586 pass | My run: 585 of 586. `join.test.js` "rules for every element: colour, font and transition" failed on a mid-transition colour (alpha 0.996), then passed 3 of 3 alone. It is the known fade flakiness, now in `npm test` as well |
| README intro, SUPPORTED.md intro, site | It stops, names the line and says what to write instead | Not in C1, C2, C3, I1, I2, I3 |
| SUPPORTED.md | "The few cases where a page can still differ are listed" | optgroup, `[type]`, universal `::before`, `dir="auto"` are not |
| PLAN.md Part 3 | "Every example is checked against the original JavaScript (exact count and command in the README)" | Pizza and memory do not pass the published command. The README says so; PLAN.md and task 3 do not |
| HOW-IT-WORKS, question 3 | Refuses to deliver a page with a `javascript:` link | True for links. `<meta http-equiv="refresh" content="0;url=javascript:...">` and `<iframe src="data:text/html,<script>...">` pass through (I did not test whether they execute) |

## Minor

- `fs[n]()` with an array of functions: "`fs[n]` is undefined, not a function". It is not undefined; choosing a function by a changing index is just unsupported.
- `addEventListener('click', f, false)` is refused. This old style is common, and `false` changes nothing.
- `*{display:block}` and `*{all:unset}` push the page down by almost 5,000 px, probably because the large `<style>` becomes visible. The original shows its style too, but it is tiny.
- Out-of-range reads, division by zero and `:empty` do differ, as their warnings say. So the promise is really "the same, a warning, or a refusal". LAUNCH.md section 6 should say that.
- One of the 99,991 states of the random generator maps to itself: `Math.random()` would then repeat forever. The rest fall into 10 cycles of 9,999.
- `"\0"` in a text shows as U+FFFD.
- `dataset.constructor` gives an empty text; the original shows a function.
- Tarball: the README links to `docs/`, `examples/` and `JOURNEY.md`, which are not packed, and `package.json` has no `repository`. Those links would be dead on npm.
- Personal paths: none in the tarball or in `site/dist`. In the repository, which will be public: `/home/claude/...` in PLAN.md, `docs/research/technical.md` and `docs/reviews/plan-review.md`; `/opt/npm-tools` in PLAN.md and `test/browser.js`; `/tmp/brw` in several reports and `launch/footage/record.js`.
- Opening a shared playground link renders its page at once. Scripts are blocked, but by design its images and CSS can still load from elsewhere. Not tested.

## Checked and found fine

- **README steps** in a clean copy: install, compile, `build:site`. All sizes in the table match. The tarball installs and runs; 22 files, no junk, no secrets found.
- **JavaScript** (40 random events each, no difference): evaluation order, compound assignment with side effects, shadowing, hoisting, casts, truthiness, aliasing, loops with `break`/`continue`, early return, defaults, several handlers on one button. 130 events each: fractions, large modulo, two linear congruential generators, a loop that changes its array.
- **Refused properly**: number/text mixing, `NaN` paths, `arr[-1]`, `fill` with a shared array, `event.target` with inner elements, submit buttons, `showModal()`, classes on SVG shapes, `<select multiple>`.
- **Pages** (24 events each, no difference): sibling, `:nth-child`, `:has`, nesting, `@layer`, `@media`, container and style queries, variables named `--s1`/`--p1`, flex and grid bodies, sticky, tables, lists, forms, own popover, dialog, details, nested buttons, `* + *`, `!important` animation resets, 0 buttons, empty script. Dark mode and print pictures identical for three pages.
- **Security of the output**: 26 attempts through text, class names, CSS strings, comments, templates, SVG, MathML, `noscript` and data blocks. No live script or handler in the page itself (exceptions in I5), no way out of the source comment, and the source came back unchanged every time it compiled.
- **Playground, by reading**: the compiled page goes into `sandbox=""`, the original only runs after a tick in `sandbox="allow-scripts"` without same-origin, a new link withdraws that, and unpacking is capped.
- **Copied code**: every sequence of 9 tokens in our source and demos against x86css, css-doom, cssDOOM, css-turing-machine and zero-js. The overlaps I looked at (the first 14 per project) are standard boilerplate such as `@property` syntax and `<head>` markup. No sign of copying.
- **Site** at 360 and 1280 px, JavaScript on and off: no errors, failed requests or sideways scroll. `<script` is found 0 times in the landing page and all six demos. The game works by keyboard with JavaScript off. The first screen is clear.
- **Links**: relative links in the documents exist. dev.to, lyra.horse, nodejs.org and patrickbrosset.com answer 200. GitHub returns 403 from here; `chenglou/handwired` was seen in a stored copy. The owner should click the GitHub links.

## Not checked
Real Chrome or Edge, phones, a screen reader, the wording of Chrome's settings, and figures from the research (such as the 275 points). Snake and the other examples on a slowed-down computer were not rerun.

## Finished after the first save

- Firefox and WebKit, JavaScript off: the compiled rock-paper-scissors page shows the notice in both. In Firefox the app's own text ("Pick one!") is missing too.
- `node test/trace.js snake`: 0 faults in 601 transitions, 300 of 300 ticks and 300 of 300 clicks handled.
- `node test/prove.js tictactoe calculator --seeds 9`: 300 events each, no differences.
- The C1 and C2 reproductions above were compiled exactly as written (with 17 buttons for C1), and both crash.
