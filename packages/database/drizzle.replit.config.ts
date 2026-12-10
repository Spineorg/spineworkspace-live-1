import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './src/replit-schema.ts',
  out: './migrations/replit',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL || '' },
  verbose: false,
  strict: true,
})
