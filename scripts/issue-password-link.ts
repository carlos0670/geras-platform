import { issueInitialPasswordLink } from '../src/core/auth/password-link.ts'
import { closePool } from '../src/core/db/index.ts'

const token = await issueInitialPasswordLink()
console.log(`password_link token (uma vez): ${token}`)
await closePool()
