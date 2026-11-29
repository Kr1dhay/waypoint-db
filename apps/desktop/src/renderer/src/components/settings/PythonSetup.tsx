// What Python notebooks need, checked live: a Python interpreter, the two
// Jupyter packages, and the database driver for the bound connection. Shows
// one copyable install command for whatever is missing, and a Re-check button
// so installing doesn't need an app restart.
//
// Used in Settings → Python and as the first-run guide in a Python notebook.
import { useCallback, useEffect, useState } from 'react';
import { isPythonReady, type PythonDbPackageStatus, type PythonStatus } from '../../../../shared/python';
import type { DriverId } from '../../../../shared/driver';
import { Button } from '../ui/Button';
import { CheckIcon, CopyIcon, RefreshIcon, WarningIcon } from '../icons';
import { useToast } from '../ui/Toast';
import { Spinner } from '../ui/misc';

const DRIVER_LABEL: Record<DriverId, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  redshift: 'Redshift',
  sqlite: 'SQLite',
  snowflake: 'Snowflake',
  databricks: 'Databricks',
  mssql: 'SQL Server',
  oracle: 'Oracle',
  cockroachdb: 'CockroachDB',
  bigquery: 'BigQuery',
};

function CheckRow({ ok, label, detail }: { ok: boolean | null; label: string; detail?: string }) {
  return (
    <li className="flex items-start gap-2.5 py-1.5">
      <span
        className={`mt-px grid h-4 w-4 shrink-0 place-items-center rounded-full ${
          ok === null ? 'text-text-faint' : ok ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn'
        }`}
      >
        {ok === null ? <Spinner className="w-3 h-3" /> : ok ? <CheckIcon className="w-2.5 h-2.5" /> : <WarningIcon className="w-2.5 h-2.5" />}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm text-text">{label}</span>
        {detail && <span className="truncate font-mono text-2xs text-text-faint">{detail}</span>}
      </span>
    </li>
  );
}

export function PythonSetup({
  driver,
  onReadyChange,
  compact = false,
}: {
  // The bound connection's driver, if any, to check its Python client too.
  driver: DriverId | null;
  onReadyChange?: (ready: boolean) => void;
  compact?: boolean;
}) {
  const toast = useToast();
  const [status, setStatus] = useState<PythonStatus | null>(null);
  const [dbPackage, setDbPackage] = useState<PythonDbPackageStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const check = useCallback(
    async (refresh: boolean) => {
      setChecking(true);
      try {
        const next = await window.api.python.detect(refresh);
        setStatus(next);
        setDbPackage(next.interpreter && driver ? await window.api.python.checkDbPackage(driver) : null);
      } finally {
        setChecking(false);
      }
    },
    [driver],
  );

  useEffect(() => {
    void check(false);
  }, [check]);

  const ready = status !== null && isPythonReady(status) && (dbPackage === null || dbPackage.available);
  useEffect(() => {
    if (status) onReadyChange?.(ready);
  }, [ready, status, onReadyChange]);

  const python = status?.interpreter?.path ?? 'python3';
  const missing: string[] = [];
  if (status && !status.hasKernelGateway) missing.push('jupyter_kernel_gateway');
  if (status && !status.hasIpykernel) missing.push('ipykernel');
  if (dbPackage && !dbPackage.available && dbPackage.pipName) missing.push(dbPackage.pipName);
  const command = missing.length ? `${python} -m pip install ${missing.join(' ')}` : null;

  const pick = async () => {
    const next = await window.api.python.pickInterpreter();
    if (next) {
      setStatus(next);
      setDbPackage(next.interpreter && driver ? await window.api.python.checkDbPackage(driver) : null);
    } else {
      toast.error("That file isn't a working Python interpreter.");
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {!compact && (
        <p className="m-0 text-xs leading-relaxed text-text-dim">
          Python cells run on this computer in a Jupyter kernel, using your own Python installation. The AI writes the
          code; nothing runs until you click Run.
        </p>
      )}

      <ul className="m-0 list-none rounded-lg border border-border bg-bg-inset px-3 py-1">
        <CheckRow
          ok={status ? Boolean(status.interpreter) : null}
          label={status?.interpreter ? `Python ${status.interpreter.version}` : 'Python 3'}
          detail={status?.interpreter?.path ?? (status ? 'Not found. Install Python 3 from python.org or your package manager.' : undefined)}
        />
        <CheckRow
          ok={status ? status.interpreter !== null && status.hasKernelGateway && status.hasIpykernel : null}
          label="Jupyter kernel packages"
          detail="jupyter_kernel_gateway, ipykernel"
        />
        {driver && driver !== 'sqlite' && (
          <CheckRow
            ok={status ? (status.interpreter ? (dbPackage?.available ?? true) : false) : null}
            label={`${DRIVER_LABEL[driver]} driver for Python`}
            detail={dbPackage?.pipName ?? undefined}
          />
        )}
      </ul>

      {command && status?.interpreter && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-text-dim">Install what's missing, then re-check:</span>
          <div className="flex items-center gap-2 rounded-md border border-border bg-bg-inset py-1.5 pl-3 pr-1.5">
            <code className="flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-text">{command}</code>
            <Button
              size="sm"
              variant="ghost"
              icon={<CopyIcon className="ico-sm" />}
              onClick={() => {
                void navigator.clipboard.writeText(command);
                toast.success('Command copied.');
              }}
            >
              Copy
            </Button>
          </div>
          <span className="text-2xs text-text-faint">
            Tip: a virtual environment (python3 -m venv .venv) keeps these separate from your system Python.
          </span>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" icon={<RefreshIcon className="ico-sm" />} loading={checking} onClick={() => void check(true)}>
          Re-check
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void pick()}>
          Choose interpreter…
        </Button>
        {ready && <span className="ml-auto text-xs text-ok">Ready to run cells</span>}
      </div>
    </div>
  );
}
