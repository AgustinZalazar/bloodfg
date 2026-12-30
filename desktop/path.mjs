// An app opened from the Dock or a menu does not get the PATH of the terminal, and the AI
// programs are usually only there.
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const MARK = '__bloodfg__';

/** Where the installers of the AI programs and of Node put commands. @param {string} home @param {NodeJS.Platform} system */
export const usual = (home, system) => (system === 'win32'
  ? [path.win32.join(home, '.local', 'bin'), path.win32.join(home, 'AppData', 'Roaming', 'npm')]
  : ['.local/bin', '.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin'].map(d => path.posix.join(home, d)).concat('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'));

/** The lists one after the other, without repeating nor the folders inside `without`. @param {string[]} lists @param {string} sep @param {string} [without] */
export function join(lists, sep, without) {
  return [...new Set(lists.flatMap(l => l.split(sep)).filter(d => d && !(without && (d === without || d.startsWith(`${without}/`)))))].join(sep);
}

/** PATH as the person's own shell sets it, or "". @returns {Promise<string>} */
const ofShell = () => new Promise(done => {
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  const child = execFile(shell, ['-ilc', `command printf '${MARK}%s${MARK}' "$PATH"`], { timeout: 5000, killSignal: 'SIGKILL', env: { ...process.env, DISABLE_AUTO_UPDATE: 'true' } }, (_, out) => done(String(out).split(MARK)[1] ?? ''));
  child.stdin?.end();
});

export async function fixPath() {
  const { APPDIR } = process.env, key = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
  const shell = process.platform === 'win32' ? '' : (await ofShell()).replace(/ /g, process.env.SHELL?.endsWith('fish') ? ':' : ' ');
  process.env[key] = join([shell, process.env[key] ?? '', ...usual(os.homedir(), process.platform)], path.delimiter, APPDIR);
  // An AppImage adds its own libraries, which are not for the programs that it starts.
  if (APPDIR && process.env.LD_LIBRARY_PATH) {
    const rest = join([process.env.LD_LIBRARY_PATH], ':', APPDIR);
    if (rest) process.env.LD_LIBRARY_PATH = rest; else delete process.env.LD_LIBRARY_PATH;
  }
}
