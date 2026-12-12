// Vitest runs outside a React Server Component context, where the real
// `server-only` package throws on import. Alias it to this empty module so
// server modules can be unit tested.
export {};
