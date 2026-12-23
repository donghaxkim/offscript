#!/usr/bin/env node
// The command line: offscript app.html -o out.html
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CompileError, compile } from '../src/index.js';

const HELP = `offscript: turns a small JavaScript app into a page of only HTML and CSS

Usage:  offscript app.html -o out.html

  -o, --output FILE   where to write the page (without this: standard output)
  --report            also show sizes, what the page remembers, and warnings
  --no-fallback       leave out the notice for browsers where the page cannot work
  --no-source         do not keep the original page in a comment
  -h, --help          this text
  -v, --version       the version

Use - as the file name to read from standard input.
`;

const say = text => process.stderr.write(`${text}\n`);
/** Ends with exit code 1. A plain exit() could cut off what is still being written. */
class Stop extends Error {}
const stop = text => { say(text); throw new Stop(); };

function readOptions(args) {
  const o = { input: null, output: null, report: false, fallback: true, embedSource: true };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h' || a === '--help') return { help: true };
    if (a === '-v' || a === '--version') return { version: true };
    if (a === '-o' || a === '--output') {
      o.output = args[++i];
      if (!o.output) stop(`${a} needs a file name, for example: ${a} out.html`);
    } else if (a.startsWith('--output=')) o.output = a.slice(9);
    else if (a === '--report') o.report = true;
    else if (a === '--no-fallback') o.fallback = false;
    else if (a === '--no-source') o.embedSource = false;
    else if (a.startsWith('-') && a !== '-') stop(`Unknown option: ${a}\nTry: offscript --help`);
    else if (o.input !== null) stop(`Only one page at a time, but there are two: ${o.input} and ${a}`);
    else o.input = a;
  }
  return o;
}

/** The line with the problem, and a caret under it. Long lines are cut around the place. */
function frame(source, line, column) {
  const text = source.split(/\r\n|\r|\n/)[line - 1];
  if (text === undefined) return '';
  const WIDTH = 100, from = column > WIDTH - 20 ? column - 60 : 0;
  const cut = `${from ? '...' : ''}${text.slice(from, from + WIDTH)}${text.length > from + WIDTH ? '...' : ''}`;
  const before = `${from ? '...' : ''}${text.slice(from, column - 1)}`.replace(/[^\t]/g, ' ');     // tabs stay tabs
  const number = String(line);
  return `  ${number} | ${cut}\n  ${' '.repeat(number.length)} | ${before}^`;
}

function message(problem, name, source, kind = '') {
  const place = problem.line ? `${name}:${problem.line}:${problem.column}` : `${name}:`;
  return [`${place} ${kind}${problem.message}`, problem.line && frame(source, problem.line, problem.column), problem.hint && `  ${problem.hint}`]
    .filter(Boolean).join('\n');
}

const size = bytes => (bytes < 1000 ? `${bytes} bytes` : `${(bytes / 1000).toFixed(1)} KB`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function summary(r, name) {
  const rows = [
    ['Size', `${size(r.bytesIn)} in, ${size(r.bytesOut)} out (${size(r.bytesGzip)} compressed)`],
    ['Remembers', plural(r.stateVars, 'number')],
    ['Works out', `${plural(r.temporaries, 'intermediate value')} per event, at most ${r.longestChain} in a row`],
    ['Reacts to', `${plural(r.events, 'listener')} and ${plural(r.timers, 'timer')}`],
    ['Warnings', r.warnings.length ? String(r.warnings.length) : 'none'],
  ];
  return `${name}\n${rows.map(([label, value]) => `  ${label.padEnd(10)} ${value}`).join('\n')}`;
}

const sameFile = (a, b) => { try { return realpathSync(a) === realpathSync(b); } catch { return false; } };
const reason = e => ({ ENOENT: 'there is no such file or folder', EISDIR: 'this is a folder', EACCES: 'no permission' })[e.code] ?? e.message;

function main(args) {
  const o = readOptions(args);
  if (o.help) return process.stdout.write(HELP);
  if (o.version) return process.stdout.write(`${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}\n`);
  if (o.input === null) stop(HELP);
  const name = o.input === '-' ? 'standard input' : o.input;
  let source;
  try { source = readFileSync(o.input === '-' ? 0 : o.input, 'utf8').replace(/^\ufeff/, ''); } catch (e) { stop(`Cannot read ${name}: ${reason(e)}`); }
  if (o.output && sameFile(o.input, o.output)) stop(`${o.output} is the original page. Choose another name for the result.`);

  let result;
  try { result = compile(source, { filename: name, fallback: o.fallback, embedSource: o.embedSource }); } catch (e) {
    if (e instanceof CompileError) stop(message(e, name, source));
    throw e;                                            // a mistake in the compiler itself: the details help to report it
  }
  const { html, report } = result;
  if (o.output) { try { writeFileSync(o.output, html); } catch (e) { stop(`Cannot write ${o.output}: ${reason(e)}`); } } else process.stdout.write(html);
  for (const w of report.warnings) say(`${message(w, name, source, 'warning: ')}\n`);
  if (o.report) say(summary({ ...report, bytesGzip: gzipSync(html).length }, name));
}

try { main(process.argv.slice(2)); } catch (e) {
  process.exitCode = 1;
  if (!(e instanceof Stop)) say(`This is a mistake in offscript, not in your page. Please report it, with the page.\n${e.stack}`);
}
