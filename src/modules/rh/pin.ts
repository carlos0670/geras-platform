import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../../core/auth/http-error.ts'

function scryptKey(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

export async function hashPdaPin(pin: string): Promise<{ hash: string; salt: string }> {
  if (!/^\d{4}$/.test(pin)) throw new HttpError(400, 'o PIN tem 4 dígitos')
  const salt = randomBytes(16).toString('base64')
  const derived = await scryptKey(pin, salt)
  return { hash: derived.toString('base64'), salt }
}

export async function verifyPdaPinSecret(pin: string, pinHash: string, pinSalt: string): Promise<boolean> {
  if (!/^\d{4}$/.test(pin)) return false
  const derived = await scryptKey(pin, pinSalt)
  const expected = Buffer.from(pinHash, 'base64')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}
