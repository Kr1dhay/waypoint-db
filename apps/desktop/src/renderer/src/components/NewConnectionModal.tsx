import { useEffect, useState } from 'react';
import { cleanIpcError } from '../lib/errors';
import { EyeIcon, EyeOffIcon } from './icons';
import { Dialog } from './ui/Dialog';
import { Button } from './ui/Button';
import { Select } from './ui/Field';
import { SuccessIcon } from './icons';
import { testConnection } from '../lib/db';
import type { ConnectionInput, DriverId, SshTunnelConfig } from '../lib/types';
import type { SslMode } from '../../../shared/types';

// Only these drivers connect over a plain TCP host:port a bastion could
// forward — sqlite is a local file, and Snowflake/Databricks are already
// internet-reachable SaaS endpoints nobody puts behind one. Kept as an
// explicit set (not "the else branch of the form") so isValid() and the
// form JSX read the same rule from one place.
const SSH_TUNNEL_CAPABLE_DRIVERS = new Set<DriverId>([
  'mysql',
  'mariadb',
  'postgres',
  'redshift',
  'mssql',
  'oracle',
  'cockroachdb',
]);

const BLANK_SSH_TUNNEL: SshTunnelConfig = {
  host: '',
  port: 22,
  user: '',
  authMethod: 'password',
  password: '',
  privateKey: '',
  passphrase: '',
};

interface NewConnectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (values: ConnectionInput, options?: { trustNewHostKey?: boolean }) => Promise<void>;
  // Present when editing an existing connection instead of creating a new
  // one — prefills the form and swaps the title/button copy. `password` on
  // initialValues is always blank (main never sends a decrypted credential
  // to the renderer — see getConnectionForEdit in src/main/db/connections.ts);
  // leaving it blank on save keeps the connection's existing password.
  editing?: { initialValues: ConnectionInput } | null;
}

const DEFAULT_PORT: Record<DriverId, number> = {
  mysql: 3306,
  mariadb: 3306,
  postgres: 5432,
  redshift: 5439,
  sqlite: 0,
  // Snowflake has no port — connections go over HTTPS to an account URL.
  snowflake: 0,
  // Neither does Databricks — connections go over HTTPS to a workspace host.
  databricks: 0,
  mssql: 1433,
  oracle: 1521,
  cockroachdb: 26257,
  // BigQuery has no port either — connections go over HTTPS to Google's API.
  bigquery: 0,
};

// Dropdown order: most to least used, going by this machine's actual saved
// connections over the past 3 months (mysql 8, mariadb 3, postgres/redshift/
// sqlite 1 each, snowflake/databricks 0 — never connected yet). Object key
// order drives the <select> option order below, so re-rank by editing this
// order, not by adding a separate sort.
const DRIVER_LABEL: Record<DriverId, string> = {
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  redshift: 'Amazon Redshift',
  sqlite: 'SQLite',
  snowflake: 'Snowflake',
  databricks: 'Databricks',
  mssql: 'Microsoft SQL Server',
  oracle: 'Oracle Database',
  cockroachdb: 'CockroachDB',
  bigquery: 'Google BigQuery',
};

const initialValues: ConnectionInput = {
  driver: 'mysql',
  name: '',
  host: '',
  port: DEFAULT_PORT.mysql,
  user: '',
  password: '',
  database: '',
  filePath: '',
  sslMode: 'disable',
  account: '',
  schema: '',
  warehouse: '',
  role: '',
  httpPath: '',
  location: '',
  credentialsJson: '',
  sshTunnel: null,
};

const FIELD_INPUT_CLASS =
  'h-7 rounded-md border border-border bg-bg-inset px-2.5 text-sm text-text outline-none placeholder:text-text-faint transition-colors hover:border-surface-hi focus:border-accent focus:ring-2 focus:ring-accent/25';

