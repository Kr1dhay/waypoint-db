// Talks to the local kernel gateway (kernelGateway.ts) through
// @jupyterlab/services, the client library JupyterLab itself ships. That gives
// real notebook semantics (persistent state across cells, execution counts,
// MIME bundles) without reimplementing the Jupyter wire protocol.
import { KernelManager, ServerConnection, type Kernel, type KernelMessage } from '@jupyterlab/services';
import { ensureKernelGateway, onGatewayExit } from './kernelGateway';
import { resolvePythonStatus } from '../python/interpreter';
import type { PythonCellOutput } from '../../shared/agent-types';

export type KernelHandle = Kernel.IKernelConnection;
export type CellOutput = PythonCellOutput;

// Output caps. Everything a cell produces is persisted into the notebook file
// and rendered, so an accidental `print(df)` on a million rows or a loop of
// plots mustn't bloat books.json or freeze the UI.
const MAX_STREAM_CHARS = 200_000;
const MAX_TEXT_RESULT_CHARS = 50_000;
const MAX_HTML_CHARS = 400_000;
const MAX_IMAGES = 12;
const MAX_IMAGE_BASE64_CHARS = 4_000_000; // ~3 MB PNG
const MAX_TRACEBACK_LEN = 4000;

let managerPromise: Promise<KernelManager> | null = null;

/** Forget the manager so the next use re-detects Python and restarts the gateway. */
export function resetKernelManager(): void {
  managerPromise = null;
}

// A crashed gateway takes the manager's server with it.
onGatewayExit(resetKernelManager);

async function createManager(): Promise<KernelManager> {
  const status = await resolvePythonStatus();
  if (!status.interpreter) {
    throw new Error('No Python found. Install Python 3, or choose an interpreter in Settings → Python.');
  }
  if (!status.hasKernelGateway || !status.hasIpykernel) {
    throw new Error(
      `Python at ${status.interpreter.path} is missing Jupyter packages. Install them with:\n` +
        `${status.interpreter.path} -m pip install jupyter_kernel_gateway ipykernel`,
    );
  }

  const gateway = await ensureKernelGateway(status.interpreter.path);
  const serverSettings = ServerConnection.makeSettings({
    baseUrl: gateway.baseUrl,
    wsUrl: gateway.wsUrl,
    token: gateway.token,
    appendToken: true,
    fetch: globalThis.fetch as ServerConnection.ISettings['fetch'],
    WebSocket: globalThis.WebSocket as unknown as ServerConnection.ISettings['WebSocket'],
  });
  // `standby` defaults to 'when-hidden', which needs the DOM visibility API.
  // This runs in main, which has no `document`.
  return new KernelManager({ serverSettings, standby: 'never' });
}

function getManager(): Promise<KernelManager> {
  if (!managerPromise) {
    const attempt = createManager();
    managerPromise = attempt;
    // Never cache a failure. Otherwise installing the missing packages (or
    // picking another interpreter) would keep failing until an app restart.
    attempt.catch(() => {
      if (managerPromise === attempt) managerPromise = null;
    });
  }
  return managerPromise;
}

export async function startKernel(): Promise<KernelHandle> {
  const manager = await getManager();
  try {
    return await manager.startNew({ name: 'python3' });
  } catch (e) {
    // @jupyterlab/services parses the gateway's error body into
    // .message/.traceback but only logs the traceback to stdout, which a
    // packaged app has no terminal for. Fold it into the message.
    if (e instanceof ServerConnection.ResponseError && e.traceback) {
      throw new Error(`${e.message}\n\n${e.traceback.slice(0, MAX_TRACEBACK_LEN)}`, { cause: e });
    }
    throw e;
  }
}

function mimeText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return Array.isArray(value) ? value.join('') : String(value);
}

// Jupyter tracebacks carry terminal color codes, which render as garbage.
// Matching the ESC control character is the whole point here.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

function capText(text: string, max: number, output: CellOutput): string {
  if (text.length <= max) return text;
  output.truncated = true;
  return `${text.slice(0, max)}\n… output truncated (${(text.length - max).toLocaleString()} more characters)`;
}

