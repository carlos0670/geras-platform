import { loadEnv } from '../../config/env.ts'
import { writeAudit } from '../audit/write-audit.ts'
import { HttpError } from '../auth/http-error.ts'
import { createSession } from '../auth/session-middleware.ts'
import { getPool } from '../db/pool.ts'
import { withTransaction } from '../db/transaction.ts'

export type QaLoginUser = {
  id: string
  facilityId: string
  facilityName: string
  fullName: string
  badgeCode: string
  roleCode: string
  roleName: string
  groupLabel: string
}

export function isQaLayerCompiled(): boolean {
  return typeof __BUILD_QA_LAYER__ !== 'undefined' && __BUILD_QA_LAYER__ === true
}

export function assertQaEnabled(compiled = isQaLayerCompiled()): ReturnType<typeof loadEnv> {
  if (!compiled) {
    throw new HttpError(403, 'camada de QA indisponível')
  }
  const env = loadEnv()
  if (env.appEnv === 'production' || env.enableDevAuth !== true) {
    // Camada de QA falha sempre fechada fora de desenvolvimento/teste.
    throw new HttpError(403, 'camada de QA desativada')
  }
  return env
}

export async function listQaLoginUsers(compiled?: boolean): Promise<QaLoginUser[]> {
  assertQaEnabled(compiled)
  const res = await getPool().query<{
    id: string
    facility_id: string
    facility_name: string
    full_name: string
    badge_code: string
    job_title: string | null
    role_code: string
    role_name: string
  }>(
    `SELECT s.id,
            s.facility_id,
            f.name AS facility_name,
            s.full_name,
            s.badge_code,
            s.job_title,
            r.code AS role_code,
            r.name AS role_name
     FROM staff s
     JOIN facilities f
       ON f.id = s.facility_id
     JOIN roles r
       ON r.id = s.role_id
      AND r.facility_id = s.facility_id
     WHERE s.active = TRUE
     ORDER BY f.name ASC, r.name ASC, s.full_name ASC`,
  )
  return res.rows.map((row) => ({
    id: row.id,
    facilityId: row.facility_id,
    facilityName: row.facility_name,
    fullName: row.full_name,
    badgeCode: row.badge_code,
    roleCode: row.role_code,
    roleName: row.role_name,
    groupLabel: row.job_title?.trim() || row.role_name,
  }))
}

export async function createQaSessionForStaff(input: {
  staffId: string
  compiled?: boolean
}): Promise<{
  token: string
  appEnv: ReturnType<typeof loadEnv>['appEnv']
  staffId: string
  facilityId: string
}> {
  const env = assertQaEnabled(input.compiled)
  const res = await getPool().query<{ id: string; facility_id: string; full_name: string }>(
    `SELECT id, facility_id, full_name
     FROM staff
     WHERE id = $1 AND active = TRUE`,
    [input.staffId],
  )
  const target = res.rows[0]
  if (!target) throw new HttpError(400, 'colaborador não encontrado')

  const created = await createSession({
    facilityId: target.facility_id,
    staffId: target.id,
    area: 'work',
  })

  await withTransaction(async (tx) => {
    await writeAudit(tx, {
      facilityId: target.facility_id,
      actorStaffId: target.id,
      action: 'qa.login',
      entityType: 'staff_sessions',
      entityId: created.session.id,
      reason: 'Acesso direto de QA',
      after: { staffId: target.id, fullName: target.full_name },
    })
  })

  return {
    token: created.token,
    appEnv: env.appEnv,
    staffId: target.id,
    facilityId: target.facility_id,
  }
}
