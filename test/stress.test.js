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
