import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, loadEnv as loadViteEnv } from 'vite'
import { loadEnv } from './src/config/env.ts'

export default defineConfig(({ mode }) => {
  const fromFile = loadViteEnv(mode, process.cwd(), '')
  for (const [key, value] of Object.entries(fromFile)) {
    if (process.env[key] === undefined) process.env[key] = value
  }
  const env = loadEnv()
  const buildQaLayer = process.env.BUILD_QA_LAYER === 'true'
  if (env.appEnv === 'production' && buildQaLayer) {
    // ADR-0011: build de produção nunca pode incluir a camada de QA.
    throw new Error('BUILD_QA_LAYER=true é recusado quando APP_ENV=production')
  }
  return {
    define: {
      __BUILD_QA_LAYER__: JSON.stringify(buildQaLayer),
    },
    server: {
      port: 3000,
    },
    resolve: {
      tsconfigPaths: true,
    },
    plugins: [
      tailwindcss(),
      tanstackStart(),
      viteReact(),
    ],
  }
})
