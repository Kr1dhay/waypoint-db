// Resolves a local Python interpreter for running notebooks. This app
// never bundles Python — it only spawns whatever's already on the user's
// machine, and never guesses silently: the resolved path (or lack of one)
// is always meant to be surfaced to the user (see IPC_CHANNELS.python in
// src/shared/ipcChannels.ts), with an explicit override via
// setPythonPathOverride (settings.ts) if auto-detection picks the wrong one.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { PythonInterpreter, PythonStatus } from '../../shared/python';
import { getPythonPathOverride } from './settings';
import { interpreterCandidates, pythonChildEnv } from './childEnv';

function runCommand(command: string, args: string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let output = '';
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      resolve({ ok, output: output.trim() });
    };
    try {
      const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: pythonChildEnv() });
      child.stdout?.on('data', (chunk) => {
        output += String(chunk);
      });
      child.stderr?.on('data', (chunk) => {
        output += String(chunk);
      });
      child.on('error', () => finish(false));
      child.on('close', (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

// Verifies a specific interpreter path actually runs and reports its
// version — used both for detection candidates and for validating a
// user-chosen override before it's persisted (mirrors testConnection's
// "validate before saving" convention in src/main/db/connections.ts).
export async function verifyInterpreter(pythonPath: string): Promise<PythonInterpreter | null> {
  const { ok, output } = await runCommand(pythonPath, ['--version']);
  if (!ok) return null;
  // Python prints "Python 3.x.y" — on stdout for 3.4+, occasionally stderr
  // for older 2.x. runCommand merges both, so this always sees it.
  return { path: pythonPath, version: output.replace(/^Python\s+/i, '') };
}

// Tries PATH candidates in order, returning the first one that actually
// runs.
async function detectPythonInterpreter(): Promise<PythonInterpreter | null> {
  // Prefer a project-local virtualenv if present (e.g. .venv in the monorepo
  // root) — many IDEs launch Electron with a different PATH, so explicitly
  // preferring the workspace `.venv` reduces surprises. `.venv` lives at the
  // repo root, but `pnpm --filter ai-database dev` sets cwd to
  // apps/desktop, two levels below that — so both are checked, in case this
  // ever runs with cwd already at the repo root. verifyInterpreter already
  // fails gracefully on a nonexistent path (spawn's `error` event), so no
  // separate existence check is needed before trying it.
  const repoRoot = join(process.cwd(), '..', '..');
  const candidates = [
    join(repoRoot, '.venv', 'bin', 'python3'),
    join(repoRoot, '.venv', 'bin', 'python'),
    join(process.cwd(), '.venv', 'bin', 'python3'),
    join(process.cwd(), '.venv', 'bin', 'python'),
    ...interpreterCandidates(),
  ];
  for (const candidate of candidates) {
    const result = await verifyInterpreter(candidate);
    if (result) return result;
  }
  return null;
}

// Whether this interpreter has Jupyter's kernel gateway available — the
// one real prerequisite this feature needs beyond Python itself. Spawns the
// gateway's own CLI entry point rather than an `import` check, since that's
// the more reliable "is this actually launchable" signal.
export async function hasJupyterKernelGateway(pythonPath: string): Promise<boolean> {
  const { ok } = await runCommand(pythonPath, ['-m', 'jupyter', 'kernelgateway', '--version']);
  return ok;
}

// Whether a specific module imports cleanly on this interpreter — used to
// check for a DB driver package (pymysql, psycopg2, ...) before a Python
// cell that needs one actually runs, rather than surfacing a raw
// ModuleNotFoundError only after the user clicks Run (see
// ai/book/pythonDbConnection.ts). `python -c "import X"` rather than pip's
// own machinery — importing is the actual thing that has to succeed, and
// doesn't require pip to be on PATH as a separate command.
export async function hasPythonModule(pythonPath: string, moduleName: string): Promise<boolean> {
  const { ok } = await runCommand(pythonPath, ['-c', `import ${moduleName}`]);
  return ok;
}

// The one entry point everything else in the notebook feature calls to
// find out "what Python, if any, can we use right now." Never silently
// guesses beyond an explicit override or the first working PATH candidate —
// both are always reported back, never hidden.
//
// Cached: detection spawns several processes, and status is read often (each
// notebook open, each Run). Pass refresh to re-probe, e.g. after the user
// installs packages and clicks Re-check, or picks a new interpreter.
let cachedStatus: Promise<PythonStatus> | null = null;

export function resolvePythonStatus(options: { refresh?: boolean } = {}): Promise<PythonStatus> {
  if (!cachedStatus || options.refresh) {
    const probe = probePythonStatus();
    cachedStatus = probe;
    // Never cache a failure to probe at all.
    probe.catch(() => {
      if (cachedStatus === probe) cachedStatus = null;
    });
  }
  return cachedStatus;
}

export function invalidatePythonStatus(): void {
  cachedStatus = null;
}

async function probePythonStatus(): Promise<PythonStatus> {
  const override = getPythonPathOverride();
  const interpreter = override ? await verifyInterpreter(override) : await detectPythonInterpreter();
  const [hasKernelGateway, hasIpykernel] = interpreter
    ? await Promise.all([hasJupyterKernelGateway(interpreter.path), hasPythonModule(interpreter.path, 'ipykernel')])
    : [false, false];
  return { interpreter, hasKernelGateway, hasIpykernel, usingOverride: Boolean(override) };
}
