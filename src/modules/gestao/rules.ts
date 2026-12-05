import { HttpError } from '../../core/auth/http-error.ts'
import { roomStatuses, type HolidayScope, type LogoUpload, type RoomStatus } from './schemas.ts'

const MAX_LOGO_BYTES = 1_500_000

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function matchesMagic(mimeType: LogoUpload['mimeType'], bytes: Buffer): boolean {
  if (mimeType === 'image/png') return bytes.length >= PNG.length && bytes.subarray(0, PNG.length).equals(PNG)
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

export function normalizeHex(value: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) throw new HttpError(400, 'cor inválida')
  return value.toLowerCase()
}

export function assertIsoDate(value: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new HttpError(400, 'data inválida')
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new HttpError(400, 'data inválida')
  }
}

export function assertVisitWindow(start: string, end: string): void {
  if (start >= end) throw new HttpError(400, 'horário de visitas inválido')
}

export function blankToNull(value: string): string | null {
  return value === '' ? null : value
}

export function decodeLogo(input: LogoUpload): { bytes: Buffer; extension: 'png' | 'jpg' | 'webp' } {
  const canonical = Buffer.from(input.contentBase64, 'base64').toString('base64').replace(/=+$/, '')
  if (canonical !== input.contentBase64.replace(/=+$/, '')) throw new HttpError(400, 'logótipo inválido')
  const bytes = Buffer.from(input.contentBase64, 'base64')
  if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) throw new HttpError(400, 'logótipo inválido')
  if (!matchesMagic(input.mimeType, bytes)) throw new HttpError(400, 'logótipo inválido')
  const extension = input.mimeType === 'image/png' ? 'png' : input.mimeType === 'image/jpeg' ? 'jpg' : 'webp'
  const originalName = input.originalName.replace(/[/\\]/g, '').trim()
  if (!originalName) throw new HttpError(400, 'logótipo inválido')
  return { bytes, extension }
}

export function holidayScopeOrNull(value: string): HolidayScope | null {
  if (value === 'nacional' || value === 'municipal' || value === 'lar') return value
  return null
}

export function asRoomStatus(value: string): RoomStatus {
  if ((roomStatuses as readonly string[]).includes(value)) return value as RoomStatus
  throw new HttpError(400, 'dados inválidos')
}

// ADR-0005: dinheiro é um inteiro em cêntimos. Recusa float, negativo e valores fora de inteiro seguro.
export function assertCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'valor inválido')
  return value
}

export function assertTaxRateBps(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10000) throw new HttpError(400, 'taxa inválida')
  return value
}

export function centsFromDb(value: string | number): number {
  if (typeof value === 'number') return assertCents(value)
  if (/^\d+$/.test(value)) return assertCents(Number(value))
  throw new HttpError(400, 'valor inválido')
}

// Piso cujo tipo tem allows_residents = false nunca admite alojamento de utentes.
export function assertResidentLodging(allowsResidents: boolean, capacity: number, status: string): void {
  asRoomStatus(status)
  if (!allowsResidents && (capacity > 0 || status === 'ocupado')) {
    throw new HttpError(400, 'piso sem alojamento de utentes')
  }
}
