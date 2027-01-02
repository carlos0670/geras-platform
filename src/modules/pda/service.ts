import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission, type Principal } from '../../core/auth/require-permission.ts'
import { createSession, readSession, type SessionArea } from '../../core/auth/session-middleware.ts'
import { requireFacilityId } from '../../core/db/query.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { listResidentsForTenant, recordFieldCareForTenant } from '../clinica/service.ts'
import { listOrderTargetsForTenant, openOrderForTenant } from '../estrutura/service.ts'
import { readAuthorizedKiosk } from '../gestao/service.ts'
import {
  acceptOwnShiftSwap,
  checkPdaPin,
  listPdaCaregivers,
  proposeOwnShiftSwap,
  readOwnDesk,
  refuseOwnShiftSwap,
  replaceDefaultPdaPin,
  requestOwnVacation,
  setOwnPdaPin,
  submitOwnAbsence,
  type OwnDesk,
  type PinCheck,
} from '../rh/service.ts'
import { assertCaregiverSelected } from './rules.ts'
import { ownDeskSchema, submitOwnAbsenceSchema } from '../rh/schemas.ts'
import {
  enterKioskSchema,
  recordCareSchema,
  reportFaultSchema,
  type FieldBoard,
  type KioskBoard,
} from './schemas.ts'

const RECORD_PERMISSION = 'pda.record.create' satisfies Permission
const FAULT_PERMISSION = 'maintenance.order.create' satisfies Permission

function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

async function authorizeField(token: string | null, permission: Permission): Promise<Principal> {
  if (!token) throw new HttpError(401, 'sessão inválida')
  const session = await readSession(token)
  if (session.area !== 'pda' && session.area !== 'work') throw new HttpError(403, 'área recusada')
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: session.area, permission })
}

async function allows(token: string | null, area: SessionArea, permission: Permission): Promise<boolean> {
  try {
    await requirePermission({ token, area, permission })
    return true
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return false
    throw error
  }
}

async function authorizeOwn(token: string | null): Promise<{ facilityId: string; staffId: string }> {
  if (!token) throw new HttpError(401, 'sessão inválida')
  const session = await readSession(token)
  // Página pessoal é sessão própria: a sessão de trabalho não a abre sem
  // trocar de área com confirmação de palavra-passe. O PDA continua a poder.
  if (session.area !== 'personal' && session.area !== 'pda') {
    throw new HttpError(403, 'a página pessoal exige sessão pessoal; troque de área confirmando a palavra-passe')
  }
  return { facilityId: requireFacilityId({ facilityId: session.facilityId }), staffId: session.staffId }
}

function currentMonth(): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Lisbon',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date())
  const [year, month] = parts.split('-').map(Number)
  return { year: year ?? 2000, month: month ?? 1 }
}

export async function readKioskBoard(deviceToken: string | null): Promise<KioskBoard> {
  if (!deviceToken) throw new HttpError(401, 'aparelho não autorizado')
  const device = await readAuthorizedKiosk(deviceToken)
  if (!device) throw new HttpError(401, 'aparelho não autorizado')
  const caregivers = await listPdaCaregivers({ facilityId: device.facilityId })
  return {
    deviceLabel: device.label,
    caregivers: caregivers.map((row) => ({
      id: row.id,
      fullName: row.fullName,
      badgeCode: row.badgeCode,
      pinDefined: row.pinDefined,
      pinMustChange: row.pinMustChange,
      lockedUntil: row.lockedUntil,
    })),
  }
}

