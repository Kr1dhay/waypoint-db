// One Jupyter kernel per Python notebook, keyed by the notebook's id.
//
// Previously this was reference-counted, but nothing ever released the
// references, so kernels outlived deleted notebooks. Now the lifecycle is
// explicit: ensureSession() opens or reuses the kernel, endSession() shuts it
// down (notebook closed/deleted), restartSession() resets its state.
//
// Also tracks which database connection's `conn` was injected into each
// kernel (see ../ai/book/pythonDbConnection.ts), so rebinding a notebook to a
// different database reconnects instead of silently using the old one.
import { resetKernelManager, restartKernel, shutdownKernel, startKernel, type KernelHandle } from './kernelClient';

const kernels = new Map<string, KernelHandle>();
const starting = new Map<string, Promise<KernelHandle>>();
const injectedConnection = new Map<string, string>();

function isAlive(handle: KernelHandle): boolean {
  return !handle.isDisposed && handle.status !== 'dead';
}

export async function ensureSession(id: string): Promise<KernelHandle> {
  const existing = kernels.get(id);
  if (existing && isAlive(existing)) return existing;
  if (existing) {
    kernels.delete(id);
    injectedConnection.delete(id);
  }

  const inFlight = starting.get(id);
  if (inFlight) return inFlight;

  const start = startKernel();
  starting.set(id, start);
  try {
    const handle = await start;
    kernels.set(id, handle);
    return handle;
  } finally {
    starting.delete(id);
  }
}

export function getSession(id: string): KernelHandle | undefined {
  const handle = kernels.get(id);
  return handle && isAlive(handle) ? handle : undefined;
}

export function hasSession(id: string): boolean {
  return getSession(id) !== undefined;
}

export async function endSession(id: string): Promise<void> {
  const handle = kernels.get(id);
  kernels.delete(id);
  injectedConnection.delete(id);
  if (handle) await shutdownKernel(handle).catch(() => {});
}

/** Clears all variables (and `conn`), keeping the same kernel process. */
export async function restartSession(id: string): Promise<void> {
  injectedConnection.delete(id);
  const handle = getSession(id);
  if (handle) await restartKernel(handle);
}

/**
 * Forgets every kernel, e.g. after the user picks a different Python
 * interpreter. The gateway they ran under is stopped by the caller.
 */
export async function endAllSessions(): Promise<void> {
  const ids = [...kernels.keys()];
  await Promise.all(ids.map((id) => endSession(id)));
  resetKernelManager();
}

export function getInjectedConnection(id: string): string | undefined {
  return injectedConnection.get(id);
}

export function setInjectedConnection(id: string, connectionId: string | null): void {
  if (connectionId) injectedConnection.set(id, connectionId);
  else injectedConnection.delete(id);
}
