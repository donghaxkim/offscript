// Takes the pictures of the demos for the landing page, from the compiled demos in site/dist, with JavaScript off.
// Only needed when an example changes: node site/build.js && node site/shots.js && node site/build.js
import { fileURLToPath } from 'node:url';
import { chromium, openPage } from '../test/browser.js';
const at = path => fileURLToPath(new URL(path, import.meta.url));
const press = (...names) => async page => { for (const name of names) { await page.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(250); } };
const SHOTS = {
  counter: { width: 600, height: 550, play: press(...Array(7).fill('Add one')) },
  calculator: { width: 676, height: 620, play: press('5', '5', '3', '5') },
  pizza: { width: 1000, height: 750, play: page => page.getByLabel('Mushrooms').check() },
  memory: { width: 740, height: 678, play: async page => { await page.locator('button').nth(1).click(); await page.waitForTimeout(250); await page.locator('button').nth(6).click(); } },
  snake: { width: 700, height: 525, play: async () => {} },
};
const browser = await chromium.launch();
try {
  for (const [name, { play, ...size }] of Object.entries(SHOTS)) {
    const page = await openPage(browser, { ...size, deviceScaleFactor: 1200 / size.width });
    await page.goto(`file://${at(`dist/demos/${name}.html`)}`);
    await page.waitForTimeout(600);
    await play(page);
    await page.waitForTimeout(800);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
    await page.screenshot({ path: at(`src/img/${name}.png`), animations: 'allow' });    // 'disabled' would wipe the memory
    await page.context().close();
  }
} finally { await browser.close(); }
