# Technical findings: CSS-only runtime

Everything ran in /home/claude/spike2 with Playwright, headless, `javaScriptEnabled:false`, Chromium 159 (Firefox 155 / WebKit 26.6 only where named), on a 2-core VM without GPU. No physical phone, headed browser or screen reader was used. "Tested" = I ran it; "simulated" and "guess" are marked.

**Files.** Runtime: `gen5.js`. Compiler using it: `compile2.js` (`WIDE=1 node compile2.js apps/ttt.html out/ttt.html`). Tests: `vals2.js` (JS state vs CSS state), `t4.js` (timers), `scale.js`, `robust.js`, `rc.js`, `inputs.html/js`, `sup.js`, `sup2.js` (engines), `sim7.js` (scheduler simulation). `gen2/3/4.js` and `patch.py` are superseded; do not use.

## Recommended design (replaces :active)
1. **Source**: every button is `<button type=button popovertarget=P1>` plus a hidden `<i popover=manual id=P1>`. Each activation flips `:popover-open`, giving a bit `--p1`. It fires on click, so press duration is irrelevant.
2. **Handshake queue**: `--q1` (last processed bit) is stored as app state. p != q means pending. `--pk` picks the lowest-numbered pending source; `--ev`/`--aN` derive from it. q is captured together with app state, so the 90 ms linger hack is gone.
3. **Frame-gated scheduler**: `--D0` is an odd-weighted sum of all sources, passed through 15 wrappers that each lag one rendered frame. `--ph` = 1 (cap) or 2 (hold), always with an idle frame between. One lone click takes 4 phase changes; overlapping clicks get two extra service cycles.
4. Phase variables are `inherits:false` and passed with explicit `inherit`.

DOM: `.K > .D1 > ... > .D15 > .F > .G > .H > .A(app)`

