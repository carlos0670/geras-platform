import { z } from 'zod'
import { DEFAULT_THEME_CONFIG, type FacilityThemeConfig } from '../../config/theme.config.ts'
import { getPool } from '../db/pool.ts'
import { requireFacilityId } from '../db/query.ts'
import { isPermission, PERMISSIONS, type Permission } from '../rbac/permissions.ts'
import { createStorage } from '../storage/index.ts'
import { HttpError } from './http-error.ts'
import { readSession, type SessionArea } from './session-middleware.ts'

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/)

const facilityColors = z.object({
  pine: hexColor,
  pineDeep: hexColor,
  pineSubtle: hexColor,
  paper: hexColor,
})

export type WorkStaff = {
  id: string
  fullName: string
  badgeCode: string
}

export type WorkFacility = {
  id: string
  name: string
  colors: FacilityThemeConfig['colors']
  logoUrl: string | null
}

export type WorkContext =
  | { authenticated: false }
  | {
      authenticated: true
      area: SessionArea
      staff: WorkStaff
      facility: WorkFacility
      permissions: Permission[]
    }

type StaffRow = {
  id: string
  full_name: string
  badge_code: string
  active: boolean
  must_change_password: boolean
}

type FacilityRow = {
  id: string
  name: string
  brand_primary_hex: string
  brand_primary_deep_hex: string
  brand_subtle_hex: string
  brand_paper_hex: string
  storage_key: string | null
}

function unauthenticated(): WorkContext {
  return { authenticated: false }
}

function colorsFromRow(row: FacilityRow): FacilityThemeConfig['colors'] {
  const parsed = facilityColors.safeParse({
    pine: row.brand_primary_hex,
    pineDeep: row.brand_primary_deep_hex,
    pineSubtle: row.brand_subtle_hex,
    paper: row.brand_paper_hex,
  })
  return parsed.success ? parsed.data : DEFAULT_THEME_CONFIG.colors
}

async function logoUrlFor(storageKey: string | null): Promise<string | null> {
  if (!storageKey) return null
  try {
    return await createStorage().getSignedUrl(storageKey, 20 * 60)
  } catch {
    return null
  }
}

export async function loadWorkContext(token: string | null): Promise<WorkContext> {
  return loadSessionContext(token, ['work'])
}

export async function loadSessionContext(token: string | null, areas: readonly SessionArea[]): Promise<WorkContext> {
  if (!token) return unauthenticated()

  let session
  try {
    session = await readSession(token)
  } catch (error) {
    if (error instanceof HttpError) return unauthenticated()
    throw error
  }
  if (!areas.includes(session.area)) return unauthenticated()

  const facilityId = requireFacilityId({ facilityId: session.facilityId })
  const staff = await getPool().query<StaffRow>(
    `SELECT s.id, s.full_name, s.badge_code, s.active,
            COALESCE(l.must_change_password, FALSE) AS must_change_password
     FROM staff s
     LEFT JOIN staff_logins l ON l.staff_id = s.id AND l.facility_id = s.facility_id
     WHERE s.id = $1 AND s.facility_id = $2`,
    [session.staffId, facilityId],
  )
  const actor = staff.rows[0]
  if (!actor || staff.rows.length !== 1 || actor.active !== true) {
    // ADR-0003: ator em falta ou inativo não autentica.
    return unauthenticated()
  }
  if (session.area !== 'pda' && actor.must_change_password) {
    // Temporária por trocar: o painel volta ao ecrã de entrada, onde a troca
    // se faz. A sessão PDA não depende desta palavra-passe.
    return unauthenticated()
  }

  const facility = await getPool().query<FacilityRow>(
    `SELECT f.id, f.name, f.brand_primary_hex, f.brand_primary_deep_hex, f.brand_subtle_hex, f.brand_paper_hex,
            a.storage_key
     FROM facilities f
     LEFT JOIN attachments a
       ON a.id = f.brand_logo_attachment_id
      AND a.facility_id = f.id
     WHERE f.id = $1`,
    [facilityId],
  )
  const home = facility.rows[0]
  if (!home || facility.rows.length !== 1) {
    // ADR-0002: sem a facility da sessão não há contexto.
    return unauthenticated()
  }

  const granted = await getPool().query<{ permission: string }>(
    `SELECT rp.permission
     FROM staff s
     JOIN role_permissions rp
       ON rp.role_id = s.role_id
      AND rp.facility_id = s.facility_id
     WHERE s.id = $1
       AND s.facility_id = $2
       AND s.active = TRUE`,
    [actor.id, facilityId],
  )
  const known = new Set(granted.rows.map((row) => row.permission).filter(isPermission))
  const permissions = PERMISSIONS.filter((permission) => known.has(permission))

  return {
    authenticated: true,
    area: session.area,
    staff: {
      id: actor.id,
      fullName: actor.full_name,
      badgeCode: actor.badge_code,
    },
    facility: {
      id: home.id,
      name: home.name,
      colors: colorsFromRow(home),
      logoUrl: await logoUrlFor(home.storage_key),
    },
    permissions,
  }
}
