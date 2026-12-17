import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'

export default defineConfig({
  base: process.env.WORKSPACE_DEV_BASE ?? '/',
  plugins: [react()],
  resolve: { alias: { '@contracts': path.resolve(__dirname, '../../contracts') } },
  server: {
    host: '0.0.0.0',
    port: 3002,
    strictPort: true,
    allowedHosts: true,
  },
  build: { outDir: 'dist' },
})
