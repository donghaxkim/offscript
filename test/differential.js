// The truth machine: runs an app twice and compares what a person would see.
//   original page, JavaScript ON   vs   compiled page, JavaScript OFF
// It knows nothing about how the compiler works inside, with two exceptions that the
// contract makes public: extra elements are allowed (wrappers, <o-t> text holders,
// popover switches), and the random generator of a compiled page starts at 12345 when
// the CSS random() declaration is removed.
//
//   node test/differential.js original.html compiled.html --clicks 300 --seed 1
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'acorn';
import { chromium } from './browser.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Computed styles compared on every matched element. */
export const STYLES = [
  'display', 'visibility', 'color', 'background-color', 'background-image',
  'border-top-color', 'border-top-style', 'border-top-width', 'border-left-color',
  'opacity', 'transform', 'font-weight', 'font-size', 'font-style',
  'text-decoration-line', 'text-transform', 'box-shadow', 'filter',
];
const EXTRA = ['pointer-events', 'interactivity', 'user-select']; // used to judge "disabled"
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'TITLE']);

/** Same generator as the compiled page, injected into the original. */
const SEEDED = `(() => { let s = 12345; Math.random = () => (s = (s * 1103 + 12345) % 99991) / 99991; })();`;

/**
 * Notes in the original which elements listen to clicks, so that the rig clicks those that are no buttons as well. What
 * is inside them can react differently, so every point of such an element is worth a try.
 */
const NOTE_CLICKS = `(() => {
  const mark = e => { if (e instanceof Element) e.setAttribute('data-rig-click', ''); };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, ...rest) { if (type === 'click') mark(this); return add.call(this, type, ...rest); };
  const on = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onclick');
  Object.defineProperty(HTMLElement.prototype, 'onclick', { ...on, set(f) { if (f) mark(this); on.set.call(this, f); } });
})();`;

/** Removes `--x: random(...)` declarations inside <style>, so the compiled page uses its fixed seed. */
export function stripCssRandom(html) {
  return html.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (_, a, css, z) =>
    a + css.replace(/--[\w-]+\s*:\s*random\((?:[^()]|\([^()]*\))*\)\s*;?/g, '') + z);
}

/** The compiled page must really contain no JavaScript. Returns a list of problems. */
export function scriptLeftovers(html) {
  const s = html.replace(/<!--[\s\S]*?-->/g, '');
  const out = [];
  if (/<script[\s/>]/i.test(s)) out.push('contains a <script> element');
  if (/<[a-z][^<>]*?\son[a-z]+\s*=/i.test(s)) out.push('contains an on...= attribute');
  if (/(href|src|action)\s*=\s*["']?\s*javascript:/i.test(s)) out.push('contains a javascript: URL');
  return out;
}

export function makeRng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The delay of the app's setInterval, if it has one. */
export function findTimer(html) {
  let timer = false;
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && (n.callee.name ?? n.callee.property?.name) === 'setInterval' &&
        typeof n.arguments[1]?.value === 'number') timer = { ms: n.arguments[1].value };
    for (const v of Object.values(n)) {
      if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') walk(v);
    }
  };
  for (const [, code] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(parse(code, { ecmaVersion: 'latest' })); } catch { /* the original page reports its own errors */ }
  }
  return timer;
}

// ---------------------------------------------------------------- reading a page

/** One atomic picture of the DOM and layout, taken through the DevTools protocol (works with JS off). */
async function snapshot(cdp) {
  const r = await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [...STYLES, ...EXTRA] });
  const S = r.strings, str = i => (i >= 0 ? S[i] : '');
  const d = r.documents[0], n = d.nodes;
  const pseudo = new Map((n.pseudoType?.index || []).map((idx, i) => [idx, str(n.pseudoType.value[i])]));
  const checked = new Set(n.inputChecked?.index || []);
  const selected = new Set(n.optionSelected?.index || []);
  const nodes = n.nodeName.map((name, i) => {
    const attrs = {};
    const a = n.attributes[i] || [];
    for (let k = 0; k < a.length; k += 2) attrs[str(a[k])] = str(a[k + 1]);
    return {
      i, id: n.backendNodeId[i], type: n.nodeType[i], name: str(name), attrs, kids: [],
      pseudo: pseudo.get(i), checked: checked.has(i), selected: selected.has(i),
      text: '', box: null, style: null,
    };
  });
  n.parentIndex.forEach((p, i) => { if (p >= 0) nodes[p].kids.push(nodes[i]); });
  d.layout.nodeIndex.forEach((ni, k) => {
    const node = nodes[ni];
    if (!node.box) {
      node.box = d.layout.bounds[k];
      const st = d.layout.styles[k];
      if (st.length) node.style = Object.fromEntries([...STYLES, ...EXTRA].map((p, j) => [p, str(st[j])]));
    }
    node.text += str(d.layout.text[k]); // counters arrive here already resolved: "n=" then "-42"
  });
  // ::before first, ::after last, whatever order the protocol used
  const rank = c => (c.pseudo === 'before' ? 0 : c.pseudo === 'after' ? 2 : 1);
  for (const node of nodes) node.kids.sort((a, b) => rank(a) - rank(b));
  const body = nodes.find(x => x.name === 'BODY');
  return { body, byId: new Map(nodes.map(x => [x.id, x])) };
}

