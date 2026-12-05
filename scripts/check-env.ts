import { loadEnv } from '../src/config/env.ts'

function assertThrows(label: string, source: NodeJS.ProcessEnv): void {
  try {
    loadEnv(source)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.log(`${label}: recusado (${message})`)
    return
  }
  throw new Error(`${label}: devia recusar`)
}

assertThrows('sem DATABASE_URL', { APP_ENV: 'development' })
assertThrows('dev auth em production', {
  DATABASE_URL: 'postgresql://geras:geras@127.0.0.1:5432/geras',
  APP_ENV: 'production',
  ENABLE_DEV_AUTH: 'true',
})
assertThrows('driver desconhecido', {
  DATABASE_URL: 'postgresql://geras:geras@127.0.0.1:5432/geras',
  STORAGE_DRIVER: 'disk',
})

const production = loadEnv({
  DATABASE_URL: 'postgresql://geras:geras@127.0.0.1:5432/geras',
  APP_ENV: 'production',
  ENABLE_DEV_AUTH: 'false',
  STORAGE_DRIVER: 's3',
})
if (production.enableDevAuth) throw new Error('ENABLE_DEV_AUTH=false não abre o modo dev')
if (production.storageDriver !== 's3') throw new Error('STORAGE_DRIVER=s3 devia ser aceite')

const omitted = loadEnv({
  DATABASE_URL: 'postgresql://geras:geras@127.0.0.1:5432/geras',
})
if (omitted.enableDevAuth) throw new Error('ENABLE_DEV_AUTH omisso devia ser falso')
if (omitted.storageDriver !== 'local') throw new Error('STORAGE_DRIVER omisso devia ser local')
if (omitted.appEnv !== 'development') throw new Error('APP_ENV omisso devia ser development')

const key = Buffer.alloc(32, 7).toString('base64')
const withKey = loadEnv({
  DATABASE_URL: 'postgresql://geras:geras@127.0.0.1:5432/geras',
  SECRETS_MASTER_KEY: key,
})
if (withKey.secretsMasterKey?.length !== 32) throw new Error('chave de 32 bytes devia ser aceite')

console.log('env ok')
