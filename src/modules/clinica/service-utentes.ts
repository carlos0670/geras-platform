import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { readClinicalReference, type ClinicalReference } from '../gestao/service.ts'
import { formatResidentSafeLabel } from '../tickets/rules.ts'
import { createCoordinationTicketForTenant } from '../tickets/service.ts'
import {
  saveResidentSchema,
  setWatchSchema,
  stayRegimeSchema,
  type FamilyMember,
  type LodgingOption,
  type ResidentBoard,
  type ResidentFile,
  type ResidentStatus,
  type StayRegime,
  type TypeOption,
} from './schemas.ts'
import {
  assertAssignableRoom,
  assertDischarge,
  assertIsoDate,
  assertSingleFinancialResponsible,
  assertVacancy,
  blankToNull,
} from './rules.ts'
import {
  clearFinancialFlags,
  countActiveResidentsByRoom as countResidentsByRoom,
  deleteFamiliesExcept,
  insertFamily,
  insertResident,
  listFamilyRows,
  listResidentRows,
  lockFamilyRows,
  lockOccupantIds,
  lockResident,
  setWatchFlag,
  updateFamily,
  updateResident,
  type FamilyRow,
  type FamilyWrite,
  type ResidentRow,
  type ResidentWrite,
} from './repo.ts'
import { parseInput, authorize, rethrow, asResidentStatus } from './service-comum.ts'

function asStay(value: string): StayRegime {
  const parsed = stayRegimeSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function roomLabel(reference: ClinicalReference, roomId: string | null): string {
  if (!roomId) return 'Sem quarto'
  const room = reference.rooms.find((item) => item.id === roomId)
  if (!room) return 'Quarto'
  return `${room.floorName} · ${room.code}`
}

function typeName(reference: ClinicalReference, typeId: string | null): string {
  if (!typeId) return 'Sem tipo'
  return reference.residentTypes.find((item) => item.id === typeId)?.name ?? 'Sem tipo'
}

function toFamily(row: FamilyRow): FamilyMember {
  return {
    id: row.id,
    fullName: row.full_name,
    relation: row.relation,
    phone: row.phone,
    email: row.email,
    taxId: row.tax_id,
    billingAddress: row.billing_address,
    financialResponsible: row.is_financial_responsible === true,
  }
}

function toFile(row: ResidentRow, families: FamilyMember[], reference: ClinicalReference): ResidentFile {
  const responsible = families.find((family) => family.financialResponsible)
  return {
    id: row.id,
    fullName: row.full_name,
    title: row.title,
    status: asResidentStatus(row.status),
    watch: row.watch_flag === true,
    stayRegime: asStay(row.stay_regime),
    roomId: row.room_id,
    roomLabel: roomLabel(reference, row.room_id),
    residentTypeId: row.resident_type_id,
    typeName: typeName(reference, row.resident_type_id),
    admittedOn: row.admitted_on,
    dischargedOn: row.discharged_on,
    birthDate: row.birth_date,
    taxId: row.tax_id,
    healthNumber: row.health_number,
    idDocument: row.id_document,
    notes: row.notes,
    financialResponsible: responsible?.fullName ?? null,
    families,
  }
}

function lodgingOptions(reference: ClinicalReference, usedRoomIds: ReadonlySet<string>): LodgingOption[] {
  return reference.rooms
    .filter((room) => room.allowsResidents && (usedRoomIds.has(room.id) || (room.status !== 'inativo' && room.status !== 'em_manutencao')))
    .map((room) => ({
      id: room.id,
      label: `${room.floorName} · ${room.code} · ${room.roomTypeName}`,
    }))
}

function typeOptions(reference: ClinicalReference, usedTypeIds: ReadonlySet<string>): TypeOption[] {
  return reference.residentTypes
    .filter((type) => type.active || usedTypeIds.has(type.id))
    .map((type) => ({ id: type.id, name: type.name }))
}

async function loadBoard(facilityId: string): Promise<ResidentBoard> {
  const [rows, familyRows, reference] = await Promise.all([
    listResidentRows(facilityId),
    listFamilyRows(facilityId),
    readClinicalReference({ facilityId }),
  ])
  const byResident = new Map<string, FamilyMember[]>()
  for (const row of familyRows) {
    const list = byResident.get(row.resident_id) ?? []
    list.push(toFamily(row))
    byResident.set(row.resident_id, list)
  }
  const residents = rows.map((row) => toFile(row, byResident.get(row.id) ?? [], reference))
  const usedRooms = new Set(rows.flatMap((row) => (row.room_id ? [row.room_id] : [])))
  const usedTypes = new Set(rows.flatMap((row) => (row.resident_type_id ? [row.resident_type_id] : [])))
  return {
    residents,
    rooms: lodgingOptions(reference, usedRooms),
    residentTypes: typeOptions(reference, usedTypes),
  }
}

export async function listResidentsForTenant(ctx: TenantContext): Promise<ResidentBoard> {
  // ADR-0002: a ficha pública usa só o facilityId do contexto.
  return loadBoard(requireFacilityId(ctx))
}

export async function countActiveResidentsByRoom(ctx: TenantContext): Promise<Record<string, number>> {
  // ADR-0001: só a contagem por quarto. Sem nomes nem ficha clínica.
  // ADR-0002: o facility_id sai do contexto, nunca de um identificador no corpo.
  const rows = await countResidentsByRoom(requireFacilityId(ctx))
  const counts: Record<string, number> = {}
  for (const row of rows) {
    const total = Number(row.total)
    if (!row.room_id || !Number.isSafeInteger(total) || total <= 0) continue
    counts[row.room_id] = total
  }
  return counts
}

export async function readResidentFileForTenant(ctx: TenantContext, residentId: string): Promise<ResidentFile | null> {
  const board = await listResidentsForTenant(ctx)
  return board.residents.find((resident) => resident.id === residentId) ?? null
}

// ADR-0009: contrato público neutro para tickets (Pronome + Último Nome + Quarto, sem ficha clínica).
export async function readResidentTicketLabelForTenant(
  ctx: TenantContext,
  residentId: string,
): Promise<{ safe_label: string; room_code: string | null } | null> {
  const facilityId = requireFacilityId(ctx)
  const [board, reference] = await Promise.all([loadBoard(facilityId), readClinicalReference({ facilityId })])
  const resident = board.residents.find((item) => item.id === residentId)
  if (!resident) return null
  const room = reference.rooms.find((item) => item.id === resident.roomId)
  return {
    safe_label: formatResidentSafeLabel(resident.title, resident.fullName),
    room_code: room?.code ?? null,
  }
}

export async function listResidents(token: string | null): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.view')
  return listResidentsForTenant({ facilityId: principal.facilityId })
}

