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
  const staff = await getPool().query<{
    id: string
    active: boolean
    role_id: string
    must_change_password: boolean
  }>(
    `SELECT s.id, s.active, s.role_id,
            COALESCE(l.must_change_password, FALSE) AS must_change_password
     FROM staff s
     LEFT JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
     WHERE s.id = $1 AND s.facility_id = $2`,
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
  if (session.area !== 'pda' && actor.must_change_password) {
    // Com palavra-passe temporária por trocar, o painel não se usa. O PDA é
    // separado e não depende desta palavra-passe.
    throw new HttpError(403, 'troque a palavra-passe temporária antes de continuar')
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
