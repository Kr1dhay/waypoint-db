// Opens an SSH tunnel to a bastion host and forwards a local port through to
// a database that isn't otherwise reachable from this machine (a private
// subnet, an on-prem server behind a firewall) — used by db/pool.ts's
// connect()/testConnectionUrl(), the only two callers. The driver that
// actually connects to the database never knows this exists: it's just
// handed a URL pointing at 127.0.0.1:<localPort> instead of the real host,
// the same "transparent to the driver" approach kernelGateway.ts uses for
// the local Jupyter gateway (findFreePort below mirrors that file's, kept
// separate since the two are otherwise-unrelated local servers).
import { Client } from 'ssh2';
import { createHash } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { SshTunnelConfig } from '../../shared/types';

export interface SshTunnelHandle {
  localPort: number;
  close: () => void;
  // SHA-256 (base64) of the host key the bastion presented.
  hostKeySha256: string;
}

export class SshHostKeyMismatchError extends Error {}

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
        reject(new Error('Could not find a free local port for the SSH tunnel.'));
      }
    });
  });
}

// Connects to the bastion, then starts a local TCP server that forwards
// every connection it accepts through the SSH session to targetHost:
// targetPort via forwardOut — the standard ssh2 recipe for a local port
// forward (what `ssh -L` does from the CLI). Rejects if the bastion itself
// can't be reached or authenticated against; a failure to reach the actual
// database beyond the bastion instead surfaces later, from the driver's own
// connect call against the forwarded port, same as any other connection
// error.
export async function openTunnel(
  config: SshTunnelConfig,
  targetHost: string,
  targetPort: number,
): Promise<SshTunnelHandle> {
  const localPort = await findFreePort();
  const ssh = new Client();
  let presentedKey = '';
  let mismatch = false;

  await new Promise<void>((resolve, reject) => {
    ssh
      .on('ready', resolve)
      .on('error', (err) =>
        reject(
          mismatch
            ? new SshHostKeyMismatchError(
                `The SSH host key for ${config.host} has changed (expected SHA256:${config.hostKeySha256}, got SHA256:${presentedKey}). ` +
                  'This can mean someone is intercepting the connection. If the server was rebuilt, edit the connection and choose "Trust new host key".',
              )
            : err,
        ),
      )
      .connect({
        host: config.host,
        port: config.port,
        username: config.user,
        readyTimeout: 15_000,
        // Trust on first use: with no recorded key, accept and record it
        // (the caller persists handle.hostKeySha256). Afterwards, only that
        // exact key is accepted.
        hostVerifier: (key: Buffer) => {
          presentedKey = createHash('sha256').update(key).digest('base64');
          if (config.hostKeySha256 && config.hostKeySha256 !== presentedKey) {
            mismatch = true;
            return false;
          }
          return true;
        },
        ...(config.authMethod === 'privateKey'
          ? { privateKey: config.privateKey, passphrase: config.passphrase || undefined }
          : { password: config.password }),
      });
  });

  const localServer: Server = createServer((socket: Socket) => {
    // Required before any destroy(err) below: passing an Error to
    // socket.destroy() re-emits it as this socket's own 'error' event, and
    // an incoming connection here has no listener for that by default —
    // Node treats an unhandled 'error' on a socket as fatal to the whole
    // process, not just that one connection. A driver's very next reconnect
    // attempt after any failure (wrong host, refused port, network blip)
    // would otherwise take the entire app down with it.
    socket.on('error', () => {});
    ssh.forwardOut(socket.remoteAddress ?? '127.0.0.1', socket.remotePort ?? 0, targetHost, targetPort, (err, stream) => {
      if (err) {
        socket.destroy(err);
        return;
      }
      // Same reasoning on the SSH channel's own stream: an error on one
      // side (say, the remote database resetting the connection) shouldn't
      // be able to crash the process just because nothing was listening
      // for it here.
      stream.on('error', () => socket.destroy());
      socket.pipe(stream).pipe(socket);
    });
  });

  try {
    await new Promise<void>((resolve, reject) => {
      localServer.once('error', reject);
      localServer.listen(localPort, '127.0.0.1', () => resolve());
    });
  } catch (err) {
    ssh.end();
    throw err;
  }

  return {
    localPort,
    hostKeySha256: presentedKey,
    close: () => {
      localServer.close();
      ssh.end();
    },
  };
}
