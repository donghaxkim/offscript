/** A problem in the user's app, with a place and a suggestion. */
export class CompileError extends Error {
  constructor(message, { line = 0, column = 0, hint = '' } = {}) {
    super(message);
    this.name = 'CompileError';
    this.line = line;
    this.column = column;
    this.hint = hint;
  }
}
