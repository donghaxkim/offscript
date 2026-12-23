// Random expressions through the real emitter, worked out by a real browser, compared with JavaScript.
// The page has JavaScript here only to read thousands of results quickly; the CSS under test does not change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, openPage } from './browser.js';
import { emit } from '../src/emit.js';
import { evaluate } from '../src/graph.js';
import { model, dice, expression, wholeNumber, num, str, cat, lit, choose, show, visible } from './helpers/models.js';

const PER_PAGE = 500, VECTORS = 3, TEXTS = 40;
const LIMITS = [[0, 1], [0, 3], [-9, 9], [0, 200], [-99999, 99999], [99000, 101000], [-1000500, 1000500], [-2e9, 2e9], [-2e9, 2e9]];
const WORDS = ['X', 'O', '', 'a"b', 'back\\slash', '</style>', 'é 日本', '😀', 'line\nbreak', 'You win'];

/** Fixed variables of every size, then one extra state per expression, whose next value is the expression. */
function page(r) {
  const vars = LIMITS.map(([a, b], i) => [`v${i}`, Math.trunc((a + b) / 2)]);
  const m = model([...vars, ...Array.from({ length: PER_PAGE }, (_, i) => [`e${i}`, 0])], ({ g, s, op, on, arg, text }) => {
    const leaf = () => (r.chance(0.85) ? s[r.below(LIMITS.length)] : arg(r.below(LIMITS.length)));
    const id = d => (d ? op('sel', expression(g, r, 'test', 2, leaf), id(d - 1), id(d - 1)) : text(r.pick(WORDS)));
    const words = d => {
      const t = d ? r.below(5) : r.below(2);
      return t === 0 ? num(expression(g, r, 'whole', 2, leaf)) : t === 1 ? lit(r.pick(WORDS)) : t === 2 ? str(id(r.below(4)))
        : t === 3 ? cat(words(d - 1), words(d - 1), words(d - 1)) : choose(expression(g, r, 'test', 2, leaf), words(d - 1), words(d - 1));
    };
    return {
      argCount: LIMITS.length,
      sources: [0, 1].map(side => ({ kind: 'click', el: `b${side}`, ev: 1, args: LIMITS.map(l => l[side]) })),
      next: s.map((x, i) => (i < LIMITS.length ? on(x, { 1: arg(i) }) : expression(g, r, 'whole', 2 + r.below(4), leaf))),
      slots: Array.from({ length: TEXTS }, (_, i) => ({ prop: 'text', el: `t${i}`, text: words(3) })),
    };
  });
  const vectors = Array.from({ length: VECTORS }, () => {
    const pick = ([a, b]) => { const v = r.chance(0.25) ? r.pick([a, b]) : r.chance(0.4) ? wholeNumber(r) : a + r.below(b - a + 1); return Math.max(a, Math.min(b, v)); };
    return { state: [...LIMITS.map(pick), ...Array(PER_PAGE).fill(0)], args: LIMITS.map(pick) };
  });
  return { m, vectors };
}

/** Returns { checked, wrong: [...] }. `spoil` may plant a bug in the finished CSS. */
async function fuzz(tab, seed, pages, spoil = css => css) {
  let checked = 0, texts = 0, fractions = 0;
  const wrong = [];
  for (let p = 0; p < pages; p++) {
    const { m, vectors } = page(dice(seed + p)), out = emit(m, { fallback: false });
    const css = spoil(out.css);
    const settings = vectors.map(x => {
      const list = [['--ev', '0']], put = (names, v) => (names.length === 1 ? list.push([names[0], String(v)])
        : list.push([names[0], String(Math.trunc(v / 1e6))], [names[1], String(v % 1e6)]));
      LIMITS.forEach((l, i) => {
        put(out.layout[i].vars, x.state[i]);
        put(Math.max(-l[0], l[1]) > 99999 ? [`--a${i}h`, `--a${i}l`] : [`--a${i}`], x.args[i]);
      });
      return list;
    });
    await tab.setContent(`<!DOCTYPE html><style>${css}</style>${out.open}${m.slots.map(s => `<p data-k="${s.el}"><o-t data-t="${s.el}"></o-t></p>`).join('')}${out.close}`);
    // A state that is always its starting value has no --n variable.
    const names = out.layout.slice(LIMITS.length).map(l => l.vars.map(v => (css.includes(`\n${v.replace('--s', '--n')}:`) ? v.replace('--s', '--n') : v)));
    const got = await tab.evaluate(([settings, names]) => {
      const app = document.querySelector('o-a');
      return settings.map(list => {
        for (const [k, v] of list) app.style.setProperty(k, v);
        const s = getComputedStyle(app);
        return {
          values: names.map(n => { const [a, b] = n.map(x => s.getPropertyValue(x)); return b === undefined ? (a === '' ? NaN : +a) : a === '' ? NaN : a * 1e6 + +b; }),
          texts: [...document.querySelectorAll('o-t')].map(e => { const t = getComputedStyle(e, '::after'); return { content: t.content, reset: t.counterReset }; }),
        };
      });
    }, [settings, names]);
    const sample = {};
    vectors.forEach((x, k) => {
      const input = { ev: 0, ...Object.fromEntries(x.args.map((v, i) => [`a${i}`, v])) }, memo = new Map();
      // Beyond 10^12 CSS and this compiler promise nothing.
      const exact = () => [...memo.values()].every(v => Math.abs(v) < 1e12);
      for (let i = 0; i < PER_PAGE; i++) {
        const n = m.next[LIMITS.length + i], own = new Map(), want = evaluate(n, { state: x.state, input }, own) + 0;
        if (![...own.values()].every(v => Math.abs(v) < 1e12)) continue;
        checked++;
        if ([...own.values()].some(v => !Number.isInteger(v))) fractions++;
        if (got[k].values[i] !== want) wrong.push(`seed ${seed + p} expression ${i} vector ${k}: CSS ${got[k].values[i]}, JavaScript ${want}`);
      }
      m.slots.forEach((s, i) => {
        const want = show(m, s.text, x.state, input);
        if (/\d{10}/.test(want)) return;                     // counters stop at 2,147,483,647
        texts++;
        const text = visible(got[k].texts[i]);
        if (text !== want) wrong.push(`seed ${seed + p} text ${i} vector ${k}: CSS ${JSON.stringify(text)}, JavaScript ${JSON.stringify(want)}`);
      });
    });
  }
  return { checked, texts, fractions, wrong };
}