/**
 * Brings every CSS transition of the page itself to its end, and finite animations too. The two pages never start them at
 * the same moment, so a picture halfway says nothing; the end says everything. Endless animations stand still at their
 * start. The compiled page's own machinery, in <o-...> elements, is left alone: that is what is being tested.
 */
const endTransitions = page => page.evaluate(() => {
  const own = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const isMemory = x => x instanceof CSSAnimation && x.effect.getKeyframes().every(k => Object.keys(k).every(name => own.has(name) || name.startsWith('--')));
  // Ending one can start another: a colour that a child inherits, and fades as well.
  for (let turn = 0; turn < 30; turn++) {
    const moving = document.getAnimations().filter(x => (x instanceof CSSTransition || x instanceof CSSAnimation) &&
      !x.effect?.target?.localName.startsWith('o-') && !isMemory(x) && x.playState !== 'finished' && !(x.playState === 'paused' && x.currentTime === 0));
    if (!moving.length) return;
    for (const x of moving) {
      if (x.effect.getComputedTiming().endTime === Infinity) { x.pause(); x.currentTime = 0; } else x.finish();
    }
  }
});

const isElement = x => x.type === 1 && !x.pseudo && !SKIP.has(x.name);
const isCover = x => x.name === 'LABEL' && /^offscript-/.test(x.attrs.for ?? '');   // lies over things that can be clicked
const isSwitch = x => isCover(x) || x.name === 'I' && 'popover' in x.attrs && x.kids.every(k => !isElement(k));
/** Element children that can correspond to elements of the original. */
// <o-...> tags are the compiler's own wrappers: look through them.
const elementKids = x => x.kids.filter(k => isElement(k) && !isSwitch(k))
  .flatMap(k => (k.name.startsWith('O-') ? elementKids(k) : [k]));

function signature(x, memo) {
  let s = memo.get(x);
  if (s === undefined) {
    s = `${x.name}#${x.attrs.id || ''}(${elementKids(x).map(k => signature(k, memo)).join('')})`;
    memo.set(x, s);
  }
  return s;
}

function label(x) {
  return x.name.toLowerCase() + (x.attrs.id ? '#' + x.attrs.id : '') +
    (x.attrs.class ? '.' + x.attrs.class.trim().split(/\s+/).join('.') : '');
}

/**
 * Pairs every element of the original body with one element of the compiled body.
 * A compiled element that does not have the same shape is treated as a wrapper and opened.
 */
function matchTrees(orig, comp) {
  const memo = new Map(), pairs = [], problems = [];
  (function walk(o, c, where) {
    pairs.push({ o: o.id, c: c.id, path: where, tag: o.name, attrs: o.attrs });
    const queue = [...elementKids(c)];
    elementKids(o).forEach((ok, index) => {
      const here = `${where} > ${label(ok)}[${index}]`;
      const want = signature(ok, memo);
      while (queue.length) {
        const ck = queue.shift();
        if (signature(ck, memo) === want) return walk(ok, ck, here);
        queue.unshift(...elementKids(ck));
      }
      problems.push({ element: here, property: 'element', expected: 'present', got: 'missing in compiled page' });
    });
  })(orig, comp, 'body');
  return { pairs, problems };
}

