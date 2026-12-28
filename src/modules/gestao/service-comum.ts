import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import {
  type RoomTypeRow,
  type ExtraRow,
  type PriceRow,
  listOvertimeRoleRows,
  readRhSettingsRow,
  type ClinicalSettingsRow,
  type OvertimeRoleRow,
  type RhSettingsRow,
} from './repo.ts'
import {
  roomStatusSchema,
  type RoomStatus,
  type RoomType,
  type ExtraService,
  type PriceCell,
  clinicalNoteModeSchema,
  overtimeDestinationSchema,
  type ClinicalNoteMode,
  type ClinicalSettings,
  type OvertimeDestination,
  type OvertimeRole,
  type RhConfig,
} from './schemas.ts'
import {
  assertTaxRateBps,
  centsFromDb,
  assertAttendanceToleranceMin,
  assertClinicalMode,
  assertNightWindow,
  assertOvertimeDestination,
  assertPayrollCutoffDay,
  assertScaleRetroactiveDays,
  assertVitalThresholds,
} from './rules.ts'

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

export function asClinicalMode(value: string): ClinicalNoteMode {
  const parsed = clinicalNoteModeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'modo SOAP inválido')
  return parsed.data
}

export function asDestination(value: string): OvertimeDestination {
  const parsed = overtimeDestinationSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'destino de horas extra inválido')
  return parsed.data
}

export function clinicalAudit(row: ClinicalSettingsRow) {
  return {
    clinicalNoteMode: row.clinical_note_mode,
    vitalSysHigh: Number(row.vital_sys_high),
    vitalSysLow: Number(row.vital_sys_low),
    vitalDiaHigh: Number(row.vital_dia_high),
    vitalGlucoseHigh: Number(row.vital_glucose_high),
    vitalGlucoseLow: Number(row.vital_glucose_low),
    vitalTempHighTenths: Number(row.vital_temp_high_tenths),
  }
}

export function toClinical(row: ClinicalSettingsRow): ClinicalSettings {
  const audit = clinicalAudit(row)
  const mode = assertClinicalMode(asClinicalMode(audit.clinicalNoteMode))
  const vitals = assertVitalThresholds({
    sysHigh: audit.vitalSysHigh,
    sysLow: audit.vitalSysLow,
    diaHigh: audit.vitalDiaHigh,
    glucoseHigh: audit.vitalGlucoseHigh,
    glucoseLow: audit.vitalGlucoseLow,
    tempHighTenths: audit.vitalTempHighTenths,
  })
  return {
    clinicalNoteMode: mode,
    vitalSysHigh: vitals.sysHigh,
    vitalSysLow: vitals.sysLow,
    vitalDiaHigh: vitals.diaHigh,
    vitalGlucoseHigh: vitals.glucoseHigh,
    vitalGlucoseLow: vitals.glucoseLow,
    vitalTempHighTenths: vitals.tempHighTenths,
  }
}

export function rhAudit(row: RhSettingsRow) {
  return {
    payrollCutoffDay: Number(row.payroll_cutoff_day),
    scaleRetroactiveDays: Number(row.scale_retroactive_days),
    attendanceToleranceMin: Number(row.attendance_tolerance_min),
    nightShiftStart: row.night_shift_start,
    nightShiftEnd: row.night_shift_end,
    overtimeDestination: row.overtime_destination,
  }
}

export function toRole(row: OvertimeRoleRow): OvertimeRole {
  return { id: row.id, name: row.name, approver: row.approver === true, swapViewer: row.swap_viewer === true }
}

export async function loadRh(facilityId: string): Promise<RhConfig> {
  const row = await readRhSettingsRow(facilityId)
  if (!row) throw new HttpError(400, 'configuração do lar em falta')
  const audit = rhAudit(row)
  const night = assertNightWindow(audit.nightShiftStart, audit.nightShiftEnd)
  const roles = await listOvertimeRoleRows(facilityId)
  return {
    payrollCutoffDay: assertPayrollCutoffDay(audit.payrollCutoffDay),
    scaleRetroactiveDays: assertScaleRetroactiveDays(audit.scaleRetroactiveDays),
    attendanceToleranceMin: assertAttendanceToleranceMin(audit.attendanceToleranceMin),
    nightShiftStart: night.start,
    nightShiftEnd: night.end,
    overtimeDestination: assertOvertimeDestination(asDestination(audit.overtimeDestination)),
    roles: roles.map(toRole),
  }
}
