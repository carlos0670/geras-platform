export const LOGO_MAX_BYTES = 2 * 1024 * 1024

export const LOGO_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export type LogoMime = (typeof LOGO_MIME_TYPES)[number]

const EXTENSION: Record<LogoMime, 'png' | 'jpg' | 'webp'> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export type LogoPayload =
  | { ok: true; buffer: Buffer; mimeType: LogoMime; extension: 'png' | 'jpg' | 'webp' }
  | { ok: false; message: string }

export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map((part) => Number(part))
  if (!year || !month || !day) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function isHm(value: string): boolean {
  if (!/^\d{2}:\d{2}$/.test(value)) return false
  const [hour, minute] = value.split(':').map((part) => Number(part))
  return hour !== undefined && minute !== undefined && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
}

export function visitHoursAreOrdered(start: string, end: string): boolean {
  return start < end
}

export function isLogoMime(value: string): value is LogoMime {
  return (LOGO_MIME_TYPES as readonly string[]).includes(value)
}

export function logoFileName(originalName: string): string {
  const base = originalName.trim().split(/[/\\]/).pop()?.replace(/[\u0000-\u001f]/g, '').trim() ?? ''
  return (base || 'logo').slice(0, 180)
}

function matchesMagic(mimeType: LogoMime, buffer: Buffer): boolean {
  if (mimeType === 'image/png') {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  }
  if (mimeType === 'image/jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  }
  return (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  )
}

export function inspectLogo(base64Data: string, mimeType: string): LogoPayload {
  if (!isLogoMime(mimeType)) {
    return { ok: false, message: 'O logotipo tem de ser PNG, JPEG ou WebP.' }
  }
  const cleaned = base64Data.trim().replace(/^data:[^,]+,/, '').replace(/\s/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    return { ok: false, message: 'Logotipo inválido.' }
  }
  const buffer = Buffer.from(cleaned, 'base64')
  if (buffer.length === 0) return { ok: false, message: 'Ficheiro de logotipo vazio.' }
  if (buffer.length > LOGO_MAX_BYTES) return { ok: false, message: 'O logotipo não pode exceder 2 MB.' }
  if (!matchesMagic(mimeType, buffer)) {
    return { ok: false, message: 'O ficheiro não corresponde ao tipo de imagem indicado.' }
  }
  return { ok: true, buffer, mimeType, extension: EXTENSION[mimeType] }
}