/** What a person sees for each paired element. */
function view(snap, pairs, side) {
  const matched = new Set(pairs.map(p => p[side]));
  const visibleText = x => (x.style?.visibility === 'hidden' ? '' : x.text);
  const ownText = x => {
    let out = x.type === 3 ? visibleText(x) : '';
    if (x.pseudo) out += visibleText(x);
    for (const k of x.kids) {
      if (matched.has(k.id)) out += '\u2022'; // place of a child element, compared on its own
      else if (k.type === 3 || k.pseudo || (isElement(k) && !isSwitch(k))) out += ownText(k);
    }
    return out;
  };
  const anyBox = x => (x.box && x.style?.visibility !== 'hidden') || x.kids.some(anyBox);
  return pairs.map(p => {
    const x = snap.byId.get(p[side]);
    if (!x) return { gone: true };
    const shown = x.box ? x.style?.visibility !== 'hidden' : anyBox(x);
    return {
      gone: false,
      shown,
      text: shown ? ownText(x).replace(/\s+/g, ' ').replace(/ ?\u2022 ?/g, '\u2022').trim() : '',
      box: shown && x.box ? x.box.map(Math.round) : null,
      style: x.style,
      disabledAttr: 'disabled' in x.attrs,
      checked: x.checked,
      selected: x.name === 'SELECT' ? selectedIndex(x) : -1,
    };
  });
}

function selectedIndex(select) {
  const options = [];
  (function walk(x) { for (const k of x.kids) { if (k.name === 'OPTION') options.push(k); else walk(k); } })(select);
  return options.findIndex(o => o.selected);
}

const CONTROL = p => p.tag === 'BUTTON' || p.tag === 'SELECT' ||
  (p.tag === 'INPUT' && /^(button|submit|reset|checkbox|radio)$/i.test(p.attrs.type || ''));

/** Differences between two views; `geometry` also compares position and size. */
function diffViews(a, b, pairs, { geometry, tolerance }) {
  const out = [];
  const add = (p, property, expected, got) => out.push({ element: p.path, property, expected, got });
  pairs.forEach((p, i) => {
    const x = a[i], y = b[i];
    if (x.gone || y.gone) { if (x.gone !== y.gone) add(p, 'exists', !x.gone, !y.gone); return; }
    if (x.shown !== y.shown) return add(p, 'visible', x.shown, y.shown);
    if (CONTROL(p)) {
      const xOff = x.disabledAttr;
      const yOff = y.disabledAttr || y.style?.interactivity === 'inert' ||
        ['pointer-events', 'user-select'].some(s => y.style?.[s] === 'none' && (xOff || x.style?.[s] !== 'none'));
      // A control inside something hidden has no computed style, and nobody can use it. It is compared once it shows.
      if (x.shown && xOff !== yOff) add(p, 'disabled', xOff, yOff);
      if (x.checked !== y.checked) add(p, 'checked', x.checked, y.checked);
      if (x.selected !== y.selected) add(p, 'selected option', x.selected, y.selected);
    }
    if (!x.shown) return;
    if (x.text !== y.text) add(p, 'text', x.text, y.text);
    if (x.style && y.style) {
      for (const s of STYLES) if (x.style[s] !== y.style[s]) add(p, s, x.style[s], y.style[s]);
    }
    if (geometry && x.box && y.box && x.box.some((v, k) => Math.abs(v - y.box[k]) > tolerance)) {
      add(p, 'box [x,y,w,h]', x.box.join(','), y.box.join(','));
    }
  });
  return out;
}

// ---------------------------------------------------------------- acting on a page

/** A point in an element: the middle, or `spot` = [across, down] from 0 to 1. */
async function centre(cdp, backendNodeId, spot) {
  try {
    await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId });
    const { quads } = await cdp.send('DOM.getContentQuads', { backendNodeId });
    if (!quads.length) return null;
    const q = quads[0];
    if (spot) return [q[0] + (q[4] - q[0]) * spot[0], q[1] + (q[5] - q[1]) * spot[1]];
    return [(q[0] + q[2] + q[4] + q[6]) / 4, (q[1] + q[3] + q[5] + q[7]) / 4];
  } catch { return null; }
}

