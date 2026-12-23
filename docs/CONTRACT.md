# Internal contract (frozen before the build)

The interpreter produces an **AppModel**. The emitter turns it into CSS. Neither knows how the other works.

## Graph (`src/graph.js`)
```js
Node = { id:number, op:string, args:Node[], value?:number|string }   // const: value=number; state: value=state id; input: value=name
class Graph {
  constant(n) ; state(id) ; input(name)          // identical requests return the same Node object
  op(name, ...args)                              // folds constants, applies safe identities, shares nodes
}
evaluate(node, { state:number[], input:{[name]:number} }) -> number   // plain JavaScript meaning, memoised per call
```
Ops: `+ - * / rem min max floor ceil trunc round abs lt le eq not sel`.
`rem` = JavaScript `%`. `round` = `Math.round`. `lt le eq not` return 0/1. `sel(c,a,b)`: `c` is **always 0/1**; the interpreter guarantees it.
Everything is a number. Booleans are 0/1. Strings are ids into `model.strings` (id 0 is always `''`).

Inputs: `ev` (which event, 0 = none), `a0..aN` (event arguments), `c0..cN` (live value of form control N: checkbox/radio button 0/1, select = option index).

## AppModel
```js
{
  graph,
  strings: string[],                       // strings[0] === ''
  state: [{ id, name, init:number, type:'int'|'bool'|'str' }],   // id === index; name is for messages only
  next:  Node[],                           // next[id]: value after the event. No fraction may be stored: interp guarantees whole numbers.
  seed:  number|null,                      // state id of the random generator, or null
  argCount: number,
  controls: [{ id, el, kind:'checkbox'|'radio'|'select', init:number, optionCount }],
  sources: [                               // order = priority when several are pending
    { kind:'boot',   ev },                 // at most one, only if load-time code uses Math.random()
    { kind:'click',  el, ev, args:number[] },
    { kind:'change', control:number, ev, args:number[] },
    { kind:'timer',  ms, ev, args:[] } ],
  slots: [
    { prop:'text',     el, text:Text },
    { prop:'hidden',   el, node },         // 0/1
    { prop:'disabled', el, node },
    { prop:'class',    el, name, node } ],
  warnings: [{ message, line, column, hint }]
}
Text = { t:'lit', s } | { t:'num', node } | { t:'str', node } | { t:'cat', parts:Text[] } | { t:'sel', cond:Node, a:Text, b:Text }
el   = string key such as 'e3'
```
- Listeners created by the same source code (a loop, `forEach`) share one `ev`; what differs becomes `a0..`.
- `Math.random()` = `seed/99991` after `seed = (seed*1103 + 12345) % 99991`. Default start: 12345.
- Page writes: a slot is derived from state only when proven always fresh; otherwise the interpreter adds hidden state for it. The emitter does not need to know which.
- A click source has `cover: true` when `el` is no button: then the back end lays a label over it. `ev: 0` there means: catch the click and do nothing.
- `state[].at` and text `slots[].at` are optional: `{ line, column }` of the last assignment, and `state[].places` has one per event: `{ [ev]: { line, column } }`. They are for warnings that only the back end can give.
- Handler no-op while `disabled` is handled by the interpreter.

## Emitter (`src/emit.js`)
```js
emit(model, { fallback:boolean }) -> {
  css: string,
  open: string, close: string,             // wrapper tags around the body content, including switches and the fallback notice
  classVars: [{ el, name, cssVar }],       // for classes.js: cssVar is '1' when el should have class `name`
  buttonAttrs: Map<elKey, string>,         // e.g. popovertarget="offscript-p1"
  stats: { stateVars, temporaries, longestChain }
}
```
Page conventions: element `e3` carries `data-k="e3"`. A text slot is shown by an empty inner element `<o-t data-t="e3">`, using `::after`. CSS variables are numbered (`--s3`, `--n3`), never named after user variables.

## Class rewriting (`src/classes.js`)
```js
rewriteCss(css:string, { classVars, wrapper:'o-a' }) -> { css, warnings }   // throws CompileError for selectors it cannot do faithfully
```

## Front end (`src/frontend.js`)
```js
parsePage(html, filename) -> { document, elements, scripts:[{ code, line, column }], styles:[...] , ... }   // parse5 tree with locations
interpret(page) -> AppModel                // src/interp.js
```
