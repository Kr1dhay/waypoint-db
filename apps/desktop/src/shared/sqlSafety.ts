// Decides whether a SQL statement is safe to run without asking: read-only,
// one statement, no side effects.
//
// The old check stripped comments with regexes and looked at the first
// keyword. That was bypassable: a `--` inside a string literal hid a second
// statement, `EXPLAIN ANALYZE DELETE` executed the delete, MySQL `/*! … */`
// comments are executed by the server, and `SELECT … INTO` writes.
//
// This version tokenizes properly (strings, quoted identifiers, dollar
// quotes, nested comments, executable comments) and then applies rules to
// the token stream. Dialects disagree on whether backslash escapes a quote,
// so the input is lexed BOTH ways and must be read-only under both readings.
// Whatever the database actually does is one of the two.
//
// It's deliberately conservative: anything it can't positively classify is
// treated as a write and goes to the human approver. A false "needs approval"
// costs a click; a false "read-only" could cost data. Where the database
// supports it, auto-run statements also execute inside a read-only
// transaction (see main/db/query.ts runReadOnlyQuery), so this check isn't
// the only line of defence.

export interface SqlClassification {
  readOnly: boolean;
  // Why it isn't read-only (for the approval UI). Empty when readOnly.
  reason: string;
}

type Token =
  | { kind: 'word'; value: string } // upper-cased bare word/keyword
  | { kind: 'ident' } // quoted identifier (content irrelevant)
  | { kind: 'string' }
  | { kind: 'number' }
  | { kind: 'punct'; value: string };

interface LexMode {
  // MySQL-style: backslash escapes inside '…' and "…".
  backslashEscapes: boolean;
  // Postgres-style $tag$…$tag$ strings.
  dollarQuotes: boolean;
  // T-SQL [bracketed identifiers].
  brackets: boolean;
}

const MODES: LexMode[] = [
  { backslashEscapes: true, dollarQuotes: false, brackets: true },
  { backslashEscapes: false, dollarQuotes: true, brackets: false },
];

class LexError extends Error {}

function isWordStart(c: string): boolean {
  return /[A-Za-z_\u0080-￿]/.test(c);
}
function isWordChar(c: string): boolean {
  return /[A-Za-z0-9_$\u0080-￿]/.test(c);
}

function lex(sql: string, mode: LexMode): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = sql.length;

  const readQuoted = (quote: string, backslash: boolean): void => {
    i++; // opening quote
    while (i < n) {
      const c = sql[i];
      if (backslash && c === '\\') {
        i += 2;
        continue;
      }
      if (c === quote) {
        if (sql[i + 1] === quote) {
          i += 2; // doubled quote = escaped
          continue;
        }
        i++;
        return;
      }
      i++;
    }
    throw new LexError('unterminated quoted text');
  };

  while (i < n) {
    const c = sql[i];

    if (/\s/.test(c)) {
      i++;
      continue;
    }

    // -- line comment
    if (c === '-' && sql[i + 1] === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }

    // /* block comment */ (nested, as in Postgres). /*! … */ is MySQL's
    // executable comment: its body is code, so only the opener is skipped.
    if (c === '/' && sql[i + 1] === '*') {
      if (sql[i + 2] === '!') {
        i += 3;
        while (i < n && /[0-9]/.test(sql[i])) i++; // optional version number
        continue;
      }
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth++;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth > 0) throw new LexError('unterminated comment');
      continue;
    }
    // A stray */ (closing an executable comment) is just punctuation.
    if (c === '*' && sql[i + 1] === '/') {
      tokens.push({ kind: 'punct', value: '*/' });
      i += 2;
      continue;
    }

    // E'…' (Postgres escape string) always honours backslashes.
    if ((c === 'E' || c === 'e') && sql[i + 1] === "'") {
      i++;
      readQuoted("'", true);
      tokens.push({ kind: 'string' });
      continue;
    }
    // N'…', X'…', B'…' prefixes: the prefix letter, then a normal string.
    if (c === "'") {
      readQuoted("'", mode.backslashEscapes);
      tokens.push({ kind: 'string' });
      continue;
    }
    if (c === '"') {
      readQuoted('"', mode.backslashEscapes);
      tokens.push({ kind: 'ident' });
      continue;
    }
    if (c === '`') {
      readQuoted('`', false);
      tokens.push({ kind: 'ident' });
      continue;
    }
    if (c === '[' && mode.brackets) {
      const end = sql.indexOf(']', i + 1);
      if (end === -1) throw new LexError('unterminated identifier');
      i = end + 1;
      tokens.push({ kind: 'ident' });
      continue;
    }

    if (c === '$' && mode.dollarQuotes) {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end === -1) throw new LexError('unterminated dollar-quoted string');
        i = end + tag.length;
        tokens.push({ kind: 'string' });
        continue;
      }
    }

    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      while (i < n && /[0-9A-Za-z_.]/.test(sql[i])) i++;
      tokens.push({ kind: 'number' });
      continue;
    }

    if (isWordStart(c)) {
      const start = i;
      while (i < n && isWordChar(sql[i])) i++;
      tokens.push({ kind: 'word', value: sql.slice(start, i).toUpperCase() });
      continue;
    }

    tokens.push({ kind: 'punct', value: c });
    i++;
  }
  return tokens;
}