/** Does one event on one side, the way a person would. */
async function act(side, pair, event, key) {
  const { page, cdp } = side;
  const id = pair[key];
  if (event.method === 'select') {
    await page.locator('select').nth(event.selectNth).selectOption({ index: event.option }, { timeout: 2000 });
    return;
  }
  if (event.method === 'enter' || event.method === 'space') {
    await page.evaluate(() => document.activeElement?.blur?.());
    // Focus scrolls to the element, but a disabled button of the original takes no focus. Scroll both pages alike.
    await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: id }).catch(() => {});
    try { await cdp.send('DOM.focus', { backendNodeId: id }); } catch { return; } // cannot be focused: nothing happens
    await page.keyboard.press(event.method === 'enter' ? 'Enter' : 'Space');
    return;
  }
  const at = await centre(cdp, id, event.spot);
  if (!at) return;
  if (event.method === 'tap') await page.touchscreen.tap(...at);
  else await page.mouse.click(at[0], at[1], { delay: 15 });
}

const CLICKABLE = p => p.tag !== 'BUTTON' && p.tag !== 'HTML' && ('data-rig-click' in p.attrs || 'onclick' in p.attrs);

function chooseEvent(rng, pairs, current) {
  const enabled = [], disabled = [];
  let selectNth = -1;
  pairs.forEach((p, i) => {
    if (p.tag === 'SELECT') selectNth++;
    const v = current[i];
    const isLabel = p.tag === 'LABEL';
    if (!(CONTROL(p) || isLabel || CLICKABLE(p)) || v.gone || !v.shown || !v.box || v.box[2] < 2 || v.box[3] < 2) return;
    (v.disabledAttr ? disabled : enabled).push({ i, p, selectNth });
  });
  const tryDisabled = disabled.length && (rng() < 0.08 || !enabled.length);
  const pool = tryDisabled ? disabled : enabled;
  if (!pool.length) return null;
  const { i, p, selectNth: nth } = pool[Math.floor(rng() * pool.length)];
  const roll = rng();
  let method = roll < 0.6 ? 'mouse' : roll < 0.75 ? 'tap' : roll < 0.87 ? 'enter' : 'space';
  if (p.tag === 'LABEL') method = roll < 0.75 ? 'mouse' : 'tap';
  const type = (p.attrs.type || '').toLowerCase();
  if ((type === 'checkbox' || type === 'radio') && method === 'enter') method = 'space';
  const event = { target: i, method, element: p.path };
  if (CLICKABLE(p)) {
    event.spot = [0.04 + rng() * 0.92, 0.04 + rng() * 0.92];
    // A finger near the edge of something clickable hits that, by rules of the browser's own that differ between a label
    // and a listener. So a tap goes to the middle, and only on elements with nothing clickable inside.
    if (method === 'tap' && !pairs.some(x => x !== p && CLICKABLE(x) && x.path.startsWith(`${p.path} >`))) event.spot = null;
    else event.method = 'mouse';
  }
  if (p.tag === 'SELECT') {
    event.method = 'select';
    event.selectNth = nth;
    event.roll = rng();
  }
  return event;
}

const describe = e => `${e.method} ${e.element}${e.option !== undefined ? ' -> option ' + e.option : ''}`;

// ---------------------------------------------------------------- the run

/**
 * @param {object} o
 * @param {string} [o.originalPath]  or originalHtml
 * @param {string} [o.compiledPath]  or compiledHtml
 * @param {number} [o.clicks]        number of random events
 * @param {number} [o.seed]          seed of the event chooser
 * @param {object[]} [o.script]      replay these events instead of choosing at random
 * @param {Function} [o.player]     chooses the next event, or 'wait', from (pairs, what the original shows now)
 * @param {number} [o.gapMs]         pause after each event
 * @param {number} [o.slowdown]      CPU slowdown of the compiled page (CDP throttling)
 * @param {{ms:number}|false} [o.timers]  detected from the original when left out
 * @returns {Promise<{ok:boolean, events:string[], script:object[], mismatches:object[], log:string[], ticks:?object, step:number}>}
 */
