// Re-exports the shared main<->renderer IPC contract (src/shared/types.ts)
// under the path every component already imports from
// (../lib/types / ../../lib/types) — keeps the ported components unchanged.
export type {
  CellValue,
  Chat,
  ChatTurn,
  ColumnMeta,
  ConnectionConfig,
  ConnectionInput,
  DriverId,
  LastQueryResultSummary,
  QueryResult,
  SavedConnection,
  SavedQuery,
  SchemaSnapshot,
  SshTunnelConfig,
  TableMeta,
} from '../../../shared/types';

export type { ActiveAiModel, AiModelOption, AiProviderId } from '../../../shared/aiModels';
export { AI_PROVIDER_LABEL } from '../../../shared/aiModels';

export type { TransferConfig, TransferEvent } from '../../../shared/transfer-types';
