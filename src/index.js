// offscript: small JavaScript apps in, pages of only HTML and CSS out. Runs in Node and in a browser.
import { parsePage } from './frontend.js';
import { interpret } from './interp.js';
import { assemble } from './assemble.js';

export { CompileError } from './errors.js';
export { originalSource } from './assemble.js';

/**
 * @param {string} html                    a page with ordinary JavaScript in it
 * @param {object} [options]
 * @param {string} [options.filename]      only for messages
 * @param {boolean} [options.fallback]     add a notice for browsers where the memory does not work
 * @param {boolean} [options.embedSource]  keep the original page in a comment
 * @returns {{ html: string, report: { stateVars: number, temporaries: number, longestChain: number, bytesIn: number,
 *   bytesOut: number, bytesGzip: number|null, events: number, timers: number,
 *   warnings: { message: string, line: number, column: number, hint: string }[] } }}
 *   `bytesGzip` is null: compressing needs Node or an asynchronous browser function. The command line fills it in.
 * @throws {CompileError} when the page does something that cannot be translated faithfully
 */
export function compile(html, { filename = 'app.html', fallback = true, embedSource = true } = {}) {
  if (typeof html !== 'string') throw new TypeError('compile() needs the page as a string');
  html = html.replace(/^\ufeff/, '');
  const page = parsePage(html, filename), model = interpret(page);
  const out = assemble(page, model, { fallback, embedSource });
  const bytes = s => new TextEncoder().encode(s).length;
  const count = (...kinds) => model.sources.filter(s => kinds.includes(s.kind)).length;
  return {
    html: out.html,
    report: {
      ...out.stats, bytesIn: bytes(html), bytesOut: bytes(out.html), bytesGzip: null,
      events: count('click', 'change'), timers: count('timer'),
      warnings: out.warnings,
    },
  };
}
