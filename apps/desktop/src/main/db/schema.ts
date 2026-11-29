// Thin driver-agnostic dispatcher — see src/main/db/drivers/ for the actual
// per-driver information_schema / pragma queries.
import type { SchemaSnapshot } from '../../shared/types';
import { requireConnection } from './pool';

export async function getSchema(connectionId: string): Promise<SchemaSnapshot> {
  const { driver, handle } = requireConnection(connectionId);
  return driver.getSchema(handle);
}
