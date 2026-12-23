// Many of everything. The final check found that 17 class-toggling buttons crashed the compiler while 16 worked, so
// sizes are now tried on both sides of every internal limit. Compiling is enough here; how such pages behave in a
// browser is tested in join.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/index.js';

const SIZES = [1, 2, 15, 16, 17, 18, 25, 40, 150];
const app = (body, script) => `<!DOCTYPE html><body>${body}<p id="o"></p><script>const o = document.getElementById('o'), cells = document.querySelectorAll('.c');\n${script}\n</script></body>`;
const buttons = n => Array.from({ length: n }, (_, i) => `<button class="c">${i}</button>`).join('');

/** Compiles, and checks that every variable that is read is also set somewhere, and that no JavaScript value leaked out. */
function works(html, label) {
  let out;
  try { out = compile(html, { embedSource: false }); } catch (e) { assert.fail(`${label}: ${e.stack}`); }
  const css = out.html;
  assert.doesNotMatch(css, /undefined|NaN|\[object|Infinity/, label);
  const set = new Set(css.match(/--[\w-]+(?=[ :{])/g));
  for (const [, name] of css.matchAll(/(?:var|style)\((--[\w-]+)/g)) assert.ok(set.has(name), `${label}: ${name} is read but never set`);
  return out;
}

const ARRAYS = {
  booleans: n => `let g = Array(${n}).fill(false);`,
  mixed: n => `let g = [${Array.from({ length: n }, (_, i) => i % 3 === 0)}];`,
};
const SHAPES = {
  'a class toggled directly': () => `cells.forEach(b => b.onclick = () => b.classList.toggle('on'));`,
  'an array of booleans and toggle(name, value)': n => `${ARRAYS.booleans(n)} function draw() { cells.forEach((b, i) => b.classList.toggle('on', g[i])); }
    cells.forEach((b, i) => b.onclick = () => { g[i] = !g[i]; draw(); }); draw();`,
  'Lights Out: neighbours change too, every() decides': n => `${ARRAYS.mixed(n)} function draw() { cells.forEach((b, i) => { b.classList.toggle('on', g[i]); b.disabled = g.every(x => x); }); o.textContent = g.every(x => !x) ? 'won' : 'busy'; }
    cells.forEach((b, i) => b.onclick = () => { g[i] = !g[i]; if (i > 0) g[i - 1] = !g[i - 1]; if (i < ${n - 1}) g[i + 1] = !g[i + 1]; draw(); }); draw();`,
  'one of many is open': () => `let open = -1; function draw() { cells.forEach((b, i) => { b.classList.toggle('on', open === i); b.hidden = open > i; }); } cells.forEach((b, i) => b.onclick = () => { open = open === i ? -1 : i; draw(); }); draw();`,
  'whole numbers: hidden, disabled and text': n => `let g = Array(${n}).fill(0); function draw() { cells.forEach((b, i) => { b.hidden = g[i] > 3; b.disabled = g[i] === 2 || g[i] > 7; b.textContent = g[i]; }); o.hidden = g.some(x => x > 2) && !g.every(x => x > 1); }
    cells.forEach((b, i) => b.onclick = () => { g[i]++; draw(); }); draw();`,
  'texts': n => `let g = Array(${n}).fill('a'); function draw() { cells.forEach((b, i) => { b.textContent = g[i]; b.classList.toggle('x', g[i] === 'x' || g[i] === ''); }); o.textContent = g.includes('x') ? 'x!' : g.every(s => s === 'a') ? 'all a' : ''; }
    cells.forEach((b, i) => b.onclick = () => { g[i] = g[i] === 'a' ? 'x' : g[i] === 'x' ? '' : 'a'; draw(); }); draw();`,
  'some() and every() as class, hidden, disabled and text': n => `${ARRAYS.mixed(n)} function draw() { o.classList.toggle('a', g.some(x => x)); o.hidden = g.every(x => x); cells[0].disabled = !g.some(x => !x); o.textContent = g.every(x => x) ? 'all' : g.some(x => x) ? 'some' : 'none'; }
    cells.forEach((b, i) => b.onclick = () => { g[i] = !g[i]; draw(); }); draw();`,
};
for (const [name, script] of Object.entries(SHAPES)) test(`any number of buttons: ${name}`, () => {
  for (const n of SIZES) works(app(buttons(n), script(n)), `${n} buttons`);
});

test('long && and || chains, over true/false, numbers and texts', () => {
  const kinds = { bool: i => `v${i}`, not: i => `!v${i}`, num: i => `n${i} > ${i % 5}`, eq: i => `n${i} === ${i}`, str: i => `s${i} === 'x'`, nested: i => `(v${i} || n${i} < 3 && !v${i})` };
  // Every kind and size, with the three ways to join them taking turns.
  let turn = 0;
  for (const n of [2, 15, 16, 17, 40, 100]) for (const [kind, one] of Object.entries(kinds)) {
    const mix = ['&&', '||', 'both'][turn++ % 3];
    const join = i => (mix === 'both' ? (i % 3 ? '&&' : '||') : mix);
    const chain = Array.from({ length: n }, (_, i) => `${i ? ` ${join(i)} ` : ''}${one(i)}`).join('');
    const names = Array.from({ length: n }, (_, i) => i);
    const script = `let ${names.map(i => `v${i} = ${i % 2 === 0}, n${i} = ${i}, s${i} = 'x'`).join(', ')};
      function flip(k) { ${names.map(i => `if (k === ${i}) { v${i} = !v${i}; n${i}++; s${i} = s${i} === 'x' ? 'y' : 'x'; }`).join('\n')} draw(); }
      function draw() { const all = ${chain}; o.classList.toggle('on', all); o.textContent = all ? 'yes' : 'no'; cells[0].disabled = ${chain}; cells[1].hidden = !(${chain}); }
      cells.forEach((b, i) => b.onclick = () => flip(i)); draw();`;
    works(app(buttons(Math.max(2, n)), script), `${n} times ${kind} with ${mix}`);
  }
});

test('true/false stays true/false, however late it starts to change', () => {
  // The pomodoro timer of the final check: `onBreak` first flips after 1500 rounds.
  const { html, report } = works(`<style></style><h1 id="mode">x</h1><button id="start">s</button><button id="reset">r</button>
<script>
let seconds = 1500, running = false, onBreak = false;
const modeEl = document.getElementById('mode'), startBtn = document.getElementById('start');
function render() { modeEl.classList.toggle('onbreak', onBreak); startBtn.textContent = running ? 'Pause' : 'Start'; }
function tick() { seconds--; if (seconds < 0) { onBreak = !onBreak; } }
startBtn.addEventListener('click', () => { running = !running; });
document.getElementById('reset').addEventListener('click', () => { render(); });
setInterval(tick, 1000);
</script>`, 'pomodoro');
  assert.ok(report.stateVars > 2);
  // Only `seconds` can be large, so only that one is stored in two halves.
  assert.equal(new Set(html.match(/--s\d+h(?=:)/g)).size, 1);
});

test('a warning, with its line, when a number can get too large to show', () => {
  const warnings = (script, body = '<button id="b">b</button><button id="c">c</button>') => compile(`<!DOCTYPE html>\n${body}<p id="o"></p>\n<script>\nconst $ = id => document.getElementById(id), show = x => { $('o').textContent = x; };\n${script}\n</script>`).report.warnings;
  const large = {
    'n *= 7': `let n = 1;\n$('b').onclick = () => {\nn *= 7; show(n); };`,
    'two factors': `let n = 1; $('c').onclick = () => { n = 1; show(n); };\n$('b').onclick = () => {\nn *= 3; show(n); };`,
    'one click is enough': `let m = 1000000;\n$('b').onclick = () => {\nm = m * m; show(m); };`,
    'a square': `let n = 1;\n$('b').onclick = () => {\nn = n * n + 3; show(n); };`,
    'ten per cent': `let n = 100;\n$('b').onclick = () => {\nn = Math.floor(n * 1.1); show(n); };`,
    'doubling that starts late': `let n = 0;\n$('b').onclick = () => {\nn = n > 200 ? n * 2 : n + 1; show(n); };`,
    'Fibonacci': `let x = 1, y = 1;\n$('b').onclick = () => {\n[x, y] = [y, x + y]; show(x); };`,
    'large steps': `let n = 0;\n$('b').onclick = () => {\nn += 1000000; show(n); };`,
    'a large constant': `let n = 0;\n$('b').onclick = () => {\nn = Math.max(3000000000, n) + 1; show(n); };`,
    'negative': `let n = -1;\n$('b').onclick = () => {\nn *= 7; show(n); };`,
    'large on the way': `let a = 1, b = 1; $('c').onclick = () => { b = Math.min(b * 9, 90000000); show(b); };\n$('b').onclick = () => {\na = Math.min(a * 9, 900000000); const p = a * b; show(p % 1000 + p % 7); };`,
    'only shown': `let n = 0;\n$('b').onclick = () => { n++;\nshow('= ' + n * 90000000); };`,
    'a product': `let n = 0, k = 0; $('c').onclick = () => { k += 1000; show(k); };\n$('b').onclick = () => { n += 1000;\nshow(n * k); };`,
  };
  for (const [name, script] of Object.entries(large)) {
    const w = warnings(script);
    assert.equal(w.length, 1, `${name}: ${JSON.stringify(w)}`);
    assert.match(w[0].message, /can pass [\d,]+/, name);
    assert.equal(w[0].line, ['only shown', 'a product', 'large on the way'].includes(name) ? 4 : 7, name);     // no variable to blame: where it is shown
    assert.ok(w[0].hint.length > 20 && w[0].column > 0, name);
  }
  const fine = {
    'counting': `let n = 0; $('b').onclick = () => { n++; show(n); }; $('c').onclick = () => { n -= 5; show(n); };`,
    'points': `let n = 0, level = 1; $('b').onclick = () => { n += 100 * level; show(n); }; $('c').onclick = () => { level = Math.min(9, level + 1); };`,
    'a sum of 1, 2, 3, ...': `let n = 0, sum = 0; $('b').onclick = () => { n++; sum += n; show(sum); };`,
    'a product of two counters': `let n = 0, k = 0; $('b').onclick = () => { n++; show(n * k); }; $('c').onclick = () => { k++; show(n * k); };`,
    'the advice': `let n = 1; $('b').onclick = () => { n = Math.min(n * 7, 2000000000); show(n); };`,
    'digits with a limit': `let n = 0; $('b').onclick = () => { if (n < 10000000) n = n * 10 + 7; show(n); };`,
    'a generator': `let s = 1; $('b').onclick = () => { s = (s * 48271) % 2147483647; show(s % 6 + 1); };`,
    'a large product that is only compared': `let a = 1, b = 1; $('b').onclick = () => { const p = a * b; if (p > 99999999) { a = 1; b = 7; } else { a = p; b = b % 9 + 2; } show(a); };`,
    'doubling, but never shown larger': `let n = 1; $('b').onclick = () => { n = n * 2 % 1000; show(n); };`,
  };
  for (const [name, script] of Object.entries(fine)) assert.deepEqual(warnings(script), [], name);
});