export function runCell(handle: KernelHandle, code: string): Promise<CellOutput> {
  const output: CellOutput = { stdout: '', stderr: '', images: [], executionCount: 0 };
  // display_id → index into output.images, for update_display_data.
  const displayImages = new Map<string, number>();
  // Jupyter's clear_output(wait=True) means "clear right before the next output".
  let clearPending = false;

  const clearAll = (): void => {
    output.stdout = '';
    output.stderr = '';
    output.images = [];
    output.textResult = undefined;
    output.html = undefined;
    displayImages.clear();
  };

  const appendStream = (key: 'stdout' | 'stderr', text: string): void => {
    if (output[key].length >= MAX_STREAM_CHARS) {
      output.truncated = true;
      return;
    }
    output[key] = capText(output[key] + text, MAX_STREAM_CHARS, output);
  };

  const applyDisplay = (data: Record<string, unknown>, displayId: string | undefined, isUpdate: boolean): void => {
    const png = data['image/png'];
    if (png !== undefined) {
      const b64 = mimeText(png);
      if (b64.length > MAX_IMAGE_BASE64_CHARS) {
        output.truncated = true;
      } else if (isUpdate && displayId && displayImages.has(displayId)) {
        output.images[displayImages.get(displayId)!] = b64;
      } else if (output.images.length < MAX_IMAGES) {
        output.images.push(b64);
        if (displayId) displayImages.set(displayId, output.images.length - 1);
      } else {
        output.truncated = true;
      }
      return;
    }
    if (data['text/html'] !== undefined) {
      output.html = capText(mimeText(data['text/html']), MAX_HTML_CHARS, output);
    }
    if (data['text/plain'] !== undefined) {
      output.textResult = capText(mimeText(data['text/plain']), MAX_TEXT_RESULT_CHARS, output);
    }
  };

  return new Promise((resolve, reject) => {
    const future = handle.requestExecute({ code, stop_on_error: true });

    future.onIOPub = (msg: KernelMessage.IIOPubMessage) => {
      const type = msg.header.msg_type;
      if (clearPending && type !== 'status' && type !== 'execute_input' && type !== 'clear_output') {
        clearAll();
        clearPending = false;
      }
      switch (type) {
        case 'stream': {
          const content = (msg as KernelMessage.IStreamMsg).content;
          appendStream(content.name === 'stdout' ? 'stdout' : 'stderr', content.text);
          break;
        }
        case 'display_data':
        case 'execute_result':
        case 'update_display_data': {
          const content = msg.content as {
            data: Record<string, unknown>;
            transient?: { display_id?: string };
          };
          applyDisplay(content.data, content.transient?.display_id, type === 'update_display_data');
          break;
        }
        case 'clear_output': {
          const content = (msg as KernelMessage.IClearOutputMsg).content;
          if (content.wait) clearPending = true;
          else clearAll();
          break;
        }
        case 'error': {
          const content = (msg as KernelMessage.IErrorMsg).content;
          output.error = {
            ename: content.ename,
            evalue: stripAnsi(content.evalue),
            traceback: content.traceback.map(stripAnsi).slice(-40),
          };
          break;
        }
        default:
          break;
      }
    };

    future.done
      .then((reply) => {
        output.executionCount = reply.content.execution_count ?? 0;
        resolve(output);
      })
      .catch((e: unknown) => {
        // The kernel died or was restarted mid-run.
        if (handle.status === 'dead' || handle.isDisposed) {
          output.error = {
            ename: 'KernelDied',
            evalue: 'The Python kernel stopped while this cell was running (it may have run out of memory).',
            traceback: [],
          };
          resolve(output);
        } else {
          reject(e);
        }
      });
  });
}

export async function interruptKernel(handle: KernelHandle): Promise<void> {
  await handle.interrupt();
}

export async function restartKernel(handle: KernelHandle): Promise<void> {
  await handle.restart();
}

export async function shutdownKernel(handle: KernelHandle): Promise<void> {
  try {
    await handle.shutdown();
  } finally {
    handle.dispose();
  }
}