export async function enterKiosk(
  deviceToken: string | null,
  input: unknown,
): Promise<{ ok: true; token: string } | Exclude<PinCheck, { ok: true }>> {
  if (!deviceToken) throw new HttpError(401, 'aparelho não autorizado')
  const device = await readAuthorizedKiosk(deviceToken)
  if (!device) throw new HttpError(401, 'aparelho não autorizado')
  const data = parseInput(enterKioskSchema, input)
  // ADR-0006: a escolha do cuidador precede o PIN. O aparelho não bloqueia.
  assertCaregiverSelected(data.staffId)
  if (data.newPin) {
    // Primeira entrada: confirma o PIN por defeito e grava o PIN próprio
    // antes de existir sessão; só depois se registam cuidados.
    const replaced = await replaceDefaultPdaPin(
      { facilityId: device.facilityId },
      { staffId: data.staffId, pin: data.pin, newPin: data.newPin, confirm: data.confirm ?? '' },
    )
    if (!replaced.ok) return replaced
    const session = await createSession({ facilityId: device.facilityId, staffId: data.staffId, area: 'pda' })
    return { ok: true, token: session.token }
  }
  const result = await checkPdaPin({ facilityId: device.facilityId }, { staffId: data.staffId, pin: data.pin })
  if (!result.ok) return result
  if (result.mustChangePin) {
    return { ok: false, lockedUntil: null, reason: 'must_change' as const }
  }
  const session = await createSession({ facilityId: device.facilityId, staffId: data.staffId, area: 'pda' })
  return { ok: true, token: session.token }
}

export async function readFieldBoard(token: string | null): Promise<FieldBoard> {
  const principal = await authorizeField(token, RECORD_PERMISSION)
  const [board, places, canReportFault] = await Promise.all([
    listResidentsForTenant({ facilityId: principal.facilityId }),
    listOrderTargetsForTenant({ facilityId: principal.facilityId }),
    allows(token, principal.area, FAULT_PERMISSION),
  ])
  return {
    residents: board.residents
      .filter((resident) => resident.status === 'ativo' || resident.status === 'internado')
      .map((resident) => ({ id: resident.id, fullName: resident.fullName, roomLabel: resident.roomLabel })),
    floors: places.floors,
    rooms: places.rooms,
    equipment: places.equipment,
    canReportFault,
  }
}

export async function recordFieldEvent(
  token: string | null,
  input: unknown,
): Promise<{ duplicate: boolean; alertOpened: boolean }> {
  const principal = await authorizeField(token, RECORD_PERMISSION)
  const data = parseInput(recordCareSchema, input)
  const result = await recordFieldCareForTenant(
    { facilityId: principal.facilityId, staffId: principal.staffId },
    {
      residentId: data.residentId,
      source: principal.area === 'pda' ? 'pda_kiosk' : 'pda',
      kind: data.kind,
      summary: data.summary,
      clientEventUuid: data.clientEventUuid,
      occurredAt: data.occurredAt,
      tempTenths: data.tempTenths,
    },
  )
  return { duplicate: result.duplicate, alertOpened: result.alertId !== null }
}

export async function reportFieldFault(token: string | null, input: unknown): Promise<{ opened: true }> {
  const principal = await authorizeField(token, FAULT_PERMISSION)
  const data = parseInput(reportFaultSchema, input)
  await openOrderForTenant(
    { facilityId: principal.facilityId, staffId: principal.staffId },
    {
      title: data.title,
      description: data.description,
      priority: data.priority,
      floorId: data.floorId,
      roomId: data.roomId,
      equipmentId: data.equipmentId,
    },
  )
  return { opened: true }
}

export async function readPersonalDesk(token: string | null, input?: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  const month = input === undefined ? currentMonth() : parseInput(ownDeskSchema, input)
  return readOwnDesk({ facilityId: own.facilityId, staffId: own.staffId }, month)
}

export async function submitPersonalAbsence(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return submitOwnAbsence({ facilityId: own.facilityId, staffId: own.staffId }, input)
}

export async function savePersonalPin(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return setOwnPdaPin({ facilityId: own.facilityId, staffId: own.staffId }, input)
}

export async function askPersonalVacation(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return requestOwnVacation({ facilityId: own.facilityId, staffId: own.staffId }, input)
}

export async function proposePersonalSwap(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return proposeOwnShiftSwap({ facilityId: own.facilityId, staffId: own.staffId }, input)
}

export async function acceptPersonalSwap(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return acceptOwnShiftSwap({ facilityId: own.facilityId, staffId: own.staffId }, input)
}

export async function refusePersonalSwap(token: string | null, input: unknown): Promise<OwnDesk> {
  const own = await authorizeOwn(token)
  return refuseOwnShiftSwap({ facilityId: own.facilityId, staffId: own.staffId }, input)
}