test('expressions in CSS', async t => {
  const browser = await chromium.launch(), tab = await openPage(browser, { scripts: true });
  t.after(() => browser.close());
  const pages = Number(process.env.FUZZ_PAGES ?? 110), seed = Number(process.env.FUZZ_SEED ?? 1);
  await t.test(`${pages * PER_PAGE} random expressions give the same result as JavaScript`, async () => {
    const r = await fuzz(tab, seed, pages);
    t.diagnostic(`${pages * PER_PAGE} expressions, ${r.checked} results compared (${r.fractions} went through fractions), ${r.texts} texts, ${r.wrong.length} wrong`);
    assert.deepEqual(r.wrong.slice(0, 5), []);
    assert.ok(r.checked > pages * PER_PAGE * 2 && r.fractions > r.checked / 5 && r.texts > pages * TEXTS * 2);
  });
  await t.test('found earlier: a choice that is 0 or 1 although one of its sides is not', async () => {
    assert.deepEqual((await fuzz(tab, 5080, 1)).wrong, []);
  });
  await t.test('the deepest fraction that is accepted still works in the browser', async () => {
    let n = 60, m, out;
    const deep = () => model([['x', 7]], ({ s: [x], op, on, arg }) => {
      let f = x; for (let i = 0; i < n; i++) f = op('/', op('+', f, i), i % 2 ? 2 : -3);
      return { argCount: 1, sources: [-900, 900].map((v, i) => ({ kind: 'click', el: `b${i}`, ev: 1, args: [v] })), next: [on(x, { 1: arg(0), 0: op('floor', op('*', f, 1000)) })] };
    });
    for (; ; n--) try { m = deep(); out = emit(m, { fallback: false }); break; } catch (e) { assert.equal(e.name, 'CompileError'); }
    assert.ok(n > 40, `only ${n} steps`);
    await tab.setContent(`<!DOCTYPE html><style>${out.css}</style>${out.open}${out.close}`);
    const css = await tab.evaluate(v => getComputedStyle(document.querySelector('o-a')).getPropertyValue(v), out.layout[0].vars.at(-1).replace('--s', '--n'));
    assert.equal(Number(css), evaluate(m.next[0], { state: [7], input: { ev: 0 } }));
    t.diagnostic(`${n} nested steps`);
  });
  // The formula the first prototype used. It is right for whole numbers, so only fractions can reveal it.
  const planted = {
    'a < b as clamp(0, b - a, 1)': css => css.replaceAll('max(0,sign(', 'max(0,min(1,'),
    'a == b as 1 - min(1, abs(a - b))': css => css.replaceAll('abs(sign(', 'min(1,abs('),
    'the high half rounded down instead of toward zero': css => css.replace(/round\(to-zero,/g, 'round(down,'),
    'floor instead of trunc in the low half': css => css.replace(/rem\(/g, 'mod('),
  };
  for (const [name, spoil] of Object.entries(planted)) await t.test(`the fuzz catches: ${name}`, async () => {
    const r = await fuzz(tab, seed, 3, spoil);
    t.diagnostic(`${name}: ${r.wrong.length} wrong of ${r.checked + r.texts}`);
    assert.ok(r.wrong.length > 0);
  });
});
