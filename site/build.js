// Builds the website into site/dist. Usage: node site/build.js   (or: npm run build:site)
// The landing page and the demos go through the compiler itself. Only the playground and check.html contain JavaScript.
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/index.js';

// Fill these in when they exist. While empty, links to them are left out.
const REPO = '';                            // such as https://github.com/name/offscript
const SITE = '';                            // such as https://offscript.example

const EXAMPLES = ['tictactoe', 'counter', 'calculator', 'pizza', 'memory', 'snake'];
const at = path => fileURLToPath(new URL(path, import.meta.url));
const read = path => readFile(at(path), 'utf8');
const escape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const kb = n => (n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);

/** Fills in {{NAME}}, and drops <!--if NAME-->...<!--/if--> when NAME is empty. */
function fill(text, values) {
  const need = name => { if (!(name in values)) throw new Error(`No value for ${name}`); return values[name]; };
  return text.replace(/<!--if (\w+)-->([\s\S]*?)<!--\/if-->/g, (_, name, inside) => (need(name) ? inside : ''))
    .replace(/\{\{(\w+)\}\}/g, (_, name) => need(name));
}
/** CSS for the page, with hints for where a long line may be broken. The characters stay the same. */
const show = css => escape(css).replace(/^--\w+:|var\(--\w+\)|style\(--\w+:\d+\)/g, '<span>$&</span>').replace(/[;{]/g, (c, i, all) => (/&\w+$/.test(all.slice(0, i)) ? c : `${c}<wbr>`));
/** The one line in a text that has this in it. The page must never show an excerpt that is not real. */
function line(text, has) {
  const found = text.split('\n').filter(l => (typeof has === 'string' ? l.includes(has) : has.test(l)));
  if (found.length !== 1) throw new Error(`Expected one line with ${has}, found ${found.length}`);
  return found[0].trim();
}

const sizes = [];
async function put(name, text) {
  await writeFile(at(`dist/${name}`), text);
  sizes.push([name, Buffer.byteLength(text), gzipSync(text).length]);
}
function compiled(name, source) {
  const { html, report } = compile(source, { filename: name });
  for (const w of report.warnings) console.warn(`${name}:${w.line}:${w.column} ${w.message}`);
  return html;
}

await rm(at('dist'), { recursive: true, force: true });
await mkdir(at('dist/demos'), { recursive: true });
await cp(at('src/img'), at('dist/img'), { recursive: true });

// ---- demos
const sources = {}, demos = {};
for (const name of EXAMPLES) {
  sources[name] = await read(`../examples/${name}.html`);
  demos[name] = compiled(`${name}.html`, sources[name]);
  await put(`demos/${name}.html`, demos[name]);
}

// ---- landing page
const css = demos.pizza.split('===== original =====')[0];
const js = has => line(sources.pizza, has);
const jsTotal = js('const total ='), feeLine = js('const fee =');
const page = fill(await read('src/index.html'), {
  REPO, SITE,
  GAME: sources.tictactoe.match(/<script>\n([\s\S]*?)\n<\/script>/)[1],
  TTT_IN: kb(Buffer.byteLength(sources.tictactoe)), TTT_OUT: kb(Buffer.byteLength(demos.tictactoe)), TTT_GZIP: kb(gzipSync(demos.tictactoe).length),
  JS_1: escape(js("$('more').addEventListener")),
  CSS_1: show(line(css, /^--n\d+:.*min\(9,/)),
  JS_2: escape(js("$('deal').textContent")),
  CSS_2: show(line(css, '"Needs two"')),
  JS_3: escape(`${feeLine}\n${jsTotal}`),
  CSS_3: show(line(css, /^--t\d+:calc\(.*:7;.*:4;.*:5;/)),
});
await put('index.html', compiled('index.html', page));
await put('check.html', await read('src/check.html'));

// ---- playground: one script, with the compiler inside it as the text of a worker
const bundle = async (entry, define) => (await build({
  entryPoints: [at(entry)], bundle: true, minify: true, write: false, format: 'iife', target: 'es2023', legalComments: 'none',
  charset: 'utf8', define,
})).outputFiles[0].text;
const worker = await bundle('src/worker.js');
const probe = compile(await read('src/probe.html')).html;
const json = x => JSON.stringify(x);
await put('playground.js', await bundle('src/playground.js', {
  WORKER_SOURCE: json(worker), PROBE_PAGE: json(probe), EXAMPLES: json(sources),
}));
// What the playground contains of others. Their licences ask that the notice travels with every copy.
const notices = ['acorn', 'parse5', 'entities'].map(async name => {
  const about = JSON.parse(await read(`../node_modules/${name}/package.json`));
  return `${name} ${about.version} (${about.license})\n\n${(await read(`../node_modules/${name}/LICENSE`)).trim()}\n`;
});
await put('licenses.txt', ['The playground (playground.js) contains offscript and the libraries below.\n',
  `offscript (MIT)\n\n${(await read('../LICENSE')).trim()}\n`, ...await Promise.all(notices)].join(`\n${'-'.repeat(72)}\n\n`));
await put('playground.html', fill(await read('src/playground.html'), { REPO, SITE }));

for (const [name, bytes, gz] of sizes) console.log(`${name.padEnd(24)}${kb(bytes).padStart(9)}${kb(gz).padStart(9)} gzipped`);
