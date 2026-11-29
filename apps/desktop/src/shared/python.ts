// Python interpreter detection/status shapes — shared between main
// (src/main/python/interpreter.ts, which computes this) and the renderer
// (which only ever displays it, never re-derives it).
export interface PythonInterpreter {
  path: string;
  version: string;
}

export interface PythonStatus {
  interpreter: PythonInterpreter | null;
  hasKernelGateway: boolean;
  // The kernel itself. jupyter_kernel_gateway doesn't always pull it in.
  hasIpykernel: boolean;
  // Whether `interpreter` came from a user override rather than PATH
  // auto-detection — surfaced so the UI can label it accordingly.
  usingOverride: boolean;
}

// Whether a driver's required Python DB package (see main/ai/book/
// pythonDbConnection.ts) is importable on the detected interpreter —
// checked live so Settings/agent mode can say so before the user hits a
// ModuleNotFoundError inside a cell.
export interface PythonDbPackageStatus {
  available: boolean;
  // Human-readable "pip install X" (or "X or Y") suggestion — present
  // whenever `available` is false.
  installHint?: string;
  // The pip package to install, for building a copyable command.
  pipName?: string;
}

// The label/ok-flag derivation is shared so every place PythonStatus is
// displayed (currently SettingsModal's settings row) agrees on wording —
// only the surrounding layout differs.
export function describePythonStatus(status: PythonStatus): { label: string; ok: boolean } {
  const ok = isPythonReady(status);
  const label = !status.interpreter
    ? 'No Python found'
    : !ok
      ? `Python ${status.interpreter.version}: Jupyter packages missing`
      : `Python ${status.interpreter.version}${status.usingOverride ? ' (chosen manually)' : ''}`;
  return { label, ok };
}

export function isPythonReady(status: PythonStatus): boolean {
  return Boolean(status.interpreter && status.hasKernelGateway && status.hasIpykernel);
}