export async function runDifferential(o) {
  const {
    clicks = 100, seed = 1, script = null, gapMs = 130, slowdown = 1,
    geometry = true, tolerance = 1.5, pixels = true, pixelLimit = 20,
    width = 420, height = 700, deadlineMs = 1500 * Math.max(1, slowdown), stayMs = 60,
    watchMs = 0, player = null,
  } = o;
  const originalHtml = o.originalHtml ?? await readFile(o.originalPath, 'utf8');
  const compiledRaw = o.compiledHtml ?? await readFile(o.compiledPath, 'utf8');
  const timers = o.timers ?? findTimer(originalHtml);
  const rng = makeRng(seed);
  const log = [], events = [], done = [];
  let mismatches = [], step = 0, ticks = null;
  const result = () => ({ ok: mismatches.length === 0, events, script: done, mismatches, log, ticks, step });

  for (const problem of scriptLeftovers(compiledRaw)) {
    mismatches.push({ element: 'document', property: 'no JavaScript', expected: 'none', got: problem });
  }
  if (mismatches.length) return result();

  const dir = await mkdtemp(path.join(tmpdir(), 'offscript-diff-'));
  const browser = o.browser ?? await chromium.launch();
  const contexts = [];
  try {
    const compiledFile = path.join(dir, 'compiled.html');
    await writeFile(compiledFile, stripCssRandom(compiledRaw));
    let originalFile = o.originalPath && path.resolve(o.originalPath);
    if (o.originalHtml !== undefined) {
      originalFile = path.join(dir, 'original.html');
      await writeFile(originalFile, originalHtml);
    }
    const open = async javaScriptEnabled => {
      const context = await browser.newContext({ javaScriptEnabled, viewport: { width, height }, hasTouch: true });
      contexts.push(context);
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      return { context, page, cdp };
    };
    const A = await open(true), B = await open(false);
    await A.context.addInitScript(SEEDED);
    await A.context.addInitScript(NOTE_CLICKS);
    A.page.on('pageerror', e => log.push('original page error: ' + e.message));
    if (timers) {
      await A.page.clock.install({ time: 0 });
      await A.page.clock.pauseAt(1000);
    }
    await A.page.goto(pathToFileURL(originalFile).href);
    await B.page.goto(pathToFileURL(compiledFile).href);
    let t0 = Date.now(); // when the compiled page's timer started, approximately
    for (const side of [A, B]) {
      await side.cdp.send('DOM.enable');
      await side.cdp.send('DOM.getDocument', { depth: 0 });
    }
    if (slowdown > 1) await B.cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });

    const first = await snapshot(A.cdp), firstB = await snapshot(B.cdp);
    const { pairs, problems } = matchTrees(first.body, firstB.body);
    if (problems.length) { mismatches = problems.slice(0, 10); return result(); }
    log.push(`${pairs.length} elements paired${timers ? `, timer every ${timers.ms} ms` : ''}`);

    const seeA = async () => { await endTransitions(A.page); return view(await snapshot(A.cdp), pairs, 'o'); };
    const seeB = async () => { await endTransitions(B.page); return view(await snapshot(B.cdp), pairs, 'c'); };
    const differ = (a, b) => diffViews(a, b, pairs, { geometry, tolerance });
    const fail = (list, note) => {
      mismatches = list.slice(0, 10);
      log.push(`step ${step}: ${note}`);
      if (timers && late.length) log.push(`step ${step}: the clicks of step ${late.join()} arrived after the next tick was due, so the rig may have mixed up their order`);
      return false;
    };

    // ---- timers: the original's clock is moved one tick at a time, following the compiled page.
    const unseen = [], late = [];             // late: clicks that arrived after the next tick was due
    let hist = [], tick = 0, lastB = null; // hist[0] is the original at `tick`; later entries are ticks not yet seen
    const due = () => Math.floor((Date.now() - t0) / timers.ms);
    const advance = async () => { await A.page.clock.runFor(timers.ms); hist.push(await seeA()); };
    /** Waits until the compiled page shows the original at some tick. */
    async function follow(limit = deadlineMs + timers.ms) {
      const end = Date.now() + limit;
      let unmatched = 0;
      for (;;) {
        const now = Date.now(), b = await seeB();
        lastB = b;
        let at = hist.findIndex(a => !differ(a, b).length);
        if (at >= 0) {
          // A tick between the two that never showed is a wrong picture, even if the next one is right again.
          for (let k = 1; k < at; k++) if (differ(hist[k - 1], hist[k]).length && differ(hist[k], hist[at]).length) unseen.push(tick + k);
          tick += at;
          hist = hist.slice(at);
          // ticks that change nothing on screen still move time forward
          while (tick < due()) {
            if (hist.length === 1) await advance();
            if (differ(hist[1], b).length) break;
            hist.shift(); tick++;
          }
          return true;
        }
        // One tick further than the clock says only at the very end of a period: `t0` is a little late.
        if (++unmatched >= 2 && tick + hist.length - 1 < Math.floor((Date.now() - t0) / timers.ms + 0.15)) { await advance(); unmatched = 0; continue; }
        if (now > end) {
          return fail(differ(hist[0], b), `compiled page matches no tick of the original between ${tick} and ${tick + hist.length - 1} (about ${due()} are due)`);
        }
        await sleep(15);
      }
    }
    /** Keeps watching for `ms`, following every tick. */
    async function watch(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (!await follow()) return false;
        await sleep(Math.min(25, timers.ms / 8));
      }
      return true;
    }

    // ---- no timer: wait until equal, then check it stays equal.
    async function settle(stay, what) {
      const end = Date.now() + deadlineMs;
      let a = await seeA(), b = await seeB(), d = differ(a, b);
      while (d.length && Date.now() < end) {
        await sleep(25);
        a = await seeA(); b = await seeB(); d = differ(a, b);
      }
      if (d.length) return fail(d, `${what}: still different after ${deadlineMs} ms`);
      await sleep(stay);
      d = differ(await seeA(), await seeB());
      if (d.length) return fail(d, `${what}: was equal, then changed again (did not stay)`);
      lastB = b;
      return true;
    }

    if (timers) {
      hist = [await seeA()];
      await sleep(100);
      if (!await follow(Math.max(4000, deadlineMs * 2))) return result();
    } else if (!await settle(300, 'first paint')) return result();

    for (step = 1; step <= (script ? script.length : clicks); step++) {
      if (timers) {
        if (!await watch(player ? 0 : rng() * 2.5 * timers.ms)) return result();
        // Click between two ticks, so both pages see tick and click in the same order: late enough for the compiled
        // page to have shown the last tick (and its transitions), early enough to arrive before the next one.
        const phase = () => ((Date.now() - t0) % timers.ms) / timers.ms;
        if (phase() < 0.6 || phase() > 0.7) await sleep(((1.6 - phase()) % 1) * timers.ms);
        if (!await follow()) return result();
        if (hist.length !== 1 || tick < due() || phase() > 0.8) {
          log.push(`step ${step}: click skipped, a tick was too near`);
          if (player && !await watch(timers.ms / 4)) return result();
          continue;
        }
      }
      const current = timers ? hist[0] : await seeA();
      const event = script ? script[step - 1] : player ? player(pairs, current) : chooseEvent(rng, pairs, current);
      if (event === 'wait') { if (timers && !await watch(timers.ms / 2)) return result(); continue; }
      if (!event) { log.push(`step ${step}: nothing left to click`); break; }
      const pair = pairs[event.target];
      if (!pair) continue;
      if (event.method === 'select' && event.option === undefined) {
        const usable = await A.page.locator('select').nth(event.selectNth).evaluate(s =>
          [...s.options].flatMap((o, i) => (o.disabled || o.closest('optgroup')?.disabled ? [] : [i])));
        // Never the one that is chosen already: Playwright would report a change to the original, but no person can make one.
        const others = usable.filter(i => i !== current[event.target].selected);
        if (!others.length) continue;
        event.option = others[Math.floor(event.roll * others.length)];
      }
      done.push(event);
      events.push(describe(event));
      // The compiled page first: its clock runs, the original's stands still.
      const before = timers && due();
      await act(B, pair, event, 'c');
      if (timers && due() !== before) late.push(step);
      await act(A, pair, event, 'o');
      // move the pointer off the page content so :hover does not differ
      await A.page.mouse.move(width - 1, height - 1);
      await B.page.mouse.move(width - 1, height - 1);
      await sleep(gapMs);
      if (timers) {
        hist = [await seeA()];
        if (!await follow()) return result();
      } else if (!await settle(step % 25 === 0 ? 500 : stayMs, `after event ${step}`)) return result();
    }
    step--;

    if (timers) {
      if (watchMs && !await watch(watchMs)) return result();
      if (!await follow()) return result();
      const expected = Math.floor((Date.now() - t0) / timers.ms);
      let lost = expected - tick;
      const allowed = Math.max(1, Math.ceil(expected * 0.02));
      if (lost > allowed) {
        // does the screen even change between these ticks? if not, we cannot tell
        while (tick + hist.length - 1 < expected - 1) await advance();
        if (!differ(hist.at(-1), lastB).length) lost = null;
      }
      ticks = { followed: tick, expected, lost, unseen, late };
      log.push(`ticks: followed ${tick} of ${expected}`);
      if (unseen.length) {
        fail([{ element: 'timer', property: 'ticks shown', expected: 'every tick', got: `never saw tick ${unseen.join()}` }], 'pictures between ticks are wrong or skipped');
        return result();
      }
      if (lost !== null && lost > allowed) {
        fail([{ element: 'timer', property: 'ticks in real time', expected, got: tick }], `${lost} ticks lost`);
        return result();
      }
    } else if (pixels) {
      const d = await pixelDiff(browser, A, B);
      log.push(`final screenshots: ${d} pixels differ`);
      if (d > pixelLimit) {
        fail([{ element: 'screenshot', property: 'pixels', expected: `at most ${pixelLimit} different`, got: d }], 'pictures differ');
      }
    }
    return result();
  } finally {
    for (const c of contexts) await c.close().catch(() => {});
    if (!o.browser) await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}

