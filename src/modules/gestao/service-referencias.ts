import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import {
  listAccessRoleRows,
  listExtraRows,
  listFloorRows,
  listHolidayRows,
  listPriceRows,
  listResidentTypeRows,
  listRoomRows,
  listStaffNameRows,
  readClinicalSettingsRow,
  readFacilityIdentityRow,
} from './repo.ts'
import { normalizeInvoiceSeries } from './rules.ts'
import type { ClinicalReference, FinanceReference, RhReference, StructureReference } from './schemas.ts'
import { asStatus, loadRh, permissionList, toClinical, toExtra, toPrice } from './service-comum.ts'

export async function readClinicalReference(ctx: TenantContext): Promise<ClinicalReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão clínica.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [settings, rooms, types] = await Promise.all([
    readClinicalSettingsRow(facilityId),
    listRoomRows(facilityId),
    listResidentTypeRows(facilityId),
  ])
  if (!settings) throw new HttpError(400, 'configuração do lar em falta')
  const clinical = toClinical(settings)
  return {
    clinicalNoteMode: clinical.clinicalNoteMode,
    vitalSysHigh: clinical.vitalSysHigh,
    vitalSysLow: clinical.vitalSysLow,
    vitalDiaHigh: clinical.vitalDiaHigh,
    vitalGlucoseHigh: clinical.vitalGlucoseHigh,
    vitalGlucoseLow: clinical.vitalGlucoseLow,
    vitalTempHighTenths: clinical.vitalTempHighTenths,
    rooms: rooms.map((row) => ({
      id: row.id,
      floorCode: row.floor_code,
      floorName: row.floor_name,
      allowsResidents: row.allows_residents === true,
      roomTypeName: row.room_type_name,
      code: row.code,
      capacity: Number(row.capacity),
      status: asStatus(row.status),
    })),
    residentTypes: types.map((row) => ({
      id: row.id,
      name: row.name,
      active: row.active === true,
    })),
  }
}

export async function readRhReference(ctx: TenantContext): Promise<RhReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão de RH.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [config, holidays, roles] = await Promise.all([
    loadRh(facilityId),
    listHolidayRows(facilityId),
    listAccessRoleRows(facilityId),
  ])
  return {
    payrollCutoffDay: config.payrollCutoffDay,
    scaleRetroactiveDays: config.scaleRetroactiveDays,
    attendanceToleranceMin: config.attendanceToleranceMin,
    nightShiftStart: config.nightShiftStart,
    nightShiftEnd: config.nightShiftEnd,
    overtimeDestination: config.overtimeDestination,
    holidays: holidays.map((row) => ({ date: row.holiday_date, name: row.name })),
    roles: roles.map((row) => {
      // ADR-0003: cuidador sai das permissões atómicas, já carregadas por listAccessRoleRows.
      const perms = new Set(permissionList(row.permissions))
      return {
        id: row.id,
        name: row.name,
        admin: row.code === 'admin',
        caregiver: perms.has('pda.record.create') && !perms.has('clinica.nursing.view'),
        swapViewAll: perms.has('rh.swap.view_all'),
      }
    }),
  }
}

export async function readFinanceReference(ctx: TenantContext): Promise<FinanceReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão financeira.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  // ADR-0005: a série, a matriz e os extras saem em inteiros, sem permissão config.*.
  const facilityId = requireFacilityId(ctx)
  const [identity, rooms, floors, prices, extras] = await Promise.all([
    readFacilityIdentityRow(facilityId),
    listRoomRows(facilityId),
    listFloorRows(facilityId),
    listPriceRows(facilityId),
    listExtraRows(facilityId),
  ])
  if (!identity) throw new HttpError(400, 'configuração do lar em falta')
  return {
    invoiceSeriesPrefix: normalizeInvoiceSeries(identity.invoice_series_prefix),
    rooms: rooms.map((row) => ({
      id: row.id,
      roomTypeId: row.room_type_id,
      roomTypeName: row.room_type_name,
      code: row.code,
      floorName: row.floor_name,
    })),
    floors: floors.map((row) => ({ id: row.id, code: row.code, name: row.name })),
    prices: prices.map(toPrice),
    extras: extras.map(toExtra),
  }
}

export async function readStructureReference(ctx: TenantContext): Promise<StructureReference> {
  // ADR-0001: leitura pública por facilityId, para quem já validou uma permissão de instalações.
  // ADR-0002: o facilityId vem do contexto, nunca de um identificador solto no corpo.
  const facilityId = requireFacilityId(ctx)
  const [floors, rooms] = await Promise.all([listFloorRows(facilityId), listRoomRows(facilityId)])
  return {
    floors: floors.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      allowsResidents: row.allows_residents === true,
      sortOrder: Number(row.sort_order),
    })),
    rooms: rooms.map((row) => ({
      id: row.id,
      floorId: row.floor_id,
      floorCode: row.floor_code,
      floorName: row.floor_name,
      allowsResidents: row.allows_residents === true,
      roomTypeName: row.room_type_name,
      code: row.code,
      capacity: Number(row.capacity),
      status: asStatus(row.status),
    })),
  }
}


export async function readStaffNamesReference(ctx: TenantContext, ids: readonly string[]): Promise<Map<string, string>> {
  // Leitura pública mínima para mostrar o dono/responsável sem outro módulo tocar em staff.
  const facilityId = requireFacilityId(ctx)
  const unique = [...new Set(ids.filter(Boolean))]
  const rows = await listStaffNameRows(facilityId, unique)
  return new Map(rows.map((row) => [row.id, row.full_name]))
}
