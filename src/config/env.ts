import { z } from 'zod'

const envSchema = z
  .object({
    DATABASE_URL: z.string().min(1, 'DATABASE_URL em falta'),
    APP_ENV: z.enum(['development', 'test', 'production']).default('development'),
    ENABLE_DEV_AUTH: z.string().default(''),
    STORAGE_DRIVER: z.enum(['local', 's3', 'r2']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default(''),
    SECRETS_MASTER_KEY: z.string().default(''),
  })
  .superRefine((value, ctx) => {
    if (value.ENABLE_DEV_AUTH === 'true' && value.APP_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['ENABLE_DEV_AUTH'],
        message: 'ENABLE_DEV_AUTH=true é recusado quando APP_ENV=production',
      })
    }
    if (value.SECRETS_MASTER_KEY.length > 0) {
      const bytes = Buffer.from(value.SECRETS_MASTER_KEY, 'base64')
      if (bytes.length !== 32) {
        ctx.addIssue({
          code: 'custom',
          path: ['SECRETS_MASTER_KEY'],
          message: 'SECRETS_MASTER_KEY tem de ser 32 bytes em base64',
        })
      }
    }
  })

export type AppEnvName = 'development' | 'test' | 'production'
export type StorageDriver = 'local' | 's3' | 'r2'

export type AppEnv = {
  databaseUrl: string
  appEnv: AppEnvName
  enableDevAuth: boolean
  storageDriver: StorageDriver
  storageLocalDir: string
  secretsMasterKey: Buffer | null
}

let cached: AppEnv | undefined

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  if (source === process.env && cached) return cached

  const parsed = envSchema.safeParse({
    DATABASE_URL: source.DATABASE_URL?.trim() ?? '',
    APP_ENV: blankToUndefined(source.APP_ENV),
    ENABLE_DEV_AUTH: source.ENABLE_DEV_AUTH ?? '',
    STORAGE_DRIVER: blankToUndefined(source.STORAGE_DRIVER),
    STORAGE_LOCAL_DIR: source.STORAGE_LOCAL_DIR?.trim() ?? '',
    SECRETS_MASTER_KEY: source.SECRETS_MASTER_KEY?.trim() ?? '',
  })
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join('; '))
  }

  const secretsMasterKey =
    parsed.data.SECRETS_MASTER_KEY.length > 0
      ? Buffer.from(parsed.data.SECRETS_MASTER_KEY, 'base64')
      : null

  const env: AppEnv = {
    databaseUrl: parsed.data.DATABASE_URL,
    appEnv: parsed.data.APP_ENV,
    enableDevAuth: parsed.data.ENABLE_DEV_AUTH === 'true',
    storageDriver: parsed.data.STORAGE_DRIVER,
    storageLocalDir: parsed.data.STORAGE_LOCAL_DIR || 'var/storage',
    secretsMasterKey,
  }
  if (source === process.env) cached = env
  return env
}

export function resetEnvCache(): void {
  cached = undefined
}
