import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { loadEnv } from '../../config/env.ts'
import { writeAudit } from '../audit/write-audit.ts'
import { HttpError } from '../auth/http-error.ts'
import {
  createSession,
  readSession,
  revokeSession,
  SESSION_COOKIE,
  sessionCookie,
  type SessionRecord,
} from '../auth/session-middleware.ts'
import { getPool } from '../db/pool.ts'
import { requireFacilityId } from '../db/query.ts'
import { withTransaction } from '../db/transaction.ts'

export const QA_ORIGIN_COOKIE = 'geras_qa_origin'

export type QaStaffOption = {
  id: string
  fullName: string
  badgeCode: string
  groupLabel: string
}

export type QaState = {
  enabled: boolean
  impersonating: boolean
  originalStaff: { id: string; fullName: string; badgeCode: string } | null
  staff: QaStaffOption[]
}

const impersonateInput = z.object({
  staffId: z.string().uuid(),
})

export function isQaLayerCompiled(): boolean {
  return typeof __BUILD_QA_LAYER__ !== 'undefined' && __BUILD_QA_LAYER__ === true
}

export function assertQaEnabled(compiled = isQaLayerCompiled()): ReturnType<typeof loadEnv> {
  if (!compiled) {
    throw new HttpError(403, 'camada de QA indisponível')
  }
  const env = loadEnv()
  if (env.appEnv === 'production' || env.enableDevAuth !== true) {
    // ADR-0011: camada de QA falha sempre fechada fora de desenvolvimento/teste.
    throw new HttpError(403, 'camada de QA desativada')
  }
  return env
}

async function readActiveStaffBasic(
  facilityId: string,
  staffId: string,
): Promise<{ id: string; fullName: string; badgeCode: string } | null> {
  const id = requireFacilityId({ facilityId })
  const res = await getPool().query<{ id: string; full_name: string; badge_code: string }>(
    `SELECT id, full_name, badge_code
     FROM staff
     WHERE id = $1 AND facility_id = $2 AND active = TRUE`,
    [staffId, id],
  )
  const row = res.rows[0]
  if (!row) return null
  return { id: row.id, fullName: row.full_name, badgeCode: row.badge_code }
}

export async function listQaStaffForFacility(facilityId: string): Promise<QaStaffOption[]> {
  const id = requireFacilityId({ facilityId })
  const res = await getPool().query<{
    id: string
    full_name: string
    badge_code: string
    job_title: string | null
    role_name: string
  }>(
    `SELECT s.id, s.full_name, s.badge_code, s.job_title, r.name AS role_name
     FROM staff s
     JOIN roles r
       ON r.id = s.role_id
      AND r.facility_id = s.facility_id
     WHERE s.facility_id = $1
       AND s.active = TRUE
     ORDER BY s.full_name ASC`,
    [id],
  )
  return res.rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    badgeCode: row.badge_code,
    groupLabel: row.job_title?.trim() || row.role_name,
  }))
}

async function revokeAndAuditRestore(input: {
  facilityId: string
  current: SessionRecord
  origin: SessionRecord
}): Promise<void> {
  await revokeSession(input.current)
  await withTransaction(async (tx) => {
    await writeAudit(tx, {
      facilityId: input.facilityId,
      actorStaffId: input.origin.staffId,
      action: 'qa.impersonate.stop',
      entityType: 'staff_sessions',
      entityId: input.origin.id,
      reason: 'Regresso à conta original (QA)',
      after: {
        restoredStaffId: input.origin.staffId,
        fromStaffId: input.current.staffId,
      },
    })
  })
}

export async function switchQaStaffSession(input: {
  currentToken: string | null
  originToken: string | null
  targetStaffId: string
  compiled?: boolean
}): Promise<{
  nextSessionToken: string
  originTokenToKeep: string | null
  targetStaffId: string
  appEnv: ReturnType<typeof loadEnv>['appEnv']
  noop: boolean
}> {
  const env = assertQaEnabled(input.compiled)
  const current = await readSession(input.currentToken)
  if (current.area !== 'work') throw new HttpError(403, 'permissão recusada')
  const facilityId = requireFacilityId({ facilityId: current.facilityId })

  let originSession: SessionRecord = current
  let originTokenToKeep = input.currentToken as string
  if (input.originToken) {
    try {
      const candidate = await readSession(input.originToken)
      if (candidate.area === 'work' && candidate.facilityId === facilityId) {
        originSession = candidate
        originTokenToKeep = input.originToken
      }
    } catch {
      originSession = current
    }
  }

  const target = await readActiveStaffBasic(facilityId, input.targetStaffId)
  // ADR-0002: colaborador inexistente, inativo ou de outro lar falha sempre fechado.
  if (!target) throw new HttpError(403, 'colaborador não encontrado ou inativo')

  if (target.id === originSession.staffId) {
    if (current.id !== originSession.id) {
      await revokeAndAuditRestore({ facilityId, current, origin: originSession })
      return {
        nextSessionToken: originTokenToKeep,
        originTokenToKeep: null,
        targetStaffId: target.id,
        appEnv: env.appEnv,
        noop: false,
      }
    }
    return {
      nextSessionToken: originTokenToKeep,
      originTokenToKeep: null,
      targetStaffId: target.id,
      appEnv: env.appEnv,
      noop: true,
    }
  }

  if (target.id === current.staffId && current.id !== originSession.id) {
    return {
      nextSessionToken: input.currentToken as string,
      originTokenToKeep,
      targetStaffId: target.id,
      appEnv: env.appEnv,
      noop: true,
    }
  }

  // ADR-0011: sessão real em staff_sessions sem exigir password_hash em QA.
  const created = await createSession({
    facilityId,
    staffId: target.id,
    area: 'work',
  })

  if (input.originToken && current.id !== originSession.id) {
    await revokeSession(current)
  }

  await withTransaction(async (tx) => {
    await writeAudit(tx, {
      facilityId,
      actorStaffId: originSession.staffId,
      action: 'qa.impersonate.start',
      entityType: 'staff_sessions',
      entityId: created.session.id,
      reason: 'Modo Ver como (QA)',
      after: {
        actorStaffId: originSession.staffId,
        targetStaffId: target.id,
        targetBadge: target.badgeCode,
      },
    })
  })

  return {
    nextSessionToken: created.token,
    originTokenToKeep,
    targetStaffId: target.id,
    appEnv: env.appEnv,
    noop: false,
  }
}

