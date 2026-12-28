import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  lockClinicalSettings,
  lockRhSettings,
  readClinicalSettingsRow,
  replaceOvertimeApprovers,
  replaceSwapViewers,
  updateClinicalSettings,
  updateRhSettings,
} from './repo.ts'
import {
  assertApproverRoleIds,
  assertAttendanceToleranceMin,
  assertClinicalMode,
  assertNightWindow,
  assertOvertimeDestination,
  assertPayrollCutoffDay,
  assertScaleRetroactiveDays,
  assertVitalThresholds,
} from './rules.ts'
import { saveClinicalSettingsSchema, saveRhConfigSchema, type ClinicalSettings, type RhConfig } from './schemas.ts'
import {
  parseInput,
  authorizeRbac,
  clinicalAudit,
  toClinical,
  rhAudit,
  loadRh,
} from './service-comum.ts'

const CLINICAL_PERMISSION = 'config.clinical_mode.manage'

async function authorizeClinical(token: string | null) {
  // ADR-0003: config.clinical_mode.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: CLINICAL_PERMISSION,
  })
}

function rethrowClinicalRh(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505' || code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

function sameRoleIds(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const wanted = new Set(right.map((id) => id.toLowerCase()))
  return left.every((id) => wanted.has(id.toLowerCase()))
}

async function loadClinical(facilityId: string): Promise<ClinicalSettings> {
  const row = await readClinicalSettingsRow(facilityId)
  if (!row) throw new HttpError(400, 'configuração do lar em falta')
  return toClinical(row)
}

export async function readClinicalSettings(token: string | null): Promise<ClinicalSettings> {
  const principal = await authorizeClinical(token)
  return loadClinical(principal.facilityId)
}

export async function saveClinicalSettings(token: string | null, input: unknown): Promise<ClinicalSettings> {
  const principal = await authorizeClinical(token)
  const data = parseInput(saveClinicalSettingsSchema, input)
  const clinicalNoteMode = assertClinicalMode(data.clinicalNoteMode)
  const vitals = assertVitalThresholds({
    sysHigh: data.vitalSysHigh,
    sysLow: data.vitalSysLow,
    diaHigh: data.vitalDiaHigh,
    glucoseHigh: data.vitalGlucoseHigh,
    glucoseLow: data.vitalGlucoseLow,
    tempHighTenths: data.vitalTempHighTenths,
  })
  try {
    await withTransaction(async (tx) => {
      const current = await lockClinicalSettings(tx, principal.facilityId)
      if (!current) throw new HttpError(400, 'configuração do lar em falta')
      const saved = await updateClinicalSettings(tx, principal.facilityId, {
        clinicalNoteMode,
        vitalSysHigh: vitals.sysHigh,
        vitalSysLow: vitals.sysLow,
        vitalDiaHigh: vitals.diaHigh,
        vitalGlucoseHigh: vitals.glucoseHigh,
        vitalGlucoseLow: vitals.glucoseLow,
        vitalTempHighTenths: vitals.tempHighTenths,
      })
      if (!saved) throw new HttpError(400, 'configuração do lar em falta')
      // ADR-0004: o modo SOAP, os limiares e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'clinical_settings.update',
        entityType: 'facility_settings',
        entityId: principal.facilityId,
        before: clinicalAudit(current),
        after: clinicalAudit(saved),
      })
    })
  } catch (error) {
    rethrowClinicalRh(error)
  }
  return readClinicalSettings(token)
}

export async function readRhConfig(token: string | null): Promise<RhConfig> {
  const principal = await authorizeRbac(token)
  return loadRh(principal.facilityId)
}

export async function saveRhConfig(token: string | null, input: unknown): Promise<RhConfig> {
  const principal = await authorizeRbac(token)
  const data = parseInput(saveRhConfigSchema, input)
  // ADR-0007: o ciclo usa o dia de corte gravado, entre 1 e 31.
  const payrollCutoffDay = assertPayrollCutoffDay(data.payrollCutoffDay)
  const scaleRetroactiveDays = assertScaleRetroactiveDays(data.scaleRetroactiveDays)
  const attendanceToleranceMin = assertAttendanceToleranceMin(data.attendanceToleranceMin)
  const night = assertNightWindow(data.nightShiftStart, data.nightShiftEnd)
  const overtimeDestination = assertOvertimeDestination(data.overtimeDestination)
  const approverRoleIds = assertApproverRoleIds(data.approverRoleIds)
  const swapViewerRoleIds = data.swapViewerRoleIds === undefined ? null : assertApproverRoleIds(data.swapViewerRoleIds)
  try {
    await withTransaction(async (tx) => {
      const current = await lockRhSettings(tx, principal.facilityId)
      if (!current) throw new HttpError(400, 'configuração do lar em falta')
      const saved = await updateRhSettings(tx, principal.facilityId, {
        payrollCutoffDay,
        scaleRetroactiveDays,
        attendanceToleranceMin,
        nightShiftStart: night.start,
        nightShiftEnd: night.end,
        overtimeDestination,
      })
      if (!saved) throw new HttpError(400, 'configuração do lar em falta')
      const grants = await replaceOvertimeApprovers(tx, principal.facilityId, approverRoleIds)
      if (!sameRoleIds(grants.after, approverRoleIds)) throw new HttpError(400, 'perfil não encontrado')
      const swapGrants =
        swapViewerRoleIds === null ? null : await replaceSwapViewers(tx, principal.facilityId, swapViewerRoleIds)
      if (swapGrants && swapViewerRoleIds && !sameRoleIds(swapGrants.after, swapViewerRoleIds)) {
        throw new HttpError(400, 'perfil não encontrado')
      }
      // ADR-0004: o corte, o destino e os aprovadores gravam-se na mesma transação.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'rh_settings.update',
        entityType: 'facility_settings',
        entityId: principal.facilityId,
        before: rhAudit(current),
        after: rhAudit(saved),
      })
      // ADR-0007: só a permissão rh.overtime.approve muda, e fica auditada.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'overtime_approvers.update',
        entityType: 'role_permissions',
        entityId: principal.facilityId,
        before: { permission: 'rh.overtime.approve', roleIds: grants.before },
        after: { permission: 'rh.overtime.approve', roleIds: grants.after },
      })
      if (swapGrants) {
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'swap_viewers.update',
          entityType: 'role_permissions',
          entityId: principal.facilityId,
          before: { permission: 'rh.swap.view_all', roleIds: swapGrants.before },
          after: { permission: 'rh.swap.view_all', roleIds: swapGrants.after },
        })
      }
    })
  } catch (error) {
    rethrowClinicalRh(error)
  }
  return readRhConfig(token)
}
