// The playground. What people type, and what comes in through a link, is never run on this page itself:
// the compiled page goes into a frame where scripts are blocked, and the original only runs after someone asks for it,
// in a frame that may run scripts but counts as a different website.
/* global WORKER_SOURCE, PROBE_PAGE, EXAMPLES */

const $ = id => document.getElementById(id);
const source = $('source'), LINE = 21, PAD = 10;
const PAUSE = 350, TOO_LONG = 20000, BIGGEST = 1_000_000;       // ms, ms, characters
const kb = n => (n < 1000 ? `${n} bytes` : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} KB`);
const store = { get() { try { return sessionStorage.getItem('draft'); } catch { return null; } }, set(s) { try { sessionStorage.setItem('draft', s); } catch { /* private window */ } } };
const make = (tag, text, props) => Object.assign(document.createElement(tag), text === undefined ? {} : { textContent: text }, props);

/** Text with `code` in it. */
const rich = text => text.split('`').map((part, i, all) => (i % 2 && i < all.length - 1 ? make('code', part) : part));

// ---------------------------------------------------------------- editor

let marked = new Map(), lines = 0;                               // line => 'bad' | 'warn'
function drawGutter() {
  const n = source.value.split('\n').length;
  if (n !== lines) {
    lines = n;
    $('gutter').replaceChildren(...Array.from({ length: n }, (_, i) => make('div', i + 1)));
  }
  [...$('gutter').children].forEach((d, i) => { d.className = marked.get(i + 1) ?? ''; });
  $('marks').replaceChildren(...[...marked].filter(([l]) => l <= n).map(([l, kind]) => {
    const bar = make('i', undefined, { className: kind });
    bar.style.top = `${PAD + (l - 1) * LINE}px`;
    return bar;
  }));
  follow();
}
function follow() {
  $('gutter').style.transform = $('marks').style.transform = `translateY(${-source.scrollTop}px)`;
}
source.addEventListener('scroll', follow);

function goTo(line, column = 1) {
  const all = source.value.split('\n'), start = all.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
  const at = Math.min(start + column - 1, start + (all[line - 1]?.length ?? 0));
  source.focus();
  source.setSelectionRange(at, at);
  source.scrollTop = Math.max(0, (line - 1) * LINE - source.clientHeight / 3);
  source.scrollLeft = 0;
}

/** Through execCommand, because that is the only way that keeps undo working. */
function insert(text) {
  if (!document.execCommand('insertText', false, text)) source.setRangeText(text, source.selectionStart, source.selectionEnd, 'end');
}
let leaving = false;
source.addEventListener('keydown', e => {
  if (e.key === 'Escape') { leaving = true; return; }
  if (e.key !== 'Tab' || leaving || e.ctrlKey || e.altKey || e.metaKey) { if (e.key !== 'Shift') leaving = false; return; }
  e.preventDefault();
  const { value, selectionStart: a, selectionEnd: b } = source, start = value.lastIndexOf('\n', a - 1) + 1;
  if (!e.shiftKey && !value.slice(a, b).includes('\n')) return insert('  ');
  const old = value.slice(start, b), text = old.replace(/^/gm, e.shiftKey ? '' : '  ').replace(e.shiftKey ? /^ {1,2}|^\t/gm : /$^/g, '');
  if (text === old) return;
  source.setSelectionRange(start, b);
  insert(text);
  if (a === b) source.setSelectionRange(Math.max(start, a - 2), Math.max(start, a - 2));
  else source.setSelectionRange(start, start + text.length);
});
source.addEventListener('blur', () => { leaving = false; });

// ---------------------------------------------------------------- compiling

const workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
let worker = null, busy = false, job = 0, timer = 0, watchdog = 0;
let good = null, goodSource = '';                                // the last page that compiled, and what it came from

/** From the first change until the result: the compiled page is not that of the text in the editor. */
function waiting() {
  document.body.classList.add('busy');
  $('download').disabled = true;
}

