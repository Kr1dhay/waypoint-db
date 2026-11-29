import { describe, expect, it } from 'vitest';
import { quoteIdentifier, selectTopSql } from './selectTop';
import { isReadOnlySql } from './sqlSafety';

describe('quoteIdentifier', () => {
  it('escapes the quote character by doubling it', () => {
    expect(quoteIdentifier('postgres', 'we"ird')).toBe('"we""ird"');
    expect(quoteIdentifier('mysql', 'we`ird')).toBe('`we``ird`');
    expect(quoteIdentifier('mssql', 'we]ird')).toBe('[we]]ird]');
  });
});

describe('selectTopSql', () => {
  it('uses each dialect’s row-limiting syntax', () => {
    expect(selectTopSql('postgres', { name: 'orders', schema: 'public' })).toBe(
      'SELECT * FROM "public"."orders" LIMIT 100;',
    );
    expect(selectTopSql('mysql', { name: 'orders', schema: 'testdb' })).toBe('SELECT * FROM `testdb`.`orders` LIMIT 100;');
    expect(selectTopSql('mssql', { name: 'orders', schema: 'dbo' })).toBe('SELECT TOP 100 * FROM [dbo].[orders];');
    expect(selectTopSql('oracle', { name: 'ORDERS', schema: 'APP' })).toBe(
      'SELECT * FROM "APP"."ORDERS" FETCH FIRST 100 ROWS ONLY;',
    );
  });

  it('leaves SQLite’s main schema implicit and omits an empty schema', () => {
    expect(selectTopSql('sqlite', { name: 'orders', schema: 'main' })).toBe('SELECT * FROM "orders" LIMIT 100;');
    expect(selectTopSql('postgres', { name: 'orders', schema: '' })).toBe('SELECT * FROM "orders" LIMIT 100;');
  });

  it('honours a custom limit and clamps nonsense', () => {
    expect(selectTopSql('postgres', { name: 't' }, 5)).toBe('SELECT * FROM "t" LIMIT 5;');
    expect(selectTopSql('postgres', { name: 't' }, 0)).toBe('SELECT * FROM "t" LIMIT 1;');
  });

  it('produces SQL the safety classifier treats as read-only, even for keyword-named tables', () => {
    for (const driver of ['postgres', 'mysql', 'oracle', 'sqlite', 'bigquery'] as const) {
      expect(isReadOnlySql(selectTopSql(driver, { name: 'delete', schema: 'drop' }))).toBe(true);
    }
    expect(isReadOnlySql(selectTopSql('mssql', { name: 'orders', schema: 'dbo' }))).toBe(true);
  });

  it('fails closed on SQL Server bracketed keyword names (the lexer does not parse [brackets])', () => {
    // Brackets are array subscripts in other dialects, so the dialect-agnostic
    // lexer can't treat them as quoting. Over-cautious is the safe direction.
    expect(isReadOnlySql(selectTopSql('mssql', { name: 'delete', schema: 'drop' }))).toBe(false);
  });
});