```css
[popover]{display:none!important}
.D1{--D0:inherit;--D1:var(--D0);transition:--D1 0s 1ms}
.D2{--D0:inherit;--D1:inherit;--D2:var(--D1);transition:--D2 0s 1ms}
.D15{--D0:inherit;--D1:inherit;--D2:inherit;--D3:inherit;--D4:inherit;--D5:inherit;--D6:inherit;--D7:inherit;--D8:inherit;--D9:inherit;--D10:inherit;--D11:inherit;--D12:inherit;--D13:inherit;--D14:inherit;--D15:var(--D14);transition:--D15 0s 1ms}
.K:has(#P1:popover-open){--p1:1}
@keyframes tk4{0%{--p4:0}12.5%{--p4:1}25%{--p4:2}37.5%{--p4:3}50%{--p4:4}62.5%{--p4:5}75%{--p4:6}87.5%{--p4:7}100%{--p4:0}}
.K{--D0:calc(1*var(--p1) + 3*var(--p2) + 5*var(--p3) + 7*var(--p4));animation:tk4 8000ms step-end infinite}
.F{--D0:inherit;--D1:inherit;--D2:inherit;--D3:inherit;--D4:inherit;--D5:inherit;--D6:inherit;--D7:inherit;--D8:inherit;--D9:inherit;--D10:inherit;--D11:inherit;--D12:inherit;--D13:inherit;--D14:inherit;--D15:inherit;
--x0:min(1,abs(var(--D0) - var(--D1)));--x1:min(1,abs(var(--D1) - var(--D2)));--x2:min(1,abs(var(--D2) - var(--D3)));--x3:min(1,abs(var(--D3) - var(--D4)));--x4:min(1,abs(var(--D4) - var(--D5)));--x5:min(1,abs(var(--D5) - var(--D6)));--x6:min(1,abs(var(--D6) - var(--D7)));--x7:min(1,abs(var(--D7) - var(--D8)));--x8:min(1,abs(var(--D8) - var(--D9)));--x9:min(1,abs(var(--D9) - var(--D10)));--x10:min(1,abs(var(--D10) - var(--D11)));--x11:min(1,abs(var(--D11) - var(--D12)));--x12:min(1,abs(var(--D12) - var(--D13)));--x13:min(1,abs(var(--D13) - var(--D14)));--x14:min(1,abs(var(--D14) - var(--D15)));
--y0:var(--x0);--y1:max(var(--y0),var(--x1));--y2:max(var(--y1),var(--x2));--y3:max(var(--y2),var(--x3));--y4:max(var(--y3),var(--x4));--y5:max(var(--y4),var(--x5));--y6:max(var(--y5),var(--x6));--y7:max(var(--y6),var(--x7));--y8:max(var(--y7),var(--x8));--y9:max(var(--y8),var(--x9));--y10:max(var(--y9),var(--x10));--y11:max(var(--y10),var(--x11));--y12:max(var(--y11),var(--x12));--y13:max(var(--y12),var(--x13));--y14:max(var(--y13),var(--x14));
--m0:var(--x0);--m1:calc(var(--x1)*min(1,1 - var(--y0) + var(--m0)));--m2:calc(var(--x2)*min(1,1 - var(--y1) + var(--m1) + var(--m0)));--m3:calc(var(--x3)*min(1,1 - var(--y2) + var(--m2) + var(--m1) + var(--m0)));--m4:calc(var(--x4)*min(1,1 - var(--y3) + var(--m3) + var(--m2) + var(--m1)));--m5:calc(var(--x5)*min(1,1 - var(--y4) + var(--m4) + var(--m3) + var(--m2)));--m6:calc(var(--x6)*min(1,1 - var(--y5) + var(--m5) + var(--m4) + var(--m3)));--m7:calc(var(--x7)*min(1,1 - var(--y6) + var(--m6) + var(--m5) + var(--m4)));--m8:calc(var(--x8)*min(1,1 - var(--y7) + var(--m7) + var(--m6) + var(--m5)));--m9:calc(var(--x9)*min(1,1 - var(--y8) + var(--m8) + var(--m7) + var(--m6)));--m10:calc(var(--x10)*min(1,1 - var(--y9) + var(--m9) + var(--m8) + var(--m7)));--m11:calc(var(--x11)*min(1,1 - var(--y10) + var(--m10) + var(--m9) + var(--m8)));--m12:calc(var(--x12)*min(1,1 - var(--y11) + var(--m11) + var(--m10) + var(--m9)));--m13:calc(var(--x13)*min(1,1 - var(--y12) + var(--m12) + var(--m11) + var(--m10)));--m14:calc(var(--x14)*min(1,1 - var(--y13) + var(--m13) + var(--m12) + var(--m11)));
--j:calc(1 - var(--y0) + 1 - var(--y1) + 1 - var(--y2) + 1 - var(--y3) + 1 - var(--y4) + 1 - var(--y5) + 1 - var(--y6) + 1 - var(--y7) + 1 - var(--y8) + 1 - var(--y9) + 1 - var(--y10) + 1 - var(--y11) + 1 - var(--y12) + 1 - var(--y13) + 1 - var(--y14));
--r:max(0*var(--m0),1*var(--m1),2*var(--m2),3*var(--m3),4*var(--m4),5*var(--m5),6*var(--m6),7*var(--m7),8*var(--m8),9*var(--m9),10*var(--m10),11*var(--m11),12*var(--m12),13*var(--m13),14*var(--m14));
--mu:min(1,max(0,var(--x0) + var(--x1) + var(--x2) + var(--x3) + var(--x4) + var(--x5) + var(--x6) + var(--x7) + var(--x8) + var(--x9) + var(--x10) + var(--x11) + var(--x12) + var(--x13) + var(--x14) - 1) + (1 - mod(abs(var(--D0) - var(--D1)),2))*var(--x0) + (1 - mod(abs(var(--D1) - var(--D2)),2))*var(--x1) + (1 - mod(abs(var(--D2) - var(--D3)),2))*var(--x2) + (1 - mod(abs(var(--D3) - var(--D4)),2))*var(--x3) + (1 - mod(abs(var(--D4) - var(--D5)),2))*var(--x4) + (1 - mod(abs(var(--D5) - var(--D6)),2))*var(--x5) + (1 - mod(abs(var(--D6) - var(--D7)),2))*var(--x6) + (1 - mod(abs(var(--D7) - var(--D8)),2))*var(--x7) + (1 - mod(abs(var(--D8) - var(--D9)),2))*var(--x8) + (1 - mod(abs(var(--D9) - var(--D10)),2))*var(--x9) + (1 - mod(abs(var(--D10) - var(--D11)),2))*var(--x10) + (1 - mod(abs(var(--D11) - var(--D12)),2))*var(--x11) + (1 - mod(abs(var(--D12) - var(--D13)),2))*var(--x12) + (1 - mod(abs(var(--D13) - var(--D14)),2))*var(--x13) + (1 - mod(abs(var(--D14) - var(--D15)),2))*var(--x14));
--aw:clamp(0,4 + 8*var(--mu) - var(--j),1);
--b:calc(var(--aw)*clamp(0,2 - mod(var(--r),4),1))}
.G{--aw:inherit;--b:inherit;--b1:var(--b);transition:--b1 0s 1ms}
.H{--aw:inherit;--b:inherit;--b1:inherit;--ph:calc(var(--aw)*(var(--b)*var(--b1) + 2*(1 - var(--b))*(1 - var(--b1))))}
.A{ --q1:var(--h_q1,0); /* ...state, temporaries, --n_* ... */
--pk:min(999,1 + 999*(1 - min(1,abs(var(--p1) - var(--q1)))),2 + 999*(1 - min(1,abs(var(--p2) - var(--q2)))),3 + 999*(1 - min(1,abs(var(--p3) - var(--q3)))),4 + 999*(1 - min(1,abs(var(--p4) - var(--q4)))));
--ev:if(style(--pk:1):1;style(--pk:2):2;style(--pk:3):3;style(--pk:4):4;else:0);
--n_q1:if(style(--pk:1):mod(var(--q1) + 1,2);else:var(--q1));--n_q2:if(style(--pk:2):mod(var(--q2) + 1,2);else:var(--q2));--n_q3:if(style(--pk:3):mod(var(--q3) + 1,2);else:var(--q3));--n_q4:if(style(--pk:4):mod(var(--q4) + 1,8);else:var(--q4));
animation:cap 1ms infinite,hold 1ms infinite;animation-play-state:paused,paused;
@container style(--ph:1){animation-play-state:running,paused}
@container style(--ph:2){animation-play-state:paused,running} }
/* cap also has --c_q1:var(--n_q1); hold also has --h_q1:var(--c_q1,0) */
```
(Sample: 3 buttons + one 1000 ms timer. All variables need @property as `<number>`.)