function compileNow() {
  waiting();
  clearTimeout(timer);
  clearTimeout(watchdog);
  if (busy) { worker.terminate(); worker = null; }               // it is working on something older
  if (!worker) {
    worker = new Worker(workerUrl);
    worker.onmessage = ({ data }) => { if (data.id === job) { busy = false; clearTimeout(watchdog); done(data); } };
    worker.onerror = e => { e.preventDefault(); stopped(`The compiler could not run: ${e.message ?? 'unknown reason'}`, ''); };
  }
  busy = true;
  const text = source.value;
  working = text;
  worker.postMessage({ id: ++job, source: text });
  watchdog = setTimeout(() => stopped('This takes too long to compile.', 'Try fewer variables or shorter loops.'), TOO_LONG);
}
let working = '';
function stopped(message, hint) {
  clearTimeout(watchdog);
  worker?.terminate();
  worker = null; busy = false;
  done({ id: job, error: { known: true, message, line: 0, column: 0, hint } });
}

function done({ html, report, error }) {
  document.body.classList.remove('busy');
  marked = new Map();
  $('problem').hidden = !error;
  $('report').hidden = !!error;
  $('download').disabled = !!error;
  $('stage').classList.toggle('stale', !!error);
  if (error) showError(error);
  else {
    for (const w of report.warnings) marked.set(w.line, 'warn');
    if (html !== good) {
      good = html;
      $('compiled').srcdoc = html;
      $('css').textContent = cssOf(html);
    }
    goodSource = working;
    showOriginal();
    showReport(html, report);
  }
  drawGutter();
}

function showError({ known, message, line, column, hint }) {
  const box = $('problem');
  if (!known) {
    box.replaceChildren(make('strong', 'The compiler itself broke on this page.'), make('p', `That is a bug in offscript, not in your code. It said: ${message}`));
  } else {
    const title = make('strong');
    if (line) {
      marked.set(line, 'bad');
      title.append(make('button', `Line ${line}`, { onclick: () => goTo(line, column) }), ': ');
    }
    title.append(...rich(message));
    const hintLine = make('p');
    hintLine.append(...rich(hint));
    box.replaceChildren(title, ...(hint ? [hintLine] : []));
  }
  if (good) box.append(make('p', $('css').hidden ? 'The frame below still shows the last version that compiled.' : 'The CSS below is from the last version that compiled.'));
}

function cssOf(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');       // does not run or load anything
  return [...page.querySelectorAll('style')].map(s => s.textContent.trim()).join('\n\n');
}

async function showReport(html, r) {
  const mine = job, n = r.stateVars, box = $('report');
  const text = zipped => `${kb(r.bytesOut)} of HTML and CSS${zipped ? ` (${kb(zipped)} compressed)` : ''}, from ${kb(r.bytesIn)} of source. ` +
    `It remembers ${n} ${n === 1 ? 'value' : 'values'}.`;
  const say = make('p', text(0));
  box.replaceChildren(say);
  if (r.warnings.length) {
    box.append(make('ul'));
    for (const w of r.warnings) {
      const item = make('li');
      item.append(make('button', `Line ${w.line}`, { onclick: () => goTo(w.line, w.column) }), ...rich(`: ${w.message} ${w.hint}`));
      box.lastChild.append(item);
    }
  }
  try {
    const zipped = await pack(html);
    if (mine === job) say.textContent = text(zipped.length);
  } catch { /* the size is only nice to know */ }
}

source.addEventListener('input', () => {
  drawGutter();
  store.set(source.value);
  $('link-row').hidden = true;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  $('examples').value = Object.keys(EXAMPLES).find(k => EXAMPLES[k] === source.value) ?? '';
  waiting();
  job++;                                                         // a result that is still on its way is for an older text
  clearTimeout(watchdog);
  clearTimeout(timer);
  timer = setTimeout(compileNow, PAUSE);
});

// ---------------------------------------------------------------- the original, only when asked

let frame = null;
function showOriginal() {
  const on = $('compare').checked;
  $('original-figure').hidden = !on;
  $('stage').classList.toggle('two', on);
  if (!on) { frame?.remove(); frame = null; return; }
  if (frame?.srcdoc === goodSource) return;
  frame?.remove();
  frame = make('iframe', undefined, { title: 'Original page', srcdoc: goodSource });
  frame.setAttribute('sandbox', 'allow-scripts');                // and never allow-same-origin
  $('original-figure').append(frame);
}
$('compare').addEventListener('change', showOriginal);

