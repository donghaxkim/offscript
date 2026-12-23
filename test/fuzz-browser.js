// Random small apps, compiled and then judged in a real browser by the differential rig.
// Failures are shrunk (fewer events, then fewer statements) and saved to test/regressions/.
//
//   node test/fuzz-browser.js --programs 20 --clicks 40 --seed 1
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from './browser.js';
import { runDifferential, formatReport, makeRng } from './differential.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** A random app as a structured description, so that statements can be dropped one at a time. */
export function generateSpec(seed) {
  const rng = makeRng(seed * 7919 + 17);
  const int = n => Math.floor(rng() * n);
  const pick = list => list[int(list.length)];
  const nums = ['a', 'b', 'c'], flags = ['p', 'q'], words = ['red', 'two words', 'né €', 'q"uote', ''];
  const num = () => pick([pick(nums), pick(nums), String(int(10))]);
  const expr = () => pick([
    () => `${pick(nums)} + ${num()}`,
    () => `${pick(nums)} - ${num()}`,
    () => `(${pick(nums)} * ${1 + int(4)}) % ${5 + int(200)}`,
    () => `Math.min(${pick(nums)} + ${1 + int(5)}, ${10 + int(50)})`,
    () => `Math.max(${pick(nums)} - ${1 + int(5)}, -${int(20)})`,
    () => `Math.floor(${pick(nums)} / ${2 + int(5)})`,
    () => `Math.abs(${pick(nums)} - ${num()})`,
    () => `${pick(flags)} ? ${num()} : ${num()}`,
    () => `Math.floor(Math.random() * ${2 + int(9)})`,
    () => `${int(2000000)}`,
  ])();
  const test = () => pick([
    () => `${pick(nums)} ${pick(['<', '<=', '>', '>=', '===', '!=='])} ${num()}`,
    () => pick(flags),
    () => `!${pick(flags)}`,
    () => `${pick(nums)} % ${2 + int(3)} === 0`,
    () => `${pick(nums)} / 4 > ${int(3)}.5`,
    () => `${pick(flags)} && ${pick(nums)} > ${int(5)}`,
    () => `${pick(flags)} || ${pick(nums)} < ${int(5)}`,
    () => pick(nums),
  ])();
  const simple = () => pick([
    () => `${pick(nums)} = (${expr()}) % 100000;`,
    () => `${pick(nums)}++;`,
    () => `${pick(flags)} = !${pick(flags)};`,
    () => `w = ${JSON.stringify(pick(words))};`,
  ])();
  const statement = () => (rng() < 0.3 ? `if (${test()}) { ${simple()} } else { ${simple()} }` : simple());

  const handlers = Array.from({ length: 2 + int(3) }, () => Array.from({ length: 1 + int(3) }, statement));
  const spans = 3 + int(4);
  const writes = Array.from({ length: spans }, (_, i) => `$('o${i}').textContent = ${pick([
    () => pick(nums),
    () => pick(flags) + " ? 'yes' : 'no'",
    () => 'w',
    () => `\`${pick(nums)}=\${${pick(nums)}} (\${${pick(nums)}})\``,
    () => `${test()} ? 'big' : ${pick(nums)}`,
  ])()};`);
  writes.push(
    `$('h').hidden = ${test()};`,
    `$('k').classList.toggle('hi', !!(${test()}));`,
    `$('b0').disabled = ${test()} ? true : false;`,
  );
  return {
    vars: [...nums.map(n => `let ${n} = ${int(8)};`), ...flags.map(f => `let ${f} = ${rng() < 0.5};`), `let w = 'red';`],
    handlers, spans, writes,
  };
}

export function render(spec) {
  const buttons = spec.handlers.map((_, i) => `<button id="b${i}">do ${i}</button>`).join(' ');
  const spans = Array.from({ length: spec.spans }, (_, i) => `<p>o${i}: <span id="o${i}"></span></p>`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset=utf-8><style>
body{font:16px sans-serif;margin:16px}button{width:70px;height:36px}p{margin:4px 0}.hi{background:#fd0}
</style></head><body>
<div>${buttons}</div>
${spans}
<p id="h">hide me</p>
<p id="k">colour me</p>
<script>
${spec.vars.join('\n')}
const $ = id => document.getElementById(id);
function draw() {
  ${spec.writes.join('\n  ')}
}
${spec.handlers.map((h, i) => `$('b${i}').onclick = () => {\n  ${h.join('\n  ')}\n  draw();\n};`).join('\n')}
draw();
</script></body></html>
`;
}

