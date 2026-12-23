# Plan review

Reviewer: an independent AI agent that did not write the plan. 2026-12-23.
Experiments: `/home/claude/review-tmp` (`e1.js` to `e10.js`), headless Chromium 159, compiled pages with `javaScriptEnabled:false` (exception: `e8.js` turns it on, only to observe frames). "Tested" = I ran it. "Reasoned" = I did not.

## Verdict: BUILD WITH CHANGES

The architecture holds. Every risky runtime assumption I tried works, several better than the plan expects. The danger is elsewhere: the reference code gives silently wrong answers for common JavaScript, and the planned tests would mostly miss it. Fix C1 to C4 in the plan before Task 1 starts.

### What I tested

| Assumption | Result |
|---|---|
| Runtime with every wrapper `display:contents` | Works. 60/60 clicks on each of 3 apps by mouse and by Enter; 40 more at 55-130 ms gaps |
| Toggled classes via `@container style()` | Works, including a user's 1 s transition and descendant rules |
| Click source inside a hidden parent or a form; page with its own popover | Works, once the hide rule is scoped (I4) |
| Checkbox and select in the same queue | Works, including select + checkbox + click back to back |
| Strings by id, templates with several counters, quotes, `</style>`, emoji | Works |
| Displayed state seen frame by frame, 12 clicks | No wrong intermediate value |
| Snake, 10x10, within 1,500 temporaries | Fits: 1,351. Correct. Speed is the real limit (I6) |
| Free-running animation for randomness | Works but wasteful; a much better way exists (I1) |

---

## Critical

### C1. Comparisons and truthiness are wrong in the reference code (tested)
`clamp(0, b - a, 1)` is only right for whole numbers. In Chromium `0.3 < 0.5` gives `0.2`, and `0.5 == 0.3` gives `0.8`. The `style(--t:1)` test then fails and the else-branch runs. `Math.random() < 0.5` would hit this at once. Also `n ? 'yes' : 'no'` with n = 5 gives "no", because 5 is not 1.

Tested app: `if (n/4 > 0.5) m++` for 5 clicks. JavaScript: m = 3. CSS: m = 0.

**Change.** Use these (correct on 2,998 random nested whole-number expressions; `<`, `<=`, `==` also checked on fractions):
```css
a < b    max(0,sign(b - a))
a <= b   calc(1 - max(0,sign(a - b)))
a == b   calc(1 - abs(sign(a - b)))
```
The interpreter must convert every condition to 0/1 (`x != 0`; for strings, "is not the empty string") before `sel`, `not`, `&&` or `||`. `a && b` and `a || b` must still return the operand's value, not 0/1.

### C2. A fraction must never be stored in a variable (reasoned from the tested 6-digit rule)
Registered numbers keep 6 significant digits, and splitting only protects whole numbers. A shared fraction such as `total / 3` loses digits, and a later `floor` can be off.
**Change.** `ranges.js` returns `{min, max, isInt}` per node. The emitter inlines every non-integer node up to the operation that makes it whole. If inlining passes a size limit, throw `CompileError`. Any node without a proven range is split.

### C3. The tests would not catch emitter bugs (reasoned)
The 2,000-program fuzz compares `evaluate(graph)` with JavaScript, so it never touches generated CSS. C1 lives in the emitter. Only 60 browser programs would exercise it.
**Change.** Add a static emitter fuzz: put thousands of expressions on one page, one element each, and compare `getComputedStyle` with `evaluate`. I ran 2,998 expressions in 163 ms, so 50,000 per run is affordable. Include fractions, negatives, values around 99,999, 10^6 and 2x10^9, and string selects. Also:
- compare **state and visible text** after every click, not visible results alone;
- seed at least five known bugs (for example the old `clamp` comparison) and require the suite to fail on each.

### C4. "Derived" page writes contradict "never silently wrong" (reasoned)
The plan treats any view function as derived from state, then accepts that a handler which forgets `render()` shows different text and only warns. It also says "both must match the original".
**Change.** Derive only when proven; otherwise store the slot as hidden state.
- Track one symbolic flag per view function. Assigning a state variable that the view reads sets it to 0; calling the view sets it to 1.
- The view is derived only if it runs at load after the last top-level change, and the flag folds to 1 at the end of every handler.
- Otherwise its slots become stored state, starting from the text already in the HTML.

This is always right and needs no warning. Replace Review-focus item 1.

---

## Important

