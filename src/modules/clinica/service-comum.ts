import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { residentStatusSchema, type ResidentStatus } from './schemas.ts'
import { type ClinicalReference } from '../gestao/service.ts'
import { assertActiveEpisode, type VitalLimits, type VitalReading } from './rules.ts'
import { lockResident, type ResidentRow } from './repo.ts'

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export async function authorize(token: string | null, permission: Permission) {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
}

export function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505') throw new HttpError(400, 'já existe um registo igual')
    if (code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

export function asResidentStatus(value: string): ResidentStatus {
  const parsed = residentStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function limitsOf(reference: ClinicalReference): VitalLimits {
  return {
    sysHigh: reference.vitalSysHigh,
    sysLow: reference.vitalSysLow,
    diaHigh: reference.vitalDiaHigh,
    glucoseHigh: reference.vitalGlucoseHigh,
    glucoseLow: reference.vitalGlucoseLow,
    tempHighTenths: reference.vitalTempHighTenths,
  }
}

export function iso(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'dados inválidos')
  return date.toISOString()
}

export function nameOf(rows: ReadonlyArray<{ id: string; full_name: string }>, residentId: string): string {
  return rows.find((row) => row.id === residentId)?.full_name ?? 'Utente'
}

export async function requireEpisode(tx: Parameters<typeof lockResident>[0], facilityId: string, residentId: string): Promise<ResidentRow> {
  const resident = await lockResident(tx, facilityId, residentId)
  if (!resident) throw new HttpError(400, 'utente não encontrado')
  assertActiveEpisode(resident.status)
  return resident
}

export function payloadOf(reading: VitalReading): Record<string, number> {
  const payload: Record<string, number> = {}
  if (reading.sys !== null) payload.sys = reading.sys
  if (reading.dia !== null) payload.dia = reading.dia
  if (reading.glucose !== null) payload.glucose = reading.glucose
  if (reading.tempTenths !== null) payload.tempTenths = reading.tempTenths
  return payload
}