function view(css) {
  $('css').hidden = !css;
  $('stage').hidden = css;
  $('compare-label').hidden = css;
  $('show-css').setAttribute('aria-pressed', css);
  $('show-page').setAttribute('aria-pressed', !css);
}
$('show-css').addEventListener('click', () => view(true));
$('show-page').addEventListener('click', () => view(false));

// ---------------------------------------------------------------- links and files

async function pack(text, format = 'gzip') {
  return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream(format))).arrayBuffer());
}
/** Reads at most BIGGEST characters: a tiny link can hold something enormous. */
async function unpack(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) return text;
    text += value;
    if (text.length > BIGGEST) { reader.cancel().catch(() => {}); throw new Error('too big'); }
  }
}
const toLink = bytes => btoa(Array.from(bytes, b => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromLink = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

$('share').addEventListener('click', async () => {
  const hash = `#code=${toLink(await pack(source.value, 'deflate-raw'))}`;
  history.replaceState(null, '', hash);
  $('link').value = location.href;
  $('link-row').hidden = false;
  let says = 'Copied. The code is inside the link itself:';
  try { await navigator.clipboard.writeText(location.href); } catch { says = 'Copy this link. The code is inside it:'; $('link').select(); }
  if (location.href.length > 8000) says = `${says.split('.')[0]}. It is ${location.href.length.toLocaleString('en')} characters long, and some apps cut that off:`;
  $('link-says').textContent = says;
});

$('download').addEventListener('click', () => {
  if (!good) return;
  const url = URL.createObjectURL(new Blob([good], { type: 'text/html' }));
  const title = new DOMParser().parseFromString(good, 'text/html').title;
  make('a', undefined, { href: url, download: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'app'}.html` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

/** Puts a new text in the editor, in a way that undo can take back. */
function replaceAll(text) {
  source.focus({ preventScroll: true });
  source.select();
  insert(text);
  if (source.value !== text) source.value = text;
  source.setSelectionRange(0, 0);
  source.scrollTop = 0;
}
$('examples').addEventListener('change', e => {
  const name = e.target.value;
  $('compare').checked = false;
  showOriginal();
  replaceAll(EXAMPLES[name]);
  history.replaceState(null, '', `#example=${name}`);
  e.target.value = name;
  e.target.focus({ preventScroll: true });
  compileNow();
});

async function open() {
  const [, kind, value] = location.hash.match(/^#(code|example)=(.*)$/) ?? [];
  let text = null, trouble = '';
  if (kind === 'example' && Object.hasOwn(EXAMPLES, value)) text = EXAMPLES[value];
  if (kind === 'code') {
    try { text = await unpack(fromLink(value)); } catch { trouble = 'The code in this link is damaged or cut off. Ask for the link again.'; }
  }
  $('compare').checked = false;                                  // a link never gets to run its JavaScript by itself
  showOriginal();
  source.value = text ?? store.get() ?? EXAMPLES.counter;
  source.setSelectionRange(0, 0);
  $('examples').value = Object.keys(EXAMPLES).find(k => EXAMPLES[k] === source.value) ?? '';
  $('link-row').hidden = true;
  $('browser').hidden = !trouble;
  $('browser').textContent = trouble;
  drawGutter();
  source.scrollTop = 0;
  compileNow();
}
addEventListener('hashchange', open);

// ---------------------------------------------------------------- does this browser have what compiled pages need?

/** Tries it instead of guessing: a small compiled page starts up in a corner, and its own test tells. No scripts in there either. */
function tryBrowser() {
  const probe = make('iframe', undefined, { id: 'probe', title: 'Browser test', srcdoc: PROBE_PAGE, tabIndex: -1 });
  probe.setAttribute('sandbox', 'allow-same-origin');            // our own fixed page, so that we may look inside
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  let looks = 0;
  const look = setInterval(() => {
    if (document.hidden) return;
    const notice = probe.contentDocument?.querySelector('o-n');
    const works = notice && getComputedStyle(notice).display === 'none';
    if (!works && ++looks < 10) return;
    clearInterval(look);
    probe.remove();
    if (works) return;
    $('browser').hidden = false;
    $('browser').textContent = 'This browser can compile pages but not run them: its CSS cannot remember yet. Open this in a recent Chrome or Edge to try the result.';
  }, 400);
}

open();
tryBrowser();
