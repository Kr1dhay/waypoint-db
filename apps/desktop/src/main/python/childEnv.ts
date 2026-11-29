// The environment every Python child process (version probes, the Jupyter
// kernel gateway, and through it every kernel) starts with.
//
// Two jobs:
//   1. Privacy. The kernel runs code the AI wrote, so it gets an allowlist of
//      variables, not a copy of process.env. Nothing secret the app or the
//      user's shell happens to hold (cloud credentials, tokens) leaks into
//      `os.environ`.
//   2. Finding Python at all. A macOS app launched from Finder or the Dock
//      gets PATH=/usr/bin:/bin:/usr/sbin:/sbin, which misses Homebrew, pyenv
//      and python.org installs. Common install locations are appended.
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const PASSTHROUGH = [
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TMPDIR',
  'TMP',
  'TEMP',
  'TZ',
  // Windows needs these for Python and its DLL loading to work at all.
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'PATHEXT',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  // Virtualenv / conda / pyenv selection the user configured themselves.
  'VIRTUAL_ENV',
  'CONDA_PREFIX',
  'CONDA_DEFAULT_ENV',
  'PYENV_ROOT',
  'PYENV_VERSION',
  // Corporate proxies and custom CA bundles, so pip and drivers still work.
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'REQUESTS_CA_BUNDLE',
  // Oracle Instant Client lookup for the oracledb Python driver.
  'ORACLE_HOME',
  'TNS_ADMIN',
  'LD_LIBRARY_PATH',
  'DYLD_LIBRARY_PATH',
];

function extraPathDirs(): string[] {
  if (process.platform === 'win32') return [];
  const home = homedir();
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    join(home, '.pyenv', 'shims'),
    join(home, '.local', 'bin'),
    join(home, 'miniconda3', 'bin'),
    join(home, 'anaconda3', 'bin'),
    '/Library/Frameworks/Python.framework/Versions/Current/bin',
  ];
}

export function pythonChildEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of PASSTHROUGH) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  const pathKey = process.platform === 'win32' ? 'Path' : 'PATH';
  const current = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean);
  const merged = [...current];
  for (const dir of extraPathDirs()) if (!merged.includes(dir)) merged.push(dir);
  env[pathKey] = merged.join(delimiter);
  // Unbuffered output so cell stdout streams promptly.
  env.PYTHONUNBUFFERED = '1';
  return env;
}

/** Interpreter names/paths to try, in order, when none was chosen. */
export function interpreterCandidates(): string[] {
  if (process.platform === 'win32') return ['python', 'python3', 'py'];
  const home = homedir();
  return [
    'python3',
    'python',
    '/opt/homebrew/bin/python3',
    '/usr/local/bin/python3',
    join(home, '.pyenv', 'shims', 'python3'),
    '/Library/Frameworks/Python.framework/Versions/Current/bin/python3',
    '/usr/bin/python3',
  ];
}
