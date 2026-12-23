# Tasks 5 and 6: documents and launch kit

**Status: done.** Nothing was published. One thing needs a decision before launch: `node test/prove.js pizza memory` does not pass as it stands (first item under "Found").

| File | What |
|---|---|
| `README.md`, `docs/img/tictactoe.png` | The front page. The picture is a real screenshot of the compiled example, JavaScript disabled. |
| `docs/SUPPORTED.md` | Tables of what works, what is refused and what to write instead |
| `docs/HOW-IT-WORKS.md` | From one counter to the whole, 60-second version first, eight sceptical questions last |
| `test/docs.test.js` | Takes the code out of the three documents and tries it |
| `launch/LAUNCH.md` | Checklist, gates, shot list, posts, objections, 48 hours, plan for a competitor |
| `launch/footage/*.mp4`, `launch/draft-clip.mp4` | 9.5, 9.6 and 9.7 s; draft 19.8 s. 1080x1080, h264, yuv420p, no sound |
| `launch/footage/record.js`, `edit.py`, `draft.py` | How they were made |

## Evidence
All on the compiler of commit 09139c2.
- `npm test`: 586 tests, 586 pass, 585 s.
- `node --test test/docs.test.js`: 178 pass. "Works" snippets compile without warnings and match the real JavaScript for 60 random events in the simulator, not in a browser. Refused snippets must fail with a hint, on the right line. CSS and HTML excerpts must stand in the compiled page. README sizes are recomputed (the compressed ones are not).
- `node test/prove.js` with calc, total, ttt, calculator, counter, tictactoe: 300 events x 2 seeds each, no differences.
- Stills of all four videos were looked at.

## Found
1. **The rig fails on fades.** `prove.js`: memory seed 1, pizza seeds 1 and 2 report "was equal, then changed again". Every listed difference is an in-between value of a CSS transition (a colour 0.84 against 0.80 opaque, a scale of 1.349 against 1.348). With `transition` removed from the source, both apps match for 300 events x 2 seeds. So I think it is the rig: the last change to it clicks the compiled page first, and it does not wait for transitions in apps without a timer. The 4,800 clean events in task-1c.md were from before that change. The README says this openly. Fix the rig, rerun, then simplify the README.
2. **No warning above 2,000,000,000.** `let n = 1; b.onclick = () => { n = n * n + 3; show(n); }` compiles without one. The plan promises a warning for known precision risks. Documented as a limit. I did not check what the page then shows.
3. No wrong formula and no unexpected refusal turned up while testing the snippets.

## Decisions
- **No ready-made Hacker News text.** Its guidelines ask people not to post generated or AI-edited text, comments included. `LAUNCH.md` gives the facts and eight questions to answer in the owner's own words. The X posts are drafts.
- The clip draft uses plain drawn panels for source, command and search, with real text and a counted number of results. The pointer is drawn at the real mouse positions. `LAUNCH.md` says both, and that the draft is not proof.
- Snake in the footage is played by a script, one of six recordings; it eats four apples.

## Doubts
- Chrome's own settings page was never opened. The address `chrome://settings/content/javascript` comes from a 2021 article.
- The GitHub links could not be opened from here (403). `chenglou/pretext` was seen in a stored copy of the profile page; Handwired was not, so the README has no link for it. The website does.
- The site still says nothing about quick presses on slow computers.
- Launch dates and times are assumptions from the plan.
