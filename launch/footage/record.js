// Records the compiled examples in a real browser with JavaScript disabled. Then run edit.py.
//
//   PLAYWRIGHT_BROWSERS_PATH=/tmp/brw node launch/footage/record.js FOLDER [tictactoe snake pizza]
//
// FOLDER/<name>/ gets the frames, each with the time it appeared, and log.json with where the mouse was.
// The mouse really moves and clicks. A headless browser does not draw a pointer, so edit.py adds one at the same places.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { compile } from '../../src/index.js';
import { chromium } from '../../test/browser.js';

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error('Give a folder for the frames');
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });

class Hand {
  constructor(page, x, y) { Object.assign(this, { page, x, y, path: [] }); this.note(); }
  note(press = false) { this.path.push({ t: Date.now(), x: this.x, y: this.y, press }); }
  /** Moves like a person: slow, fast, slow. */
  async to(target, ms) {
    const box = typeof target === 'string' ? await this.page.locator(target).boundingBox() : target;
    const [x0, y0, start] = [this.x, this.y, Date.now()], x1 = box.x + box.width * .54, y1 = box.y + box.height * .56;
    for (let k = 0; k < 1;) {
      k = Math.min(1, (Date.now() - start) / ms);
      const e = k * k * (3 - 2 * k), bend = Math.sin(Math.PI * e) * Math.hypot(x1 - x0, y1 - y0) * .06;
      this.x = x0 + (x1 - x0) * e; this.y = y0 + (y1 - y0) * e - bend;
      await this.page.mouse.move(this.x, this.y);
      this.note();
      await wait(12);
    }
  }
  async click(target, ms = 550, pause = 90) {
    if (ms) await this.to(target, ms);
    await wait(pause);
    this.note(true);
    await this.page.mouse.down(); await wait(70); await this.page.mouse.up();
    this.note();
  }
}

const cell = n => `.cell >> nth=${n}`;
const APPS = {
  tictactoe: { size: 640, start: [420, 610], async play(hand) {
    await wait(700);
    for (const [n, ms] of [[0, 800], [8, 700], [6, 650], [3, 600]]) { await hand.click(cell(n), ms); await wait(750); }
    await hand.to({ x: 560, y: 330, width: 20, height: 20 }, 600);
    await wait(1700);
  } },
  pizza: { size: 900, start: [640, 860], async play(hand) {
    await wait(600);
    await hand.click('.sizes label >> nth=2', 750); await wait(420);
    await hand.click('.toppings label >> nth=0', 600); await wait(420);
    await hand.click('.toppings label >> nth=2', 450); await wait(420);
    await hand.click('#more', 600); await wait(420);
    await hand.click('#deal', 600); await wait(520);
    await hand.click('#order', 600); await wait(1900);
  } },
  snake: { size: 640, start: [470, 600], async play(hand, page) {
    const names = ['.up', '.right', '.down', '.left'], buttons = [];
    for (const name of names) buttons.push(await page.locator(name).boundingBox());
    await wait(500);
    await hand.click('#start', 500);
    const end = Date.now() + 8300;
    let heading = 1, last = -1, at = -1;
    while (Date.now() < end) {
      const seen = await page.evaluate(() => [...document.querySelectorAll('.cell')].map(c => { const s = getComputedStyle(c); return [s.backgroundColor === 'rgb(31, 63, 174)', s.backgroundImage]; }));
      // The colour of the head fades in, so its eyes are seen earlier.
      const apple = picture => picture.includes('rgb(224, 34, 27)');
      const head = seen.findIndex(([, picture]) => picture !== 'none' && !apple(picture)), food = seen.findIndex(([, picture]) => apple(picture));
      if (head < 0 || food < 0 || head === last) { await wait(15); continue; }
      last = head;
      const free = (x, y, d) => {
        const nx = x + [0, 1, 0, -1][d], ny = y + [-1, 0, 1, 0][d];
        return nx >= 0 && ny >= 0 && nx < 8 && ny < 8 && !seen[ny * 8 + nx][0];
      };
      /** Straight on while that brings it closer; otherwise turn towards the apple. */
      const choose = (x, y) => {
        const closer = [y > food >> 3, x < food % 8, y < food >> 3, x > food % 8], sides = [(heading + 1) % 4, (heading + 3) % 4];
        if (closer[heading] && free(x, y, heading)) return heading;
        return sides.find(d => closer[d] && free(x, y, d)) ?? (free(x, y, heading) ? heading : sides.find(d => free(x, y, d)) ?? heading);
      };
      let x = head % 8, y = head >> 3, turn = choose(x, y);
      if (turn !== heading) {
        await hand.click(buttons[turn], at === turn ? 0 : 130, 20);
        at = heading = turn;
        continue;
      }
      // Like a person: the hand is already at the next button before it is needed.
      while (turn === heading && free(x, y, heading)) { x += [0, 1, 0, -1][heading]; y += [-1, 0, 1, 0][heading]; turn = choose(x, y); }
      if (turn !== heading && at !== turn) { await hand.to(buttons[turn], 260); at = turn; }
    }
  } },
};

for (const name of only.length ? only : Object.keys(APPS)) {
  const app = APPS[name], dir = `${folder}/${name}`;
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const { html } = compile(readFileSync(new URL(`../../examples/${name}.html`, import.meta.url), 'utf8'), { filename: name });
  // The scale is given to the whole browser, because only then the frames have all 1080 pixels.
  const browser = await chromium.launch({ args: [`--force-device-scale-factor=${1080 / app.size}`, `--window-size=${app.size},${app.size}`] });
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: null });
  const page = await context.newPage();
  await page.setContent(html);
  await wait(1200);
  const hand = new Hand(page, ...app.start), session = await context.newCDPSession(page), frames = [];
  await page.mouse.move(hand.x, hand.y);
  session.on('Page.screencastFrame', f => {
    const file = `${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(`${dir}/${file}`, Buffer.from(f.data, 'base64'));
    frames.push({ t: f.metadata.timestamp * 1000, file });
    session.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await session.send('Page.startScreencast', { format: 'jpeg', quality: 95 });
  await wait(300);
  const from = Date.now();
  await app.play(hand, page);
  const to = Date.now();
  await session.send('Page.stopScreencast');
  hand.note();
  await page.screenshot({ path: `${dir}/last.png`, animations: 'allow' });
  writeFileSync(`${dir}/log.json`, JSON.stringify({ name, scale: 1080 / app.size, from, to, frames, path: hand.path }));
  console.log(name, `${((to - from) / 1000).toFixed(1)} s, ${frames.length} frames`);
  await browser.close();
}
