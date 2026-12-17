import type { RelationalStoreAdapter } from "./store-contracts";

/** Neon serverless Postgres binding — implements {@link RelationalStoreAdapter}. */
export interface NeonAdapter extends RelationalStoreAdapter {}
