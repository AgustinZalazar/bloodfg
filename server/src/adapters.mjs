// The AI CLIs bloodfg can launch: every file in adapters/ is one, nothing else to register.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * @typedef {{ command: string, args: string[], env: Record<string, string> }} McpServer how to start the bloodfg MCP server
 *
 * @typedef {object} RunInput
 * @property {string} model "" = the CLI's default
 * @property {string} [resume] session id of the conversation to continue
 * @property {string} system the design guide, to be used as system prompt
 * @property {McpServer} mcp
 * @property {boolean} [keep] stay open and take one request after another, see "say"
 * @property {(name: string, content: string) => string} file writes a private file for this run and returns its path
 *
 * @typedef {{ text: string } | { tool: string, input: any } | { session: string } | { done: true } | { error: string }
 *   | { phase: 'thinking' | 'writing' } | { writing: string } | { json: string } | { written: true }} AgentEvent
 *   The last four are optional and come while the model works: it began to think (a new turn) or to
 *   write a text; it began to write a call of that tool; the next piece of that call's input as JSON;
 *   that piece was the last one.
 *
 * @typedef {object} Adapter
 * @property {string} id
 * @property {string} name shown to the user
 * @property {string} bin command name, looked up in PATH
 * @property {string} loginHint command that signs the user in
 * @property {string[]} models suggestions; the user may type another
 * @property {boolean} tested false until someone has run it for real
 * @property {(exec: (args: string[]) => Promise<{ code: number | null, out: string }>) => Promise<string>} [checkLogin] "" when signed in, else what is wrong
 * @property {(input: RunInput) => { args: string[], env?: Record<string, string> }} command the prompt always goes to stdin, never here
 * @property {(prompt: string) => string} [say] for a CLI that can stay open between requests: the line that sends one to stdin.
 *   Without it there is one process per request and its stdin is the prompt.
 * @property {(line: any) => AgentEvent[]} parse one JSON line of its output
 * @property {(message: string, code: number | null) => boolean} [isLoginError]
 */

/** @returns {Promise<Adapter[]>} */
export async function loadAdapters() {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'adapters');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.mjs')).sort();
  return Promise.all(files.map(async f => (await import(pathToFileURL(path.join(dir, f)).href)).default));
}
