// The batched, driver-agnostic table/data copy engine — the one thing both
// entry points (ipc.ts's db:startTransfer handler, for the dedicated
// ExplorerSidebar "Transfer" action, and agent.ts's proposeTransfer tool)
// call into, so the AI-triggered and manually-triggered paths can never
// behave differently. No LLM involvement at any point in here: this is
// plain, deterministic read-batch/write-batch, the same as any ETL script —
// see the file header discussion in shared/transfer-types.ts for why moving
// real row counts through an LLM's own tool-call loop was ruled out.
import type { CellValue, ColumnMeta } from '../../../shared/types';
import type { TransferConfig, TransferEvent } from '../../../shared/transfer-types';
import { requireConnection } from '../pool';
import { createBulkWriter } from './bulkWriter';
import {
  buildCountQuery,
  buildCreateTable,
  buildKeysetSelect,
  buildPagedSelect,
  formatLiteral,
  quoteIdentifier,
} from './sqlDialect';
import { genericTypeFromSource, type GenericColumnType } from './typeMapping';

// Rows per SELECT/write round trip. Large enough that a multi-million-row
// table doesn't take a network round trip per row, small enough that one
// batch stays a reasonable size for every write mechanism in ./bulkWriter.ts
// — including the literal-SQL-text fallback, where this is also how many
// rows land in one INSERT statement.
const BATCH_SIZE = 500;

// Generic types a primary key could plausibly be, for which "greater than"
// is a meaningful, index-usable ordering every dialect agrees on — what
// keyset pagination below needs. A boolean/json/binary PK is a vanishingly
// rare (if not outright degenerate) case; OFFSET/LIMIT pagination is the
// fallback for those, not worth teaching a keyset comparison operator that
// may not even mean the same thing across dialects for such a column.
const KEYSET_ELIGIBLE_TYPES: ReadonlySet<GenericColumnType> = new Set([
  'integer',
  'bigint',
  'float',
  'decimal',
  'string',
  'date',
  'timestamp',
  'time',
  'uuid',
]);

export type EmitTransferFn = (event: TransferEvent) => void;

