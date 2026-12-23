// Finds Playwright in a normal install, or in the build sandbox.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
for (const id of ['playwright', '/opt/npm-tools/node_modules/playwright']) {
  try { pw = require(id); break; } catch { /* try the next one */ }
}
if (!pw) throw new Error('Playwright is needed for browser tests: npm i -D playwright && npx playwright install chromium');
export const { chromium, firefox, webkit } = pw;
/** Opens a page. scripts:false means JavaScript is disabled. */
export async function openPage(browser, { scripts = false, width = 420, height = 700, ...rest } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts, viewport: { width, height }, ...rest });
  return context.newPage();
}