**Rejected, with reasons**
- hold directly followed by cap (no idle frame): state reset to initial values in timer tests. An idle frame is mandatory.
- A free-running time clock for the phases (`gen4.js`): lost clicks under 10x/20x CPU throttling; simulated ~90% loss at 30 fps.
- Self-timed play-state driven by the element's own animated values (`m1.html`): the play-state did not react to them.

## A. Touch: YES (emulated)
New runtime: ttt with `touchscreen.tap` 30/30; calc with CDP touch holds 30 ms and 80 ms, 30/30 each; full state compared after every tap. An earlier popover build also passed 2 ms holds. The old `:active` design counted 6/6 taps (0-600 ms holds) at 300 ms spacing, but failed the first comparison at 130 ms spacing (cause not isolated; probably just not finished yet).

## B. Enter: YES
Popover buttons: Enter 30/30 on ttt with the final runtime; Space 60/60 on calc with an earlier popover build. Real `<button>`s, so assistive tech should work, but that is not tested. Caveat: the accessibility tree shows `expanded:false` on each button, so a screen reader may say "collapsed/expanded". Whether an explicit aria attribute overrides it is not tested. `<summary>`, checkbox and `command` were not tested.

## C. Timers: YES for >= 200 ms
`setInterval` = 8-step counter animation on `.K`, another queued source; ticks queue up to 7 deep instead of being lost.

| interval | clicks every ~ | clicks counted | ticks counted / expected |
|---|---|---|---|
| 1000 | 730 ms, 61 s | 84/84 | 60 / 59.6 |
| 1000 | 400 ms | 60/60 | 24 / 24.1 |
| 200 | 300 ms | 60/60 | 95 / 93.8 |
| 200 | 137 ms | 80/80 | 54 / 56.0 (backlog or loss, not separated) |
| 100 | 300 ms | 60/60 | 135 / 184 FAIL |
| 80 | 300 ms | 60/60 | 178 / 245 FAIL |
| 60 | 300 ms | 40/40 | 79 / 200 FAIL |

