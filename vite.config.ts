import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, loadEnv as loadViteEnv } from 'vite'
import { loadEnv } from './src/config/env.ts'

export function resolveQaBuildConfig(input: {
  command: 'build' | 'serve'
  explicitBuildQa: string | undefined
  env: NodeJS.ProcessEnv
}): { buildQaLayer: boolean } {
  const buildQaLayer =
    input.command === 'build'
      ? input.explicitBuildQa === 'true'
      : (input.explicitBuildQa ?? input.env.BUILD_QA_LAYER) === 'true'
  const appEnv = input.env.APP_ENV?.trim() || 'development'
  if (appEnv === 'production' && buildQaLayer) {
    // ADR-0011: build de produção nunca pode incluir a camada de QA.
    throw new Error('BUILD_QA_LAYER=true é recusado quando APP_ENV=production')
  }
  return { buildQaLayer }
}

export default defineConfig(({ command, mode }) => {
  const explicitBuildQa = process.env.BUILD_QA_LAYER
  const fromFile = loadViteEnv(mode, process.cwd(), '')
  for (const [key, value] of Object.entries(fromFile)) {
    if (command === 'build' && key === 'BUILD_QA_LAYER') continue
    if (process.env[key] === undefined) process.env[key] = value
  }
  const { buildQaLayer } = resolveQaBuildConfig({
    command,
    explicitBuildQa,
    env: process.env,
  })
  if (command === 'serve' || process.env.DATABASE_URL?.trim()) {
    const env = loadEnv()
    if (env.appEnv === 'production' && buildQaLayer) {
      // ADR-0011: build de produção nunca pode incluir a camada de QA.
      throw new Error('BUILD_QA_LAYER=true é recusado quando APP_ENV=production')
    }
  } else if (process.env.APP_ENV?.trim() === 'production' && process.env.ENABLE_DEV_AUTH === 'true') {
    throw new Error('ENABLE_DEV_AUTH=true é recusado quando APP_ENV=production')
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
