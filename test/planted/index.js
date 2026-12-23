// Deliberately broken compiled pages, made by damaging a correct one. The rig must fail every one.
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');

/** Each plant: which pair to damage, the damage, and what the report has to mention. */
export const PLANTS = [
  { name: 'comparison uses the old clamp(0, b - a, 1)', base: 'kit',
    from: 'max(0, sign(0.5 - var(--x)))', to: 'clamp(0, 0.5 - var(--x), 1)', expect: /span#cmp\[\d\]\n    text: expected "under", got "over"/ },
  { name: 'dropped event', base: 'kit',
    from: ' popovertarget="p-peek"', to: '', expect: /span#secret\[\d\]\n    visible: expected true, got false/ },
  { name: 'off-by-one text', base: 'kit',
    from: 'counter-reset:v 4;', to: 'counter-reset:v 5;', expect: /span#num\[\d\]\n    text: expected "4", got "5"/ },
  { name: 'class added but never removed', base: 'kit',
    from: 'popovertarget="p-mark">', to: 'popovertarget="p-mark" popovertargetaction="show">', expect: /span#box\[\d\]\n    background-color/ },
  { name: 'stale text', base: 'kit',
    from: 'body:has(#p-go:popover-open) [data-t=went]::after{content:"went"}', to: '', expect: /span#went\[\d\]\n    text: expected "went", got "stayed"/ },
  { name: 'hidden element shown', base: 'kit',
    from: '[data-k=secret]{display:none}', to: '', expect: /span#secret\[\d\]\n    visible: expected false, got true/ },
  { name: 'number above 10^6 rounded by a registered property', base: 'kit',
    from: 'counter-reset:v 1234567}', to: '--big:1234567;counter-reset:v calc(var(--big))}\n@property --big{syntax:"<number>";inherits:false;initial-value:0}', expect: /span#num\[\d\]\n    text: expected "1234567"/ },
  { name: 'disabled button still works from the keyboard', base: 'kit',
    from: 'interactivity:inert;', to: '', expect: /span#went\[\d\]\n    text|button#go\[\d\]\n    disabled/, clicks: 250 },
  { name: 'wrong colour with a transition', base: 'kit', style: '#box{transition:background-color .6s}',
    from: '#box{background:#c33}', to: '#box{background:#c43}', expect: /span#box\[\d\]\n    background-color: expected "rgb\(204, 51, 51\)", got "rgb\(204, 68, 51\)"/ },
  { name: 'a class that never arrives, with a transition longer than the rig waits', base: 'kit', style: '#box{transition:background-color 9s}',
    from: 'body:has(#p-mark:popover-open) #box{', to: 'body:has(#p-none:popover-open) #box{', expect: /span#box\[\d\]\n    background-color: expected "rgb\(204, 51, 51\)", got "rgb\(221, 221, 221\)"/ },
  { name: 'leftover script', base: 'kit',
    from: '</body>', to: '<script>1</script></body>', expect: /no JavaScript/ },
  { name: 'timer runs slow and loses ticks', base: 'tick',
    from: 'count 25s', to: 'count 37.5s', expect: /ticks in real time|matches no tick/ },
  { name: 'timer runs fast', base: 'tick',
    from: 'count 25s', to: 'count 17s', expect: /tick/ },
];

export async function pair(base) {
  return { originalHtml: await read(`${base}.original.html`), compiledHtml: await read(`${base}.compiled.html`) };
}

export async function plant(p) {
  const good = await pair(p.base);
  if (p.style) for (const side of ['originalHtml', 'compiledHtml']) good[side] = good[side].replace('</style>', () => `${p.style}</style>`);
  if (!good.compiledHtml.includes(p.from)) throw new Error(`plant "${p.name}" no longer applies`);
  return { originalHtml: good.originalHtml, compiledHtml: good.compiledHtml.replace(p.from, () => p.to) };
}