/** Number of clearly different pixels between full-page screenshots. */
async function pixelDiff(browser, A, B) {
  const shots = [];
  for (const side of [A, B]) {
    await side.page.evaluate(() => { document.activeElement?.blur?.(); scrollTo(0, 0); });
    await endTransitions(side.page);
    // Never pass animations:'disabled' here: it cancels infinite animations, and the
    // compiled page keeps its memory in one. The screenshot would show a wiped app.
    shots.push(await side.page.screenshot({ fullPage: true, caret: 'hide' }));
  }
  if (process.env.DIFF_DUMP) { // keep the two pictures for a human to look at
    for (const [i, s] of shots.entries()) await writeFile(path.join(process.env.DIFF_DUMP, `shot${i}.png`), s);
  }
  if (shots[0].equals(shots[1])) return 0;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    return await page.evaluate(async urls => {
      const [a, b] = await Promise.all(urls.map(async u => createImageBitmap(await (await fetch(u)).blob())));
      const w = Math.max(a.width, b.width), h = Math.max(a.height, b.height);
      const data = [a, b].map(img => {
        const g = new OffscreenCanvas(w, h).getContext('2d');
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, w, h).data;
      });
      // A pixel differs only if nothing within 1px of it in the other picture looks like it:
      // generated text is often rasterised a pixel away from the same text in a text node.
      const near = (p, q, x, y) => {
        const i = (y * w + x) * 4;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const u = x + dx, v = y + dy;
            if (u < 0 || v < 0 || u >= w || v >= h) continue;
            const j = (v * w + u) * 4;
            if ([0, 1, 2, 3].every(k => Math.abs(p[i + k] - q[j + k]) <= 64)) return true;
          }
        }
        return false;
      };
      let n = 0;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) if (!near(data[0], data[1], x, y) || !near(data[1], data[0], x, y)) n++;
      }
      return n;
    }, shots.map(s => 'data:image/png;base64,' + s.toString('base64')));
  } finally { await context.close(); }
}

