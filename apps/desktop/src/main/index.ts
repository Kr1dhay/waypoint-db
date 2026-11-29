import { app, shell, BrowserWindow, nativeTheme, session } from 'electron';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import { registerIpcHandlers } from './ipc';
import { initConnectionsFromDisk } from './db/connections';
import { initSavedQueriesFromDisk } from './db/savedQueries';
import { initChatsFromDisk } from './db/chats';
import { flushBooks, initBooksFromDisk } from './db/books';
import { initPythonSettingsFromDisk } from './python/settings';
import { initAiSettingsFromDisk } from './ai/aiSettings';
import { initAppSettingsFromDisk } from './appSettings';
import { stopKernelGateway } from './notebook/kernelGateway';
import { reportMainError } from './errors';
import { installAppMenu } from './menu';
// Copied into out/main/chunks at build time, so it resolves in dev and inside
// the packaged asar alike. Packaged builds get their real icon from
// electron-builder (build/icon.png -> .icns/.ico); this covers `pnpm dev`
// and Linux windows.
import appIcon from '../../build/icon.png?asset';

// package.json sets "type": "module", so electron-vite bundles the main
// process as ESM and `__dirname` doesn't exist. This resolves relative to the
// built file instead.
const dirFromMeta = (relativePath: string): string => fileURLToPath(new URL(relativePath, import.meta.url));

export const APP_ID = 'com.waypoint.desktop'; // must match appId in electron-builder.yml

// Pin userData to the original `ai-database` folder before setName() below.
// Otherwise renaming the app would point it at a fresh, empty folder and every
// saved connection would appear to vanish. package.json's "name" stays
// "ai-database" for the same reason.
app.setPath('userData', join(app.getPath('appData'), 'ai-database'));
app.setName('Waypoint');

// Last-resort logging for failures nothing else caught. Local only: this app
// sends no telemetry anywhere.
process.on('unhandledRejection', (reason) => reportMainError(reason));
process.on('uncaughtException', (error) => reportMainError(error));

const DARK_BG = '#0e1014';
const LIGHT_BG = '#fbfbfc';

function isAllowedExternalUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:';
  } catch {
    return false;
  }
}

function createWindow(): void {
  const isMac = process.platform === 'darwin';
  const mainWindow = new BrowserWindow({
    title: 'Waypoint',
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    // macOS: native traffic lights inset into our own title bar, which is a
    // drag region (see TitleBar.tsx). Windows/Linux: a native caption-button
    // overlay on the right.
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: isMac ? { x: 14, y: 12 } : undefined,
    titleBarOverlay: isMac
      ? undefined
      : {
          color: nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG,
          symbolColor: nativeTheme.shouldUseDarkColors ? '#c9ced8' : '#3b4150',
          height: 36,
        },
    // Painted before the renderer's first frame (and after native dialogs
    // close on some GPUs). Matching the theme avoids a dark flash in light mode.
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BG : LIGHT_BG,
    // Linux takes the window icon from here; macOS and Windows use the
    // bundle/exe icon.
    ...(process.platform === 'linux' ? { icon: appIcon } : {}),
    webPreferences: {
      preload: dirFromMeta('../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.on('ready-to-show', () => mainWindow.show());

  // Keep window chrome in step with the renderer's theme (see app:setTheme).
  nativeTheme.on('updated', () => {
    if (mainWindow.isDestroyed()) return;
    const dark = nativeTheme.shouldUseDarkColors;
    mainWindow.setBackgroundColor(dark ? DARK_BG : LIGHT_BG);
    if (!isMac) {
      mainWindow.setTitleBarOverlay({
        color: dark ? DARK_BG : LIGHT_BG,
        symbolColor: dark ? '#c9ced8' : '#3b4150',
      });
    }
  });

  // Links open in the OS browser, never in a new Electron window, and only
  // for web/mail schemes: a file:// or custom-protocol URL could launch a
  // local program.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // The app window itself never navigates away from the app.
  const devUrl = is.dev ? process.env['ELECTRON_RENDERER_URL'] : undefined;
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (devUrl && url.startsWith(devUrl)) return;
    event.preventDefault();
    if (isAllowedExternalUrl(url)) void shell.openExternal(url);
  });

  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(dirFromMeta('../renderer/index.html'));
  }
}

app.whenReady().then(async () => {
  electronApp.setAppUserModelId(APP_ID);

  // An unpackaged run is the stock Electron.app bundle, so the Dock would show
  // the Electron logo without this.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(appIcon);

  // F12 toggles devtools in dev; devtools are disabled in production builds.
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window);
  });

  // The app never needs camera, mic, location, notifications, etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  // Every attached webview is refused: the app never uses <webview>.
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });

  registerIpcHandlers();
  installAppMenu();

  await Promise.all([
    initConnectionsFromDisk(),
    initSavedQueriesFromDisk(),
    initChatsFromDisk(),
    initBooksFromDisk(),
    initPythonSettingsFromDisk(),
    initAiSettingsFromDisk(),
    initAppSettingsFromDisk(),
  ]);

  createWindow();

  app.on('activate', () => {
    // macOS: clicking the dock icon with no windows open re-creates one.
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Flush debounced writes and stop the Jupyter gateway before exiting. Quit is
// held until the flush finishes (bounded, so a stuck disk can't hang it).
let quitting = false;
app.on('before-quit', (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  stopKernelGateway();
  const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
  void Promise.race([flushBooks().catch(() => {}), timeout]).finally(() => app.exit(0));
});
