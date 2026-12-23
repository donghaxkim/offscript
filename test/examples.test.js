// Plays every example as its author wrote it, with JavaScript on.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, openPage } from './browser.js';

let browser;
before(async () => { browser = await chromium.launch(); });
after(() => browser.close());

/** Opens an example, runs `play`, and fails on any uncaught page error. */
async function withExample(name, play, { random, clock = false } = {}) {
  const page = await openPage(browser, { scripts: true, width: 360, height: 740 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  if (clock) await page.clock.install({ time: 0 });
  if (random !== undefined) await page.addInitScript(r => { Math.random = () => r; }, random);
  await page.goto(new URL(`../examples/${name}.html`, import.meta.url).href);
  try {
    await play(page, id => page.locator(`#${id}`).textContent());
    assert.deepEqual(errors, []);
  } finally {
    await page.context().close();
  }
}
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();

for (const name of ['counter', 'calculator', 'tictactoe', 'pizza', 'memory', 'snake']) {
  test(`${name}: nothing external, and it fits a 360 px screen`, () => withExample(name, async page => {
    const html = await page.content();
    assert.doesNotMatch(html, /(src|href)=|url\(|@import/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360);
  }));
}

test('counter: adds, subtracts, resets', () => withExample('counter', async (page, text) => {
  for (let i = 0; i < 3; i++) await press(page, 'Add one');
  assert.equal(await text('count'), '3');
  for (let i = 0; i < 5; i++) await press(page, 'Subtract one');
  assert.equal(await text('count'), '-2');
  await press(page, 'Reset');
  assert.equal(await text('count'), '0');
}));

test('calculator: arithmetic, chaining, limits and errors', () => withExample('calculator', async (page, text) => {
  const names = { '+': 'Add', '-': 'Subtract', '*': 'Multiply', '/': 'Divide', '=': 'Equals', '<': 'Delete last digit', C: 'Clear' };
  const cases = [
    ['12+34=', '46'], ['5-9=', '-4'], ['7/2=', '3'], ['5-9=*7/2=', '-14'], ['5-10/2=', '-2'],
    ['2+3*4=', '20'], ['8+*3=', '24'], ['12<3=', '13'], ['5=7', '7'], ['5+=', '10'],
    ['123456789', '12345678'], ['99999999+1=', 'Error'], ['99999*1000=', '99999000'],
    ['0-99999999=', '-99999999'], ['99999999*99999999=', 'Error'], ['8/0=', 'Error'], ['8/0=5+1', 'Error'],
  ];
  for (const [keys, expected] of cases) {
    await press(page, 'Clear');
    for (const key of keys) await press(page, names[key] ?? key);
    assert.equal(await text('display'), expected, keys);
  }
  await press(page, 'Clear');
  assert.equal(await text('display'), '0');
}));

test('tictactoe: a win, a loss and a draw, with the score kept', () => withExample('tictactoe', async (page, text) => {
  const cells = page.locator('.cell');
  const game = async (squares, result) => {
    for (const i of squares) await cells.nth(i).click();
    assert.equal(await text('status'), result);
  };
  const marks = () => page.locator('.cell b').allTextContents();

  await game([0, 0, 8], 'Your move');               // the second click on 0 is ignored
  assert.deepEqual(await marks(), ['X', '', 'O', '', 'O', '', '', '', 'X']);
  await game([6, 3], 'You win!');
  assert.equal(await page.locator('.cell.win').count(), 3);
  const finished = await marks();
  await cells.nth(1).click();                       // the game is over
  assert.deepEqual(await marks(), finished);

  await press(page, 'New game');
  assert.deepEqual(await marks(), Array(9).fill(''));
  assert.equal(await page.locator('.cell.win').count(), 0);
  await game([0, 1, 3], 'The computer wins');
  assert.equal(await page.locator('.cell.win.o').count(), 3);

  await press(page, 'New game');
  await game([0, 2, 7, 3, 5], 'It’s a draw');
  assert.equal(await page.locator('.cell.win').count(), 0);
  assert.deepEqual([await text('wins'), await text('losses'), await text('draws')], ['1', '1', '1']);
}));

test('pizza: total, deal, pictures and receipt', () => withExample('pizza', async (page, text) => {
  assert.equal(await text('total'), '$17');                      // medium 14 + pepperoni 3
  await page.getByLabel('Large').check();
  await page.getByLabel('Mushrooms').check();
  await page.getByLabel('Pepperoni').uncheck();
  await page.getByLabel('Fresh basil').check();
  assert.equal(await text('total'), '$21');                      // 18 + 2 + 1
  assert.equal(await page.locator('.layer.on').count(), 2);
  assert.ok(await page.locator('#deal').isDisabled());
  await press(page, 'One more');
  await press(page, 'Apply');
  await page.getByLabel('Delivery', { exact: true }).selectOption('express');
  assert.equal(await text('total'), '$44');                      // 21 * 2 + 7 - 5
  await page.locator('#order').click();
  assert.ok(await page.locator('#placed').isVisible());
  assert.ok(await page.locator('#builder').isHidden());
  assert.equal(await text('line-pizza'), '2 × Large pizza');
  assert.equal(await text('line-total'), '$44');
  assert.deepEqual(await page.locator('.extra:visible').allTextContents(), ['with mushrooms', 'with fresh basil']);
  await press(page, 'Change order');
  await press(page, 'One fewer');                                // the deal needs two pizzas
  assert.equal(await text('total'), '$28');
  for (let i = 0; i < 8; i++) await press(page, 'One more');
  assert.ok(await page.locator('#more').isDisabled());
  assert.equal(await text('quantity'), '9');
}));

test('memory: a mismatch stays visible, then the whole deck is solved', () => withExample('memory', async (page, text) => {
  const cards = page.locator('.card'), faces = page.locator('.card b');
  const deal = async () => {                                     // look at every card, two at a time
    const seen = [];
    for (let i = 0; i < 12; i++) { await cards.nth(i).click(); seen.push(await faces.nth(i).textContent()); }
    return seen;
  };
  const first = await deal();
  assert.equal(new Set(first).size, 6);
  await press(page, 'New game');
  assert.equal(await text('moves'), '0');
  assert.equal(await page.locator('.card.up').count(), 0);

  const deck = await deal();
  assert.equal(await text('moves'), '6');
  await press(page, 'New game');
  const again = await deal();
  assert.notDeepEqual([first, deck], [deck, again]);             // two identical shuffles in a row: about 1 in 10^13

  let moves = 6;
  for (let i = 0; i < 12; i++) {
    if (await cards.nth(i).evaluate(c => c.classList.contains('found'))) continue;
    await cards.nth(i).click();
    await cards.nth(i).click();                                  // the same card twice is not a move
    await cards.nth(again.lastIndexOf(again[i])).click();
    moves++;
  }
  assert.equal(await page.locator('.card.found').count(), 12);
  assert.equal(await text('moves'), String(moves));
  assert.equal(await text('hint'), `All six pairs in ${moves} moves!`);
}));

test('memory: two different cards stay up until the next click', () => withExample('memory', async (page, text) => {
  const up = () => page.locator('.card.up').count();
  // Math.random() = 0.999 leaves the deck in order: pairs sit side by side.
  await page.locator('.card').nth(0).click();
  await page.locator('.card').nth(2).click();
  assert.equal(await up(), 2);
  assert.equal(await text('hint'), 'No match. Pick another card.');
  await page.locator('.card').nth(4).click();
  assert.equal(await up(), 1);
  await page.locator('.card').nth(5).click();
  assert.equal(await page.locator('.card.found').count(), 2);
  await page.locator('.card').nth(0).click();
  await page.locator('.card').nth(2).click();
  await page.locator('.card').nth(4).click();                    // a found card changes nothing
  assert.equal(await up(), 4);
}, { random: 0.999 }));

test('snake: starts paused, eats, grows, hits a wall, restarts, bites itself', () => withExample('snake', async (page, text) => {
  const ticks = n => page.clock.runFor(500 * n);
  const squares = name => page.locator('.cell').evaluateAll(
    (cells, name) => cells.flatMap((c, i) => c.classList.contains(name) ? [i] : []), name);

  await ticks(3);
  assert.deepEqual(await squares('snake'), [33, 34, 35]);
  assert.deepEqual(await squares('food'), [38]);
  await press(page, 'Start');
  await press(page, 'Left');                                     // a U-turn is ignored
  await ticks(2);
  assert.deepEqual(await squares('snake'), [35, 36, 37]);
  await ticks(1);
  assert.deepEqual(await squares('snake'), [35, 36, 37, 38]);
  assert.deepEqual(await squares('food'), [63]);                 // Math.random() = 0.999
  assert.equal(await text('score'), '1');
  await press(page, 'Pause');
  await ticks(4);
  assert.deepEqual(await squares('head'), [38]);
  await press(page, 'Right');                                    // an arrow also resumes
  await ticks(1);
  assert.equal(await text('message'), 'Eat the apples. Mind the walls.');
  await ticks(1);
  assert.equal(await text('message'), 'Ouch! Game over.');
  assert.deepEqual(await squares('head'), [39]);
  await press(page, 'Up');
  await ticks(2);
  assert.deepEqual(await squares('head'), [39]);

  await press(page, 'Play again');
  assert.equal(await text('score'), '0');
  await ticks(3);                                                // to 38, eating
  await press(page, 'Down');
  await ticks(3);                                                // to 62
  await press(page, 'Right');
  await ticks(1);                                                // to 63, eating
  assert.equal(await text('score'), '2');
  assert.deepEqual(await squares('food'), []);                   // the only offered spot is taken
  await press(page, 'Up');
  await ticks(1);
  assert.deepEqual(await squares('food'), []);
  await press(page, 'Left');
  await ticks(1);                                                // into its own body at 54
  assert.equal(await text('message'), 'Ouch! Game over.');
  assert.deepEqual(await squares('snake'), [46, 54, 55, 62, 63]);
}, { random: 0.999, clock: true }));
