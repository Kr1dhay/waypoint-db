// The native application menu. Standard Edit/View/Window menus so copy,
// paste, undo and zoom work everywhere, plus app commands (Settings, command
// palette) that are forwarded to the renderer.
import { app, BrowserWindow, Menu, shell, type MenuItemConstructorOptions } from 'electron';
import { IPC_CHANNELS } from '../shared/ipcChannels';

export type MenuCommand = 'open-settings' | 'open-palette' | 'new-query' | 'about';

function send(command: MenuCommand): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  win?.webContents.send(IPC_CHANNELS.app.menuCommand, command);
}

export function installAppMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { label: `About ${app.name}`, click: () => send('about') },
              { type: 'separator' },
              { label: 'Settings…', accelerator: 'Cmd+,', click: () => send('open-settings') },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'New query', accelerator: 'CmdOrCtrl+T', click: () => send('new-query') },
        { label: 'Command palette…', accelerator: 'CmdOrCtrl+K', click: () => send('open-palette') },
        ...(isMac
          ? []
          : ([
              { type: 'separator' },
              { label: 'Settings…', accelerator: 'Ctrl+,', click: () => send('open-settings') },
              { type: 'separator' },
              { role: 'quit' },
            ] as MenuItemConstructorOptions[])),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : ([{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[])),
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        {
          label: 'Source code and issues',
          click: () => void shell.openExternal('https://github.com/Kr1dhay/ai-database'),
        },
        ...(isMac ? [] : ([{ label: `About ${app.name}`, click: () => send('about') }] as MenuItemConstructorOptions[])),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
