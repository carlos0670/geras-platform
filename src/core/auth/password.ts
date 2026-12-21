import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { HttpError } from './http-error.ts'

const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/

export function assertPasswordPolicy(password: string): void {
  if (!PASSWORD_POLICY.test(password)) {
    throw new HttpError(400, 'palavra-passe fraca')
  }
}

function scryptKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPassword(password: string): Promise<{ password_hash: string; password_salt: string }> {
  assertPasswordPolicy(password)
  const password_salt = randomBytes(16).toString('base64')
  const derived = await scryptKey(password, password_salt)
  return { password_hash: derived.toString('base64'), password_salt }
}

export async function verifyPassword(password: string, passwordHash: string, passwordSalt: string): Promise<boolean> {
  const derived = await scryptKey(password, passwordSalt)
  const expected = Buffer.from(passwordHash, 'base64')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}
