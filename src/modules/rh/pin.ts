import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../../core/auth/http-error.ts'

// PIN escolhido pelo colaborador: 4 dígitos, como sempre.
// PIN por defeito (primeira entrada): iniciais + ano de nascimento, ex. MS1985.
const OWN_PIN = /^\d{4}$/
const DEFAULT_PIN = /^[A-Z]{2}\d{4}$/

export function normalizePdaPin(pin: string): string {
  const text = pin.trim()
  return /^[A-Za-z]{2}\d{4}$/.test(text) ? text.toUpperCase() : text
}

export function isOwnPdaPin(pin: string): boolean {
  return OWN_PIN.test(pin)
}

export function isDefaultPdaPin(pin: string): boolean {
  return DEFAULT_PIN.test(normalizePdaPin(pin))
}

function scryptKey(pin: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin, salt, 64, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

async function seal(pin: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16).toString('base64')
  const derived = await scryptKey(pin, salt)
  return { hash: derived.toString('base64'), salt }
}

export async function hashPdaPin(pin: string): Promise<{ hash: string; salt: string }> {
  if (!isOwnPdaPin(pin)) throw new HttpError(400, 'o PIN tem 4 dígitos')
  return seal(pin)
}

export async function hashDefaultPdaPin(pin: string): Promise<{ hash: string; salt: string }> {
  const normalized = normalizePdaPin(pin)
  if (!DEFAULT_PIN.test(normalized)) throw new HttpError(400, 'PIN por defeito inválido')
  return seal(normalized)
}

export async function verifyPdaPinSecret(pin: string, pinHash: string, pinSalt: string): Promise<boolean> {
  const normalized = normalizePdaPin(pin)
  if (!OWN_PIN.test(normalized) && !DEFAULT_PIN.test(normalized)) return false
  const derived = await scryptKey(normalized, pinSalt)
  const expected = Buffer.from(pinHash, 'base64')
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}
