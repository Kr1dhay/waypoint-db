// Editor-level safety mode: classifies a single SQL statement (already
// split out by sqlStatements.ts) as dangerous or not. Schema-destroying DDL
// is blocked outright; DELETE is only blocked when it has no WHERE clause —
// an unconditioned DELETE wipes the whole table, the same class of accident
// DROP/TRUNCATE guard against, while a scoped delete is let through.
const DANGEROUS_KEYWORDS = ['DROP', 'TRUNCATE', 'ALTER', 'RENAME'];

// Returns a user-facing block reason, or null if the statement is allowed.
export function isDangerousSql(sqlText: string): string | null {
  const stripped = sqlText
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim()
    .toUpperCase();
  const firstWord = stripped.split(/\s+/)[0];

  if (DANGEROUS_KEYWORDS.includes(firstWord)) {
    return `${firstWord} is blocked by safety mode.`;
  }

  // Presence check only (not "does the WHERE actually narrow anything") —
  // a WHERE buried in a correlated subquery would still pass this even
  // though it doesn't filter the DELETE's own target rows. Chose the
  // permissive direction deliberately: block the unconditioned wipe, allow
  // scoped cleanup deletes through.
  if (firstWord === 'DELETE' && !/\bWHERE\b/.test(stripped)) {
    return 'DELETE with no WHERE clause is blocked by safety mode.';
  }

  return null;
}
