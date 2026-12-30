// Finding, starting and stopping the AI CLIs without ever going through a shell.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const WIN = process.platform === 'win32';
/** This same program as Node: inside the desktop app it is Electron, which has to be told. */
export const NODE = { file: process.execPath, env: /** @type {Record<string, string>} */ (process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) };

/**
 * Finds a command in PATH as something spawn can run directly. npm installs a .cmd shim on
 * Windows; running that needs cmd.exe, so the program it points to is read out of it.
 * @param {string} name @param {NodeJS.ProcessEnv} [env]
 * @returns {{ file: string, args: string[], env?: Record<string, string> } | null}
 */
export function findCommand(name, env = process.env) {
  for (const raw of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    const dir = raw.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    if (!WIN) {
      const file = path.join(dir, name);
      try { fs.accessSync(file, fs.constants.X_OK); if (fs.statSync(file).isFile()) return { file, args: [] }; } catch { /* next */ }
      continue;
    }
    if (fs.existsSync(path.join(dir, `${name}.exe`))) return { file: path.join(dir, `${name}.exe`), args: [] };
    let shim;
    try { shim = fs.readFileSync(path.join(dir, `${name}.cmd`), 'utf8'); } catch { continue; }
    const targets = [...shim.matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|js|cjs|mjs))"/gi)]
      .map(m => path.join(dir, m[1])).filter(f => path.basename(f).toLowerCase() !== 'node.exe' && fs.existsSync(f));
    const file = targets.at(-1);
    if (file) return /\.exe$/i.test(file) ? { file, args: [] } : { file: NODE.file, args: [file], env: NODE.env };
  }
  return null;
}

/**
 * The environment for a CLI: no API keys or alternative endpoints, so that it uses the
 * user's subscription, and no trace of a Claude Code session this server may run inside.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function childEnv(env = process.env) {
  const drop = /(^|_)API_KEY$|^(ANTHROPIC|OPENAI)_(AUTH_TOKEN|BASE_URL)$|^GOOGLE_(APPLICATION_CREDENTIALS|GENAI_USE_.*)$|^GOOGLE_GEMINI_BASE_URL$|^CLAUDECODE$|^CLAUDE_CODE_(?!OAUTH_TOKEN$|GIT_BASH_PATH$)|^CLAUDE_AGENT_SDK_|^CLAUDE_PID$|^BLOODFG_/i;
  return Object.fromEntries(Object.entries(env).filter(([k]) => !drop.test(k)));
}

/** Runs a short command (--version, login status) and returns its output. @param {{ file: string, args: string[] }} cmd @param {string[]} args @returns {Promise<{ code: number | null, out: string }>} */
export function execShort(cmd, args, timeoutMs = 20_000) {
  return new Promise(resolve => {
    let out = '';
    const child = start(cmd, args, {});
    const timer = setTimeout(() => killTree(child), timeoutMs);
    const add = (/** @type {Buffer} */ d) => { if (out.length < 65536) out += d; };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.stdin.end();
    child.on('error', () => { clearTimeout(timer); resolve({ code: null, out }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/** @param {{ file: string, args: string[], env?: Record<string, string> }} cmd @param {string[]} args @param {{ cwd?: string, env?: Record<string, string> }} o */
export function start(cmd, args, { cwd, env = {} }) {
  const child = spawn(cmd.file, [...cmd.args, ...args], {
    cwd, env: { ...childEnv(), ...cmd.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true,
    detached: !WIN, // its own process group, which is what killTree stops
  });
  child.stdin.on('error', () => {}); // it may exit before reading everything
  return child;
}

/** Stops a child and everything below it. A finished child is left alone, as its pid may belong to another program by now. @param {import('node:child_process').ChildProcess} child */
export function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  killPid(child.pid);
}

/** @param {number} pid */
export function killPid(pid) {
  if (WIN) {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    spawnSync(taskkill, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

/** @type {import('node:child_process').ChildProcess | null} */
let guard = null;
/**
 * Registers a run with the guard, a small process that stops the runs left behind if this
 * server is killed without a chance to clean up.
 * @param {import('node:child_process').ChildProcess} child
 */
export function guardRun(child) {
  if (!guard) {
    guard = spawn(NODE.file, [fileURLToPath(new URL('./guard.mjs', import.meta.url))], { env: { ...process.env, ...NODE.env }, stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, detached: !WIN });
    guard.on('error', () => {});
    guard.on('exit', () => { guard = null; });
    guard.stdin?.on('error', () => {});
    /** @type {any} */ (guard.stdin).unref?.();
    guard.unref();
  }
  const g = guard;
  g.stdin?.write(`+${child.pid}\n`);
  child.once('exit', () => g.stdin?.writable && g.stdin.write(`-${child.pid}\n`));
}
export function closeGuard() { guard?.stdin?.end(); }
