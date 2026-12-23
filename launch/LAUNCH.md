# Launch kit

Nothing here has been published. Every step that others can see is yours to take.

**No one can promise that this spreads.** What you control: the claim is surprising, anyone can check it, and it is true. Judge the launch by whether people try to make their own app with it.

Lines marked *(assumption)* are guesses that nobody checked.

- [1. Checklist, in order](#1-checklist-in-order)
- [2. The clip](#2-the-clip)
- [3. Posts for X](#3-posts-for-x)
- [4. Hacker News](#4-hacker-news)
- [5. Answers to objections](#5-answers-to-objections)
- [6. The first 48 hours](#6-the-first-48-hours)
- [7. If someone ships something similar first](#7-if-someone-ships-something-similar-first)
- [8. Files in this folder](#8-files-in-this-folder)

## 1. Checklist, in order

### Before anyone sees it
- [ ] Play all six examples in your own Chrome with JavaScript blocked. If one fails, stop here.
- [ ] Read [How it works](../docs/HOW-IT-WORKS.md). Close it. Explain in your own words, out loud, how CSS remembers a number. This is Gate 4, and it decides about Hacker News.
- [ ] Check the name "offscript" for trademarks. It was free on npm on 23 December 2026. Nothing else was checked.
- [ ] Decide who the copyright line in `LICENSE` should name. It now says "offscript contributors".
- [ ] Create the GitHub repository and push. Read `JOURNEY.md` first: it becomes public too.
- [ ] Fill in `REPO` and `SITE` at the top of `site/build.js`. Run `npm run build:site`. Put `site/dist/` on a web host.
- [ ] Open the site from another device. Click every link in the README and on the site. The links to GitHub projects could not be opened from the machine that built this.
- [ ] Optional: publish to npm. Then change "not on npm yet" in the README. The launch does not need it.

### Gates
From the plan. The numbers are judgement calls, not research.

| Gate | When | What | Go on if | If not |
|---|---|---|---|---|
| 1 | 4 to 10 January | Show 5 developers the page and say nothing. Ask "What is this doing?" and "What would you do with it?" | 4 of 5 explain it within a minute, and 3 try to break it or send it to someone | Fix the first ten seconds of the page |
| 2 | same week | One quiet post on X: the clip, no link | People ask "how?" or say "fake" | Change the demo in the clip. Try once more |
| 3 | same week | Real devices: an Android phone, a Windows PC, a Mac, in Chrome or Edge | All demos work | Fix it, or list it as unsupported |
| 4 | before Hacker News | You explain the memory in your own words | It feels comfortable | Launch on X only |

After Gate 3, correct the browser section in the README, in `docs/SUPPORTED.md` and on the site. They now say that only Chromium 159 was tested.

### Launch day
- [ ] Tuesday 12 to Thursday 14 January 2027, in the morning, US Eastern time *(assumption: common practice)*. Late December and early January are probably quiet *(assumption)*.
- [ ] Keep the next four hours free. If you cannot, pick another day.
- [ ] Post on X. Put the link and the credits in replies.
- [ ] Hacker News on the same day or the next.
- [ ] Do not ask anyone for upvotes or comments. Hacker News forbids it.

## 2. The clip

**`draft-clip.mp4` is a draft. Do not post it as proof.** Its caption says that JavaScript is disabled, and that is true of the browser it was recorded in. A viewer cannot see it. The public clip has to show your own Chrome while you block JavaScript. That is the proof.

### Set up (about 10 minutes)
1. Use a clean Chrome profile: no extensions, bookmarks, or other tabs with private things.
2. Put the page on its real address. That looks better than a file, and the address bar shows the blocked icon.
3. Open three tabs: `chrome://settings/content/javascript`, the tic-tac-toe demo, and the original `examples/tictactoe.html` in a text editor or on GitHub.
4. Zoom to 125 or 150 percent, so it can be read on a phone. Record the window at 1080p or higher. Turn on the system's do-not-disturb.
5. Practise a win: top left, bottom right, bottom left, middle left. The computer plays the same way every time.

The menu names in Chrome were not checked in a real window. Use what you see.

### Shot list (18 seconds)

| Time | On screen | You do | Caption |
|---|---|---|---|
| 0:00 to 0:03 | Chrome's JavaScript setting | Click "Don't allow". Show the pointer. | JavaScript: off |
| 0:03 to 0:05 | The tic-tac-toe tab | Reload. Rest the pointer next to the "JavaScript blocked" icon for half a second. | |
| 0:05 to 0:07 | The board | Click top left. The computer answers. | This is a normal JavaScript app, |
| 0:07 to 0:12 | The board | Bottom right, bottom left, middle left. The winning line turns dark. | compiled to only HTML and CSS. |
| 0:12 to 0:14 | The original source | Slow scroll past `function computerMove()` | What I wrote |
| 0:14 to 0:18 | View source of the compiled page | Search for `<script`. Hold on the "0/0". | What the browser gets |

- Record 0:00 to 0:12 **in one take**. A cut between the setting and the game is where people will say "fake".
- No music, no zoom effects, no title card. The clip must make sense without sound.
- Do one version with Snake in place of tic-tac-toe, as a spare. Snake moves without a click, which answers "the clicking does the work".
- Turn JavaScript back on afterwards.

## 3. Posts for X

Drafts. Change the words until they sound like you. Each one is true as written today. Check that again on the day.

**Main post, with the clip**

> I turned off JavaScript. My app still works.
>
> It's a normal JavaScript app, compiled to only HTML and CSS.

**Reply 1**

> Try it, and turn JavaScript off yourself: [link]
>
> Chrome and Edge only. It doesn't work in Firefox or Safari yet.

**Reply 2**

> The trick for remembering things in CSS is not mine. It's Jane Ori's CPU Hack. Lyra Rebane's x86CSS showed that it can carry a whole program. Shu Ding's zero-js compiles its own language to CSS. Naelis's stateful-css plays chess in CSS. All worth a look.

**Reply 3**

> What it can't do: typed text, sliders, fetch, storage, lists that grow. If your app needs one of those, the compiler says which line.

**Reply 4**

> AI agents wrote the code. I had the idea and directed it. The notebook they kept is in the repo, including what went wrong: [link to JOURNEY.md]

**Reply 5**

> Paste your own small app and see if it survives. It may not: of 20 ordinary small apps, 15 compile as they are, 2 need a change that the message explains, and 3 can never work. It was tuned on those 20, so expect less from yours. [link to the playground]

**The quiet post for Gate 2** (clip, no link)

> JavaScript is off in this browser. The computer still plays back.

Use the accounts of the people you credit only if you have checked them. Do not say "first". Shu Ding's project came earlier, and so did x86CSS and stateful-css.

## 4. Hacker News

**Write this one yourself.** The [guidelines](https://news.ycombinator.com/newsguidelines.html) ask people not to put generated or AI-edited text in posts and comments. So there is no draft to copy here, only the facts. The same goes for your answers in the thread.

[Show HN](https://news.ycombinator.com/showhn.html) also wants something that people can try without signing up, that you worked on yourself, and that you can discuss. It says quickly generated one-offs do not belong there. Expect someone to raise that, because AI agents wrote the code. If Gate 4 did not feel comfortable, skip Hacker News. That is a fine decision.

**Title.** It must start with "Show HN:". Say what it does, without adjectives. The plan suggests: *Show HN: Offscript – Compile small JavaScript apps to HTML and CSS*.

**Link** to the site, not to the clip.

**First comment.** Answer these in your own words, in ten sentences or fewer:

1. Why did you want this?
2. What does it do? (JavaScript in, HTML and CSS out, and it remembers between clicks.)
3. How does it remember? (Two paused animations. A click flips a switch. One formula per variable.)
4. What surprised you? (For example: taking a screenshot could erase the app's memory. Or: an idle frame has to stand between the two steps.)
5. What can't it do, and in which browsers?
6. Whose ideas does it use? (Jane Ori, Lyra Rebane, Shu Ding, Patrick Brosset. Naelis's stateful-css is related work, found after the build.)
7. Who wrote the code? (AI agents, under your direction. Say what you decided yourself.)
8. What do you want to hear from people?

## 5. Answers to objections

For X you can adapt these. For Hacker News they are only facts to know.

| They say | The honest answer |
|---|---|
| Why? | To see how far CSS has come. Don't build your bank with it. |
| This is what JavaScript is for. | Yes. Use JavaScript. This is an experiment. |
| Chrome only, like the IE days. | True. The memory trick does not work in Firefox or Safari. The page says so there. |
| It's the checkbox trick. | That needs one control per situation. This stores numbers and calculates new ones. The calculator handles eight digits. |
| Just use x86CSS. | You can, by way of C and an emulated processor. This keeps your buttons, layout and CSS. |
| stateful-css did this already. | It remembers clicks too, and its [chess and its computer](https://github.com/NaelisSegal/stateful-css) go further than our demos. There you write the rules in CSS, or Rust for its CSS computer. Here you bring an ordinary JavaScript page. |
| zero-js did this already. | It compiles its own language and works everything out from the current inputs. This takes JavaScript and remembers earlier clicks. Both are worth a look. |
| The clicking does the work. | A click only says that something happened. CSS chooses the computer's move. Snake moves with no click at all. |
| There is a script somewhere. | Search the source for `<script`. Better, block JavaScript yourself. |
| The comment at the end contains JavaScript. | Yes, that is your original source, so people can remix it. A comment never runs. `--no-source` leaves it out. |
| It drops my fast clicks. | It can. Two quick presses on the same button cancel out, and on a slow computer the gap grows. The README has the numbers. |
| AI wrote it. | Yes. The notebook shows how, with the mistakes. The README says how it is tested, with numbers and commands. |
| How do you know it's correct? | The original and the compiled page get the same random events and are compared after each one. That is evidence, not proof. If you find a difference, send the page. |
| 72 KB for tic-tac-toe! | Yes, 11 KB compressed. It costs size. |
| It's bad for accessibility. | Buttons stay real buttons, and Enter and Space work. A screen reader may say "expanded", and none has been tested. Don't use it where that matters. |
| My app doesn't compile. | That happens a lot. 15 of our 20 test apps compile unchanged, but the compiler was improved with those at hand. Of ten new ones, 2 compiled at first. Which line did it name? Send it. Those reports decide what comes next. |

If you do not know the answer, say so.

## 6. The first 48 hours

**Hours 0 to 4.** Answer questions, the sceptical ones first. Someone who tries to break it is the best visitor you can have. Do not argue about whether it should exist.

**Hours 4 to 48**
- Every wrong result is urgent. The promise is "it does the same, it warns, or it refuses". Ask for the page, make it as small as you can, add it as a test, and fix it the same day if possible. If you cannot, add it to `docs/SUPPORTED.md`.
- "It refuses my code" is a wish, not a bug. Collect these in one list, and count them.
- Share the best app that someone else made. Ask them first.
- Correct mistakes in your posts openly, in a reply.
- If something serious comes up, such as a script in the output, say so in the thread at once.

**What to count.** These are targets from the plan, not forecasts.

| After 48 hours | Weak | Good | Great |
|---|---|---|---|
| Replies that ask how, or try to disprove it | under 5 | 20 or more | 100 or more |
| Hacker News points | under 20 | 50 or more | 200 or more |
| **People who made their own app** | 0 | 3 or more | 15 or more |

The last row matters most. For scale: the "Show HN" of x86CSS had 275 points when it was looked up in December 2026.

**If it stays quiet:** leave it a week. Then write down the most interesting problem from `JOURNEY.md` as a post of its own. Do not post the same link again and again.

**After that:** turn the journey into an article, and let the list of refused code decide the next feature.

## 7. If someone ships something similar first

This is the risk of waiting until January. Look once every few days: search X and Hacker News for "CSS" with "no JavaScript", and look at zero-js and stateful-css.

1. Try theirs. Does it take ordinary JavaScript? Does it remember earlier clicks?
2. If it is different, change nothing. Add it to the credits, with one fair sentence about the difference.
3. If it is much the same, launch within a day or two. Skip Gates 1 and 2. **Do not skip Gate 3**, or your own check with JavaScript blocked.
4. Say that theirs came first, and link to it. For example: "[Name] released [project] this week. We got to the same idea separately. Here is where mine differs: ..." Say that only if it is true.
5. Never hint that they copied you.

## 8. Files in this folder

| File | What it is |
|---|---|
| `draft-clip.mp4` | DRAFT, 1080 x 1080, no sound. Source, compile, two games, search. |
| `footage/tictactoe.mp4` | A win against the computer, at real speed |
| `footage/snake.mp4` | Snake, played with the on-screen arrows |
| `footage/pizza.mp4` | Building and placing an order |
| `footage/record.js`, `edit.py`, `draft.py` | The scripts that made them |

**What is real in the footage.** The pages are the examples in this repository, compiled with offscript. JavaScript was disabled in the browser that ran them (Chromium 159 without a window). Clicks are real mouse clicks at human speed. Nothing is sped up.

**What is not.**
- The **pointer is drawn afterwards**, because a browser without a window does not show one. It is at the place where the mouse really was. The ring at each click is drawn too.
- Snake was played by a script that looks at the board and presses the arrows. It was recorded six times, and one good game was chosen.
- In `draft-clip.mp4`, the source, the command and the search are **drawn panels**, not screen recordings. Their text is real: the source file, what the command printed (one line is broken in two), and the compiled page, and the results are counted by a program. They are plain on purpose, so that nobody takes them for a browser or its settings. Between scenes there are cuts.

If you use any of these files in public, do not call them a screen recording of your own computer.

To make them again (Node, Playwright, Python with Pillow, ffmpeg):

```sh
node launch/footage/record.js /tmp/frames
python3 launch/footage/edit.py /tmp/frames launch/footage
python3 launch/footage/draft.py /tmp/frames launch/draft-clip.mp4
```
