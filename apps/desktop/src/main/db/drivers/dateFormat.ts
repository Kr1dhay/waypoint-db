// Shared by the mysql and postgres adapters. Reformats a DATETIME/TIMESTAMP
// text value from "YYYY-MM-DD HH:MM:SS[.ffffff][+TZ]" (mysql2's dateStrings
// output / Postgres's raw timestamp text) to "YYYY-MM-DDTHH:MM:SS" — no
// fractional seconds, no timezone offset. This matches the original Rust
// (chrono) formatting this app ported from. Any timezone offset present
// (e.g. Postgres TIMESTAMPTZ) is discarded rather than converted — the wall
// clock value as stored is shown as-is, deliberately timezone-naive.
export function formatDateTimeText(raw: string): string {
  const [datePart, rest = ''] = raw.split(' ');
  const timePart = rest.split(/[.+-]/)[0];
  return `${datePart}T${timePart}`;
}
