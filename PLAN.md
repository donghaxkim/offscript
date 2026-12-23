# offscript: build and launch plan

**Goal.** A compiler that takes a small app written in ordinary JavaScript and outputs one page of only HTML and CSS that behaves the same with JavaScript switched off.

**Pitch.** "I turned off JavaScript. My app still works."

**Claim we can defend.** Ordinary JavaScript in, no JavaScript out, and it remembers state between clicks. Not claimed: first compiler to CSS, inventing the memory trick, every browser, all of JavaScript.

**Status of facts.** Tested results are in `docs/research/technical.md` and `docs/research/prior-art.md`. Anything marked *assumption* has not been tested.

---

# Part 1. What we are building

## Deliverables
1. `offscript`, an npm-ready package: library plus command line. **Not published** without the owner's yes.
2. Six example apps, each one ordinary JavaScript file that also runs uncompiled.
3. A website: a landing page that itself contains no JavaScript, plus a playground (the one page that needs JavaScript, because it runs the compiler).
4. README, supported-features page, how-it-works page.
5. Launch kit: footage, post drafts, objection answers.
6. `JOURNEY.md`.

## How it works
```
app.html -> front end -> symbolic interpreter -> expression graph -> range analysis -> CSS emitter + runtime -> out.html
           (parse5,acorn) (runs every path)      (shared nodes)     (which numbers    (one formula per
                                                                      need splitting)   variable)
```
- **Symbolic interpreter.** Runs top-level code for real at compile time (to find starting values, elements and listeners), then runs each handler once with unknown values, producing one formula per state variable: `next = f(state, event)`.
- **Runtime.** The design in `docs/research/technical.md`: popover switches as click sources, a queue, a frame-gated scheduler, and paused animations as memory. Reference code: `/home/claude/spike2/gen5.js`, `compile2.js`.

## Supported JavaScript (version 1)
| Area | In | Out (clear error) |
|---|---|---|
| Values | whole numbers, booleans, strings from a known set, fixed-size arrays of these (nested allowed for constants) | fractions in state, objects as state, growing arrays, null/undefined arithmetic |
| Statements | let/const, if/else, switch, `for` with a known length, `for...of` over fixed arrays, break/continue, early return, `?:`, `&& \|\| !`, `+= ++` etc. | while loops of unknown length, try, async, classes, generators |
| Functions | declarations, arrows, parameters, return values, closures over constants | recursion |
| Math | floor, trunc, round, ceil, abs, min, max, random (see below), `%` | everything else |
| Finding elements | getElementById, querySelector(All) with simple selectors, `forEach`, `dataset` | anything created at run time, innerHTML |
| Events | `onclick=""`, `addEventListener('click')`, `.onclick =`, `setInterval` at 200 ms or slower with a literal delay; checkbox/radio/select `change` with `.checked`/`.value` | typed text, keyboard, mouse position, setTimeout, clearInterval |
| Changing the page | `textContent`/`innerText` (numbers, strings, templates, `padStart(2,'0')`, `(n/100).toFixed(2)`), `hidden`, `disabled`, `classList.toggle/add/remove`, `className` from known strings, `style.x` from known strings or number + unit | attributes, DOM structure |

`Math.random()` becomes a small generator kept in state, stirred by a slow free-running animation. That animation is only emitted when the app uses randomness.

## Global constraints
- Node >= 20, ES modules, plain JavaScript with JSDoc types. Runtime dependencies: `acorn`, `parse5` only. Dev: `esbuild`. Tests: `node:test` and Playwright at `/opt/npm-tools/node_modules/playwright` (`PLAYWRIGHT_BROWSERS_PATH=/tmp/brw`), resolved through `test/browser.js` so a normal install also works.
- Output contains zero `<script>`, zero `on*=` attributes, zero `javascript:` URLs. The compiler checks its own output and throws if this fails.
- **Never silently wrong.** Unsupported code is a `CompileError` with line, column and a hint. Known precision or size risks are warnings.
- Limits: warn above 1,500 temporaries, refuse above 8,000. Displayed numbers are exact to +-2,000,000,000.
- Chrome and Edge are supported. Others see a plain message, itself pure CSS.
- Buttons stay real `<button>` elements. Focus styles are never removed.
- Licence: MIT. Copy no x86CSS code (GPL-3.0) and no Doom code (AGPL); reading for ideas is fine. Credit Jane Ori, Lyra Rebane, Shu Ding and Patrick Brosset.
- No agent publishes, pushes, posts, or creates accounts.

## Review focus: what is most likely to bite a real person
1. A handler that changes state but forgets to redraw: original shows stale text, ours shows fresh text. Expected: a warning naming the handler.
2. Dividing or `%` by a value that can be 0. Expected: a warning with the line.
3. An app slightly outside the subset. Expected: an error that says what to write instead, never a broken page.
4. Existing page CSS using class names or `body > ...` selectors that our wrappers disturb. Expected: looks the same; wrappers use `display:contents`.
5. Text with quotes, backslashes, emoji, `</style>`, or non-English letters. Expected: shown exactly.

