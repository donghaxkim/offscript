# How it works

You need to know a little HTML and what CSS is for. You do not need to be good at CSS.

## Explain it in 60 seconds

CSS can calculate. It can take a number, add one, and compare it with another. What it lacks is memory: the result is gone as soon as the thing it was calculated from changes.

offscript gets memory from a side effect of CSS animations. A paused animation keeps showing the value it had when it stopped. So a paused animation can hold a number.

Each compiled page has two of these. When you press a button:

1. The press flips an invisible switch. HTML can do that alone.
2. CSS sees that the switch is not where it was, and calculates the new numbers.
3. The first animation runs for a moment and picks up the new numbers. Then it is paused again.
4. The second animation runs for a moment and copies them to where the page reads its current numbers. Then it is paused too.

The new numbers are now the current ones, and the page shows them. It waits, doing nothing, until the next press.

The compiler's job is step 2. It reads the JavaScript, follows every path through each click handler, and writes one CSS formula for each variable: "after this click, `n` will be ...".

The idea of using paused animations as memory is Jane Ori's, from her "CPU Hack". What offscript adds is the way from ordinary JavaScript to those formulas, and a queue for clicks and timers.

---

The rest of this page builds that up from one counter.

<!-- check: app -->
```html
<p id="out">0</p>
<button onclick="add()">Add one</button>
<script>
let n = 0;

function add() {
  if (n < 999) n = n + 1;
  document.getElementById('out').textContent = n;
}
</script>
```

The CSS below is copied from what offscript makes of it. A test checks that it still is. To see all of it, save the page and run `node bin/offscript.js counter.html -o out.html`.

## CSS cannot add one

CSS has variables. They start with two dashes, and you read them with `var()`. This looks like a counter:

```css
--n: calc(var(--n) + 1);
```

It does nothing. JavaScript runs in steps, so "take n, add one, put it back" makes sense. CSS has no steps. It describes how things are, all at once, and nothing can be one more than itself. The browser sees that `--n` depends on `--n` and throws the value away.

The old way around this is to list every situation in advance. Three tabs need three hidden radio buttons, and CSS shows the panel that belongs to the chosen one. That works for tabs. A calculator with two 8-digit numbers has about 10 quadrillion situations.

So we need a way to say "one more than it *was*".

## The detour through a paused animation

A CSS animation can change a variable. While the animation runs, the variable gets its value from the animation. If you pause it, the variable keeps the value it had.

offscript uses two animations. The names are `cap` (capture) and `hold`:

<!-- check: compiled above -->
```css
@keyframes offscript-cap{ ... --m0:var(--n0)}}
@keyframes offscript-hold{ ... --h0:var(--m0,0)}}
```

Four variables take turns:

| Name | Meaning |
|---|---|
| `--s0` | the current value of `n`. The page shows this one. |
| `--n0` | the next value, worked out from `--s0` |
| `--m0` | the copy made by the first animation |
| `--h0` | the copy of the copy, made by the second. `--s0` reads this. |

```
        formula             first animation
  --s0 ─────────▶ --n0 ───────────────────────▶ --m0
   ▲              (the next value)                │
   │                                              │
   └────────────── --h0 ◀─────────────────────────┘
        read               second animation
```

That is a circle, and CSS does not allow circles. But the two animations never run at the same moment. When the first one runs, the second is paused, and `--h0` is only a remembered number. When the second one runs, the first is paused, and `--m0` is only a remembered number. There is always a gap in the circle, and Chromium accepts that. The gap moves around, and the value moves with it.

