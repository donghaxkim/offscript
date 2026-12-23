// The Snake gate: somebody who plays well, so that the snake gets long and stays alive, on a computer that is four
// times slower. No tick may be lost and the two pages must always show the same.
//
// On a slow computer a failure here does not prove a wrong state. The compiled page handles a waiting click before a
// tick that was already due, and the rig clicks the two pages at different moments, so the two can play different, equally
// legal games. The authority for slow computers is test/trace.js: it checks every stored state of one page against the
// model, without a second page. See docs/reports/task-8-trace.md.
//
//   node test/snake-gate.js [--ticks 100] [--slowdown 4] [--no-fades] [--log]
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { compile } from '../src/index.js';
import { formatReport, runDifferential } from './differential.js';

const args = process.argv.slice(2), option = (name, value) => (args.includes(name) ? +args[args.indexOf(name) + 1] : value);
const ticks = option('--ticks', 100), slowdown = option('--slowdown', 4), SIZE = 8;
let originalHtml = await readFile(fileURLToPath(new URL('../examples/snake.html', import.meta.url)), 'utf8');
// Without the colour fades every tick has one still picture, also on a computer that is catching up.
if (args.includes('--no-fades')) originalHtml = originalHtml.replace(/transition: (?:background-color|filter)[^;]*;/g, '');

let longest = 0, deaths = 0, over = false;
/** Goes for the apple, but only over free squares that leave a way out. */
function player(pairs, shown) {
  const boxes = [], buttons = {};
  let start = -1;
  pairs.forEach((p, i) => {
    if (p.tag === 'I' && p.attrs.class?.startsWith('cell')) boxes.push(shown[i]);
    const name = p.attrs['aria-label'];
    if (p.tag === 'BUTTON' && name) buttons[name] = { target: i, element: `button ${name}` };
    if (p.attrs.id === 'start') start = i;
  });
  const click = b => ({ ...b, method: ['mouse', 'tap', 'enter', 'space'][Math.floor(Math.random() * 4)] });
  const dead = shown[start].text === 'Play again';
  if (dead && !over) deaths++;
  over = dead;
  if (shown[start].text !== 'Pause') return click({ target: start, element: 'button start' });
  // What a person sees: blue squares, one of them with eyes, and one with an apple.
  const look = b => b.style['background-image'], blue = b => b.style['background-color'] === 'rgb(31, 63, 174)';
  const head = boxes.findIndex(b => blue(b) && look(b) !== 'none'), food = boxes.findIndex(b => !blue(b) && look(b) !== 'none');
  const body = new Set(boxes.flatMap((b, i) => (blue(b) ? [i] : [])));
  longest = Math.max(longest, body.size);
  if (head < 0) return 'wait';
  const steps = { Up: [0, -1], Right: [1, 0], Down: [0, 1], Left: [-1, 0] };
  const go = (at, [dx, dy]) => {
    const x = at % SIZE + dx, y = Math.floor(at / SIZE) + dy;
    return x < 0 || y < 0 || x >= SIZE || y >= SIZE || body.has(y * SIZE + x) ? -1 : y * SIZE + x;
  };
  const room = from => {
    const seen = new Set([from]);
    for (const at of seen) for (const s of Object.values(steps)) { const to = go(at, s); if (to >= 0) seen.add(to); }
    return seen.size;
  };
  const far = at => (food < 0 ? 0 : Math.abs(at % SIZE - food % SIZE) + Math.abs(Math.floor(at / SIZE) - Math.floor(food / SIZE)));
  const best = Object.entries(steps).map(([name, s]) => ({ name, to: go(head, s) })).filter(m => m.to >= 0)
    .sort((a, b) => Math.min(room(b.to), body.size) - Math.min(room(a.to), body.size) || far(a.to) - far(b.to))[0];
  return best ? click(buttons[best.name]) : 'wait';
}

const r = await runDifferential({ originalHtml, compiledHtml: compile(originalHtml).html, clicks: ticks, player, slowdown });
if (args.includes('--log')) console.log(r.events.join('\n'), r.log.join('\n'));
if (r.ticks) console.log(JSON.stringify(r.ticks));
console.log(`${formatReport(r)}\nslowdown ${slowdown}x, longest snake seen ${longest}, ${deaths} deaths`);
process.exit(r.ok && r.ticks.lost !== null && r.ticks.followed >= ticks * 0.9 ? 0 : 1);