---

# Part 2. Implementation tasks

Each task: write failing tests first, build, run the whole suite, commit on branch `build`, write `docs/reports/task-N.md` (what was built, evidence, doubts, surprises for the journey). A separate reviewer checks it.

### Files
```
src/index.js        compile()
src/errors.js       CompileError, warning helper
src/frontend.js     HTML + script -> { doc, program, elements, userCss }
src/graph.js        shared expression nodes, folding, evaluate()
src/interp.js       symbolic interpreter -> AppModel
src/ranges.js       interval analysis
src/emit.js         AppModel -> CSS
src/runtime.js      queue, scheduler, memory CSS
src/classes.js      rewrites user CSS for toggled classes
bin/offscript.js    command line
test/               unit, differential, fuzz
examples/  site/  docs/  launch/
```

### Shared interfaces
```js
compile(html, { filename='app.html', fallback=true } = {})
  // -> { html, report }
  // report: { stateVars, temporaries, bytesIn, bytesOut, bytesGzip, events, timers, warnings:[{message,line,column,hint}] }
class CompileError extends Error { line; column; hint }   // message has no line prefix; CLI adds it

// graph.js
class Graph { constant(v); state(name); input(name); op(name, ...nodes) }
evaluate(node, { state, input }) -> number | string      // plain-JS meaning of the graph; the tests rely on it

// AppModel (interp.js -> emit.js)
{ graph,
  state:   Map name -> { init, type:'int'|'bool'|'str', strings?:string[] },
  next:    Map name -> node,                 // uses input 'ev', 'a0'..'aN'
  sources: [{ id, kind:'click'|'timer'|'change', element?, ms?, ev, args:number[] }],
  slots:   [{ element, prop:'text'|'hidden'|'disabled'|'class'|'style', name?, parts|node }] }
```
**Page writes.** A write inside a function that reads only state ("view function", such as `render()`) is *derived*: computed from state, no memory used. Any other write (`count++; out.textContent = count`) is stored as extra hidden state. Both must match the original.

**Toggled classes.** CSS cannot add a class. For each toggled class, copy the user's rules that mention it, replace `.on` with that element's selector, and wrap them in `@container style(--k3:1)`.

**Disabled.** The visual state is styled, and the handler becomes a no-op while the condition is true, so keyboard use matches too.

### Task 1. Core compiler
Everything in `src/`, `bin/`, unit tests, and `test/browser.js`. One agent, because these files share one design.
- [ ] Graph: `evaluate` agrees with JavaScript for every operator over -20..20, including negative `%`, `floor`, `round` at .5
- [ ] Interpreter: each row of the "In" column has a passing test; each entry in "Out" has a test asserting `CompileError`, a correct `line`, and a non-empty `hint`
- [ ] Emitter and runtime: compiled counter works in Chromium with JavaScript disabled by mouse, tap, Enter and Space
- [ ] Ranges: `n = (n + 1) % 10` is not split; an unbounded counter is
- [ ] Precision: typing 12345678 in the spike's calculator shows 12345678
- [ ] Review-focus items 1, 2, 4 and 5 each have a test
- [ ] Output self-check; fallback message for unsupported browsers
- [ ] CLI: `offscript in.html -o out.html`, `--report`, exit code 1 with `file:line:col message` and a code frame on error

**Done when:** the three spike apps in `/home/claude/spike/apps` compile unchanged and match for 300 random clicks each.

### Task 2. Truth machine
`test/differential.js`, `test/fuzz.js`. Separate author from Task 1, so the same misunderstanding is not made twice.
- [ ] `runDifferential(appPath, { clicks, seed, gapMs })`: same random events to the original and to the compiled page (JavaScript disabled). Compares **visible results**: text, visibility, class effects through computed styles, disabled.
- [ ] Program fuzzer: random valid programs from the supported subset. Fast mode compares `evaluate(graph)` with really running the JavaScript (2,000 programs). Browser mode compiles and clicks (60 programs).
- [ ] Every failure is shrunk, saved under `test/regressions/`, and reported. Compiler bugs go back to a fixer, not patched in the harness.

### Task 3. Examples
`examples/`: `counter`, `calculator`, `tictactoe`, `pizza` (order form: options, quantities, running price), `memory` (match pairs, uses randomness), `snake` (timer game, on-screen arrow buttons).
- [ ] Each reads like code a normal developer would write, runs uncompiled, compiles with no warnings, and passes 300 differential clicks (timers: tick by tick)
- [ ] Good-looking, distinct, usable at 360 px wide
- [ ] Snake gate: under 1,500 temporaries and no lost ticks at its chosen speed. If it fails, shrink the board; if it still fails, drop it and say so in the journey

### Task 4. Site and playground
- [ ] `site/index.html`: no JavaScript. Leads with a live demo you can click, source beside output, "turn it off yourself" steps, honest limits, credits
- [ ] `site/playground.html`: edit, compile, preview in a sandboxed iframe **without** `allow-scripts`, download, readable errors
- [ ] Test: load `index.html` with JavaScript disabled and play a full game

