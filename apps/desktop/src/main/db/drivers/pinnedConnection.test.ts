// runQuery's handle can be the pool or a connection already pinned for a
// transaction (runReadOnly's READ ONLY one, or the editor's BEGIN). These
// fakes mimic the real shapes: a mysql2 PoolConnection has no
// getConnection(), and a pg client throws if connect() is called again.
import { describe, expect, it, vi } from 'vitest';
import { Pool } from 'pg';
import { mysqlAdapter } from './mysql';
import { postgresAdapter } from './postgres';

function fakeMysqlPool() {
  const statements: string[] = [];
  const connection = {
    threadId: 7,
    query: vi.fn(async (q: string | { sql: string }) => {
      const sql = typeof q === 'string' ? q : q.sql;
      statements.push(sql);
      return sql.startsWith('SELECT') ? [[[1]], [{ name: 'x' }]] : [{ affectedRows: 0 }, undefined];
    }),
    release: vi.fn(),
  };
  const pool = { getConnection: vi.fn(async () => connection), query: vi.fn(async () => [[]]) };
  return { pool, connection, statements };
}

function fakePgPool() {
  const statements: string[] = [];
  let connected = false;
  const client = {
    processID: 42,
    query: vi.fn(async (q: string | { text: string }) => {
      const sql = typeof q === 'string' ? q : q.text;
      statements.push(sql);
      return sql.startsWith('SELECT') ? { fields: [{ name: 'x' }], rows: [[1]], rowCount: 1 } : { fields: [], rows: [], rowCount: 0 };
    }),
    release: vi.fn(),
  };
  const pool = new Pool();
  vi.spyOn(pool, 'connect').mockImplementation((async () => {
    if (connected) throw new Error('Client has already been connected');
    connected = true;
    return client;
  }) as never);
  return { pool, client, statements };
}

describe('mysql runReadOnly', () => {
  it('runs the query on its pinned READ ONLY connection and releases it once', async () => {
    const { pool, connection, statements } = fakeMysqlPool();
    const result = await mysqlAdapter.runReadOnly!(pool as never, 'SELECT 1');
    expect(result).toEqual({ columns: ['x'], rows: [[1]], rowCount: 1 });
    expect(statements).toEqual(['START TRANSACTION READ ONLY', 'SELECT 1', 'ROLLBACK']);
    expect(pool.getConnection).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  it('runs on an open transaction without releasing it', async () => {
    const { pool, connection } = fakeMysqlPool();
    const tx = await mysqlAdapter.beginTransaction!(pool as never);
    await mysqlAdapter.runQuery(tx, 'SELECT 1');
    expect(connection.release).not.toHaveBeenCalled();
    await mysqlAdapter.commit!(tx);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });
});

describe('postgres runReadOnly', () => {
  it('runs the query on its pinned READ ONLY client and releases it once', async () => {
    const { pool, client, statements } = fakePgPool();
    const result = await postgresAdapter.runReadOnly!(pool, 'SELECT 1');
    expect(result).toEqual({ columns: ['x'], rows: [[1]], rowCount: 1 });
    expect(statements).toEqual(['BEGIN TRANSACTION READ ONLY', 'SELECT 1', 'ROLLBACK']);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('runs on an open transaction without releasing it', async () => {
    const { pool, client } = fakePgPool();
    const tx = await postgresAdapter.beginTransaction!(pool);
    await postgresAdapter.runQuery(tx, 'SELECT 1');
    expect(client.release).not.toHaveBeenCalled();
    await postgresAdapter.commit!(tx);
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
