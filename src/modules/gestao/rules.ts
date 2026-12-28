import { assertLastAdminSurvives } from '../../core/auth/last-admin.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { isPermission, type Permission } from '../../core/rbac/permissions.ts'
import {
  clinicalNoteModes,
  deviceStatuses,
  integrationCategories,
  overtimeDestinations,
  roomStatuses,
  type ClinicalNoteMode,
  type DeviceStatus,
  type HolidayScope,
  type IntegrationCategory,
  type LogoUpload,
  type OvertimeDestination,
  type RoomStatus,
} from './schemas.ts'

export { assertPayrollCutoffDay, payrollWindow } from './cycle.ts'

const MAX_LOGO_BYTES = 1_500_000

function matchesMagic(mimeType: LogoUpload['mimeType'], bytes: Buffer): boolean {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (mimeType === 'image/png') return bytes.length >= png.length && bytes.subarray(0, png.length).equals(png)
  if (mimeType === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  return bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
}

export function normalizeHex(value: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) throw new HttpError(400, 'cor inválida')
  return value.toLowerCase()
}

export function normalizeInvoiceSeries(value: string): string {
  const series = value.trim().toUpperCase()
  if (!/^[A-Z0-9]{1,10}$/.test(series)) throw new HttpError(400, 'série de faturação inválida')
  return series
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

function assertWhole(value: number, min: number, max: number, message: string): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new HttpError(400, message)
  return value
}

export function assertClinicalMode(value: string): ClinicalNoteMode {
  if ((clinicalNoteModes as readonly string[]).includes(value)) return value as ClinicalNoteMode
  throw new HttpError(400, 'modo SOAP inválido')
}

export type VitalThresholds = {
  sysHigh: number
  sysLow: number
  diaHigh: number
  glucoseHigh: number
  glucoseLow: number
  tempHighTenths: number
}

export function assertVitalThresholds(input: VitalThresholds): VitalThresholds {
  assertWhole(input.sysHigh, 90, 250, 'limiar de tensão inválido')
  assertWhole(input.sysLow, 50, 140, 'limiar de tensão inválido')
  assertWhole(input.diaHigh, 50, 160, 'limiar de tensão inválido')
  if (input.sysHigh <= input.sysLow) throw new HttpError(400, 'limiar de tensão inválido')
  assertWhole(input.glucoseHigh, 100, 500, 'limiar de glicemia inválido')
  assertWhole(input.glucoseLow, 40, 120, 'limiar de glicemia inválido')
  if (input.glucoseHigh <= input.glucoseLow) throw new HttpError(400, 'limiar de glicemia inválido')
  assertWhole(input.tempHighTenths, 350, 420, 'limiar de temperatura inválido')
  return input
}

export function assertScaleRetroactiveDays(value: number): number {
  return assertWhole(value, 0, 31, 'dias retroativos inválidos')
}

export function assertAttendanceToleranceMin(value: number): number {
  return assertWhole(value, 0, 60, 'tolerância inválida')
}

const clock = /^([01]\d|2[0-3]):[0-5]\d$/

export function assertNightWindow(start: string, end: string): { start: string; end: string } {
  if (!clock.test(start) || !clock.test(end) || start === end) throw new HttpError(400, 'janela noturna inválida')
  return { start, end }
}

export function assertOvertimeDestination(value: string): OvertimeDestination {
  if ((overtimeDestinations as readonly string[]).includes(value)) return value as OvertimeDestination
  throw new HttpError(400, 'destino de horas extra inválido')
}

export function assertApproverRoleIds(ids: readonly string[]): string[] {
  const normalized = ids.map((id) => id.toLowerCase())
  if (new Set(normalized).size !== normalized.length) throw new HttpError(400, 'perfil repetido')
  return normalized
}

const OVERTIME_PERMISSION = 'rh.overtime.approve'
const SWAP_VIEW_ALL_PERMISSION = 'rh.swap.view_all'

export function assertRoleCode(code: string): string {
  if (!/^[a-z][a-z0-9_]{1,31}$/.test(code)) throw new HttpError(400, 'código de perfil inválido')
  return code
}