/** Uses the front end's random pages (test/helpers/programs.js) when present; otherwise our own. */
async function loadGenerator() {
  try {
    const m = await import('./helpers/programs.js');
    const g = m.randomProgram;
    if (g) return seed => ({ html: g(seed).html }); // its `timer` flag is not needed: the rig looks itself
  } catch (e) {
    if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
  }
  return ownProgram;
}

export const ownProgram = seed => { const spec = generateSpec(seed); return { spec, html: render(spec) }; };

/** Compiles and compares once. Returns null when all is well. */
async function attempt(compile, html, options) {
  let compiled;
  try {
    const out = await compile(html);
    compiled = typeof out === 'string' ? out : out.html;
  } catch (e) {
    return { kind: e.name === 'CompileError' ? 'rejected' : 'crash', message: `${e.name}: ${e.message}`, script: [] };
  }
  const r = await runDifferential({ originalHtml: html, compiledHtml: compiled, ...options });
  return r.ok ? null : { kind: 'mismatch', message: formatReport(r), script: r.script, compiled };
}

/** Smaller reproduction: drop events, then statements. Every trial is checked in the browser. */
async function shrink(compile, spec, html, failure, options, budget) {
  let best = { spec, html, failure };
  const still = async (candidateSpec, candidateHtml, script) => {
    if (budget-- <= 0) return false;
    const f = await attempt(compile, candidateHtml, { ...options, script });
    if (!f || f.kind !== best.failure.kind) return false;
    best = { spec: candidateSpec, html: candidateHtml, failure: f };
    return true;
  };
  if (failure.kind === 'mismatch') {
    for (let size = Math.ceil(best.failure.script.length / 2); size >= 1; size = Math.floor(size / 2)) {
      for (let at = best.failure.script.length - size; at >= 0; at -= size) {
        const script = best.failure.script;
        await still(best.spec, best.html, [...script.slice(0, at), ...script.slice(at + size)]);
      }
    }
  }
  if (best.spec) {
    const lists = s => [s.writes, ...s.handlers];
    for (let l = 0; l < lists(best.spec).length; l++) {
      for (let i = lists(best.spec)[l].length - 1; i >= 0; i--) {
        const candidate = structuredClone(best.spec);
        lists(candidate)[l].splice(i, 1);
        await still(candidate, render(candidate), best.failure.script);
      }
    }
  }
  return best;
}

/**
 * @param {object} o
 * @param {(html:string)=>(string|{html:string})} [o.compile]  default: compile() from ../src/index.js
 * @param {(seed:number)=>{html:string, spec?:object}} [o.generate]  only programs with a `spec` can lose statements
 * @returns {Promise<{ran:number, failures:object[]}>}
 */
export async function fuzz({
  compile, generate, programs = 20, clicks = 40, seed = 1, shrinkBudget = 60,
  saveDir = path.join(here, 'regressions'), browser, log = () => {},
} = {}) {
  compile ??= (await import('../src/index.js')).compile;
  generate ??= await loadGenerator();
  const own = browser ?? await chromium.launch();
  const failures = [];
  try {
    for (let n = 0; n < programs; n++) {
      const programSeed = seed + n;
      const { spec, html } = generate(programSeed);
      const options = { browser: own, clicks, seed: programSeed };
      const failure = await attempt(compile, html, options);
      log(`program ${programSeed}: ${failure ? failure.kind : 'ok'}`);
      if (!failure) continue;
      const best = await shrink(compile, spec, html, failure, options, shrinkBudget);
      await mkdir(saveDir, { recursive: true });
      const file = path.join(saveDir, `fuzz-${programSeed}`);
      await writeFile(file + '.html', best.html);
      await writeFile(file + '.json', JSON.stringify({
        seed: programSeed, kind: best.failure.kind, events: best.failure.script, report: best.failure.message,
      }, null, 2) + '\n');
      failures.push({ seed: programSeed, kind: best.failure.kind, file: file + '.html', message: best.failure.message, script: best.failure.script });
    }
  } finally {
    if (!browser) await own.close();
  }
  return { ran: programs, failures };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = { log: console.log };
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    const key = { '--programs': 'programs', '--clicks': 'clicks', '--seed': 'seed' }[args[i]];
    if (!key) { console.error('usage: node test/fuzz-browser.js [--programs N] [--clicks N] [--seed N]'); process.exit(2); }
    options[key] = +args[i + 1];
  }
  const r = await fuzz(options);
  for (const f of r.failures) console.log(`\n${f.file}\n${f.message}`);
  console.log(`\n${r.ran} programs, ${r.failures.length} failures`);
  process.exit(r.failures.length ? 1 : 0);
}
