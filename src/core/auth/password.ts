import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { HttpError } from './http-error.ts'

const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/

export function assertPasswordPolicy(password: string): void {
  if (!PASSWORD_POLICY.test(password)) {
    throw new HttpError(
      400,
      'palavra-passe fraca: precisa de pelo menos 8 caracteres, com maiúscula, minúscula, dígito e símbolo',
    )
  }
}

// Primeira palavra-passe temporária: Manso#NNNN, diferente por pessoa, válida
// 7 dias e com troca obrigatória no primeiro acesso. Só o hash se guarda.
export const TEMPORARY_PASSWORD_DAYS = 7
const TEMPORARY_PASSWORD = /^Manso#\d{4}$/

export function formatTemporaryPassword(digits: number): string {
  if (!Number.isInteger(digits) || digits < 0 || digits > 9999) {
    throw new HttpError(400, 'palavra-passe temporária inválida')
  }
  return `Manso#${String(digits).padStart(4, '0')}`
}

export function generateTemporaryPassword(): string {
  return formatTemporaryPassword(randomInt(0, 10000))
}

export function isTemporaryPasswordShape(password: string): boolean {
  return TEMPORARY_PASSWORD.test(password)
}

export function temporaryPasswordExpiry(now = new Date()): Date {
  return new Date(now.getTime() + TEMPORARY_PASSWORD_DAYS * 24 * 60 * 60 * 1000)
}

export function isTemporaryPasswordExpired(expiresAt: Date | string | null, now = new Date()): boolean {
  if (!expiresAt) return false
  const expiry = expiresAt instanceof Date ? expiresAt : new Date(expiresAt)
  return Number.isNaN(expiry.getTime()) || expiry.getTime() <= now.getTime()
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