// Every simple labeled input in this form (text/password/number) shares the
// same label-above-input layout and input styling — this is the ~20-block
// pattern that was previously copy-pasted verbatim throughout the JSX below.
function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  autoFocus,
  min,
}: {
  label: string;
  value: string | number;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  autoFocus?: boolean;
  min?: number;
}) {
  // Only a password field ever needs the reveal toggle — every other type
  // renders exactly as before, so this state is local and unused elsewhere.
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === 'password';

  return (
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-text-dim">{label}</label>
      <div className="relative">
        <input
          type={isPassword && revealed ? 'text' : type}
          min={min}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`${FIELD_INPUT_CLASS} w-full ${isPassword ? 'pr-8' : ''}`}
        />
        {isPassword && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => setRevealed((v) => !v)}
            title={revealed ? 'Hide password' : 'Show password'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-text-faint bg-transparent border-0 p-0.5
                       rounded grid place-items-center cursor-pointer hover:text-text"
          >
            {revealed ? (
              <EyeOffIcon className="ico-sm w-3.25 h-3.25" />
            ) : (
              <EyeIcon className="ico-sm w-3.25 h-3.25" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}

// BigQuery's three mutually exclusive auth modes — see handleSave's own
// comment on why this is local UI state rather than a ConnectionInput
// field: only one of filePath/credentialsJson is ever meant to be "live" at
// once, and inferring that purely from which field happens to be non-empty
// would make switching modes without clearing the other field silently pick
// the wrong one.
type BqAuthMode = 'keyFile' | 'json' | 'adc';

// Known gap when editing a saved connection that used pasted JSON:
// credentialsJson is never round-tripped back from main (it's a secret, same
// as password — see parseConnectionInput), so this falls through to 'adc'
// on reopen even though JSON was actually used. That's cosmetic only, not
// data loss — connections.ts's withExistingCredentialsJson splices the real
// stored JSON back in on save whenever the built URL's own credentialsJson
// is blank, regardless of what this function guessed.
function bqAuthModeFor(form: ConnectionInput): BqAuthMode {
  if (form.credentialsJson) return 'json';
  if (form.filePath) return 'keyFile';
  return 'adc';
}

function isValidJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function isValid(form: ConnectionInput, bqAuthMode: BqAuthMode): boolean {
  if (!form.name.trim()) return false;
  if (form.driver === 'sqlite') return !!form.filePath.trim();
  if (form.driver === 'snowflake') {
    return (
      !!form.account.trim() &&
      !!form.user.trim() &&
      !!form.database.trim() &&
      !!form.schema.trim() &&
      !!form.warehouse.trim()
    );
  }
  if (form.driver === 'databricks') {
    return !!form.host.trim() && !!form.httpPath.trim() && !!form.database.trim() && !!form.schema.trim();
  }
  if (form.driver === 'bigquery') {
    if (!form.account.trim() || !form.database.trim()) return false;
    // keyFile/adc need nothing further — a blank key file path is valid
    // (see bqAuthModeFor: it just means "use gcloud Application Default
    // Credentials," same as explicitly choosing 'adc').
    if (bqAuthMode === 'json') return !!form.credentialsJson.trim() && isValidJson(form.credentialsJson);
    return true;
  }
  if (!form.host.trim() || !form.user.trim() || !form.database.trim()) return false;
  return isSshTunnelValid(form.sshTunnel);
}

function isSshTunnelValid(tunnel: SshTunnelConfig | null): boolean {
  if (!tunnel) return true;
  if (!tunnel.host.trim() || !tunnel.user.trim()) return false;
  if (tunnel.authMethod === 'password') return true; // a blank password is valid — see the "leave blank" edit convention
  return !!tunnel.privateKey.trim();
}

function NewConnectionModal({ isOpen, onClose, onSave, editing }: NewConnectionModalProps) {
  const [form, setForm] = useState<ConnectionInput>(editing?.initialValues ?? initialValues);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok'>('idle');
  const [trustNewHostKey, setTrustNewHostKey] = useState(false);
  const hostKeyChanged = Boolean(editing && error && /host key .* has changed/i.test(error));
  const [bqAuthMode, setBqAuthMode] = useState<BqAuthMode>(() => bqAuthModeFor(editing?.initialValues ?? initialValues));

  useEffect(() => {
    if (isOpen) {
      const opened = editing?.initialValues ?? initialValues;
      setForm(opened);
      setBqAuthMode(bqAuthModeFor(opened));
      setError(null);
      setTestState('idle');
      setTrustNewHostKey(false);
    }
    // Only re-run when the modal opens, not on every `editing` identity
    // change — editing.initialValues is a fresh object each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Escape is a no-op while a test/save is in flight — same reasoning as the
  // no-close-on-backdrop-click below, just for the other dismiss path.
  const handleClose = loading ? () => {} : onClose;

  const handleDriverChange = (driver: DriverId) => {
    setForm((prev) => ({
      ...prev,
      driver,
      port: DEFAULT_PORT[driver],
      // A tunnel configured for e.g. Postgres is meaningless (and no longer
      // shown) after switching to Snowflake — drop it rather than silently
      // carrying it along to be saved unseen.
      sshTunnel: SSH_TUNNEL_CAPABLE_DRIVERS.has(driver) ? prev.sshTunnel : null,
    }));
    // Same "reset rather than carry over a stale value from whatever driver
    // was previously selected" reasoning as port above — a leftover sqlite
    // filePath, say, shouldn't silently present as "Key file" mode for a
    // freshly-picked BigQuery driver.
    if (driver === 'bigquery') setBqAuthMode('adc');
  };

  const handleBrowse = async () => {
    const path = await window.api.db.pickSqliteFile();
    if (path) setForm((prev) => ({ ...prev, filePath: path }));
  };

  const handleBrowseKeyFile = async () => {
    const path = await window.api.db.pickJsonKeyFile();
    if (path) setForm((prev) => ({ ...prev, filePath: path }));
  };

  // Every SSH tunnel field goes through this — patches the nested object in
  // place rather than each input needing its own `prev.sshTunnel &&
  // {...prev.sshTunnel, x}` null-guard. A no-op if the tunnel isn't enabled
  // (shouldn't happen — these inputs only render while it is — but a plain
  // no-op is a safer failure mode than throwing on a stray late event).
  const updateSshTunnel = (patch: Partial<SshTunnelConfig>) => {
    setForm((prev) => (prev.sshTunnel ? { ...prev, sshTunnel: { ...prev.sshTunnel, ...patch } } : prev));
  };

  // Any edit invalidates a previous successful test.
  useEffect(() => setTestState('idle'), [form]);

  const handleTest = async () => {
    if (!isValid(form, bqAuthMode)) return;
    setTestState('testing');
    setError(null);
    try {
      await testConnection(cleaned());
      setTestState('ok');
    } catch (e) {
      setError(cleanIpcError(e));
      setTestState('idle');
    }
  };

  const cleaned = (): ConnectionInput => {
    const isBigquery = form.driver === 'bigquery';
    return {
      ...form,
      name: form.name.trim(),
      host: form.host.trim(),
      user: form.user.trim(),
      database: form.database.trim(),
      filePath: isBigquery ? (bqAuthMode === 'keyFile' ? form.filePath.trim() : '') : form.filePath.trim(),
      account: form.account.trim(),
      schema: form.schema.trim(),
      warehouse: form.warehouse.trim(),
      role: form.role.trim(),
      httpPath: form.httpPath.trim(),
      location: form.location.trim(),
      credentialsJson: isBigquery && bqAuthMode === 'json' ? form.credentialsJson.trim() : '',
      sshTunnel: form.sshTunnel ? { ...form.sshTunnel, host: form.sshTunnel.host.trim(), user: form.sshTunnel.user.trim() } : null,
    };
  };

  const handleSave = async () => {
    if (!isValid(form, bqAuthMode)) return;
    setLoading(true);
    setError(null);
    try {
      // BigQuery's key-file / pasted-JSON modes are exclusive: cleaned()
      // blanks whichever one isn't selected.
      await onSave(cleaned(), { trustNewHostKey });
    } catch (e) {
      setError(cleanIpcError(e));
      setLoading(false);
    }
  };

  return (
    // Deliberately no close-on-backdrop-click: this form can have several
    // fields (host/port/user/password/database, more for Snowflake), and the
    // card is narrow relative to the window — a stray click just outside it
    // while repositioning the cursor mid-edit used to discard the whole form
    // instantly with no confirmation. Escape and the Cancel button remain as
    // the explicit ways to close.
    <Dialog
      open={isOpen}
      onOpenChange={(open) => !open && handleClose()}
      title={editing ? 'Edit connection' : 'New connection'}
      description="Credentials are encrypted with your OS keychain and never leave this computer."
      width="w-[460px]"
      dismissOnOutsideClick={false}
      bodyClassName="px-5 py-4 flex flex-col gap-3.5"
      footer={
        <>
          {testState === 'ok' ? (
            <span className="mr-auto flex items-center gap-1.5 text-xs text-ok">
              <SuccessIcon className="ico-sm" /> Connection works
            </span>
          ) : (
            !editing && (
              <Button
                className="mr-auto"
                variant="ghost"
                disabled={!isValid(form, bqAuthMode) || loading}
                loading={testState === 'testing'}
                onClick={() => void handleTest()}
              >
                Test connection
              </Button>
            )
          )}
          <Button variant="ghost" disabled={loading} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!isValid(form, bqAuthMode)} loading={loading} onClick={() => void handleSave()}>
            {editing ? 'Save changes' : 'Save and connect'}
          </Button>
        </>
      }
    >

        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-text-dim" htmlFor="driver">Database type</label>
          <Select id="driver" value={form.driver} onChange={(e) => handleDriverChange(e.target.value as DriverId)}>
            {(Object.keys(DRIVER_LABEL) as DriverId[]).map((id) => (
              <option key={id} value={id}>{DRIVER_LABEL[id]}</option>
            ))}
          </Select>
        </div>

        <Field
          label="Name"
          autoFocus
          value={form.name}
          onChange={(v) => setForm((prev) => ({ ...prev, name: v }))}
        />

        {form.driver === 'sqlite' ? (
          <div className="flex flex-col gap-1">
            <label className="text-xs text-text-dim">File path</label>
            <div className="flex gap-1.5">
              <input
                value={form.filePath}
                onChange={(e) => setForm((prev) => ({ ...prev, filePath: e.target.value }))}
                placeholder="/path/to/database.db"
                className="flex-1 min-w-0 bg-bg-inset border border-border rounded px-2.5 py-1.5
                          text-text font-ui text-xs outline-none focus:border-accent-dim"
              />
              <button
                type="button"
                onClick={handleBrowse}
                className="px-2.5 py-1.5 rounded text-xs bg-transparent border border-border
                          text-text-dim cursor-pointer hover:text-text hover:bg-surface whitespace-nowrap"
              >
                Browse…
              </button>
            </div>
            <p className="m-0 text-xs text-text-faint">
              Choose an existing file, or type a path to create a new one.
            </p>
          </div>
        ) : form.driver === 'snowflake' ? (
          <>
            <Field
              label="Account identifier"
              value={form.account}
              onChange={(v) => setForm((prev) => ({ ...prev, account: v }))}
              placeholder="xy12345 or xy12345.us-east-1"
            />

            <div className="grid grid-cols-2 gap-2">
              <Field label="User" value={form.user} onChange={(v) => setForm((prev) => ({ ...prev, user: v }))} placeholder="user" />
              <Field
                label="Password"
                type="password"
                value={form.password}
                onChange={(v) => setForm((prev) => ({ ...prev, password: v }))}
                placeholder={editing ? 'Leave blank to keep current password' : 'password'}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Field
                label="Database"
                value={form.database}
                onChange={(v) => setForm((prev) => ({ ...prev, database: v }))}
                placeholder="database"
              />
              <Field
                label="Schema"
                value={form.schema}
                onChange={(v) => setForm((prev) => ({ ...prev, schema: v }))}
                placeholder="PUBLIC"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Field
                label="Warehouse"
                value={form.warehouse}
                onChange={(v) => setForm((prev) => ({ ...prev, warehouse: v }))}
                placeholder="COMPUTE_WH"
              />
              <Field
                label="Role (optional)"
                value={form.role}
                onChange={(v) => setForm((prev) => ({ ...prev, role: v }))}
                placeholder="ACCOUNTADMIN"
              />
            </div>
          </>
        ) : form.driver === 'databricks' ? (
          <>
            <Field
              label="Server hostname"
              value={form.host}
              onChange={(v) => setForm((prev) => ({ ...prev, host: v }))}
              placeholder="dbc-xxxxxxxx-xxxx.cloud.databricks.com"
            />

            <Field
              label="HTTP path"
              value={form.httpPath}
              onChange={(v) => setForm((prev) => ({ ...prev, httpPath: v }))}
              placeholder="/sql/1.0/warehouses/xxxxxxxxxxxxxxxx"
            />

            <Field
              label="Personal access token"
              type="password"
              value={form.password}
              onChange={(v) => setForm((prev) => ({ ...prev, password: v }))}
              placeholder={editing ? 'Leave blank to keep current token' : 'dapi...'}
            />

            <div className="grid grid-cols-2 gap-2">
              <Field
                label="Catalog"
                value={form.database}
                onChange={(v) => setForm((prev) => ({ ...prev, database: v }))}
                placeholder="main"
              />
              <Field
                label="Schema"
                value={form.schema}
                onChange={(v) => setForm((prev) => ({ ...prev, schema: v }))}
                placeholder="default"
              />
            </div>
          </>
        ) : form.driver === 'bigquery' ? (
          <>
            <Field
              label="Project ID"
              value={form.account}
              onChange={(v) => setForm((prev) => ({ ...prev, account: v }))}
              placeholder="my-gcp-project"
            />

            <div className="grid grid-cols-2 gap-2">
              <Field
                label="Dataset"
                value={form.database}
                onChange={(v) => setForm((prev) => ({ ...prev, database: v }))}
                placeholder="testdb"
              />
              <Field
                label="Location (optional)"
                value={form.location}
                onChange={(v) => setForm((prev) => ({ ...prev, location: v }))}
                placeholder="US"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-text-dim">Authentication</label>
              <div className="flex gap-3 text-xs text-text-dim">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="bqAuthMode"
                    checked={bqAuthMode === 'keyFile'}
                    onChange={() => setBqAuthMode('keyFile')}
                  />
                  Key file
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="bqAuthMode"
                    checked={bqAuthMode === 'json'}
                    onChange={() => setBqAuthMode('json')}
                  />
                  Paste JSON
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="radio"
                    name="bqAuthMode"
                    checked={bqAuthMode === 'adc'}
                    onChange={() => setBqAuthMode('adc')}
                  />
                  Application Default Credentials
                </label>
              </div>
            </div>

            {bqAuthMode === 'keyFile' ? (
              <div className="flex flex-col gap-1">
                <label className="text-xs text-text-dim">Service account key file</label>
                <div className="flex gap-1.5">
                  <input
                    value={form.filePath}
                    onChange={(e) => setForm((prev) => ({ ...prev, filePath: e.target.value }))}
                    placeholder="/path/to/service-account.json"
                    className="flex-1 min-w-0 bg-bg-inset border border-border rounded px-2.5 py-1.5
                              text-text font-ui text-xs outline-none focus:border-accent-dim"
                  />
                  <button
                    type="button"
                    onClick={() => void handleBrowseKeyFile()}
                    className="px-2.5 py-1.5 rounded text-xs bg-transparent border border-border
                              text-text-dim cursor-pointer hover:text-text hover:bg-surface whitespace-nowrap"
                  >
                    Browse…
                  </button>
                </div>
                <p className="m-0 text-xs text-text-faint">
                  A GCP service account JSON key with BigQuery Data Editor + Job User access.
                </p>
              </div>
            ) : bqAuthMode === 'json' ? (
              <div className="flex flex-col gap-1">
                <label className="text-xs text-text-dim">Credentials JSON</label>
                <textarea
                  value={form.credentialsJson}
                  onChange={(e) => setForm((prev) => ({ ...prev, credentialsJson: e.target.value }))}
                  placeholder={
                    editing
                      ? 'Leave blank to keep the current credentials'
                      : '{ "type": "service_account", ... }'
                  }
                  rows={4}
                  spellCheck={false}
                  className={`${FIELD_INPUT_CLASS} w-full font-mono resize-y`}
                />
                <p className="m-0 text-xs text-text-faint">
                  A service-account key or Workload Identity Federation config, pasted directly —
                  encrypted at rest the same way a password is, never saved as a separate file.
                </p>
              </div>
            ) : (
              <p className="m-0 text-xs text-text-faint">
                Uses gcloud's cached login on this machine — run{' '}
                <code>gcloud auth application-default login</code> once first if you haven't.
              </p>
            )}
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Host" value={form.host} onChange={(v) => setForm((prev) => ({ ...prev, host: v }))} placeholder="127.0.0.1" />
              <Field
                label="Port"
                type="number"
                min={1}
                value={form.port}
                onChange={(v) => setForm((prev) => ({ ...prev, port: Number(v) }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Field label="User" value={form.user} onChange={(v) => setForm((prev) => ({ ...prev, user: v }))} placeholder="user" />
              <Field
                label="Password"
                type="password"
                value={form.password}
                onChange={(v) => setForm((prev) => ({ ...prev, password: v }))}
                placeholder={editing ? 'Leave blank to keep current password' : 'password'}
              />
            </div>

            <Field
              label="Database"
              value={form.database}
              onChange={(v) => setForm((prev) => ({ ...prev, database: v }))}
              placeholder="database"
            />

            <div className="flex flex-col gap-1">
              <label className="text-xs font-medium text-text-dim" htmlFor="ssl-mode">Encryption (SSL/TLS)</label>
              <Select
                id="ssl-mode"
                value={form.sslMode}
                onChange={(e) => setForm((prev) => ({ ...prev, sslMode: e.target.value as SslMode }))}
              >
                <option value="disable">Off (local databases)</option>
                <option value="require">Encrypt, don't verify certificate</option>
                <option value="verify-full">Encrypt and verify certificate</option>
              </Select>
              {form.sslMode === 'require' && (
                <p className="m-0 text-2xs text-warn leading-snug">
                  The connection is encrypted, but the server's identity isn't checked. Use "verify" when your host's
                  certificate is publicly trusted.
                </p>
              )}
            </div>

            {SSH_TUNNEL_CAPABLE_DRIVERS.has(form.driver) && (
              <div className="flex flex-col gap-2 pt-1 border-t border-border-sub">
                <label className="flex items-center gap-1.5 text-xs text-text-dim cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.sshTunnel !== null}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, sshTunnel: e.target.checked ? BLANK_SSH_TUNNEL : null }))
                    }
                  />
                  Connect via SSH tunnel (bastion host)
                </label>

                {form.sshTunnel && (
                  <div className="flex flex-col gap-2 pl-2.5 border-l-2 border-border-sub ml-0.5">
                    <div className="grid grid-cols-2 gap-2">
                      <Field
                        label="Bastion host"
                        value={form.sshTunnel.host}
                        onChange={(v) => updateSshTunnel({ host: v })}
                        placeholder="bastion.example.com"
                      />
                      <Field
                        label="Port"
                        type="number"
                        min={1}
                        value={form.sshTunnel.port}
                        onChange={(v) => updateSshTunnel({ port: Number(v) })}
                      />
                    </div>

                    <Field
                      label="SSH user"
                      value={form.sshTunnel.user}
                      onChange={(v) => updateSshTunnel({ user: v })}
                      placeholder="ec2-user"
                    />

                    <div className="flex gap-3 text-xs text-text-dim">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="sshAuthMethod"
                          checked={form.sshTunnel.authMethod === 'password'}
                          onChange={() => updateSshTunnel({ authMethod: 'password' })}
                        />
                        Password
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="sshAuthMethod"
                          checked={form.sshTunnel.authMethod === 'privateKey'}
                          onChange={() => updateSshTunnel({ authMethod: 'privateKey' })}
                        />
                        Private key
                      </label>
                    </div>

                    {form.sshTunnel.authMethod === 'password' ? (
                      <Field
                        label="SSH password"
                        type="password"
                        value={form.sshTunnel.password}
                        onChange={(v) => updateSshTunnel({ password: v })}
                        placeholder={editing ? 'Leave blank to keep current password' : 'password'}
                      />
                    ) : (
                      <>
                        <div className="flex flex-col gap-1">
                          <label className="text-xs text-text-dim">Private key (PEM)</label>
                          <textarea
                            value={form.sshTunnel.privateKey}
                            onChange={(e) => updateSshTunnel({ privateKey: e.target.value })}
                            placeholder={
                              editing
                                ? 'Leave blank to keep the current key'
                                : '-----BEGIN OPENSSH PRIVATE KEY-----\n...'
                            }
                            rows={4}
                            spellCheck={false}
                            className={`${FIELD_INPUT_CLASS} w-full font-mono resize-y`}
                          />
                        </div>
                        <Field
                          label="Key passphrase (if encrypted)"
                          type="password"
                          value={form.sshTunnel.passphrase}
                          onChange={(v) => updateSshTunnel({ passphrase: v })}
                          placeholder="optional"
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {error && (
          <div className="max-h-32 overflow-y-auto rounded-md border border-err/30 bg-err/6 px-3 py-2" role="alert">
            <p className="m-0 text-xs text-err whitespace-pre-wrap break-words">{error}</p>
          </div>
        )}
        {hostKeyChanged && (
          <label className="flex items-start gap-2 text-xs text-text-dim cursor-pointer">
            <input type="checkbox" checked={trustNewHostKey} onChange={(e) => setTrustNewHostKey(e.target.checked)} />
            <span>
              Trust the server's new host key. Only do this if you know the SSH server was rebuilt or its key was
              rotated.
            </span>
          </label>
        )}
    </Dialog>
  );
}
export default NewConnectionModal;
