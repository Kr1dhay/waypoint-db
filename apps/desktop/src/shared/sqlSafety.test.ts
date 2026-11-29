import { describe, expect, it } from 'vitest';
import { classifySql, isReadOnlySql, isSelectShaped } from './sqlSafety';

describe('isReadOnlySql: read-only queries pass', () => {
  it.each([
    'SELECT 1',
    'select * from orders',
    'SELECT * FROM orders;',
    'SELECT * FROM orders;  ;  ',
    'WITH t AS (SELECT 1 AS x) SELECT x FROM t',
    'WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM r WHERE n < 5) SELECT * FROM r',
    '(SELECT 1) UNION (SELECT 2)',
    'SHOW TABLES',
    'DESCRIBE orders',
    'EXPLAIN SELECT * FROM orders',
    "SELECT ';' AS semi",
    "SELECT '--not a comment', 1",
    "SELECT 'it''s fine'",
    'SELECT "delete" FROM t',
    'SELECT `update` FROM t',
    'SELECT REPLACE(name, \'a\', \'b\') FROM customers',
    "SELECT INSERT('Quadratic', 3, 4, 'What')",
    '-- leading comment\nSELECT 1',
    '/* block */ SELECT 1 /* trailing */',
    '/* nested /* comment */ still comment */ SELECT 1',
    "SELECT E'it\\'s'",
    'SELECT count(*) FROM orders GROUP BY status ORDER BY 1 DESC LIMIT 10',
    'VALUES (1), (2)',
    'SELECT * FROM t WHERE created_at > now() - interval \'1 day\'',
  ])('%s', (sql) => {
    expect(classifySql(sql)).toEqual({ readOnly: true, reason: '' });
  });
});

describe('isReadOnlySql: writes and side effects are caught', () => {
  it.each([
    // plain writes and DDL
    'INSERT INTO t VALUES (1)',
    'UPDATE t SET a = 1',
    'DELETE FROM t',
    'DROP TABLE t',
    'TRUNCATE t',
    'ALTER TABLE t ADD c int',
    'CREATE TABLE x (a int)',
    'MERGE INTO t USING s ON (1=1) WHEN MATCHED THEN DELETE',
    'GRANT ALL ON t TO bob',
    'CALL do_things()',
    'EXEC sp_who',
    'SET search_path = evil',
    'PRAGMA journal_mode = DELETE',
    // multi-statement
    'SELECT 1; DROP TABLE t',
    'SELECT 1; SELECT 2',
    // a comment marker inside a string must not hide what follows
    "SELECT '--', 1) AS x; DROP TABLE t; SELECT * FROM (SELECT 1",
    "SELECT '/*'; DROP TABLE t; SELECT '*/'",
    // backslash ambiguity: MySQL reads \\' as an escaped quote, Postgres doesn't
    "SELECT 'a\\'; DROP TABLE t; -- '",
    // data-modifying CTEs
    'WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d',
    'WITH x AS (SELECT 1) DELETE FROM t',
    'WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x',
    // EXPLAIN ANALYZE runs the statement
    'EXPLAIN ANALYZE DELETE FROM t',
    'EXPLAIN (ANALYZE, BUFFERS) SELECT 1',
    // SELECT that writes
    'SELECT * INTO new_table FROM t',
    "SELECT * FROM t INTO OUTFILE '/tmp/x'",
    'SELECT a INTO @v FROM t',
    // locks
    'SELECT * FROM t FOR UPDATE',
    'SELECT * FROM t FOR SHARE',
    'SELECT * FROM t FOR NO KEY UPDATE',
    'SELECT * FROM t LOCK IN SHARE MODE',
    // side-effect functions
    'SELECT pg_terminate_backend(123)',
    "SELECT nextval('seq')",
    "SELECT setval('seq', 1)",
    "SELECT lo_import('/etc/passwd')",
    "SELECT pg_read_file('/etc/passwd')",
    "SELECT * FROM dblink('host=x', 'DELETE FROM t') AS r(a int)",
    "SELECT LOAD_FILE('/etc/passwd')",
    "SELECT * FROM OPENROWSET('SQLNCLI', 'x', 'SELECT 1')",
    "SELECT xp_cmdshell('dir')",
    "SELECT DBMS_PIPE.RECEIVE_MESSAGE('x', 1) FROM dual",
    "SELECT SYSTEM$CANCEL_ALL_QUERIES('x')",
    "SELECT set_config('search_path', 'evil', false)",
    // MySQL executable comments are code, not comments
    'SELECT 1 /*! ; DROP TABLE t */',
    'SELECT 1 /*!50000 INTO OUTFILE "/tmp/x" */',
    // T-SQL batches need no semicolon
    'SELECT 1 DROP TABLE t',
    'SELECT 1 EXEC sp_configure',
    // unparseable input is never trusted
    "SELECT 'unterminated",
    'SELECT /* unterminated',
    '',
    '   ;  ',
  ])('%s', (sql) => {
    expect(isReadOnlySql(sql)).toBe(false);
  });

  it('explains why', () => {
    expect(classifySql('SELECT 1; DROP TABLE t').reason).toMatch(/more than one statement/);
    expect(classifySql('EXPLAIN ANALYZE SELECT 1').reason).toMatch(/EXPLAIN ANALYZE/);
    expect(classifySql('DELETE FROM t').reason).toMatch(/Not a SELECT/);
  });
});

describe('isReadOnlySql: deliberately conservative', () => {
  // These are read-only in their own dialect, but look like a write under the
  // other dialect's lexing rules. They go to the approver; that's acceptable.
  it.each(['SELECT [drop] FROM t', 'SELECT $$a;b$$'])('%s', (sql) => {
    expect(isReadOnlySql(sql)).toBe(false);
  });
});

describe('isSelectShaped', () => {
  it('wraps only SELECT/WITH', () => {
    expect(isSelectShaped('SELECT 1')).toBe(true);
    expect(isSelectShaped('  with t as (select 1) select * from t')).toBe(true);
    expect(isSelectShaped('(SELECT 1) UNION (SELECT 2)')).toBe(true);
    expect(isSelectShaped('-- c\nSELECT 1')).toBe(true);
    expect(isSelectShaped('SHOW TABLES')).toBe(false);
    expect(isSelectShaped('EXPLAIN SELECT 1')).toBe(false);
    expect(isSelectShaped('UPDATE t SET a=1')).toBe(false);
  });
});
