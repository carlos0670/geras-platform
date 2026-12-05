import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { HttpError } from '../../../core/auth/http-error.ts'
import { requirePermission } from '../../../core/auth/require-permission.ts'
import { readSession, SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import {
  createHolidaySchema,
  deleteHolidaySchema,
  updateFacilityBrandSchema,
  updateFacilityProfileSchema,
  uploadFacilityLogoSchema,
} from '../schemas.ts'
import {
  createHoliday,
  deleteHoliday,
  getFacilityIdentity,
  removeFacilityLogo,
  updateFacilityBrand,
  updateFacilityProfile,
  uploadFacilityLogo,
  type SessionActor,
} from '../service.ts'
import type { FacilityIdentity } from '../types.ts'

export type ConfigPage =
  | { authenticated: false }
  | { authenticated: true; canManage: boolean; identity: FacilityIdentity }

export type MutationResult =
  | { ok: true; identity: FacilityIdentity }
  | { ok: false; status: number; message: string }

function parseInput<T extends z.ZodType>(schema: T) {
  return (input: z.input<T>): z.output<T> => {
    const parsed = schema.safeParse(input)
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? 'dados inválidos')
    return parsed.data
  }
}

function actor(): SessionActor {
  return { token: getCookie(SESSION_COOKIE) ?? null }
}

function fail(error: unknown): MutationResult {
  if (error instanceof HttpError) {
    setResponseStatus(error.status)
    return { ok: false, status: error.status, message: error.message }
  }
  throw error
}

export const loadConfiguracao = createServerFn({ method: 'GET' }).handler(async (): Promise<ConfigPage> => {
  const token = getCookie(SESSION_COOKIE) ?? null
  try {
    const session = await readSession(token)
    if (session.area !== 'work') return { authenticated: false }
    const identity = await getFacilityIdentity({ facilityId: session.facilityId })
    let canManage = false
    try {
      await requirePermission({ token, area: 'work', permission: 'config.facility.manage' })
      canManage = true
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
    }
    return { authenticated: true, canManage, identity }
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) return { authenticated: false }
    throw error
  }
})

export const saveFacilityProfile = createServerFn({ method: 'POST' })
  .validator(parseInput(updateFacilityProfileSchema))
  .handler(async ({ data }): Promise<MutationResult> => {
    try {
      const identity = await updateFacilityProfile(actor(), data)
      return { ok: true, identity }
    } catch (error) {
      return fail(error)
    }
  })

export const saveFacilityBrand = createServerFn({ method: 'POST' })
  .validator(parseInput(updateFacilityBrandSchema))
  .handler(async ({ data }): Promise<MutationResult> => {
    try {
      const identity = await updateFacilityBrand(actor(), data)
      return { ok: true, identity }
    } catch (error) {
      return fail(error)
    }
  })

export const saveFacilityLogo = createServerFn({ method: 'POST' })
  .validator(parseInput(uploadFacilityLogoSchema))
  .handler(async ({ data }): Promise<MutationResult> => {
    try {
      const identity = await uploadFacilityLogo(actor(), data)
      return { ok: true, identity }
    } catch (error) {
      return fail(error)
    }
  })

export const clearFacilityLogo = createServerFn({ method: 'POST' }).handler(async (): Promise<MutationResult> => {
  try {
    const identity = await removeFacilityLogo(actor())
    return { ok: true, identity }
  } catch (error) {
    return fail(error)
  }
})

export const saveHoliday = createServerFn({ method: 'POST' })
  .validator(parseInput(createHolidaySchema))
  .handler(async ({ data }): Promise<MutationResult> => {
    try {
      const identity = await createHoliday(actor(), data)
      return { ok: true, identity }
    } catch (error) {
      return fail(error)
    }
  })

export const removeHoliday = createServerFn({ method: 'POST' })
  .validator(parseInput(deleteHolidaySchema))
  .handler(async ({ data }): Promise<MutationResult> => {
    try {
      const identity = await deleteHoliday(actor(), data.id)
      return { ok: true, identity }
    } catch (error) {
      return fail(error)
    }
  })
