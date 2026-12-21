import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const allowedDependencies = new Set([
  'react',
  'react-dom',
  '@tanstack/react-router',
  '@tanstack/react-start',
  'tailwindcss',
  '@tailwindcss/vite',
  'pg',
  'zod',
  'lucide-react',
  'typescript',
  '@types/node',
  '@types/react',
  '@types/react-dom',
  '@types/pg',
  '@vitejs/plugin-react',
  'vite',
  '@fontsource/ibm-plex-sans',
])

const rawColor =
  /\b(?:bg|text|border|ring|fill|stroke|from|to|via)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b/

function walk(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry)
    const info = statSync(full)
    if (info.isDirectory()) files.push(...walk(full))
    else files.push(full)
  }
  return files
}

function rel(file: string): string {
  return file.slice(root.length + 1)
}

function moduleName(file: string): string | undefined {
  return rel(file).match(/^src\/modules\/([^/]+)\//)?.[1]
}

function isTemplateSeedComment(line: string): boolean {
  const trimmed = line.trim()
  const comment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')
  return comment && /seed/i.test(line) && /template/i.test(line)
}

export function checkBoundaries(): string[] {
  const problems: string[] = []
  const srcFiles = walk(resolve(root, 'src'))

  for (const file of srcFiles) {
    const text = readFileSync(file, 'utf8')
    if (/[/\\]src[/\\]ui[/\\]/.test(file) && !file.replaceAll('\\', '/').endsWith('/src/ui/AppShell.tsx')) {
      const specs = text.matchAll(/(?:import|export)(?:\s+[^'";]*?\s+from)?\s*['"]([^'"]+)['"]/g)
      for (const match of specs) {
        const spec = match[1] ?? ''
        const resolved = (spec.startsWith('.') ? resolve(dirname(file), spec) : spec).replaceAll('\\', '/')
        if (/\/src\/modules\//.test(resolved) || resolved.includes('/modules/')) {
          problems.push(`${rel(file)} importa módulo ${spec} a partir de src/ui/`)
        }
      }
    }
    const sourceModule = moduleName(file)
    if (sourceModule) {
      const specs = text.matchAll(/(?:import|export)(?:\s+[^'";]*?\s+from)?\s*['"]([^'"]+)['"]/g)
      for (const match of specs) {
        const spec = match[1] ?? ''
        const resolved = (spec.startsWith('.') ? resolve(dirname(file), spec) : spec).replaceAll('\\', '/')
        const repoTarget = /repo(?:\.ts)?$/.test(spec)
          ? resolved.match(/modules\/([^/]+)\/repo(?:\.ts)?$/)?.[1]
          : undefined
        if (repoTarget && repoTarget !== sourceModule) {
          problems.push(`${rel(file)} importa repo.ts de ${repoTarget}`)
        }
        const routeTarget = resolved.match(/modules\/([^/]+)\/routes(?:\/|$)/)?.[1]
        if (routeTarget && routeTarget !== sourceModule) {
          problems.push(`${rel(file)} importa routes/ de ${routeTarget}`)
        }
      }
    }
    if (text.includes('getWorkspace')) problems.push(`${rel(file)} contém getWorkspace`)
    const lines = text.split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      if (isTemplateSeedComment(line)) continue
      if (/role\s*===/.test(line) || /job_function\s*===/.test(line)) {
        problems.push(`${rel(file)}:${index + 1} compara role ou job_function`)
      }
    }
    if (file.endsWith('.tsx') || file.endsWith('.css')) {
      const found = text.match(rawColor)
      if (found) problems.push(`${rel(file)} usa cor Tailwind crua ${found[0]}`)
    }
  }

  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  for (const name of [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]) {
    if (!allowedDependencies.has(name)) problems.push(`dependência fora da lista: ${name}`)
  }

  const schema = readFileSync(resolve(root, 'docs/SCHEMA.sql'))
  const migration = readFileSync(resolve(root, 'db/migrations/0001_initial.sql'))
  if (!schema.equals(migration)) problems.push('db/migrations/0001_initial.sql difere de docs/SCHEMA.sql')

  return problems
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const problems = checkBoundaries()
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exit(1)
  }
  console.log('fronteiras ok')
}