function residentWrite(input: {
  roomId: string | null
  stayRegime: StayRegime
  residentTypeId: string
  title: string
  fullName: string
  birthDate: string
  taxId: string
  healthNumber: string
  idDocument: string
  admittedOn: string
  dischargedOn: string | null
  status: ResidentStatus
  notes: string
}): ResidentWrite {
  const birthDate = blankToNull(input.birthDate)
  return {
    roomId: input.roomId,
    stayRegime: input.stayRegime,
    residentTypeId: input.residentTypeId,
    title: blankToNull(input.title),
    fullName: input.fullName,
    birthDate: birthDate ? assertIsoDate(birthDate) : null,
    taxId: blankToNull(input.taxId),
    healthNumber: blankToNull(input.healthNumber),
    idDocument: blankToNull(input.idDocument),
    admittedOn: assertIsoDate(input.admittedOn),
    dischargedOn: input.dischargedOn,
    status: input.status,
    notes: blankToNull(input.notes),
  }
}

function familyWrite(input: {
  fullName: string
  relation: string
  phone: string
  email: string
  taxId: string
  billingAddress: string
  financialResponsible: boolean
}): FamilyWrite {
  return {
    fullName: input.fullName,
    relation: input.relation,
    phone: blankToNull(input.phone),
    email: blankToNull(input.email),
    taxId: blankToNull(input.taxId),
    billingAddress: blankToNull(input.billingAddress),
    financialResponsible: input.financialResponsible,
  }
}

async function syncFamilies(
  tx: Parameters<typeof lockFamilyRows>[0],
  facilityId: string,
  residentId: string,
  families: Array<FamilyWrite & { id: string | null }>,
): Promise<void> {
  const current = await lockFamilyRows(tx, facilityId, residentId)
  const known = new Set(current.map((row) => row.id))
  for (const family of families) {
    if (family.id && !known.has(family.id)) throw new HttpError(400, 'familiar não encontrado')
  }
  await clearFinancialFlags(tx, facilityId, residentId)
  await deleteFamiliesExcept(
    tx,
    facilityId,
    residentId,
    families.flatMap((family) => (family.id ? [family.id] : [])),
  )
  for (const family of families) {
    if (family.id) {
      const saved = await updateFamily(tx, facilityId, residentId, family.id, family)
      if (!saved) throw new HttpError(400, 'familiar não encontrado')
    } else {
      await insertFamily(tx, facilityId, residentId, family)
    }
  }
}

