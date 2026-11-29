import { useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { sql, MySQL, PostgreSQL, SQLite, StandardSQL, MSSQL, type SQLDialect, type SQLNamespace } from '@codemirror/lang-sql';
import { autocompletion } from '@codemirror/autocomplete';
import { keymap, EditorView, Decoration } from '@codemirror/view';
import { Prec } from '@codemirror/state';
import { format as formatSql, type FormatOptionsWithLanguage } from 'sql-formatter';
import { getSqlEditorExtensions } from './sqlTheme';
import { splitSqlStatements, lineStartsInRange, type SqlStatement } from '../lib/sqlStatements';
import { isDangerousSql } from '../lib/sqlSafety';
import { PlayIcon, StopIcon, FormatIcon, ExportIcon, LockIcon, SaveIcon } from './icons';
import { shortcutLabel } from './ui/Kbd';
import { useToast } from './ui/Toast';
import { cleanIpcError } from '../lib/errors';
import type { DriverId } from '../../../shared/driver';
import type { SchemaSnapshot } from '../lib/types';

// No active connection yet (or an unrecognized driver) falls back to
// StandardSQL rather than guessing a dialect.
// @codemirror/lang-sql has no dedicated MariaDB/Redshift dialect — both are
// wire/SQL-compatible enough with their upstream that the closest existing
// dialect highlights correctly.
const DIALECT_FOR_DRIVER: Record<DriverId, SQLDialect> = {
  mysql: MySQL,
  mariadb: MySQL,
  postgres: PostgreSQL,
  redshift: PostgreSQL,
  sqlite: SQLite,
  // No dedicated Snowflake dialect exists in @codemirror/lang-sql either.
  snowflake: StandardSQL,
  // Nor a Databricks/Spark SQL one.
  databricks: StandardSQL,
  mssql: MSSQL,
  // Nor a dedicated Oracle/PL-SQL one.
  oracle: StandardSQL,
  // CockroachDB is wire/SQL-compatible with Postgres — same "closest
  // existing dialect" reasoning as MariaDB/Redshift above.
  cockroachdb: PostgreSQL,
  // Nor a dedicated BigQuery/GoogleSQL one.
  bigquery: StandardSQL,
};

// Whether Cancel can actually interrupt a running query for this driver —
// mirrors which adapters honor DriverAdapter.runQuery's `signal` (see
// main/db/drivers/types.ts). Only sqlite is false: its driver is
// synchronous and blocks the main process for the query's whole duration,
// so there's no point at which a cancel could ever be observed — every
// other adapter interrupts server-side via its own driver-native mechanism.
const SUPPORTS_CANCEL: Record<DriverId, boolean> = {
  mysql: true,
  mariadb: true,
  postgres: true,
  redshift: true,
  sqlite: false,
  snowflake: true,
  databricks: true,
  mssql: true,
  oracle: true,
  cockroachdb: true,
  bigquery: true,
};

// sql-formatter has a dedicated language id per dialect — unlike
// @codemirror/lang-sql above, it covers every driver here exactly (no
// nearest-match fallback needed).
const FORMAT_LANGUAGE_FOR_DRIVER: Record<DriverId, FormatOptionsWithLanguage['language']> = {
  mysql: 'mysql',
  mariadb: 'mariadb',
  postgres: 'postgresql',
  redshift: 'redshift',
  sqlite: 'sqlite',
  snowflake: 'snowflake',
  // Databricks SQL is Spark SQL — sql-formatter has no dedicated Databricks
  // dialect, but does have 'spark', its closest match.
  databricks: 'spark',
  mssql: 'tsql',
  oracle: 'plsql',
  // sql-formatter has no dedicated cockroachdb dialect — 'postgresql' is the
  // closest match, same reasoning as its codemirror dialect above.
  cockroachdb: 'postgresql',
  bigquery: 'bigquery',
};

interface SqlEditorProps {
  value: string;
  onChange: (value: string) => void;
  onRun: (sqlOverride?: string) => void;
  onCancel: () => void;
  running: boolean;
  onCursorChange: (pos: { line: number; col: number }) => void;
  driver: DriverId | null;
  // Only feeds CodeMirror's own `dark` option (autocomplete tooltip, search
  // panel, etc.) — every color visible in the editor itself is a CSS var
  // that already repaints with data-theme, see sqlTheme.ts. True for
  // 'dark'/'soft-dark', false for 'light'/'soft-light'.
  dark: boolean;
  safetyMode: boolean;
  onToggleSafetyMode: () => void;
  // Feeds schema-aware autocomplete (table/column name suggestions) — null
  // before a connection's schema has loaded, in which case only generic SQL
  // keyword completion is available.
  schema: SchemaSnapshot | null;
  onSaveQuery: () => void;
}

function SqlEditor({
  value, onChange, onRun, onCancel, running, onCursorChange, driver, dark, safetyMode, onToggleSafetyMode, schema,
  onSaveQuery,
}: SqlEditorProps) {
  const toast = useToast();
  // When the buffer holds more than one statement, Run is gated: nothing
  // executes until the user clicks inside a specific statement's span.
  const [selected, setSelected] = useState<SqlStatement | null>(null);
  const statements = useMemo(() => splitSqlStatements(value), [value]);
  const isMultiStatement = statements.length > 1;
  const hasSelection = !isMultiStatement || selected !== null;

  // The statement Run/⌘↵ would actually fire — whichever one is "active"
  // right now, same text onRun would receive.
  const activeSql = isMultiStatement ? selected?.text : value;
  const dangerReason = useMemo(
    () => (safetyMode && activeSql ? isDangerousSql(activeSql) : null),
    [safetyMode, activeSql],
  );
  const canRun = hasSelection && !dangerReason;

  // Any edit shifts offsets, so the previous selection can no longer be
  // trusted — clear it in the same update as the text change.
  const handleChange = (next: string) => {
    setSelected(null);
    onChange(next);
  };

  // Reformats the whole buffer in place — offsets shift the same way a
  // manual edit would, so this goes through handleChange (clears `selected`)
  // rather than calling onChange directly. Malformed/incomplete SQL (e.g.
  // mid-typing) can throw inside sql-formatter's parser; leaving the buffer
  // untouched in that case beats losing the user's in-progress text.
  const formatQuery = () => {
    if (!value.trim()) return;
    try {
      const language = driver ? FORMAT_LANGUAGE_FOR_DRIVER[driver] : 'sql';
      handleChange(formatSql(value, { language, keywordCase: 'upper' }));
    } catch {
      // Malformed SQL — leave the buffer as the user wrote it.
    }
  };

  // Native save dialog through main (the same path Save → "Save to file"
  // uses), rather than a renderer-side download.
  const exportQuery = () => {
    window.api.queries
      .saveToFile(value)
      .then(({ canceled, filePath }) => {
        if (!canceled) toast.success(`Saved to ${filePath?.split(/[\\/]/).pop() ?? 'file'}.`);
      })
      .catch((e) => toast.error(cleanIpcError(e)));
  };

  // ⌘↵ / Ctrl+↵ runs the query from inside the editor — same gating as the
  // Run button: a no-op while a multi-statement buffer has no selection, or
  // while safety mode is blocking the active statement. The two gates are
  // independent, so both are checked.
  const runKeymap = useMemo(
    () =>
      Prec.highest(
        keymap.of([
          {
            key: 'Mod-Enter',
            run: () => {
              if (isMultiStatement && !selected) return true;
              if (dangerReason) return true;
              onRun(isMultiStatement ? selected?.text : undefined);
              return true;
            },
          },
        ]),
      ),
    [onRun, isMultiStatement, selected, dangerReason],
  );

  // A line decoration (not a mark) — it colors the full `.cm-line` element
  // edge-to-edge, so there are no gaps past where the text ends or between
  // consecutive lines of a multi-line statement.
  const selectionHighlight = useMemo(() => {
    if (!selected) return [];
    const ranges = lineStartsInRange(value, selected.from, selected.to).map((pos) =>
      Decoration.line({ class: 'cm-statement-selected-line' }).range(pos),
    );
    return [EditorView.decorations.of(Decoration.set(ranges))];
  }, [selected, value]);

  const dialect = driver ? DIALECT_FOR_DRIVER[driver] : StandardSQL;

  // Built once per schema (not per keystroke) — CodeMirror's `sql()` uses
  // this both to color-code identifiers and to drive `schemaCompletionSource`
  // internally when `autocompletion()` is also in the extension list.
  const sqlNamespace = useMemo<SQLNamespace>(() => {
    if (!schema) return {};
    const namespace: Record<string, string[]> = {};
    for (const table of [...schema.tables, ...schema.views]) {
      namespace[table.name] = table.columns.map((c) => c.name);
    }
    return namespace;
  }, [schema]);

  const extensions = useMemo(
    () => [
      sql({ dialect, schema: sqlNamespace }),
      autocompletion(),
      ...getSqlEditorExtensions(dark),
      runKeymap,
      ...selectionHighlight,
    ],
    [dialect, sqlNamespace, dark, runKeymap, selectionHighlight],
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex items-center gap-2.5 px-3 py-1.5 bg-bg-inset border-b border-border-sub">
        {running ? (
          <button
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-err text-on-accent font-semibold text-xs border-0 enabled:cursor-pointer enabled:hover:brightness-[1.08] disabled:opacity-55 disabled:cursor-default"
            onClick={onCancel}
            disabled={!driver || !SUPPORTS_CANCEL[driver]}
            title={
              driver && !SUPPORTS_CANCEL[driver]
                ? `${driver} queries can't be interrupted mid-run — wait for it to finish.`
                : 'Stop the running query'
            }
          >
            <StopIcon className="ico-sm w-3 h-3" />
            Running… <span className="opacity-80 text-2xs">Cancel</span>
          </button>
        ) : (
          <button
            className="flex items-center gap-1.5 px-3 py-1 rounded bg-accent text-on-accent font-semibold text-xs cursor-pointer border-0 enabled:hover:brightness-[1.08] disabled:opacity-55 disabled:cursor-default"
            onClick={() => onRun(isMultiStatement ? selected?.text : undefined)}
            disabled={!canRun}
            title={
              dangerReason ??
              (isMultiStatement && !selected
                ? 'Click a statement to select it before running'
                : undefined)
            }
          >
            <PlayIcon className="ico-sm w-3 h-3" />
            Run <span className="opacity-70 text-2xs">{shortcutLabel('Mod+Enter')}</span>
          </button>
        )}

        {isMultiStatement && (
          <span className="text-xs text-text-faint">
            {selected ? 'Statement selected' : 'Click a statement to run it'}
          </span>
        )}

        {dangerReason && (
          <span className="text-xs text-err">{dangerReason}</span>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={onToggleSafetyMode}
          title={
            safetyMode
              ? 'Safety mode is on — DROP/TRUNCATE/ALTER/RENAME and unconditioned DELETE are blocked'
              : 'Safety mode is off — dangerous statements can run without restriction'
          }
          className={`flex items-center gap-1.5 text-xs rounded-md border px-2 py-0.5 cursor-pointer bg-transparent
            ${safetyMode ? 'text-ok border-ok/35' : 'text-text-faint border-border-sub'}`}
        >
          <LockIcon className="ico-sm w-2.75 h-2.75" />
          Safety {safetyMode ? 'on' : 'off'}
        </button>

        <button
          type="button"
          onClick={formatQuery}
          disabled={!value.trim()}
          title="Reformat the query (reindent, normalize keyword casing)" aria-label="Reformat the query (reindent, normalize keyword casing)"
          className="flex items-center gap-1 text-text-dim text-xs cursor-pointer px-2 py-1 rounded-md bg-transparent border-0 hover:bg-surface hover:text-text disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent"
        >
          <FormatIcon className="ico-sm" />Format
        </button>
        <button
          type="button"
          className="flex items-center gap-1 text-text-dim text-xs cursor-pointer px-2 py-1 rounded-md bg-transparent border-0 hover:bg-surface hover:text-text disabled:opacity-40 disabled:cursor-default"
          onClick={exportQuery}
          disabled={!value.trim()}
          title="Save this query to a .sql file"
          aria-label="Save this query to a .sql file"
        >
          <ExportIcon className="ico-sm" />Export
        </button>
        <button
          type="button"
          className="flex items-center gap-1 text-text-dim text-xs cursor-pointer px-2 py-1 rounded-md bg-transparent border-0 hover:bg-surface hover:text-text disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent"
          onClick={onSaveQuery}
          disabled={!value.trim()}
          title="Save the current query buffer for later reuse" aria-label="Save the current query buffer for later reuse"
        >
          <SaveIcon className="ico-sm" />Save
        </button>
      </div>

      <div className="editor flex-1 overflow-auto min-h-0">
        <CodeMirror
          value={value}
          theme="none"
          extensions={extensions}
          onChange={handleChange}
          onUpdate={(vu) => {
            if (vu.selectionSet || vu.docChanged) {
              const head = vu.state.selection.main.head;
              const line = vu.state.doc.lineAt(head);
              onCursorChange({ line: line.number, col: head - line.from + 1 });
            }
            // Cursor moves (clicks, arrow keys) re-evaluate which statement
            // is selected; doc edits are handled by handleChange instead, so
            // a stale statement span is never read against new text.
            //
            // Selection is line-based, not char-based: a statement's `to`
            // sits right before its terminating `;`, so clicking past the
            // semicolon (but still on the statement's line) would miss a
            // plain offset check. Line containment covers that — the exact
            // check runs first so two statements sharing one line still
            // disambiguate by cursor position within it.
            if (vu.selectionSet && !vu.docChanged && isMultiStatement) {
              const head = vu.state.selection.main.head;
              const exact = statements.find((s) => head >= s.from && head <= s.to);
              if (exact) {
                setSelected(exact);
              } else {
                const line = vu.state.doc.lineAt(head).number;
                const byLine = statements.find((s) => {
                  const startLine = vu.state.doc.lineAt(s.from).number;
                  const endLine = vu.state.doc.lineAt(s.to).number;
                  return line >= startLine && line <= endLine;
                });
                setSelected(byLine ?? null);
              }
            }
          }}
          basicSetup={{ foldGutter: false, highlightActiveLineGutter: true }}
        />
      </div>
    </div>
  );
}

export default SqlEditor;
