import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const vitePkgPath = require.resolve('vite/package.json')
const viteBin = resolve(dirname(vitePkgPath), 'bin/vite.js')

const args = process.argv.slice(2)
const env: NodeJS.ProcessEnv = { ...process.env }
let index = 0

for (; index < args.length; index += 1) {
  const arg = args[index] ?? ''
  if (arg === '--') {
    index += 1
    break
  }
  const match = arg.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
  if (!match) break
  const key = match[1]
  const value = match[2] ?? ''
  if (key) env[key] = value
}

const viteArgs = args.slice(index)
const child = spawn(process.execPath, [viteBin, ...viteArgs], {
  stdio: 'inherit',
  env,
})

const forwardSignal = (signal: NodeJS.Signals) => {
  if (!child.killed) child.kill(signal)
}

process.on('SIGINT', forwardSignal)
process.on('SIGTERM', forwardSignal)

child.on('error', (error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})

child.on('exit', (code, signal) => {
  process.off('SIGINT', forwardSignal)
  process.off('SIGTERM', forwardSignal)
  process.exit(code ?? (signal ? 1 : 0))
})