export async function saveResident(token: string | null, input: unknown): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.write')
  const data = parseInput(saveResidentSchema, input)
  assertSingleFinancialResponsible(data.families.map((family) => family.financialResponsible))
  const dischargedOn = assertDischarge(data.status, data.dischargedOn)
  const reference = await readClinicalReference({ facilityId: principal.facilityId })
  // ADR-0010: permanente exige quarto. Centro de dia e fim de semana podem ficar sem quarto.
  if (data.stayRegime === 'permanente' && !data.roomId) throw new HttpError(400, 'o regime permanente exige quarto')
  const room = data.roomId ? reference.rooms.find((item) => item.id === data.roomId) : undefined
  if (data.roomId) assertAssignableRoom(room)
  const type = reference.residentTypes.find((item) => item.id === data.residentTypeId)
  if (!type) throw new HttpError(400, 'tipo de utente inválido')
  const occupies = data.status === 'ativo' || data.status === 'internado'
  const write = residentWrite({ ...data, dischargedOn })
  const families = data.families.map((family) => ({ ...familyWrite(family), id: family.id }))
  try {
    await withTransaction(async (tx) => {
      const current = data.id ? await lockResident(tx, principal.facilityId, data.id) : null
      if (data.id && !current) throw new HttpError(400, 'utente não encontrado')
      if (!type.active && current?.resident_type_id !== type.id) throw new HttpError(400, 'tipo de utente inválido')
      if (occupies && room) {
        const occupants = await lockOccupantIds(tx, principal.facilityId, room.id)
        const others = occupants.filter((id) => id !== data.id).length
        assertVacancy(room.capacity, others)
      }
      const saved = current
        ? await updateResident(tx, principal.facilityId, current.id, write)
        : await insertResident(tx, principal.facilityId, write)
      if (!saved) throw new HttpError(400, 'utente não encontrado')
      await syncFamilies(tx, principal.facilityId, saved.id, families)
      // ADR-0004: a ficha, os familiares e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: current ? 'resident.update' : 'resident.admit',
        entityType: 'resident',
        entityId: saved.id,
        before: current ? { fullName: current.full_name, status: current.status, roomId: current.room_id } : null,
        after: { fullName: saved.full_name, status: saved.status, roomId: saved.room_id, families: families.length },
      })

      // ADR-0009: geração automática de ticket multi-setor na admissão, mudança de quarto ou alta/saída.
      if (data.generateTicket) {
        const safeLabel = formatResidentSafeLabel(saved.title, saved.full_name)
        const place = room?.code ?? 'sem quarto'
        const isAdmission = !current
        const isRoomChange = Boolean(current && current.room_id !== saved.room_id)
        const isDischarge = Boolean(
          current && current.status !== saved.status && (saved.status === 'alta' || saved.status === 'obito'),
        )

        if (isAdmission) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'admissao',
            title: `Admissão · ${safeLabel} · ${place}`,
            description: `Admissão agendada para ${saved.admitted_on} no Quarto ${place} — ${safeLabel}.`,
            sectors: ['rececao', 'financeiro', 'manutencao', 'enfermagem', 'cuidados'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        } else if (isDischarge) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'alta',
            title: `Alta / Saída · ${safeLabel} · ${place}`,
            description: `Encerramento de estadia (${saved.discharged_on ?? saved.admitted_on}) no Quarto ${place} — ${safeLabel}.`,
            sectors: ['direcao', 'enfermagem', 'cuidados', 'financeiro', 'rececao', 'manutencao'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        } else if (isRoomChange) {
          await createCoordinationTicketForTenant(tx, {
            facilityId: principal.facilityId,
            actorStaffId: principal.staffId,
            actorSector: 'direcao',
            source: 'system',
            templateCode: 'mudanca_quarto',
            title: `Mudança de Quarto · ${safeLabel} · ${place}`,
            description: `Transferência para o Quarto ${place} — ${safeLabel}.`,
            sectors: ['direcao', 'enfermagem', 'cuidados', 'manutencao', 'rececao', 'financeiro'],
            sectorInstructions: data.sectorInstructions,
            residentId: saved.id,
            residentSafeLabel: safeLabel,
            roomCode: place,
          })
        }
      }
    })
  } catch (error) {
    rethrow(error)
  }
  return loadBoard(principal.facilityId)
}

export async function setResidentWatch(token: string | null, input: unknown): Promise<ResidentBoard> {
  const principal = await authorize(token, 'clinica.resident.watch')
  const data = parseInput(setWatchSchema, input)
  try {
    await withTransaction(async (tx) => {
      const current = await lockResident(tx, principal.facilityId, data.residentId)
      if (!current) throw new HttpError(400, 'utente não encontrado')
      if (current.watch_flag === data.watch) return
      const saved = await setWatchFlag(tx, principal.facilityId, data.residentId, data.watch)
      if (!saved) throw new HttpError(400, 'utente não encontrado')
      // ADR-0004: a vigilância e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'resident.watch',
        entityType: 'resident',
        entityId: saved.id,
        before: { watch: current.watch_flag },
        after: { watch: saved.watch_flag },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return listResidentsForTenant({ facilityId: principal.facilityId })
}
