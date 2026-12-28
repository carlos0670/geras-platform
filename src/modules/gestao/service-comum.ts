import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { type RoomTypeRow, type ExtraRow, type PriceRow } from './repo.ts'
import {
  roomStatusSchema,
  type RoomStatus,
  type RoomType,
  type ExtraService,
  type PriceCell,
} from './schemas.ts'
import { assertTaxRateBps, centsFromDb } from './rules.ts'

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export const RBAC_PERMISSION = 'config.rbac.manage'

export async function authorizeRbac(token: string | null) {
  // ADR-0003: config.rbac.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: RBAC_PERMISSION,
  })
}

export function rethrowAccess(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23503') throw new HttpError(400, 'perfil com colaboradores')
    if (code === '23505' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

export function permissionList(value: string[] | null): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item) => item.length > 0)
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code: unknown }).code === '23505'
}

export function asStatus(value: string): RoomStatus {
  const parsed = roomStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function toRoomType(row: RoomTypeRow): RoomType {
  return { id: row.id, name: row.name, defaultCapacity: row.default_capacity }
}

export function toPrice(row: PriceRow): PriceCell {
  return {
    id: row.id,
    roomTypeId: row.room_type_id,
    roomTypeName: row.room_type_name,
    residentTypeId: row.resident_type_id,
    residentTypeName: row.resident_type_name,
    monthlyCents: centsFromDb(row.monthly_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
  }
}

export function toExtra(row: ExtraRow): ExtraService {
  return {
    id: row.id,
    name: row.name,
    defaultCents: centsFromDb(row.default_cents),
    taxRateBps: assertTaxRateBps(row.tax_rate_bps),
    exemptionReason: row.exemption_reason,
    isRecurringDefault: row.is_recurring_default === true,
    active: row.active,
  }
}
