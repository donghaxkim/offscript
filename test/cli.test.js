// The command line, run the way a person would.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/index.js';

const root = fileURLToPath(new URL('..', import.meta.url)), counter = path.join(root, 'examples/counter.html');
const dir = mkdtempSync(path.join(tmpdir(), 'offscript-cli-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(args, input) {
  const r = spawnSync(process.execPath, [path.join(root, 'bin/offscript.js'), ...args], { cwd: dir, input, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
const write = (name, text) => { writeFileSync(path.join(dir, name), text); return name; };
const source = readFileSync(counter, 'utf8');

test('writes to a file, or to standard output, exactly what compile() gives', () => {
  assert.deepEqual(run([counter, '-o', 'out.html']), { code: 0, out: '', err: '' });
  assert.equal(readFileSync(path.join(dir, 'out.html'), 'utf8'), compile(source).html);
  assert.equal(run([counter]).out, compile(source).html);
  assert.equal(run(['-', '--no-source', '--no-fallback'], source).out, compile(source, { embedSource: false, fallback: false }).html);
});
test('the npm package has everything that its documents link to', () => {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  const files = new Set(JSON.parse(r.stdout)[0].files.map(f => f.path));
  for (const name of ['README.md', 'docs/SUPPORTED.md', 'docs/HOW-IT-WORKS.md']) {
    assert.ok(files.has(name), name);
    for (const [, link] of readFileSync(path.join(root, name), 'utf8').matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) {
      const target = path.posix.join(path.posix.dirname(name), link);
      if (target !== 'JOURNEY.md') assert.ok(files.has(target), `${name} links to ${target}`);
    }
  }
});
test('--report explains the result and leaves standard output alone', () => {
  const r = run([counter, '--report']);
  assert.equal(r.code, 0);
  assert.equal(r.out, compile(source).html);
  assert.match(r.err, /1\.8 KB in, [\d.]+ KB out \([\d.]+ KB compressed\)/);
  assert.match(r.err, /Remembers +2 numbers\n/);
  assert.match(r.err, /3 listeners and 0 timers/);
  assert.match(r.err, /Warnings +none/);
});
test('--help and --version', () => {
  assert.match(run(['--help']).out, /Usage: +offscript app\.html -o out\.html/);
  assert.equal(run(['--version']).out.trim(), JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version);
});
test('an error has a place, the line, a caret and a hint, but no stack trace, and writes nothing', () => {
  write('bad.html', `<p id="a"></p>\r\n<button onclick="go()">x</button>\r\n<script>\r\nfunction go() {\r\n\tlocalStorage.setItem('a', 1);\r\n}\r\n</script>`);
  const r = run(['bad.html', '-o', 'never.html']);
  assert.equal(r.code, 1);
  assert.equal(r.out, '');
  assert.equal(r.err, "bad.html:5:2 `localStorage` is not supported.\n  5 | \tlocalStorage.setItem('a', 1);\n    | \t^\n  Nothing can be saved between visits without JavaScript.\n");
  assert.equal(existsSync(path.join(dir, 'never.html')), false);
});
test('the caret stays under the problem in very long lines', () => {
  write('long.html', `<button onclick="go()">x</button><script>/*${'-'.repeat(500)}*/function go() { eval("1"); }${' '.repeat(300)}</script>`);
  const [, code, caret] = run(['long.html']).err.split('\n');
  assert.ok(code.length < 120, code);
  assert.equal(code.slice(caret.indexOf('^'), caret.indexOf('^') + 4), 'eval');
});
test('warnings are shown with their place, and the page is still made', () => {
  write('warn.html', '<button onclick="n++;console.log(n);o.textContent=n">x</button><p id="p"></p>\n<script>let n = 0; const o = document.getElementById("p");</script>');
  const r = run(['warn.html', '-o', 'warned.html']);
  assert.equal(r.code, 0);
  assert.match(r.err, /^warn\.html:1:22 warning: console\.log.*\n.*\n +\| +\^\n/);
  assert.ok(existsSync(path.join(dir, 'warned.html')));
});
test('mistakes on the command line get one clear line', () => {
  write('app.html', source);
  for (const [args, message] of [
    [['nope.html'], /^Cannot read nope\.html: there is no such file or folder\n$/], [['.'], /^Cannot read \.: this is a folder\n$/],
    [['--wat'], /^Unknown option: --wat\n/], [['a.html', 'b.html'], /^Only one page at a time/], [['a.html', '-o'], /^-o needs a file name/],
    [['app.html', '-o', './app.html'], /is the original page/], [['app.html', '-o', 'no/such/x.html'], /^Cannot write/], [[], /^offscript: turns/],
  ]) {
    const r = run(args);
    assert.equal(r.code, 1, args.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, message);
    assert.doesNotMatch(r.err, /\n\s+at /);
  }
  assert.equal(readFileSync(path.join(dir, 'app.html'), 'utf8'), source);
});
