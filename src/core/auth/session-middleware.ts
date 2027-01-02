import { loadEnv, type AppEnvName } from '../../config/env.ts'
import { getPool } from '../db/pool.ts'
import { requireFacilityId } from '../db/query.ts'
import { HttpError } from './http-error.ts'
import { hashToken, newOpaqueToken } from './token.ts'

export const SESSION_COOKIE = 'geras_session'
export type SessionArea = 'work' | 'personal' | 'pda'

export type SessionSettings = {
  desktop_idle_minutes: number
  personal_idle_minutes: number
  pda_idle_minutes: number
}

export type SessionRecord = {
  id: string
  facilityId: string
  staffId: string
  area: SessionArea
  expiresAt: Date
}

/**
 * Inatividade por área: trabalho curta (20 min por defeito), página pessoal
 * longa (480 min = 8 h por defeito), PDA muito curta (5 min por defeito).
 * Trabalho e pessoal deslizam com o uso; o PDA não desliza.
 */
export function sessionTtlMs(area: SessionArea, settings: SessionSettings): number {
  if (area === 'pda') return settings.pda_idle_minutes * 60_000
  if (area === 'personal') return settings.personal_idle_minutes * 60_000
  return settings.desktop_idle_minutes * 60_000
}

export function sessionCookie(token: string, appEnv: AppEnvName): {
  name: string
  value: string
  httpOnly: true
  sameSite: 'lax'
  path: '/'
  secure: boolean
} {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: appEnv === 'production',
  }
}

async function loadSettings(facilityId: string): Promise<SessionSettings> {
  const id = requireFacilityId({ facilityId })
  const result = await getPool().query<SessionSettings>(
    `SELECT desktop_idle_minutes, personal_idle_minutes, pda_idle_minutes
     FROM facility_settings
     WHERE facility_id = $1`,
    [id],
  )
  const row = result.rows[0]
  if (!row) throw new HttpError(401, 'sessão inválida')
  return row
}

export async function createSession(input: {
  facilityId: string
  staffId: string
  area: SessionArea
}): Promise<{ token: string; tokenHash: string; session: SessionRecord }> {
  const facilityId = requireFacilityId({ facilityId: input.facilityId })
  const settings = await loadSettings(facilityId)
  const token = newOpaqueToken()
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + sessionTtlMs(input.area, settings))
  const inserted = await getPool().query<{ id: string }>(
    `INSERT INTO staff_sessions (facility_id, staff_id, token_hash, area, expires_at)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [facilityId, input.staffId, tokenHash, input.area, expiresAt],
  )
  const id = inserted.rows[0]?.id
  if (!id) throw new HttpError(401, 'sessão inválida')
  return {
    token,
    tokenHash,
    session: { id, facilityId, staffId: input.staffId, area: input.area, expiresAt },
  }
}

export async function readSession(token: string | null): Promise<SessionRecord> {
  if (!token) {
    // ADR-0002: sem cookie válido não há facility_id.
    throw new HttpError(401, 'sessão inválida')
  }
  const tokenHash = hashToken(token)
  const result = await getPool().query<{
    id: string
    facility_id: string
    staff_id: string
    area: SessionArea
    expires_at: Date
    desktop_idle_minutes: number
    personal_idle_minutes: number
    pda_idle_minutes: number
  }>(
    `SELECT s.id, s.facility_id, s.staff_id, s.area, s.expires_at,
            fs.desktop_idle_minutes, fs.personal_idle_minutes, fs.pda_idle_minutes
     FROM staff_sessions s
     JOIN facility_settings fs ON fs.facility_id = s.facility_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL`,
    [tokenHash],
  )
  const row = result.rows[0]
  if (!row || result.rows.length !== 1) throw new HttpError(401, 'sessão inválida')
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new HttpError(401, 'sessão inválida')

  let expiresAt = new Date(row.expires_at)
  if (row.area === 'work' || row.area === 'personal') {
    expiresAt = new Date(
      Date.now() +
        sessionTtlMs(row.area, {
          desktop_idle_minutes: row.desktop_idle_minutes,
          personal_idle_minutes: row.personal_idle_minutes,
          pda_idle_minutes: row.pda_idle_minutes,
        }),
    )
    await getPool().query(
      `UPDATE staff_sessions
       SET expires_at = $1
       WHERE id = $2 AND facility_id = $3 AND revoked_at IS NULL`,
      [expiresAt, row.id, row.facility_id],
    )
  }

  return {
    id: row.id,
    facilityId: row.facility_id,
    staffId: row.staff_id,
    area: row.area,
    expiresAt,
  }
}

export async function revokeSession(session: Pick<SessionRecord, 'id' | 'facilityId'>): Promise<void> {
  const facilityId = requireFacilityId({ facilityId: session.facilityId })
  // ADR-0002: a revogação fica presa à facility da sessão.
  await getPool().query(
    `UPDATE staff_sessions
     SET revoked_at = now()
     WHERE id = $1 AND facility_id = $2`,
    [session.id, facilityId],
  )
}

export function applySessionCookie(token: string): { name: string; value: string; secure: boolean } {
  const cookie = sessionCookie(token, loadEnv().appEnv)
  return { name: cookie.name, value: cookie.value, secure: cookie.secure }
}
