// Compiles the fixtures and the examples, and plays each one against its original in a real browser.
//
//   node test/prove.js [--events 300] [--seeds 1,2] [--slowdown 1] [--watch ms] [name ...]
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/index.js';
import { chromium } from './browser.js';
import { formatReport, runDifferential } from './differential.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const o = { events: 300, seeds: '1,2', slowdown: 1, watch: 0 }, names = [], args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const key = args[i].replace(/^--/, '');
  if (args[i].startsWith('--') && key in o) o[key] = key === 'seeds' ? args[++i] : +args[++i];
  else names.push(args[i]);
}

const files = [];
for (const dir of ['test/fixtures', 'examples']) for (const f of (await readdir(root + dir)).sort()) if (f.endsWith('.html')) files.push(`${dir}/${f}`);
const browser = await chromium.launch();
let bad = 0;
for (const file of files.filter(f => !names.length || names.some(n => f.endsWith(`/${n}.html`)))) {
  const originalHtml = await readFile(root + file, 'utf8'), start = performance.now();
  const { html, report } = compile(originalHtml, { filename: file });
  console.log(`${file}: compiled in ${Math.round(performance.now() - start)} ms, ${report.bytesOut} bytes, ${report.warnings.length} warnings`);
  if (report.warnings.length) { bad++; console.log(report.warnings); }
  for (const seed of String(o.seeds).split(',').map(Number)) {
    const began = Date.now();
    const r = await runDifferential({ originalHtml, compiledHtml: html, browser, clicks: o.events, seed, slowdown: o.slowdown, watchMs: o.watch });
    if (!r.ok) bad++;
    console.log(`  seed ${seed}: ${formatReport(r)} (${Math.round((Date.now() - began) / 1000)} s)`);
  }
}
await browser.close();
console.log(bad ? `${bad} problems` : 'all good');
process.exit(bad ? 1 : 0);