export async function runTransfer(
  transferId: string,
  config: TransferConfig,
  emit: EmitTransferFn,
  signal?: AbortSignal,
): Promise<void> {
  const start = performance.now();
  try {
    if (config.sourceConnectionId === config.destConnectionId && config.sourceTable === config.destTable) {
      throw new Error('Source and destination are the same table — nothing to transfer.');
    }

    // Throws a clear "No active connection" error (see pool.ts's
    // requireConnection) if either side isn't already connected — both the
    // renderer (TransferModal's Run handler) and agent.ts (only offering
    // proposeTransfer when request.secondary is present) are responsible for
    // making sure that's true before ever reaching here, same convention
    // query.ts/schema.ts already rely on.
    const source = requireConnection(config.sourceConnectionId);
    const dest = requireConnection(config.destConnectionId);

    const sourceSchema = await source.driver.getSchema(source.handle);
    const sourceTable =
      sourceSchema.tables.find((t) => t.name === config.sourceTable) ??
      sourceSchema.views.find((t) => t.name === config.sourceTable);
    if (!sourceTable) {
      throw new Error(`Source table '${config.sourceTable}' was not found.`);
    }

    if (signal?.aborted) {
      emit({ type: 'canceled', transferId });
      return;
    }

    const destSchema = await dest.driver.getSchema(dest.handle);
    let destTableMeta = destSchema.tables.find((t) => t.name === config.destTable);

    if (!destTableMeta) {
      if (!config.createTableIfNotExists) {
        throw new Error(
          `Destination table '${config.destTable}' does not exist. Enable "Create table if it doesn't exist" or create it first.`,
        );
      }
      const createColumns = sourceTable.columns.map((c) => ({
        name: c.name,
        type: genericTypeFromSource(source.driver.id, c.dataType),
      }));
      const ddl = buildCreateTable(dest.driver.id, config.destTable, createColumns);
      await dest.driver.runQuery(dest.handle, ddl, signal);
      emit({ type: 'table-created', transferId, ddl });

      // Re-read rather than assume the DDL round-tripped byte-for-byte —
      // the column types actually used below come from the destination's
      // own catalog (case included), not from what we asked it to create.
      const refreshed = await dest.driver.getSchema(dest.handle);
      destTableMeta = refreshed.tables.find((t) => t.name === config.destTable);
      if (!destTableMeta) {
        throw new Error(`Created '${config.destTable}' but could not read it back from the destination schema.`);
      }
    }

    if (signal?.aborted) {
      emit({ type: 'canceled', transferId });
      return;
    }

    // Matches source columns to destination columns by name, case-
    // insensitively (some destination drivers normalize identifier case —
    // e.g. Oracle's default-uppercase, even though this engine's own CREATE
    // TABLE always quotes to preserve the source's exact case). A source
    // column with no destination counterpart is skipped rather than failing
    // the whole transfer — lets a transfer into a narrower pre-existing
    // table (fewer columns than the source) still work.
    const destColumnByLowerName = new Map<string, ColumnMeta>(
      destTableMeta.columns.map((c) => [c.name.toLowerCase(), c]),
    );
    const sourceSelectColumns: string[] = [];
    const insertColumns: string[] = [];
    const insertColumnTypes: GenericColumnType[] = [];
    for (const col of sourceTable.columns) {
      const destCol = destColumnByLowerName.get(col.name.toLowerCase());
      if (!destCol) continue;
      sourceSelectColumns.push(col.name);
      insertColumns.push(destCol.name);
      insertColumnTypes.push(genericTypeFromSource(dest.driver.id, destCol.dataType));
    }
    if (insertColumns.length === 0) {
      throw new Error(`No column in '${config.sourceTable}' matches any column in '${config.destTable}'.`);
    }

    // Keyset ("seek method") pagination is the preferred strategy whenever
    // the source table has a single-column primary key of a comparable type
    // (see KEYSET_ELIGIBLE_TYPES and buildKeysetSelect's own header) — it
    // seeks directly to the next page via the PK's own index instead of
    // OFFSET/LIMIT's re-scan-and-discard behavior, which degrades badly
    // (toward O(n²) over a full table) the further paging gets. A composite
    // PK or no PK at all falls back to OFFSET/LIMIT ordered by every PK
    // column, or the portable "ORDER BY 1" (valid SQL-92) when there's no PK
    // to order by; a no-PK table with many ties on its first column can in
    // principle see a row duplicated or skipped across page boundaries, an
    // accepted limitation rather than requiring every source table to
    // declare a full-row tiebreaker.
    const pkColumns = sourceTable.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
    const orderByExpr =
      pkColumns.length > 0 ? pkColumns.map((name) => quoteIdentifier(source.driver.id, name)).join(', ') : '1';

    const singlePkColumn = pkColumns.length === 1 ? sourceTable.columns.find((c) => c.name === pkColumns[0]) : undefined;
    const pkGenericType = singlePkColumn ? genericTypeFromSource(source.driver.id, singlePkColumn.dataType) : null;
    const pkSelectIndex = singlePkColumn ? sourceSelectColumns.indexOf(singlePkColumn.name) : -1;
    // Also requires the PK column to actually be one of the columns being
    // copied (pkSelectIndex >= 0) — if it was excluded because the
    // destination has no matching column, there's no fetched value to seek
    // from, so this falls back to OFFSET/LIMIT same as the no-PK case.
    const useKeyset = singlePkColumn !== undefined && pkGenericType !== null && KEYSET_ELIGIBLE_TYPES.has(pkGenericType) && pkSelectIndex >= 0;

    let totalRows: number | null = null;
    try {
      const countResult = await source.driver.runQuery(
        source.handle,
        buildCountQuery(source.driver.id, config.sourceTable, config.whereClause),
        signal,
      );
      const raw = countResult.rows[0]?.[0];
      totalRows = raw === null || raw === undefined ? null : Number(raw);
    } catch {
      // Non-fatal — an unusable WHERE clause or a permissions quirk on the
      // COUNT itself shouldn't block the actual copy; progress just reports
      // rowsCopied with no known total instead.
      totalRows = null;
    }

    emit({ type: 'started', transferId, totalRows });

    // One writer for the whole transfer, not one per batch — createBulkWriter
    // just picks and closes over the right driver-native mechanism (see
    // ./bulkWriter.ts), no reason to redo that dispatch on every iteration.
    const destWriter = createBulkWriter(dest.driver.id, dest.handle);

    let offset = 0;
    let afterValue: CellValue | null = null;
    let rowsCopied = 0;
    for (;;) {
      if (signal?.aborted) {
        emit({ type: 'canceled', transferId });
        return;
      }

      const selectSql = useKeyset
        ? buildKeysetSelect(
            source.driver.id,
            config.sourceTable,
            sourceSelectColumns,
            config.whereClause,
            singlePkColumn!.name,
            afterValue === null ? null : formatLiteral(source.driver.id, afterValue, pkGenericType!),
            BATCH_SIZE,
          )
        : buildPagedSelect(
            source.driver.id,
            config.sourceTable,
            sourceSelectColumns,
            config.whereClause,
            orderByExpr,
            BATCH_SIZE,
            offset,
          );
      const page = await source.driver.runQuery(source.handle, selectSql, signal);
      if (page.rows.length === 0) break;

      await destWriter.insertBatch(config.destTable, insertColumns, insertColumnTypes, page.rows);

      rowsCopied += page.rows.length;
      if (useKeyset) {
        afterValue = page.rows[page.rows.length - 1][pkSelectIndex];
      } else {
        offset += page.rows.length;
      }
      emit({ type: 'progress', transferId, rowsCopied, totalRows });

      if (page.rows.length < BATCH_SIZE) break; // short page — that was the last one
    }

    emit({ type: 'done', transferId, rowsCopied, elapsedMs: Math.round(performance.now() - start) });
  } catch (err) {
    if (signal?.aborted) {
      emit({ type: 'canceled', transferId });
      return;
    }
    emit({ type: 'error', transferId, message: err instanceof Error ? err.message : String(err) });
  }
}