export function formatReport(r) {
  if (r.ok) {
    return `OK: ${r.events.length} events, no differences` +
      (r.ticks ? `, ticks ${r.ticks.followed}/${r.ticks.expected}${r.ticks.lost === null ? ' (lost ticks not observable)' : ''}` : '');
  }
  return [
    `MISMATCH after ${r.events.length} events`,
    'Events to reproduce:',
    ...r.events.map((e, i) => `  ${i + 1}. ${e}`),
    'Differences:',
    ...r.mismatches.map(m => `  ${m.element}\n    ${m.property}: expected ${JSON.stringify(m.expected)}, got ${JSON.stringify(m.got)}`),
    ...r.log.filter(l => /step|error/.test(l)),
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), files = [], opts = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--clicks') opts.clicks = +args[++i];
    else if (args[i] === '--seed') opts.seed = +args[++i];
    else if (args[i] === '--gap') opts.gapMs = +args[++i];
    else if (args[i] === '--slowdown') opts.slowdown = +args[++i];
    else if (args[i] === '--watch') opts.watchMs = +args[++i];
    else if (args[i] === '--no-pixels') opts.pixels = false;
    else if (args[i] === '--no-geometry') opts.geometry = false;
    else files.push(args[i]);
  }
  if (files.length !== 2) {
    console.error('usage: node test/differential.js original.html compiled.html [--clicks N] [--seed N] [--gap ms] [--slowdown N] [--watch ms] [--no-pixels] [--no-geometry]');
    process.exit(2);
  }
  const r = await runDifferential({ originalPath: files[0], compiledPath: files[1], ...opts });
  console.log(formatReport(r));
  process.exit(r.ok ? 0 : 1);
}