No resets in any row. Expected values are elapsed time / interval, so +-1-2 is noise. 200 ms is the lowest interval that passed; 100-200 ms is untested. Coincidence: both events are pending and are served one after the other (seen in per-frame traces of an earlier build; no dedicated same-frame test).
Not done: `clearInterval`, `setTimeout`, starting timers from handlers. Workaround used: a boolean guard in the tick handler. Background-tab timing not tested. compile2.js only recognises literal `setInterval(name, ms)` and does not remove or validate other uses.

## D. Held input: skipped

## E. Inputs (native reads; not wired into the compiler)
| input | verdict |
|---|---|
| checkbox, radio, select | YES in all three engines via `:has(:checked)` / `option:checked` |
| range | YES in Chromium and WebKit: 30 -> 29.993, 70 -> 70.007 in Chromium (round it), 70 shown in WebKit. Firefox showed 0. |
| text | Only equality with values known at compile time: `pattern=cat` + `:valid`, all three. Arbitrary text into state: no method found; none beyond `pattern` tried. |

Range CSS: `body{timeline-scope:--rt} input::-webkit-slider-thumb{view-timeline:--rt inline} input{overflow:hidden} .o{animation:rr linear both;animation-timeline:--rt;animation-range:entry 100% exit 0%} @keyframes rr{from{--r:100}to{--r:0}}`

## F. Firefox / WebKit: NO with this memory technique
Style queries, popover and @property work in both; `if()` works in WebKit, not in Firefox. The blocker is the memory loop s -> n -> c -> h -> s:
- Firefox: the loop's variables compute to empty (consistent with being rejected as a cycle; that explanation is inferred).
- WebKit: c gets 1 but h never picks it up, so state stays 0.
Tried: play-state latch and an animation-list-swap latch. Transition-as-memory was not tried; by reasoning it still needs the same var() cycle on one element. So: Chromium only, and pages need a fallback message elsewhere.

## G. Scale (main-thread ms per click, idle VM, 5 clicks each, all counted)
| state | temps | longest chain | size | ms |
|---|---|---|---|---|
| 50 | 500 | 500 | 86 KB | 44 |
| 50 | 1000 | 50 | 149 KB | 80 |
| 200 | 2000 | 50 | 315 KB | 107 |
| 200 | 2000 | 2000 | 316 KB | 173 |
| 800 | 2000 | 50 | 467 KB | 166 |
| 200 | 8000 | 50 | 1.1 MB | 375 |
| 50 | 6000 | 1000 / 3000 / 5000 | 786 KB | 400 / 515 / 911 |
| 800 | 20000 | 50 | - | page crashed |
| 200 | 8000 | 8000 | - | page crashed |

These are total work, not click-to-paint. Isolated-click latency is about 4 frames, ~60 ms at 60 fps (simulated), more when frames are slow.
**Rule of thumb: about 1000-1500 temporaries and <= 200 state vars for < 100 ms of work here**; phones will be slower (guess). Warn above 2000, refuse above 8000. Keep dependency chains short.
`inherits:false` on temporaries and 50 vs 500 descendants made no meaningful difference (173-181 ms). Splitting temporaries across elements was not tested.

## H. Robustness (final runtime, total.html unless noted)
- OK: drag off (no count), right-click (no count), 3 s hold (1), two buttons back to back (2), outside click + Escape, idle 1.5 s behind another tab, reload (resets), reduced-motion (ttt 30/30), CPU throttle 4x/10x/20x (15/15 each), clicks every 55-130 ms (60/60 each).
- Back navigation: state was lost (0), next click worked. Real bfcache not confirmed to have been used.
- Clicks during load: 0 of 6 counted; inconclusive, they may have hit the previous page. No corruption.
- Known limits: two *different* buttons within roughly 50-75 ms can be processed in button order, not time order (seen on an earlier build); the same button twice before it is served cancels out (by design, 2-state source).
- The clicks-while-hidden case is untested.
