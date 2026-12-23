# Prior art, name, launch facts (2026-12-23)

## 1. Prior art: PARTLY EXISTS
No tool found that compiles ordinary JavaScript app source to behaving HTML/CSS. Compilers from other languages to zero-JS CSS do exist.

| Find | Date | Does | Does not |
|---|---|---|---|
| [zero-js](https://github.com/shuding/zero-js) (shuding) | not verified (seen 2026-09-27) | Own C-like language to standalone HTML+CSS: functions, loops, arrays, live recalculation from inputs | Not JS; state does not carry over between frames; bounded loops; limited recursion; modern desktop browser |
| [x86CSS](https://lyra.horse/x86css/) | HN 2026-02-24 | C (gcc-ia16) or 8086 asm on a CPU made of CSS | Emulator, not app compiler; Chromium and Ladybird only |
| [RV32CSS](https://github.com/U2FsdGVkX1/RV32CSS) | not verified | Same idea for C to RISC-V | Emulator; Chromium |
| [CSS-DOS](https://github.com/stop-amertime/CSS-DOS), via [article](https://www.generationamiga.com/2026/07/18/new-css-dos-runs-dos-windows-1-01-and-doom-using-only-css/) | article 2026-07-18 | Builds a DOS program plus PC into CSS | Output can exceed 300 MB; very slow without an accelerator |
| [Brosset article](https://patrickbrosset.com/articles/2026-03-09-using-css-animations-as-state-machines-to-remember-focus-and-hover-states-with-css-only/) | 2026-03-09 | Paused animations remember focus/hover | Not a compiler |
| [Jane Ori, CPU Hack](https://dev.to/janeori/expert-css-the-cpu-hack-4ddj) | not checked | State-holding technique | Not a compiler |

**Added later the same day, missed by the search above:** [stateful-css](https://github.com/NaelisSegal/stateful-css) (first commit 2026-12-01). CSS that remembers clicks: a database, chess with a computer opponent, and a computer that runs a Rust compiler. Rules are written in CSS, or in Rust for its CSS computer. It keeps every click as an open `<details>`, so the number of turns is fixed in advance. Not a compiler for JavaScript pages.

Also irrelevant: [clanga](https://github.com/Hussein-L-AlMadhachi/clanga), [australis](https://github.com/bgusach/australis) (by description, style languages).

Checked: GitHub repo and code search, two npm searches, HN Algolia, web search. **Not checked:** direct Reddit, CodePen or Lobsters search; X; GitLab/Codeberg; papers; CSS-DOS repo itself (fetch rate limit).

## 2. Names
npm ([registry](https://www.npmjs.com)) via `npm view`.

- **Taken:** nojs, scriptless, jsless, unscript, cssify (known Browserify transform), stylescript, js2css, js-to-css, nullscript, jsoff, zerojs, stillworks
- **Free:** offscript, noscript-compiler, deadscript, clickstate, unjs, nojsc, clickc, pausejs, jsnt, css-only, nojavascript, nojs-compiler
- Clashes: **unjs** is a large [GitHub org](https://github.com/unjs), avoid. **offscript** has small repos ([LaTeX templates](https://github.com/NotNahid/OFFSCRIPT), 33 stars). [AdamBien/unscripted](https://github.com/AdamBien/unscripted) is a zero-JS demo app. zero-js rules out "zerojs".

**Top 3:** `nojsc` (says "no-JS compiler"; npm `nojs` exists), `offscript` (script off; memorable), `clickstate` (names the mechanism; no GitHub repo name match). Trademarks and domains NOT checked.

## 3. Launch facts
- **x86CSS:** [HN](https://news.ycombinator.com/item?id=47132102) "Show HN: X86CSS – An x86 CPU emulator written in CSS", link post with no body, 275 points, 93 comments.
- **cssDOOM:** [blog article](https://nielsleenheer.com/articles/2026/css-is-doomed-rendering-doom-in-3d-with-css/) plus playable demo; [HN](https://news.ycombinator.com/item?id=47557960) title "CSS is DOOMed", submitted by msephton, 506 points, 111 comments. An [earlier Bluesky-link post](https://news.ycombinator.com/item?id=47380571) got 4.
- **Pretext:** [X post](https://twitter.com/_chenglou/status/2037713766205608234), dramatic first-person opening, repo and demos ([PC Gamer](https://www.pcgamer.com/software/browsers/i-have-crawled-through-depths-of-hell-one-coders-suffering-is-a-potential-joy-to-every-web-user-as-their-project-could-make-sluggish-browsers-a-thing-of-the-past)). HN [link](https://news.ycombinator.com/item?id=47556290): 397 points, 69 comments. Clip in first post, views and likes: not verified.
- **Handwired:** not researched.

**Sceptic objections** (judgment from three threads, not counted):
1. Why? CSS should not be a programming language; wrong tool; complexity and attack surface ([x86](https://news.ycombinator.com/item?id=47132102), [DOOM](https://news.ycombinator.com/item?id=47557960)).
2. Chrome only, "IE days" again ([x86](https://news.ycombinator.com/item?id=47132102)).
3. It is not really CSS: JS, a clock, or a human clicking does the work (same threads).
4. AI-written or overclaimed ([DOOM](https://news.ycombinator.com/item?id=47557960), [Pretext](https://news.ycombinator.com/item?id=47556290)).
Also: performance and edge cases across browsers ([Pretext](https://news.ycombinator.com/item?id=47556290)).

**[Show HN rules](https://news.ycombinator.com/showhn.html)** (summary): must be tryable without signup; non-trivial; your own work that you can discuss; quickly generated one-offs don't qualify; title starts "Show HN"; don't ask friends to upvote or comment.

## What should change in the plan
1. Never claim "first compiler to CSS". Claim: your ordinary JavaScript app, unchanged, runs with JS off. Credit zero-js, x86CSS, Jane Ori.
2. State the supported JS subset and browser list up front; test Firefox and Safari.
3. Lead with a playable demo plus side-by-side clip with JS disabled; zero `<script>`, visible in view-source.
4. Publish output size and step limits.
5. The author must be able to explain the internals and disclose AI help.
