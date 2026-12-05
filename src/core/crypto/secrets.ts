import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { loadEnv } from '../../config/env.ts'

export type SealedSecret = {
  secrets_ciphertext: Buffer
  secrets_iv: Buffer
  secrets_auth_tag: Buffer
  secrets_hint: string
}

export type SecretForUi = {
  secrets_hint: string
}

export function requireSecretsKey(): Buffer {
  const key = loadEnv().secretsMasterKey
  if (!key) throw new Error('SECRETS_MASTER_KEY em falta')
  return key
}

export function sealSecret(plaintext: string, key: Buffer = requireSecretsKey()): SealedSecret {
  // ADR-0005: AES-256-GCM. A UI fica-se pelo hint dos últimos 4 caracteres.
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const secrets_ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    secrets_ciphertext,
    secrets_iv: iv,
    secrets_auth_tag: cipher.getAuthTag(),
    secrets_hint: plaintext.slice(-4),
  }
}

export function openSecret(
  sealed: Pick<SealedSecret, 'secrets_ciphertext' | 'secrets_iv' | 'secrets_auth_tag'>,
  key: Buffer = requireSecretsKey(),
): string {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.secrets_iv)
  decipher.setAuthTag(sealed.secrets_auth_tag)
  return Buffer.concat([decipher.update(sealed.secrets_ciphertext), decipher.final()]).toString('utf8')
}

export function secretForUi(sealed: Pick<SealedSecret, 'secrets_hint'>): SecretForUi {
  // ADR-0005: a resposta de leitura não leva o claro nem a chave.
  return { secrets_hint: sealed.secrets_hint }
}