### I1. Randomness: use CSS `random()` as a seed; drop the free-running animation (tested)
Chromium 159 supports `random()`. The value stays fixed while the page is open and changes on each load. Three loads gave three different seeds, and the generator then matched its expected next value each time.

Idle cost on tic-tac-toe: smooth animation 39% of the main thread; 250 ms steps 4.7%; seed 0%.
```css
@property --seed{syntax:"<number>";inherits:true;initial-value:0}
.A{--seed:12345;--seed:random(--offscript,1,99990,1);
   --s_seed:var(--h_seed,var(--seed))}
@keyframes hold{0%,100%{--h_seed:var(--c_seed,var(--seed))}}
/* step, tested: seed = (seed*1103 + 12345) % 99991 */
```
The first Chrome version with `random()` was not checked. **Compiler rule:** a browser without it must still work, with the fixed seed; test that by removing the line.

### I2. Top-level `Math.random()` would freeze at compile time (reasoned; mechanism tested)
"Runs top-level code for real" means `shuffle()` at load gives every visitor the same deck. This breaks `memory`.
**Change.** Either make it a `CompileError` with the hint "shuffle inside a New game button", or run it as a boot event. The boot event works:
```css
@keyframes boot{to{--pb:1}}
.K{animation:boot 1ms 50ms both step-end}   /* merge with timer animations: one animation list */
/* add an odd weight * var(--pb) to --D0, and queue it like any source with --n_q:1 */
```
I recommend the boot event: I3 needs it too.

### I3. The browser message needs a working-memory check, not feature detection (tested)
WebKit supports `if()`, so `@supports` cannot separate it. Use the boot flag:
```css
@keyframes nshow{to{visibility:visible}}
.N{visibility:hidden;animation:nshow 1ms 1.5s forwards}
@container style(--s_boot:1){.N{display:none}}
```
Chromium never showed it. WebKit and Firefox did, by 2.5 s.

### I4. Selector rewriting is under-specified (all CSS below tested together)
- **Specificity.** Replacing `.on` with an id changes which rule wins. Add `data-k="c1"` to the element and replace `.on` with `[data-k~=c1]`: same specificity as a class. Leave the rule where it is.
```css
@container style(--s_on:1){.card[data-k~=c1]{...}}
```
- **`body > x`** becomes `body :where(.A) > x`, with no added specificity.
- **Hidden switches** go directly inside `.K`, before `.D1`, so they do not break `:last-child`. Hide only those: `.K>i[popover]{display:none!important}`. The spike's `[popover]{...}` rule kills the page's own popovers.
- **`hidden`** must not become `display:none/block`. That breaks inline and flex elements. Use a first layer that author CSS can override, as in real HTML:
```css
@layer offscript{@container style(--h3:1){[data-k~=e3]{display:none}}}
```
- **Wrappers:** `.K,.D1,...,.D15,.F,.G,.H,.A{display:contents}`. Use an unusual tag, not `div`, so `div{...}` rules miss them (reasoned).
- **Out for v1:** toggling classes or styles on `body` or `html` (they sit outside `.A`). Dark mode does this often, so the error should say "put the class on a wrapper inside body". Also decide `:not(.on)`, `:has(.on)` and one selector with two toggled classes: support with tests, or reject.

### I5. Listeners in loops can multiply the program (tested)
`cells.forEach((c,i) => c.addEventListener('click', () => play(i)))` creates 9 closures. If each is a separate event, tic-tac-toe grows from 444 to 2,596 temporaries.
**Change.** Group listeners by syntax node, and turn captured constants that differ into `a0..aN`. State this in the interface. Args may be strings (stored as ids), `this`, `event.currentTarget` or `dataset` values. Clicks on non-`<button>` elements need a rule: I suggest an error with the hint "use a button".

### I6. Snake is limited by speed, not by count (tested)
All rows are 20 to 25 s runs with state compared about every 130 ms.

| Board | Split numbers? | Tick | CPU slowdown | Ticks / expected | Mismatches |
|---|---|---|---|---|---|
| 10x10 | yes | 300 ms | 1x | 67 / 66.8 | 0 |
| 10x10 | no | 300 ms | 1x | 67 / 66.9 | 0 |
| 8x8 | no | 200 ms | 1x | 100 / 100.1 | 0 |
| 6x6 | no | 300 ms | 4x | 67 / 67.1 | 0 |
| 8x8 | no | 300 ms | 4x | 61 / 67.2 | 5 |
| 10x10 | no | 500 ms | 4x | 50 / 50.2 | 0 |
| 10x10 | **yes** | 300 ms | 4x | **16 / 67.5** | 10 |