(At the very start there is no gap yet, for one frame. The browser then shows each variable's registered starting value, so the compiler writes the right number there. An earlier version did not, and Snake opened with "Apples: -3" for one frame.)

In Firefox and in the engine of Safari the numbers do not come back from the detour. They seem to reject the circle, but we have not found out exactly why. That is why offscript does not work there.

## The switch that a button flips

Something has to say "now". A first version asked CSS whether a button was being held down. That worked with a mouse. It did not work with the Enter key, and a press could be over before the page was ready for it.

HTML has something better. A button can open and close a small panel, a *popover*, without JavaScript. The compiler gives every button its own popover, which is never visible:

<!-- check: compiled above -->
```html
<o-p popover="manual" id="offscript-p2"></o-p>
<button data-k="e4" popovertarget="offscript-p2">Add one</button>
```

Every press opens or closes it, whether you use a mouse, a finger, Enter or Space. CSS can see which of the two it is:

<!-- check: compiled above -->
```css
o-k:has(#offscript-p2:popover-open){--p2:1}
```

Now `--p2` is 1 when the panel is open and 0 when it is closed.

Neither 0 nor 1 means "pressed". A *change* means "pressed". That is the useful part: a press is over in a moment, but a flipped switch stays flipped until someone deals with it.

A `<div>` or `<li>` with a click handler cannot open a popover. The compiler lays a transparent label over it, and a label can press a button for you: a hidden one, with a popover of its own. From there on it is the same.

## The queue

To see a change, the page has to remember where the switch was. It has a second number for each switch, `--q2`: the position that was last dealt with. It is stored in the same way as `n`.

- `--p2` and `--q2` are the same: nothing to do.
- They differ: a press is waiting.

If several are waiting, the first one gets its turn. `--pk` is the number of the source whose turn it is, and `--ev` says which piece of JavaScript belongs to it:

<!-- check: compiled above -->
```css
--ev:if(style(--pk:2):1;else:0);
--nq2:if(style(--pk:2):var(--p2);else:var(--q2));
```

The second line says: if it was this switch's turn, then its position counts as dealt with. That is stored together with the new value of `n`, in one go. A press is therefore never handled twice.

There is a hole in this. If you press the *same* button twice before the page has looked, the switch is back where it was, and both presses are gone. On a fast computer this happens when they are less than about 60 ms apart.

The queue is also not a fair one. Whose turn it is depends on the place in the page, not on who came first, and timers go last. On a fast computer nobody notices. On a slow one, presses wait longer, so more of them can be lost or swapped. When the browser was slowed down 4 times, tic-tac-toe lost double presses up to 0.9 seconds apart and swapped different ones up to 2.4 seconds apart.

(What is source 1? The page itself. Shortly after loading it sends one event of its own, for code that needs `Math.random()` at the start. If that event is never remembered, the browser cannot run the page, and a message appears.)

## Why there must be an idle frame

The browser draws the page in frames, often 60 a second. The animations take turns like this:

```
frame:      1        2        3        4
          copy  →  idle  →  store  →  idle  →  ready
          cap     neither    hold    neither
```

The idle frames look like a waste. Without them the memory is lost. In the first experiments the two animations swapped places in one step, and the counter stayed at 0. In a later test the idle frame after `hold` was left out, and the app went back to its starting values.

The reason, as far as we could tell from the logs, is that Chromium reads an animation's inputs once more at the moment it pauses it. If the inputs change in that same moment, the wrong value is kept. An idle frame gives the value time to settle.

So the page needs to count frames. It does this with a row of 15 nested elements, `o-d1` to `o-d15`. Each one passes on the value of the one around it, one drawn frame later. By comparing neighbours, CSS can see how many frames ago something changed, and from that it knows whether to copy, store or wait. More elements are added when a page needs extra rounds.

This counts frames and not milliseconds. If the computer is slow, the steps come later, but copying and storing still never overlap. A test recorded Snake with the browser slowed down 4 and 8 times and found no wrong value. An earlier version used fixed delays. At 6 clicks a second, only 1 of 30 clicks survived.

## How `if` becomes a formula

Here is the line that does the work of `add()`:

<!-- check: compiled above -->
```css
--t0:max(0,sign(999 - var(--s0)));
--n0:if(not style(--ev:1):var(--s0);style(--t0:1):calc(var(--s0) + 1);else:var(--s0));
```

`--t0` is `n < 999`. If 999 − n is positive, `sign()` gives 1, otherwise 0 or −1, and `max` turns −1 into 0. So true is 1 and false is 0.

`--n0` is the next value of `n`. Read it as:

- Was it not our button? Then `n` stays as it is.
- Was it, and is `n < 999`? Then `n + 1`.
- Otherwise `n` stays as it is.

The compiler finds this formula by running your code with *unknown* values. It does not know what `n` is, so it writes "n" and continues. When it reaches `if (n < 999)`, it cannot tell which way to go, so it goes both ways. It then joins the results: "if n < 999, this, else that". At the end, every variable has one formula. Loops are run round by round, which is why their length must be known. An array of nine squares is simply nine variables.

Large apps repeat many calculations. Those are worked out once and stored in helpers, such as `--t0`. Tic-tac-toe with a computer opponent needs 225 of them, and Snake 273.

One thing had to be learned the hard way. The first version wrote `n < 999` as `clamp(0, 999 - n, 1)`. For whole numbers that is right. For `0.3 < 0.5` it gives 0.2, which is neither true nor false, and the page took the wrong branch. Another AI agent found it when it reviewed the plan. The 1,800 matching clicks before that had not shown it.

## Numbers with more than six digits

When Chromium stores a calculated number in a variable, it keeps six digits. 3003853 becomes 3.00385 million, which is no longer the same number.

So the compiler first works out how large every number can get. Our `n` stays between 0 and 999, so one variable is enough. A number that can pass 99,999 gets two variables: millions, and the rest. In `examples/counter.html` nothing limits the count, and there you see this:

<!-- check: compiled examples/counter.html -->
```css
counter-reset:offscript-0 calc(var(--s0h)*1000000 + var(--s0l))
```

`h` is the high part and `l` the low part. They are joined inside a calculation, where no digits are lost. Fractions cannot be split this way, so they are never stored. If your program would have to remember one, the compiler refuses and asks you to round it.

## Showing text

CSS cannot change the text in a page, but it can generate some. The compiler puts a small empty element in the place of the text and lets CSS fill it:

<!-- check: compiled above -->
```css
o-t[data-t="e3"]::after{counter-reset:offscript-0 var(--s0)!important;content:counter(offscript-0)!important}
```

`counter()` was made for numbering headings. Here it turns a number into digits. Words are chosen from the texts in your source, with the same `if()`: this is why a page can show "You win!" but cannot remember any text you like. Generated text is also why you cannot select it with the mouse.

Showing, hiding and classes work through conditions around CSS rules: "if this variable is 1, this rule counts".

## Dice and clocks

<!-- check: app -->
```html
<p id="out">1</p>
<button onclick="roll()">Roll</button>
<script>
let die = 1;
function render() { document.getElementById('out').textContent = die; }
function roll() { die = Math.floor(Math.random() * 6) + 1; render(); }
setInterval(() => { if (die > 1) die--; render(); }, 1000);
</script>
```

**Randomness.** The page remembers one extra number, the seed. Every call of `Math.random()` mixes it into a new one with a fixed calculation:

<!-- check: compiled above -->
```css
--o-start:random(--offscript,1,99990,1);
--t0:rem(12345 + var(--s0)*1103,99991);
```

The first line picks the first seed. `random()` is a new CSS function, and it gives another number at each visit. This is good enough for dice and shuffled cards. It is not good enough for secrets.

**Timers.** A third kind of animation is never paused. It counts from 0 to 7 and starts again, one step for every tick:

<!-- check: compiled above -->
```css
@keyframes offscript-timer1{0%{--p3:0}12.5%{--p3:1}25%{--p3:2}37.5%{--p3:3}50%{--p3:4}62.5%{--p3:5}75%{--p3:6}87.5%{--p3:7}100%{--p3:0}}
```

To the queue this is one more switch that changed, with eight positions. If the computer is busy, up to seven ticks can wait. After that, ticks are lost: Snake did lose some when the browser was slowed down 8 times. In the tests, a timer of 200 ms kept up and one of 100 ms lost ticks, so anything faster than 200 is refused.

## Eight questions from a sceptic

**1. Isn't this the old checkbox trick?**
No. The checkbox trick has one hidden control per situation, and all situations are written down in advance. Here there is one hidden switch per button. The numbers are calculated and stored. That is how a calculator with 8 digits fits in 37 KB.

**2. Isn't my click doing the work?**
Your click says "something happened". Which square the computer takes, what the total is, whether you have won: CSS works that out. In Snake the timer moves the snake while nobody clicks.

**3. Is there JavaScript hidden somewhere?**
Turn JavaScript off in the browser and try it. Or search the source of a compiled page for `<script`. The compiler also reads its own result and refuses to deliver a page that has a script, an `onclick` or a `javascript:` link in it. Your original source is kept in a comment at the end. In that comment `<script` is written differently, so the search stays honest.

**4. Why not compile to C and run it on x86CSS?**
You can. x86CSS is a processor made of CSS, and it runs programs compiled from C. You would first need to rewrite your app in C, or compile a JavaScript engine to fit in it. What you see is the output of that program, inside the emulator. offscript has no processor in between. Each variable becomes a formula, your buttons stay buttons, and your layout and CSS stay as you wrote them. We have not compared their speed.

**5. How do you know that it does the same as the JavaScript?**
We play both. A test opens the original with JavaScript on and the compiled page with JavaScript off, does the same random things to both, and compares every element after each step. Other tests compare thousands of random programs and formulas. We also put bugs in on purpose, to check that the tests find them. The README has the numbers and commands. On a slow computer the order of quick presses can differ, as described above. All this is evidence, not proof.

**6. Why only Chrome and Edge?**
The circle through the two animations works in Chromium, the engine under both. It does not work in Firefox or Safari. Chromium does not promise it either. It follows from how paused animations behave there, and a later version could change that.

**7. What does it cost?**
Size, mostly. The counter goes from 1.8 KB to 21 KB, tic-tac-toe from 5.7 to 73 KB (11 KB compressed). Each click makes the browser work out all formulas again, so large apps get slow. The compiler refuses apps that are too large.

**8. What is it good for?**
Finding out how far CSS has come. Perhaps for a small interactive thing in a place where scripts are not allowed. It is no replacement for JavaScript, and the page needs a very recent browser. Don't build your bank with it.
