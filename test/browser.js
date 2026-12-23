// Finds Playwright in a normal install, or in the build sandbox. Without it, test files that need a browser skip.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw;
for (const id of ['playwright', process.env.PLAYWRIGHT_MODULE ?? '/opt/npm-tools/node_modules/playwright']) {
  try { pw = require(id); break; } catch { /* try the next one */ }
}
if (!pw) {
  const message = 'Playwright is needed for browser tests: npm i --no-save playwright && npx playwright install chromium';
  if (!process.argv[1]?.endsWith('.test.js')) throw new Error(message);
  const { test } = await import('node:test');
  test('browser tests', { skip: message }, () => {});
  process.on('exit', () => { process.exitCode = 0; });
  await new Promise(() => {});              // the rest of the file cannot run; Node ends when the report is written
}
export const { chromium, firefox, webkit } = pw;
/** Opens a page. scripts:false means JavaScript is disabled. */
export async function openPage(browser, { scripts = false, width = 420, height = 700, ...rest } = {}) {
  const context = await browser.newContext({ javaScriptEnabled: scripts, viewport: { width, height }, ...rest });
  return context.newPage();
}