export async function restoreQaOriginSession(input: {
  currentToken: string | null
  originToken: string | null
  compiled?: boolean
}): Promise<{
  restoredToken: string
  appEnv: ReturnType<typeof loadEnv>['appEnv']
}> {
  const env = assertQaEnabled(input.compiled)
  if (!input.originToken) throw new HttpError(400, 'sem sessão original')
  const current = await readSession(input.currentToken)
  const origin = await readSession(input.originToken)
  if (origin.area !== 'work' || origin.facilityId !== current.facilityId) {
    throw new HttpError(403, 'permissão recusada')
  }
  const facilityId = requireFacilityId({ facilityId: origin.facilityId })
  const originalActor = await readActiveStaffBasic(facilityId, origin.staffId)
  if (!originalActor) throw new HttpError(401, 'sessão inválida')

  if (current.id !== origin.id) {
    await revokeAndAuditRestore({ facilityId, current, origin })
  }

  return {
    restoredToken: input.originToken,
    appEnv: env.appEnv,
  }
}

export const loadQaStateFn = createServerFn({ method: 'GET' }).handler(async (): Promise<QaState> => {
  try {
    assertQaEnabled()
    const currentToken = getCookie(SESSION_COOKIE) ?? null
    const originToken = getCookie(QA_ORIGIN_COOKIE) ?? null
    const session = await readSession(currentToken)
    if (session.area !== 'work') return { enabled: false, impersonating: false, originalStaff: null, staff: [] }

    let originalStaff: QaState['originalStaff'] = null
    if (originToken) {
      try {
        const origin = await readSession(originToken)
        if (origin.area === 'work' && origin.facilityId === session.facilityId && origin.staffId !== session.staffId) {
          originalStaff = await readActiveStaffBasic(session.facilityId, origin.staffId)
        }
      } catch {
        originalStaff = null
      }
    }

    const staff = await listQaStaffForFacility(session.facilityId)
    return {
      enabled: true,
      impersonating: originalStaff !== null,
      originalStaff,
      staff,
    }
  } catch (error) {
    if (error instanceof HttpError) {
      setResponseStatus(error.status)
    }
    return { enabled: false, impersonating: false, originalStaff: null, staff: [] }
  }
})

export const impersonateStaffFn = createServerFn({ method: 'POST' })
  .validator(impersonateInput)
  .handler(async ({ data }) => {
    try {
      const currentToken = getCookie(SESSION_COOKIE) ?? null
      const originToken = getCookie(QA_ORIGIN_COOKIE) ?? null
      const result = await switchQaStaffSession({
        currentToken,
        originToken,
        targetStaffId: data.staffId,
      })
      if (result.noop && !originToken) {
        return { ok: true as const }
      }
      const nextCookie = sessionCookie(result.nextSessionToken, result.appEnv)
      if (result.originTokenToKeep === null) {
        deleteCookie(QA_ORIGIN_COOKIE, {
          httpOnly: true,
          sameSite: 'lax',
          path: nextCookie.path,
          secure: nextCookie.secure,
          maxAge: 0,
        })
      } else {
        const originCookie = sessionCookie(result.originTokenToKeep, result.appEnv)
        setCookie(QA_ORIGIN_COOKIE, originCookie.value, {
          httpOnly: originCookie.httpOnly,
          sameSite: originCookie.sameSite,
          path: originCookie.path,
          secure: originCookie.secure,
        })
      }
      if (!result.noop) {
        setCookie(nextCookie.name, nextCookie.value, {
          httpOnly: nextCookie.httpOnly,
          sameSite: nextCookie.sameSite,
          path: nextCookie.path,
          secure: nextCookie.secure,
        })
      }
      return { ok: true as const }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return { ok: false as const, message: error.message }
      }
      throw error
    }
  })

export const restoreOriginalStaffFn = createServerFn({ method: 'POST' }).handler(async () => {
  try {
    const result = await restoreQaOriginSession({
      currentToken: getCookie(SESSION_COOKIE) ?? null,
      originToken: getCookie(QA_ORIGIN_COOKIE) ?? null,
    })
    const restoredCookie = sessionCookie(result.restoredToken, result.appEnv)
    setCookie(restoredCookie.name, restoredCookie.value, {
      httpOnly: restoredCookie.httpOnly,
      sameSite: restoredCookie.sameSite,
      path: restoredCookie.path,
      secure: restoredCookie.secure,
    })
    deleteCookie(QA_ORIGIN_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      path: restoredCookie.path,
      secure: restoredCookie.secure,
      maxAge: 0,
    })
    return { ok: true as const }
  } catch (error) {
    if (error instanceof HttpError) {
      setResponseStatus(error.status)
      return { ok: false as const, message: error.message }
    }
    throw error
  }
})
