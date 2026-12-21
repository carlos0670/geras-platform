import { consumePasswordLink } from '../src/core/auth/password-link.ts'
import { closePool } from '../src/core/db/index.ts'

const tokenFlag = process.argv.indexOf('--token')
const passwordFlag = process.argv.indexOf('--password')
const token = tokenFlag >= 0 ? process.argv[tokenFlag + 1] : undefined
const password = passwordFlag >= 0 ? process.argv[passwordFlag + 1] : undefined
if (!token || !password) {
  console.error('uso: scripts/set-password.ts --token TOKEN --password PALAVRA_PASSE')
  process.exit(1)
}

await consumePasswordLink(token, password)
console.log('palavra-passe definida')
await closePool()
