// Spawns and manages a single local `jupyter kernelgateway` process for the
// whole app's lifetime, shared by every notebook tab — kernels themselves
// are per-tab (see sessions.ts), but running a separate local Jupyter
// server per tab would be wasteful. Bound to 127.0.0.1 only, with a
// generated auth token, never exposed beyond this machine.
//
// This is driven from the Electron main process via @jupyterlab/services
// (kernelClient.ts) rather than a hand-rolled ZeroMQ/wire-protocol client —
// @jupyterlab/services is the same client library real JupyterLab ships, so
// kernel semantics (execution_count, persistent state, real display_data
// MIME bundles) are guaranteed correct because it's not a reimplementation.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { pythonChildEnv } from '../python/childEnv';

export interface GatewayInfo {
  baseUrl: string;
  wsUrl: string;
  token: string;
}

let gatewayProcess: ChildProcess | null = null;
const exitListeners = new Set<() => void>();

/** Called whenever the gateway process exits (crash or stop). */
export function onGatewayExit(listener: () => void): void {
  exitListeners.add(listener);
}
let gatewayInfo: GatewayInfo | null = null;
let startingPromise: Promise<GatewayInfo> | null = null;

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') {
        server.close(() => resolve(address.port));
      } else {
        server.close();
        reject(new Error('Could not find a free port for the local Jupyter kernel gateway.'));
      }
    });
  });
}

// Drains the child's stderr for as long as we're waiting on it — previously
// nobody read this pipe at all, so a startup crash's actual Python
// traceback was silently discarded and every failure surfaced as the same
// generic timeout, indistinguishable from "just slow."
//
// Keeps the HEAD of the output, not the tail: the useful part of a failed
// startup is the preamble (resolved config, "unrecognized argument"
// warnings, the actual traceback) printed once at launch — a stuck gateway
// then spams the same repeated access-log line (e.g. "403 GET
// /api/kernels") every ~250ms for the rest of the 20s wait, which is pure
// noise. A tail-only buffer lets that noise evict the preamble it took over
// a minute of debugging to realize was missing.
function captureStderrHead(child: ChildProcess, maxLen = 8000): { output: () => string; stop: () => void } {
  let buffer = '';
  let truncated = false;
  const onData = (chunk: Buffer): void => {
    if (buffer.length >= maxLen) {
      truncated = true;
      return;
    }
    buffer += chunk.toString();
  };
  child.stderr?.on('data', onData);
  return {
    output: () => {
      const text = buffer.slice(0, maxLen).trim();
      return truncated ? `${text}\n… (truncated; further output omitted)` : text;
    },
    stop: () => child.stderr?.off('data', onData),
  };
}

async function waitForReady(child: ChildProcess, baseUrl: string, token: string, timeoutMs = 20_000): Promise<void> {
  // A holder object rather than a bare `let` — TS's control-flow narrowing
  // doesn't see the reassignment happening inside the `exit` event closure,
  // so a bare `let exitInfo = null` narrows to `never` at the check below
  // even though it's very much reassignable.
  const exit: { info: { code: number | null; signal: NodeJS.Signals | null } | null } = { info: null };
  const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    exit.info = { code, signal };
  };
  child.once('exit', onExit);
  const stderr = captureStderrHead(child);

  try {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      // The process dying is a definite failure — no point polling out the
      // rest of the timeout window waiting for a server that's already gone.
      if (exit.info) {
        const where = exit.info.signal ? `signal ${exit.info.signal}` : `code ${exit.info.code}`;
        const detail = stderr.output();
        throw new Error(
          `The local Jupyter kernel gateway process exited before starting (${where}).` +
            (detail ? `\n\n${detail}` : ' It produced no output on stderr.'),
        );
      }
      try {
        // Not /api/kernels: kernel_gateway 403s that endpoint by default
        // (KernelGatewayApp.list_kernels=False — a deliberate security
        // default that blocks *listing* kernels, unrelated to creating or
        // running one) even with a correct token, which made every gateway
        // start-up spuriously time out here. /api/kernelspecs needs the
        // same auth but isn't gated the same way, so it's a truthful "is
        // this gateway actually up" signal instead.
        const response = await fetch(`${baseUrl}/api/kernelspecs`, {
          headers: { Authorization: `token ${token}` },
        });
        if (response.ok) return;
      } catch {
        // Server not accepting connections yet — keep polling.
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    const detail = stderr.output();
    throw new Error(
      'Timed out waiting for the local Jupyter kernel gateway to start.' +
        (detail ? `\n\n${detail}` : ' It produced no output on stderr in that time.'),
    );
  } finally {
    child.off('exit', onExit);
    stderr.stop();
  }
}

// Idempotent and safe to call concurrently — every caller shares the same
// in-flight start (or the already-running instance) instead of racing to
// spawn a second gateway process.
export async function ensureKernelGateway(pythonPath: string): Promise<GatewayInfo> {
  if (gatewayInfo) return gatewayInfo;
  if (startingPromise) return startingPromise;

  startingPromise = (async () => {
    const port = await findFreePort();
    const token = randomBytes(24).toString('hex');
    const baseUrl = `http://127.0.0.1:${port}`;

    const child = spawn(
      pythonPath,
      [
        '-m',
        'jupyter',
        'kernelgateway',
        '--KernelGatewayApp.ip=127.0.0.1',
        `--KernelGatewayApp.port=${port}`,
        // Newer jupyter_kernel_gateway releases are built directly on
        // jupyter_server, whose own IdentityProvider/ServerApp token check
        // can end up being the one actually enforced on requests — leaving
        // KernelGatewayApp.auth_token alone caused every request to 403
        // against installs where that's the case, since the server was
        // checking a token we never set. Setting both covers either case.
        `--KernelGatewayApp.auth_token=${token}`,
        `--ServerApp.token=${token}`,
      ],
      // Allowlisted env only: kernels run AI-written code, so they must not
      // inherit secrets from this process (see ../python/childEnv.ts).
      { stdio: ['ignore', 'pipe', 'pipe'], env: pythonChildEnv() },
    );
    gatewayProcess = child;
    child.on('exit', () => {
      if (gatewayProcess === child) {
        gatewayProcess = null;
        gatewayInfo = null;
      }
      for (const listener of exitListeners) listener();
    });

    try {
      await waitForReady(child, baseUrl, token);
    } catch (e) {
      child.kill();
      gatewayProcess = null;
      throw e;
    }

    const info: GatewayInfo = { baseUrl, wsUrl: `ws://127.0.0.1:${port}`, token };
    gatewayInfo = info;
    return info;
  })();

  try {
    return await startingPromise;
  } finally {
    startingPromise = null;
  }
}

// Called from app.on('before-quit', ...) in src/main/index.ts — the first
// app-lifecycle child-process teardown hook in this codebase; nothing else
// here has ever needed one before.
export function stopKernelGateway(): void {
  gatewayProcess?.kill();
  gatewayProcess = null;
  gatewayInfo = null;
}
