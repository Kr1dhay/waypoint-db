import { protocol } from 'electron';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

// Packaged builds serve the renderer from `app://waypoint/` instead of
// file://. The `grantFileProtocolExtraPrivileges` fuse is off
// (electron-builder.yml), and with it off Electron no longer reads file://
// URLs from inside app.asar, so loadFile() gets ERR_FILE_NOT_FOUND and the
// window stays blank. A custom scheme is also what Electron's security guide
// recommends: unlike file://, it can only serve files from out/renderer.
//
// Node's `fs` in the main process can read inside the asar, so the handler
// reads files directly.

export const APP_SCHEME = 'app';
export const APP_HOST = 'waypoint';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Must run before `app.whenReady()` resolves. `standard` gives the scheme a
 * real origin (so the CSP's 'self' means app://waypoint and relative URLs
 * resolve), `secure` makes it a secure context, and `supportFetchAPI` +
 * `corsEnabled` let `<script type="module">` load from it. It deliberately
 * does not bypass CSP.
 */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, codeCache: true },
    },
  ]);
}

/** Serves files under `rendererRoot` at app://waypoint/. Call after app ready. */
export function handleAppScheme(rendererRoot: string): void {
  const root = normalize(rendererRoot);

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });

    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    if (pathname === '/' || pathname === '') pathname = '/index.html';

    // Refuse anything that resolves outside out/renderer (e.g. `..` segments).
    const filePath = normalize(join(root, pathname));
    if (filePath !== root && !filePath.startsWith(root + sep)) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      const body = await readFile(filePath);
      const type = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
      return new Response(body, { status: 200, headers: { 'Content-Type': type } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}
