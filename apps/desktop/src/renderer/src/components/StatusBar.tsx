import { LightningIcon } from './icons';
import type { ConnectionConfig, SchemaSnapshot } from '../lib/types';

interface StatusBarProps {
  connection: ConnectionConfig | null;
  connected: boolean;
  schema: SchemaSnapshot | null;
  cursor: { line: number; col: number };
  // Name of the connection designated "Connection B", if any — a small
  // second slot next to the primary connection, purely additive.
  secondaryConnectionName: string | null;
}

// No adapter reports the connected server's actual version back over IPC —
// hardcoding a specific version here would just be a fabricated fact
// displayed for every connection, so this shows the engine name only.
const ENGINE_LABEL: Record<ConnectionConfig['driver'], string> = {
  postgres: 'PostgreSQL',
  mysql: 'MySQL',
  mariadb: 'MariaDB',
  redshift: 'Amazon Redshift',
  sqlite: 'SQLite',
  snowflake: 'Snowflake',
  databricks: 'Databricks',
  mssql: 'Microsoft SQL Server',
  oracle: 'Oracle Database',
  cockroachdb: 'CockroachDB',
  bigquery: 'Google BigQuery',
};

function StatusBar({ connection, connected, schema, cursor, secondaryConnectionName }: StatusBarProps) {
  const tableCount = schema?.tables.length ?? 0;

  return (
    <div className="bg-bg-elevated border-t border-border-sub flex items-center gap-3.5 px-3 text-2xs text-text-faint select-none">
      {connection ? (
        <>
          <span className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-ok' : 'bg-text-faint'}`} />
            <span className="text-text-dim">{connection.name}</span>
          </span>
          <span className="flex items-center gap-1.5">
            {ENGINE_LABEL[connection.driver]}
          </span>
          {schema && (
            <span className="flex items-center gap-1.5">
              {schema.schema} · {tableCount} tables
            </span>
          )}
        </>
      ) : (
        <span className="flex items-center gap-1.5">Not connected</span>
      )}
      {secondaryConnectionName && (
        <span className="flex items-center gap-1.5 text-secondary">
          <LightningIcon className="w-3 h-3" />
          B: {secondaryConnectionName}
        </span>
      )}
      <span className="flex-1" />
      <span className="tabular">Ln {cursor.line}, Col {cursor.col}</span>
    </div>
  );
}

export default StatusBar;
