import { fail } from './engine.mjs';

/** Something that cannot be done, with a code and a message for whoever asked. */
export class Refusal extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) { super(message); this.code = code; }
  response() { return fail(this.code, this.message); }
}
