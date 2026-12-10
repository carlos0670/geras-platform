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
  loadEnv()
  return {
    define: {
      __BUILD_QA_LAYER__: JSON.stringify(process.env.BUILD_QA_LAYER === 'true'),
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
