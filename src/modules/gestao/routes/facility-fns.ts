import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { addFacilityHoliday, readFacilityIdentity, removeFacilityHoliday, saveFacilityIdentity } from '../service.ts'
import { addHolidaySchema, removeHolidaySchema, saveFacilityIdentitySchema, type FacilityHoliday, type FacilityIdentity } from '../schemas.ts'

type Failure = { ok: false; status: 400 | 401 | 403; message: string }

function failure(error: unknown): Failure {
  if (error instanceof HttpError) {
    setResponseStatus(error.status)
    return { ok: false, status: error.status, message: error.message }
  }
  throw error
}

function token(): string | null {
  return getCookie(SESSION_COOKIE) ?? null
}

export const loadFacilityIdentityFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const identity: FacilityIdentity = await readFacilityIdentity(token())
    return { ok: true as const, identity }
  } catch (error) {
    return failure(error)
  }
})

export const saveFacilityIdentityFn = createServerFn({ method: 'POST' })
  .validator(saveFacilityIdentitySchema)
  .handler(async ({ data }) => {
    try {
      const identity = await saveFacilityIdentity(token(), data)
      return { ok: true as const, identity }
    } catch (error) {
      return failure(error)
    }
  })

export const addFacilityHolidayFn = createServerFn({ method: 'POST' })
  .validator(addHolidaySchema)
  .handler(async ({ data }) => {
    try {
      const holidays: FacilityHoliday[] = await addFacilityHoliday(token(), data)
      return { ok: true as const, holidays }
    } catch (error) {
      return failure(error)
    }
  })

export const removeFacilityHolidayFn = createServerFn({ method: 'POST' })
  .validator(removeHolidaySchema)
  .handler(async ({ data }) => {
    try {
      const holidays = await removeFacilityHoliday(token(), data)
      return { ok: true as const, holidays }
    } catch (error) {
      return failure(error)
    }
  })