### Task 5. Docs
- [ ] `README.md`: pitch, picture, 60-second start, what works, what does not, browsers, credits, that AI built it
- [ ] `docs/SUPPORTED.md`: generated from or checked against tests
- [ ] `docs/HOW-IT-WORKS.md`: for a curious person who is not a CSS expert; ends with "why not just compile to C and run it on x86CSS?", with measured numbers or none

### Task 6. Launch kit
- [ ] `launch/` footage recorded from the real compiled pages with JavaScript disabled, post drafts, objection answers, checklist

### Task 7. Final check
- [ ] A fresh agent that built nothing: installs from the packed tarball, writes three new apps from the README alone, tries to break it, checks every public claim against evidence
- [ ] Fixes, full suite, final journey entry

---

# Part 3. Launch plan

**What nobody can promise:** that it goes viral. What we control: the claim is surprising, checkable in ten seconds, and true.

## Who it is for
Web developers on X and Hacker News who will try to prove it fake. Design for them: view-source shows no script, and the source is next to the output.

## Is there real interest? Find out before launching
| Gate | What | Continue if | If not |
|---|---|---|---|
| 1 | Show 5 developers the page with no explanation. Ask "what is this doing?" and "what would you do with it?" | 4 of 5 explain it correctly within a minute; 3 try to break it or send it to someone | Fix the first ten seconds of the page |
| 2 | One low-key post: a 10 to 15 second clip, no link | Replies are "how?" or "fake" rather than silence, compared with the account's usual posts | Change the demo in the clip, try once more |
| 3 | Real devices: one Android phone, one Windows PC, one Mac, in Chrome or Edge | All demos work | Fix or list as unsupported |

The thresholds are judgement calls, not research.

## The clip (15 to 20 seconds, no voice needed)
1. 0-3 s: Chrome's site settings, JavaScript set to **Block**. This is the hook, so it comes first.
2. 3-5 s: reload. The "JavaScript blocked" icon is visible in the address bar.
3. 5-13 s: play tic-tac-toe. The computer plays back. Then Snake, if it passes its gate.
4. 13-18 s: the ordinary JavaScript source, then view-source of the page with a search for `<script` finding 0.

The owner must record this in a real browser: the settings toggle is the proof, and it should be real.

## Posts (drafts, for the owner to put in their own words)
**X, main:** "I turned off JavaScript. My app still works. It's a normal JavaScript app, compiled to only HTML and CSS." + clip
**X, reply 1:** link, plus "Chrome and Edge only. Turn JavaScript off and check."
**X, reply 2:** credits: Jane Ori's CPU Hack, Lyra Rebane's x86CSS, Shu Ding's zero-js.
**X, reply 3:** what does not work.
**Hacker News:** "Show HN: Offscript – Compile small JavaScript apps to HTML and CSS". First comment: how memory works, limits, prior work, and that AI agents wrote the code under the owner's direction.

Avoid "I made a website where..." and any "first ever".

## Timing
- Not now: 23 December to early January is quiet, and x86CSS showed this topic can reach the Hacker News front page (275 points), so the slot is worth waiting for.
- Gates 1 to 3: 4 to 10 January 2027. Launch: Tuesday 12 to Thursday 14 January, morning US Eastern *(assumption: common practice, not verified)*.
- X first. Hacker News the same day or the next. Then reply for several hours.
- **Risk of waiting:** someone else ships it. If something similar appears, launch at once.

## Answers to the objections we expect
| They say | We say |
|---|---|
| Why? | To see how far CSS has come. Don't ship your bank on it. |
| Chrome only | Yes. The memory trick does not work in Firefox or Safari today. |
| It's the checkbox trick | That needs one element per situation. This stores numbers and calculates new ones. |
| Just use x86CSS | You can, by going through C and an emulated processor. This keeps your buttons and layout. |
| zero-js did this | It compiles its own language and recalculates from inputs. This takes JavaScript and remembers. Both are worth a look. |
| The clicking does the work | A click only says "something happened". CSS decides the move. Timers run with no click at all. |
| AI wrote it | Yes, and the notebook shows how, mistakes included. Every example is checked against the original JavaScript. |

Show HN expects you to be able to discuss the work. Read `docs/HOW-IT-WORKS.md` first; it is written for that.

## How we will know
| | Weak | Good | Great |
|---|---|---|---|
| After 48 hours: views on the clip | under 10x your usual post | 10-50x | over 50x |
| Hacker News points | under 20 | 50+ | 200+ |
| **People who made their own app with it** | 0 | 3+ | 15+ |

These are targets I set, not forecasts. The last row matters most: remixes are what separate a building block from a stunt.

**First 48 hours:** answer every bug report, fix the easy ones the same day, repost the best remix. **After:** publish the journey as an article; next features by demand.

## Only the owner can do these
Create the GitHub repository and npm package, choose the domain, check the name for trademarks, record the settings toggle, test on real devices, and post.
