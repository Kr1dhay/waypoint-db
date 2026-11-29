// Splits a SQL buffer into individual statements on top-level semicolons —
// "top-level" meaning not inside a string literal or a comment. Used by
// SqlEditor.tsx to gate Run/⌘↵ when the buffer holds more than one
// statement (nothing executes until the user clicks inside one) and to
// highlight the selected statement's lines.
//
// This file didn't exist in the Tauri app either — SqlEditor.tsx imported
// it but it was never written (see the migration plan's "Critical finding"
// section). Authored fresh here.

export interface SqlStatement {
  text: string;
  from: number;
  to: number;
}

// Matches a whole word (case-insensitive) at `i` — not a substring, so
// "BEGIN" doesn't fire inside "BEGINNING" or an identifier.
function matchWordAt(source: string, i: number, word: string): boolean {
  const end = i + word.length;
  if (source.slice(i, end).toUpperCase() !== word) return false;
  const before = i === 0 || !/[A-Za-z0-9_]/.test(source[i - 1]);
  const after = end >= source.length || !/[A-Za-z0-9_]/.test(source[end]);
  return before && after;
}

// A DEFINER clause (MySQL dumps/phpMyAdmin routinely include one, e.g.
// `CREATE DEFINER=`root`@`localhost` PROCEDURE ...`) sits between CREATE
// and the routine keyword — matched loosely since it only gates whether we
// track BEGIN/END depth, not anything that runs.
const COMPOUND_DEFINITION_RE =
  /^CREATE\s+(OR\s+REPLACE\s+)?(DEFINER\s*=\s*\S+\s+)?(PROCEDURE|FUNCTION|TRIGGER|EVENT)\b/i;

function isCompoundDefinitionStart(source: string, from: number): boolean {
  let i = from;
  while (i < source.length && /\s/.test(source[i])) i++;
  return COMPOUND_DEFINITION_RE.test(source.slice(i, i + 200));
}

const DOLLAR_TAG_RE = /\$(\w*)\$/y;

// IF/LOOP/WHILE/REPEAT are deliberately never tracked as openers (IF in
// particular doubles as the scalar IF(...) function, which has no matching
// END at all) — so their "END <keyword>" closers must be recognized and
// skipped as complete no-ops, not mistaken for closing the tracked
// BEGIN/CASE depth.
const UNTRACKED_END_KEYWORDS = ['IF', 'LOOP', 'WHILE', 'REPEAT'];

export function splitSqlStatements(source: string): SqlStatement[] {
  const statements: SqlStatement[] = [];
  const n = source.length;
  let start = 0;
  let i = 0;
  // depth > 0 means "inside a BEGIN...END (or CASE...END) body of the
  // CREATE PROCEDURE/FUNCTION/TRIGGER/EVENT statement starting at `start`"
  // — semicolons in there are part of the body, not statement boundaries.
  // Only tracked when trackingCompound is true, so a bare `BEGIN
  // TRANSACTION; ...; COMMIT;` (no matching END at all) is never affected —
  // it isn't the start of a CREATE PROCEDURE/FUNCTION/TRIGGER/EVENT, so
  // trackingCompound stays false and BEGIN is just ignored as plain text.
  let trackingCompound = isCompoundDefinitionStart(source, start);
  let depth = 0;

  const pushStatement = (rawStart: number, rawEnd: number): void => {
    const raw = source.slice(rawStart, rawEnd);
    const trimmed = raw.trim();
    if (trimmed.length === 0) return;
    const leadingWs = raw.length - raw.trimStart().length;
    const from = rawStart + leadingWs;
    statements.push({ text: trimmed, from, to: from + trimmed.length });
  };

  while (i < n) {
    const ch = source[i];

    // String/identifier literals — MySQL uses '...', "...", and `...`
    // (backtick for identifiers). Semicolons inside any of these are not
    // statement boundaries. Backslash-escapes only apply inside '/" quotes.
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i++;
      while (i < n) {
        if (quote !== '`' && source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    // Postgres dollar-quoted string ($$...$$ or $tag$...$tag$) — the whole
    // body between the matching tags is opaque text, same treatment as a
    // '/"-quoted string. This alone covers the common `AS $$ ... $$` PL/pgSQL
    // function body shape without needing BEGIN/END tracking at all.
    if (ch === '$') {
      DOLLAR_TAG_RE.lastIndex = i;
      const match = DOLLAR_TAG_RE.exec(source);
      if (match) {
        const closeSeq = match[0];
        const closeIdx = source.indexOf(closeSeq, i + closeSeq.length);
        i = closeIdx === -1 ? n : closeIdx + closeSeq.length;
        continue;
      }
      i++;
      continue;
    }

    // Line comment
    if (ch === '-' && source[i + 1] === '-') {
      while (i < n && source[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      continue;
    }

    if (trackingCompound) {
      if (matchWordAt(source, i, 'BEGIN')) {
        depth += 1;
        i += 5;
        continue;
      }
      if (matchWordAt(source, i, 'CASE')) {
        depth += 1;
        i += 4;
        continue;
      }
      if (matchWordAt(source, i, 'END')) {
        i += 3;
        let peek = i;
        while (peek < n && /\s/.test(source[peek])) peek++;

        const untracked = UNTRACKED_END_KEYWORDS.find((w) => matchWordAt(source, peek, w));
        if (untracked) {
          // Closes an IF/LOOP/WHILE/REPEAT block — none of those were
          // tracked as openers, so this is a no-op; just consume the
          // trailing keyword so it isn't independently rescanned.
          i = peek + untracked.length;
        } else if (matchWordAt(source, peek, 'CASE')) {
          // Closes the CASE opener tracked above — one decrement, and
          // consume the trailing CASE so it isn't re-tokenized as a fresh
          // opener.
          depth = Math.max(0, depth - 1);
          i = peek + 4;
        } else {
          // Bare END — closes the enclosing BEGIN (or a CASE *expression*,
          // which also closes on a bare END rather than "END CASE").
          depth = Math.max(0, depth - 1);
        }
        continue;
      }
    }

    if (ch === ';') {
      if (depth > 0) {
        i++;
        continue;
      }
      pushStatement(start, i);
      start = i + 1;
      i++;
      trackingCompound = isCompoundDefinitionStart(source, start);
      depth = 0;
      continue;
    }

    i++;
  }

  // Trailing statement with no terminating semicolon.
  pushStatement(start, n);

  return statements;
}

// Returns the character offset of the start of every line that overlaps
// [from, to] — used to build CodeMirror line decorations covering a whole
// (possibly multi-line) statement, edge to edge.
export function lineStartsInRange(source: string, from: number, to: number): number[] {
  const starts: number[] = [];
  let lineStart = 0;

  for (let i = 0; i <= source.length; i++) {
    if (i === source.length || source[i] === '\n') {
      const lineEnd = i;
      if (lineEnd >= from && lineStart <= to) {
        starts.push(lineStart);
      }
      lineStart = i + 1;
    }
  }

  return starts;
}
