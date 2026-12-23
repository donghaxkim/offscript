# offscript

offscript is a compiler. It takes a small app written in ordinary JavaScript and gives you one page of only HTML and CSS. That page does the same as the app, with JavaScript switched off.

![A compiled tic-tac-toe page after a finished game](docs/img/tictactoe.png)

*The tic-tac-toe example, compiled, in a browser with JavaScript disabled. The computer player is CSS too.*

It works in Chrome and Edge only, and it handles a small part of JavaScript. If your app needs something else, the compiler stops and names the line, usually with something to write instead. Some things cannot be done without JavaScript at all, such as reading typed text.

## Try it in 60 seconds

You need [Node](https://nodejs.org) 20 or newer. offscript is not on npm yet, so start from a copy of this repository:

```sh
npm install
node bin/offscript.js examples/tictactoe.html -o out.html --report
```

Open `out.html` in Chrome. Then check it:

1. Go to `chrome://settings/content/javascript` and choose that sites may not use JavaScript. (Set it back afterwards.)
2. Reload the page, and play.
3. View the source and search for `<script`. There are no results.

Now try a page of your own: `node bin/offscript.js your-page.html -o out.html`. Everything has to be in that one file.

There is also a playground that runs the compiler in the browser. `npm run build:site` builds it, and `site/dist/playground.html` opens it.

## What goes in and what comes out

The script of [`examples/counter.html`](examples/counter.html), and one of its three buttons:

<!-- check: copied examples/counter.html -->
```html
<button class="add" onclick="change(1)" aria-label="Add one">+1</button>

<script>
let count = 0;

function change(amount) {
  count += amount;
  document.getElementById('count').textContent = count;
}
</script>
```

The button afterwards:

<!-- check: compiled examples/counter.html -->
```html
<button class="add" aria-label="Add one" data-k="e12" popovertarget="offscript-p3">+1</button>
```

And some of the CSS, with comments added:

<!-- check: compiled examples/counter.html -->
```css
/* the button flips a switch */
o-k:has(#offscript-p3:popover-open){--p3:1}
/* which button was it, and what is `amount`? */
--ev:if(style(--pk:2) or style(--pk:3):1;style(--pk:4):2;else:0);
--a0:if(style(--pk:2):-1;style(--pk:3):1;else:0);
/* the new count, lower six digits */
--n0l:if( ... style(--ev:1):rem(var(--s0h)*1000000 + var(--s0l) + var(--a0),1000000);else:var(--s0l));
/* show it */
o-t[data-t="e9"]::after{counter-reset:offscript-0 calc(var(--s0h)*1000000 + var(--s0l))!important;content:counter(offscript-0)!important}
```

Two paused animations carry the new number back to the old one. [How it works](docs/HOW-IT-WORKS.md) explains that from the beginning, with a one-minute version at the top.

The page grows from 1.8 KB to 21 KB (4 KB compressed). Of that, 1.8 KB is your original source, kept in a comment. `--no-source` leaves it out.

## The examples

| Example | In | Out | Compressed | Shows |
|---|---|---|---|---|
| [counter](examples/counter.html) | 1.8 KB | 21.4 KB | 4.1 KB | the smallest one |
| [calculator](examples/calculator.html) | 4.3 KB | 37.1 KB | 6.6 KB | numbers up to eight digits |
| [pizza](examples/pizza.html) | 11.5 KB | 48.8 KB | 8.9 KB | a form with checkboxes, radio buttons, a dropdown and a total |
| [tictactoe](examples/tictactoe.html) | 5.7 KB | 72.8 KB | 11.2 KB | an opponent that wins, blocks and keeps score |
| [memory](examples/memory.html) | 5.0 KB | 78.5 KB | 12.2 KB | cards shuffled on every visit |
| [snake](examples/snake.html) | 7.0 KB | 125.4 KB | 15.7 KB | a timer; the snake moves without a click |

The sizes come from `--report`.

## What works, and what doesn't

| Works | Doesn't |
|---|---|
| Whole numbers, true/false, fixed texts, objects and arrays of a fixed size, `toFixed` | Arrays that grow, remembered fractions |
| `if`, `switch`, loops with a known end, functions, `Math.random()` | Classes, recursion, `async` |
| Clicks on buttons and other elements; checkboxes, radio buttons, dropdowns | Typed text, sliders, keys, mouse position |
| Two timers, 200 ms or slower, that can start and stop | `setTimeout`, faster timers, dates |
| Changing text, classes, simple styles, `hidden`, `disabled`; making elements while the page loads | Adding or removing elements later |
| Your own CSS and layout | `fetch`, storage, libraries, frameworks |

**Will your app compile?** We wrote 20 ordinary small apps before looking at the limits: to-do list, quiz, stopwatch, shopping cart and so on. 15 of them compile unchanged, 2 more after doing what the message says, and 3 can never work, because they read typed text or a slider. Expect less from an app of your own. The compiler was improved with these 20 at hand: at first 2 of them compiled, and of ten new ones tried later, also 2 at first. The apps are in `test/wild/`.

The full list, with something to write instead for each item: [docs/SUPPORTED.md](docs/SUPPORTED.md).

## Browsers

Chrome and Edge are the target. So far only Chromium 159 has been tested, on Linux, without a visible window. Edge, Windows, macOS and real phones have not been tested yet.

It does not work in Firefox or Safari. Compiled pages show a message there.

## Known quirks

- **Fast presses.** Pressing the same button twice within about 60 ms can cancel out. Different buttons pressed almost together may be handled in another order.
- **Slow computers** make both worse. With the browser slowed down 4 times, tic-tac-toe lost double presses up to 0.9 seconds apart and swapped presses up to 2.4 seconds apart. Slowed down 8 times, Snake also loses timer ticks.
- **Screen readers** may announce buttons as "collapsed" or "expanded", because a button opens an invisible panel. No screen reader has been tested.
- **Text that the app sets** cannot be selected or copied.
- **Reloading** starts the app again. Nothing is saved.
- **Large numbers** are shown exactly up to 2,000,000,000. The compiler warns when a number can really get there, for example by multiplying. It does not warn about a counter that goes up in small steps.

## How it is tested

All numbers are from 23 December 2026, in Chromium 159 on Linux. The browser tests need Playwright: `npm i --no-save playwright && npx playwright install chromium`.

| What | Command | Result |
|---|---|---|
| All tests | `npm test` | 586 of 586 pass, in about 10 minutes |
| The same random clicks go to the original, with JavaScript on, and to the compiled page, with JavaScript off. Text, size, position and styles of every element are compared after each one. | `node test/prove.js calculator counter tictactoe total calc ttt` | 6 apps, 300 events each, 2 series: 3,600 events, no differences |
| The same for pizza and memory | `node test/prove.js pizza memory` | See below |
| Snake: every stored value of one page is checked against what the program should have done | `node test/trace.js snake` | 598 steps, none wrong |
| The same, with the browser slowed down 4 times | `node test/trace.js snake --slowdown 4` | 604 steps, none wrong |
| Small random programs in the browser | `node test/fuzz-browser.js --programs 100 --clicks 30 --seed 1` | 100 programs, no failures (run shortly before the last changes to the compiler) |
| Random formulas: the CSS result against JavaScript | part of `npm test` | 55,000 per run, none wrong |
| Bugs put in on purpose, to see if the comparison notices | part of `npm test` | 11 of 11 found |

**Pizza and memory** have animated colours and sizes. With those animations the comparison stopped in 3 of 4 runs: it caught the two pages at slightly different moments of the same fade. With the CSS transitions taken out of both pages there were no differences in 1,200 events. That run used a one-off script which is not in this repository.

This is evidence, not proof. The tests compare what appears on the screen, in one browser engine. They do not check hovering, very fast double presses, or screen readers.

## Standing on

- [Jane Ori](https://dev.to/janeori/expert-css-the-cpu-hack-4ddj), the CPU Hack (2023): memory in paused CSS animations. offscript depends on this idea.
- [Lyra Rebane, x86CSS](https://lyra.horse/x86css/): an x86 processor in CSS that runs compiled C. Reading it showed that the idea carries a whole program. No code was copied.
- [Shu Ding, zero-js](https://github.com/shuding/zero-js): compiles its own C-like language to HTML and CSS. It works everything out again from the current inputs. offscript starts from JavaScript and remembers.
- [Patrick Brosset](https://patrickbrosset.com/articles/2026-03-09-using-css-animations-as-state-machines-to-remember-focus-and-hover-states-with-css-only/): paused animations that remember focus and hover.
- Cheng Lou, [Pretext](https://github.com/chenglou/pretext) and Handwired: inspiration for how to present something like this.

Libraries: [acorn](https://github.com/acornjs/acorn) reads the JavaScript and [parse5](https://github.com/inikulin/parse5) reads the HTML.

## Who made this

offscript was built by AI agents (Claude) under a person's direction. The person had the idea and made the decisions about what to build. The agents did the research, wrote the code, the tests and this text, and reviewed each other. [JOURNEY.md](JOURNEY.md) is their notebook, with the wrong turns left in.

## Licence

[MIT](LICENSE)
