import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// VERSION at the repository root is the one version number. The bundle bakes a
// copy in so the UI can compare what it is running against what its server
// reports — a partial upgrade shows up as a mismatch instead of unexplained
// behaviour.
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const appVersion = readFileSync(join(repoRoot, 'VERSION'), 'utf8').trim()

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  server: {
    port: process.env.VITE_DEV_PORT ? Number(process.env.VITE_DEV_PORT) : 3070,
    host: '0.0.0.0',
    proxy: {
      '/api/': {
        target: process.env.VITE_API_PROXY || 'http://localhost:3071',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