Mismatches at 4x may partly be clicks still waiting in the queue, because my harness checked after 130 ms; I did not separate the two. The lost ticks are real. The last row came from an earlier harness version without a warm-up wait.

**Change.** Range analysis is essential: Snake must compile with no split values except the seed product. Gate: zero lost ticks and zero mismatches at 4x slowdown. Start at 8x8 and 500 ms. Count split halves as separate temporaries in the limits.

### I7. Task 1 is too large, and tests arrive too late
It holds the interpreter, ranges, emitter, runtime, class rewriting and CLI. An error found in Task 2 would mean rework everywhere.
**Change.**
1. **1a** `graph`, `ranges`, `emit`, `runtime`, tested from hand-written AppModels plus the static fuzz (C3).
2. **1b** `frontend`, `interp`, `classes`, in parallel, tested through `evaluate`.
3. **1c** join them, CLI, three spike apps.
4. **Task 2** starts beside 1a, since `runDifferential` can be proven on the spike's output today.

Freeze `AppModel` first. Name CSS variables by number, not by user name: an array `n` and a variable `n_0` collide today. Run timing tests one at a time; there are 2 cores.

### I8. Cut and add for v1
- **Cut:** `className` from strings, `style.x`, `innerText`, `.toFixed`, nested mutable arrays, multiple timers. Add them back only when an example needs one. `(n/100).toFixed(2)` also loses the minus sign for -0.50 if built from two counters.
- **Keep:** checkbox and select. They work and they make the pizza form feel real.
- **Add:** source embedding (I9) and a "Start from this" link on each example.

### I9. The remix path is missing from the launch
The plan calls remixes the measure that matters most, but nothing makes remixing easy.
**Change.**
- Playground source lives in the URL hash, so any app is a shareable link with no server.
- Every compiled page carries its original JavaScript in an HTML comment (escape `--`), with a link back. View-source then becomes the pitch.
- The landing page's demo is itself compiled by offscript.
- Lead with "paste your own small app". That is what neither x86CSS nor zero-js offers.

### I10. Launch claims to correct
| In the plan | Problem | Change |
|---|---|---|
| "Chrome and Edge are supported" | Edge, a visible window and a real phone were never tested | "Tested in Chromium 159" until Gate 3 passes |
| "23 December to early January is quiet" | Not in the research | Mark as an assumption |
| Views as multiples of "your usual post" | Meaningless for a small account | Use replies and remixes |
| "Every example is checked against the original" | Future tense today | Publish the exact click count and command |
| Warn above 1,500 temporaries | Research says warn above 2,000 and suggests 1,000 to 1,500 for speed | Keep 1,500, but report estimated work, not only count |

Show HN requires work the author can discuss. The owner's experience is unknown, so make this a gate: they explain the memory loop in their own words before posting.

---

## Minor

1. **Same button twice within about 60 ms cancels out** (tested: 6 of 20 counted at 60 ms, 20 of 20 at 100 ms). At 10x slowdown a calculator key pressed 6 times counted 2, even at 150 ms gaps. List it in SUPPORTED.
2. **Screen readers.** Each button is exposed as `expanded:false`. Setting `aria-expanded` did not override it (tested). Generated text appeared in the accessibility tree. Say both plainly.
3. **Select and radio** use a "copy" queue rule, not "+1": `--n_q7:if(style(--pk:7):var(--p7);else:var(--q7))`. Start `--q` from the element's initial state. Add `autocomplete=off`, or a reload may fire a false change (reasoned).
4. **Division by zero** gives 1.79769e+308, and `rem(5,0)` gives 0 (tested). JavaScript gives Infinity and NaN. A warning is acceptable only if the docs say the result differs.
5. **`Math.round` at .5** matches `round()` for 2.5 and -2.5 (tested).
6. **Generated text** cannot be selected or copied like normal text, and conflicts with a user's own `::after` on the same element (reasoned). Detect the conflict and use an inner element.
7. **Task reports** go in `docs/reports`; keep them out of the npm package.

## Order of work I recommend
Amend the plan (C1 to C4, I4, I5) → freeze AppModel → 1a, 1b and Task 2 in parallel → 1c → examples → site and docs → fresh-eyes check → owner's gates.
