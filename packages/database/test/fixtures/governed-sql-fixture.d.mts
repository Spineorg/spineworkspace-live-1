import type { DatabaseSync } from 'node:sqlite'
import type { GovernedExecutionStore } from '../../src/governed-execution'
export function openGovernedSqlFixture(filename: string, options: { Store: new (driver: any) => GovernedExecutionStore; receiptForeignKey?: boolean; beforeQuery?: (query: { sql: string; rowsAsArray?: boolean }, params: unknown[]) => Promise<void> }): { db: DatabaseSync; commands: {sql: string; params: unknown[]}[]; store: GovernedExecutionStore; close(): void }
