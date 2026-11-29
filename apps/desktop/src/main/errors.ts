// Errors nothing else caught. They're logged to the local console and shown
// to the user as a toast. Nothing is ever sent off the machine.
import { BrowserWindow } from 'electron';
import { IPC_CHANNELS } from '../shared/ipcChannels';
import type { MainErrorReport } from '../shared/appSettings';

export function reportMainError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error('[main] unhandled:', error);
  const report: MainErrorReport = { message };
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed()) win.webContents.send(IPC_CHANNELS.app.error, report);
  }
}