// As permissões rh.overtime.approve e rh.swap.view_all ficam na aba Clínica & RH. Aqui não se concedem nem se retiram.
export function assertEditablePermissions(values: readonly string[]): Permission[] {
  if (values.length > 80) throw new HttpError(400, 'permissão inválida')
  const normalized = values.map((value) => value.trim())
  if (new Set(normalized).size !== normalized.length) throw new HttpError(400, 'permissão repetida')
  const editable: Permission[] = []
  for (const value of normalized) {
    if (value === OVERTIME_PERMISSION || value === SWAP_VIEW_ALL_PERMISSION) continue
    if (!isPermission(value)) throw new HttpError(400, 'permissão inválida')
    editable.push(value)
  }
  return editable
}

const RBAC_MANAGE = 'config.rbac.manage'

export function assertLastAdminKeepsRbac(input: {
  roleCode: string
  nextCode: string
  adminRoleCount: number
  permissions: readonly string[]
}): void {
  const lastAdminStays = input.roleCode === 'admin' && input.nextCode === 'admin' && input.adminRoleCount <= 1
  if (!lastAdminStays) return
  if (input.permissions.includes(RBAC_MANAGE)) return
  // ADR-0003: sem esta permissão ninguém volta a gerir os acessos do lar.
  throw new HttpError(400, 'o último admin não pode perder a gestão de acessos')
}

export function assertAdminProfileRemains(input: {
  roleCode: string
  adminRoleCount: number
  nextCode: string
  removing: boolean
}): void {
  const targetIsActiveAdmin = input.roleCode === 'admin'
  const willRemainActiveAdmin = targetIsActiveAdmin && !input.removing && input.nextCode === 'admin'
  try {
    // ADR-0003: o último perfil admin não é removido nem deixa de ser admin.
    assertLastAdminSurvives({
      activeAdminCount: input.adminRoleCount,
      targetIsActiveAdmin,
      willRemainActiveAdmin,
    })
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'o último admin ativo não pode ser desativado nem perder o perfil admin'
    throw new HttpError(400, message)
  }
}

export function assertDeviceKind(value: string): 'pda' | 'attendance' {
  if (value === 'pda' || value === 'attendance') return value
  throw new HttpError(400, 'tipo de aparelho inválido')
}

export function assertDeviceStatus(value: string): DeviceStatus {
  if ((deviceStatuses as readonly string[]).includes(value)) return value as DeviceStatus
  throw new HttpError(400, 'estado do aparelho inválido')
}

const deviceTransitions: Record<DeviceStatus, readonly DeviceStatus[]> = {
  pending: ['authorized', 'refused'],
  authorized: ['revoked'],
  refused: [],
  revoked: [],
}

export function assertDeviceTransition(current: string, next: string): DeviceStatus {
  const from = assertDeviceStatus(current)
  const to = assertDeviceStatus(next)
  if (!deviceTransitions[from].includes(to)) throw new HttpError(400, 'estado do aparelho inválido')
  return to
}

export function assertIntegrationCategory(value: string): IntegrationCategory {
  if ((integrationCategories as readonly string[]).includes(value)) return value as IntegrationCategory
  throw new HttpError(400, 'integração inválida')
}

export function assertProvider(value: string): string {
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(value)) throw new HttpError(400, 'fornecedor inválido')
  return value
}

export function assertIntegrationSecret(value: string | undefined): string | null {
  if (value === undefined || value === '') return null
  if (value.length < 8 || value.length > 400 || value.trim() !== value || /\s/.test(value)) {
    throw new HttpError(400, 'chave inválida')
  }
  return value
}

const secretKey = /secret|password|token|credential|api_key|apikey|cipher|chave/

export function assertPublicConfig(config: Record<string, string>, secret: string | null): Record<string, string> {
  const keys = Object.keys(config)
  if (keys.length > 12) throw new HttpError(400, 'dados inválidos')
  const clean: Record<string, string> = {}
  for (const key of keys) {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || secretKey.test(key)) {
      throw new HttpError(400, 'o segredo não entra na configuração pública')
    }
    const item = config[key] ?? ''
    if (item.length > 200) throw new HttpError(400, 'dados inválidos')
    if (secret && item.includes(secret)) throw new HttpError(400, 'o segredo não entra na configuração pública')
    clean[key] = item
  }
  return clean
}

// Piso cujo tipo tem allows_residents = false nunca admite alojamento de utentes.
export function assertResidentLodging(allowsResidents: boolean, capacity: number, status: string): void {
  asRoomStatus(status)
  if (!allowsResidents && (capacity > 0 || status === 'ocupado')) {
    throw new HttpError(400, 'piso sem alojamento de utentes')
  }
}
