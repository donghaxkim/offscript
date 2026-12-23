// The code in the documents must do what the documents say, so this takes it out and tries it.
//
// A comment in front of a table or a code block says how to check it. Readers do not see it on GitHub.
//   <!-- check: click -->            the code in this table stands inside a click handler of the practice page
//   <!-- check: top -->              ... or at the top of its script
//   <!-- check: page -->             ... or is a piece of HTML by itself
//   <!-- check: css -->              ... or is CSS for a page where the class `on` changes
//   <!-- check: app -->              this block is a whole page, or HTML and a script, that compiles
//   <!-- check: copied FILE -->      every line of this block stands in FILE
//   <!-- check: compiled FILE -->    every line of this block stands in what offscript makes of FILE. `...` skips.
//                                    Instead of a file: `above`, the last `app` in the same document.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CompileError, compile } from '../src/index.js';
import { parsePage } from '../src/frontend.js';
import { compare, possibleEvents } from './helpers/sim.js';
import { randomNumbers } from './helpers/programs.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const DOCS = ['README.md', 'docs/SUPPORTED.md', 'docs/HOW-IT-WORKS.md'];
const doc = Object.fromEntries(DOCS.map(name => [name, read(name)]));

/** Every marked table or code block: { kind, argument, lines, line }. */
function marked(text) {
  const lines = text.split('\n'), out = [];
  lines.forEach((l, i) => {
    const m = /^<!-- check: (\w+) ?(.*?) -->$/.exec(l);
    if (!m) return;
    const from = i + 1, fence = lines[from].startsWith('```');
    let to = from + 1;
    while (to < lines.length && (fence ? lines[to] !== '```' : lines[to].startsWith('|'))) to++;
    assert.ok(fence || lines[from].startsWith('|'), `line ${i + 2}: no table or code block after the comment`);
    out.push({ kind: m[1], argument: m[2], lines: lines.slice(fence ? from + 1 : from, to), line: from + 1 });
  });
  return out;
}

/** The cells of a table row. `\|` is a bar inside a cell. */
const cells = row => row.trim().slice(1, -1).split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'));
const codeIn = cell => [...cell.matchAll(/(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g)].map(m => m[2].trim());

const FRAME = marked(doc['docs/SUPPORTED.md']).find(b => b.kind === 'frame').lines.join('\n');
const PLACE = {
  click: code => FRAME.replace('/* click */', () => code),
  top: code => FRAME.replace('/* top */', () => code),
  css: code => `<!DOCTYPE html>\n<body>\n<style>\n${code}\n</style>\n${CLASS}\n</body>`,
  page: code => `<!DOCTYPE html>\n<body>\n${code}\n</body>`,
};
const CLASS = "<div><div class=\"card\" id=\"c\"><b>x</b></div></div>\n<button onclick=\"go()\">Go</button>\n<script>function go() { document.getElementById('c').classList.toggle('on'); }</script>";
const isSnippet = {
  css: c => /\}$/.test(c), click: c => /[;}]$/.test(c), top: c => /[;}]$/.test(c), page: c => /^<.*>$/.test(c) };

/** Compiles, and does the same as the JavaScript for 60 random events. */
function works(html) {
  const { report } = compile(html);
  assert.deepEqual(report.warnings, []);
  const events = possibleEvents(parsePage(html)), next = randomNumbers(7);
  if (report.timers) events.push(['tick']);
  const difference = events.length && compare(html, Array.from({ length: 60 }, () => events[Math.floor(next() * events.length)]));
  if (difference) { delete difference.model; assert.fail(JSON.stringify(difference)); }
}

/** Refused, for a reason that lies in the snippet, and not because of a slip in the document. */
function refused(html, code) {
  let error;
  try { compile(html); } catch (e) { error = e; }
  assert.ok(error, 'the document says this is refused, but it compiles');
  assert.ok(error instanceof CompileError, error.stack);
  assert.ok(error.hint, 'there is a hint');
  assert.doesNotMatch(error.message, /not valid JavaScript/);
  if (!code.includes('box.')) assert.doesNotMatch(error.message, /is not declared/);
  const line = html.split('\n')[error.line - 1], first = html.split('\n').findIndex(l => l.includes(code.split('\n')[0]));
  // Something that cannot be remembered is reported where the variable is declared.
  if (!/would have to remember/.test(error.message)) assert.equal(error.line - 1, first, `points at: ${line}`);
}

let count = 0;
let app;
for (const name of DOCS) for (const block of marked(doc[name])) {
  const { kind, argument, lines, line } = block, where = `${name}:${line}`;
  if (kind in PLACE) {
    const head = cells(lines[0]);
    lines.slice(2).forEach((row, i) => cells(row).forEach((cell, column) => {
      const says = head[column], what = `${name}:${line + 2 + i}`;
      if (!['Works', 'Refused', 'Write instead', 'Warns', 'No warning'].includes(says)) return;
      const snippets = codeIn(cell);
      if (says !== 'Write instead' && cell) assert.ok(snippets.length === 1 && isSnippet[kind](snippets[0]), `${what}: "${cell}" should be one piece of code`);
      for (const code of snippets.filter(isSnippet[kind])) {
        count++;
        test(`${what} ${says.toLowerCase()}: ${code}`, () => {
          const html = PLACE[kind](code);
          if (says === 'Refused') refused(html, code);
          else if (says === 'Warns') assert.equal(compile(html).report.warnings.length, 1);
          else works(html);
        });
      }
    }));
  } else if (kind === 'app') {
    count++;
    app = lines.join('\n');
    test(`${where} compiles and does the same`, () => works(lines.join('\n')));
  } else if (kind === 'copied' || kind === 'compiled') {
    count++;
    const source = argument === 'above' ? app : read(argument);
    test(`${where} is ${kind} from ${argument}`, () => {
      const squeeze = s => s.replace(/\s+/g, ' ');
      const text = squeeze(kind === 'copied' ? source : compile(source).html);
      for (const l of lines) for (const part of l.split('...')) {
        const wanted = squeeze(part).trim();
        if (wanted && !/^\/\*.*\*\/$/.test(wanted)) assert.ok(text.includes(wanted), `not in the ${kind === 'copied' ? 'file' : 'compiled page'}: ${wanted}`);
      }
    });
  } else assert.equal(kind, 'frame', `${where}: unknown check`);
}

test('the practice page itself works', () => works(FRAME));
test('the documents were really read', () => assert.ok(count >= 150, `only ${count} pieces of code were found`));

test('the sizes in the README are right', () => {
  const rows = [...doc['README.md'].matchAll(/^\| \[\w+\]\((examples\/\w+\.html)\) \| ([\d.]+) KB \| ([\d.]+) KB/gm)], kb = n => (n / 1000).toFixed(1);
  assert.equal(rows.length, 6);
  for (const [, file, bytesIn, bytesOut] of rows) {
    const { report } = compile(read(file));
    assert.deepEqual([bytesIn, bytesOut], [kb(report.bytesIn), kb(report.bytesOut)], file);
  }
});

test('links between the documents lead somewhere', () => {
  const slug = s => s.trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-');
  for (const name of DOCS) {
    const folder = name.includes('/') ? 'docs/' : '';
    for (const [, to] of doc[name].matchAll(/\]\((?!https?:)([^)\s]+)\)/g)) {
      const [file, part] = to.split('#'), path = file ? new URL(file, `file:///${folder}`).pathname.slice(1) : name;
      assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `${name} links to ${to}`);
      if (part) assert.ok([...read(path).matchAll(/^#+ (.*)$/gm)].some(m => slug(m[1]) === part), `${name} links to ${to}`);
    }
  }
});
