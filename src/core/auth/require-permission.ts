import { getPool } from '../db/pool.ts'
import { requireFacilityId } from '../db/query.ts'
import { isPermission, type Permission } from '../rbac/permissions.ts'
import { HttpError } from './http-error.ts'
import { readSession, type SessionArea } from './session-middleware.ts'

export type Principal = {
  facilityId: string
  staffId: string
  area: SessionArea
  permission: Permission
}

export async function requirePermission(input: {
  token: string | null
  area: SessionArea
  permission: string
  write?: () => Promise<void>
}): Promise<Principal> {
  if (!input.token) {
    // ADR-0003: sem sessão não há escrita.
    throw new HttpError(401, 'sessão inválida')
  }

  const session = await readSession(input.token)
  if (session.area !== input.area) {
    // ADR-0003
    throw new HttpError(403, 'área recusada')
  }
  if (!isPermission(input.permission)) {
    // ADR-0003
    throw new HttpError(403, 'permissão recusada')
  }

  const facilityId = requireFacilityId({ facilityId: session.facilityId })
  const staff = await getPool().query<{ id: string; active: boolean; role_id: string }>(
    `SELECT id, active, role_id
     FROM staff
     WHERE id = $1 AND facility_id = $2`,
    [session.staffId, facilityId],
  )
  const actor = staff.rows[0]
  if (!actor || staff.rows.length !== 1) {
    // ADR-0003: ator em falta não devolve dados.
    throw new HttpError(401, 'sessão inválida')
  }
  if (!actor.active) {
    // ADR-0003
    throw new HttpError(403, 'permissão recusada')
  }

  const granted = await getPool().query<{ permission: string }>(
    `SELECT permission
     FROM role_permissions
     WHERE facility_id = $1 AND role_id = $2 AND permission = $3`,
    [facilityId, actor.role_id, input.permission],
  )
  if (granted.rows.length !== 1) {
    // ADR-0003
    throw new HttpError(403, 'permissão recusada')
  }

  if (input.write) await input.write()
  return { facilityId, staffId: actor.id, area: session.area, permission: input.permission }
}
