// The compiler, away from the page so that typing stays smooth.
import { compile, CompileError } from '../../src/index.js';

self.onmessage = ({ data: { id, source } }) => {
  try {
    self.postMessage({ id, ...compile(source) });
  } catch (e) {
    const known = e instanceof CompileError;
    self.postMessage({ id, error: { known, message: String(e?.message ?? e), line: known ? e.line : 0, column: known ? e.column : 0, hint: known ? e.hint : '' } });
  }
};