// Statements allowed to start a read-only query.
const READ_STARTS = new Set(['SELECT', 'WITH', 'VALUES', 'TABLE', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN']);

// Keywords that mean a write, a lock, DDL, a procedure call or a session
// change wherever they appear. A column literally named one of these has to
// be quoted to pass, which is fine.
const WRITE_WORDS = new Set([
  'UPDATE',
  'DELETE',
  'MERGE',
  'UPSERT',
  'CREATE',
  'ALTER',
  'DROP',
  'TRUNCATE',
  'GRANT',
  'REVOKE',
  'RENAME',
  'CALL',
  'EXEC',
  'EXECUTE',
  'INTO', // SELECT … INTO table / OUTFILE / DUMPFILE / @var
  'LOCK', // LOCK IN SHARE MODE, LOCK TABLE
  'COPY',
  'LOAD',
  'VACUUM',
  'REINDEX',
  'REFRESH',
  'ATTACH',
  'DETACH',
  'IMPORT',
  'EXPORT',
  'UNLOAD',
  'PUT',
  'OPTIMIZE',
  'SHUTDOWN',
  'KILL',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'BEGIN',
  'DECLARE',
  'HANDLER',
  'NOTIFY',
  'LISTEN',
]);

// Words that are writes as statements but common string functions when
// followed by "(", e.g. MySQL's INSERT(str, pos, len, newstr) and REPLACE().
const WRITE_UNLESS_CALL = new Set(['INSERT', 'REPLACE']);

// Built-in functions with side effects (or that read server files).
const SIDE_EFFECT_FUNCTIONS = new Set([
  'NEXTVAL',
  'SETVAL',
  'SET_CONFIG',
  'PG_TERMINATE_BACKEND',
  'PG_CANCEL_BACKEND',
  'PG_RELOAD_CONF',
  'PG_ROTATE_LOGFILE',
  'PG_SWITCH_WAL',
  'PG_CREATE_RESTORE_POINT',
  'PG_LOGICAL_EMIT_MESSAGE',
  'PG_READ_FILE',
  'PG_READ_BINARY_FILE',
  'PG_LS_DIR',
  'PG_STAT_FILE',
  'PG_ADVISORY_LOCK',
  'PG_ADVISORY_XACT_LOCK',
  'PG_TRY_ADVISORY_LOCK',
  'LO_IMPORT',
  'LO_EXPORT',
  'LO_UNLINK',
  'LO_CREATE',
  'LO_FROM_BYTEA',
  'LO_PUT',
  'DBLINK',
  'DBLINK_EXEC',
  'LOAD_FILE',
  'GET_LOCK',
  'RELEASE_LOCK',
  'RELEASE_ALL_LOCKS',
  'OPENROWSET',
  'OPENQUERY',
  'OPENDATASOURCE',
  'OPENXML',
]);

const SIDE_EFFECT_PREFIXES = ['XP_', 'SP_', 'DBMS_', 'UTL_', 'SYSTEM$'];

function classifyTokens(tokens: Token[]): SqlClassification {
  // Split on top-level semicolons; allow trailing ones.
  const statements: Token[][] = [[]];
  for (const t of tokens) {
    if (t.kind === 'punct' && t.value === ';') statements.push([]);
    else statements[statements.length - 1].push(t);
  }
  const nonEmpty = statements.filter((s) => s.length > 0);
  if (nonEmpty.length === 0) return { readOnly: false, reason: 'Empty statement.' };
  if (nonEmpty.length > 1) return { readOnly: false, reason: 'Contains more than one statement.' };

  const stmt = nonEmpty[0];
  // Skip leading parentheses: "(SELECT …) UNION (SELECT …)".
  let k = 0;
  while (k < stmt.length && stmt[k].kind === 'punct' && (stmt[k] as { value: string }).value === '(') k++;
  const first = stmt[k];
  if (!first || first.kind !== 'word' || !READ_STARTS.has(first.value)) {
    return { readOnly: false, reason: 'Not a SELECT-style query.' };
  }

  if (first.value === 'EXPLAIN') {
    // EXPLAIN ANALYZE (and EXPLAIN (ANALYZE …)) actually executes the
    // statement, which could be a write.
    const rest = stmt.slice(k + 1);
    if (rest.some((t) => t.kind === 'word' && (t.value === 'ANALYZE' || t.value === 'ANALYSE'))) {
      return { readOnly: false, reason: 'EXPLAIN ANALYZE executes the statement.' };
    }
  }

  for (let j = 0; j < stmt.length; j++) {
    const t = stmt[j];
    if (t.kind !== 'word') continue;
    const next = stmt[j + 1];
    const isCall = next?.kind === 'punct' && next.value === '(';

    if (WRITE_WORDS.has(t.value)) {
      return { readOnly: false, reason: `Contains ${t.value}, which can change data or state.` };
    }
    if (WRITE_UNLESS_CALL.has(t.value) && !isCall) {
      return { readOnly: false, reason: `Contains ${t.value}, which can change data.` };
    }
    if (isCall && SIDE_EFFECT_FUNCTIONS.has(t.value)) {
      return { readOnly: false, reason: `Calls ${t.value.toLowerCase()}(), which has side effects.` };
    }
    // System procedure families (xp_cmdshell, DBMS_PIPE.…, UTL_HTTP.…,
    // SYSTEM$…), whether called directly or as package.member(…).
    if (SIDE_EFFECT_PREFIXES.some((p) => t.value.startsWith(p))) {
      return { readOnly: false, reason: `Uses ${t.value.toLowerCase()}, a system routine with side effects.` };
    }
    // FOR SHARE / FOR KEY SHARE / FOR NO KEY UPDATE row locks.
    if (t.value === 'FOR' && next?.kind === 'word' && ['SHARE', 'KEY', 'NO', 'UPDATE'].includes(next.value)) {
      return { readOnly: false, reason: 'Takes row locks (FOR SHARE / FOR UPDATE).' };
    }
  }

  return { readOnly: true, reason: '' };
}

export function classifySql(sql: string): SqlClassification {
  let firstFailure: SqlClassification | null = null;
  for (const mode of MODES) {
    let result: SqlClassification;
    try {
      result = classifyTokens(lex(sql, mode));
    } catch (e) {
      result = { readOnly: false, reason: e instanceof LexError ? `Couldn't parse: ${e.message}.` : "Couldn't parse." };
    }
    if (!result.readOnly) {
      firstFailure ??= result;
    }
  }
  return firstFailure ?? { readOnly: true, reason: '' };
}

export function isReadOnlySql(sql: string): boolean {
  return classifySql(sql).readOnly;
}

/**
 * True for statements the row cap can wrap as `SELECT * FROM (…)`: a single
 * SELECT, WITH, VALUES or TABLE query. SHOW/EXPLAIN/DESCRIBE aren't valid
 * inside a subquery.
 */
export function isSelectShaped(sql: string): boolean {
  try {
    const tokens = lex(sql, MODES[1]);
    let k = 0;
    while (k < tokens.length && tokens[k].kind === 'punct' && (tokens[k] as { value: string }).value === '(') k++;
    const first = tokens[k];
    return first?.kind === 'word' && (first.value === 'SELECT' || first.value === 'WITH');
  } catch {
    return false;
  }
}
