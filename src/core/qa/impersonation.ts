import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { HttpError } from '../auth/http-error.ts'
import { SESSION_COOKIE, sessionCookie } from '../auth/session-middleware.ts'
import {
  QA_ORIGIN_COOKIE,
  readQaState,
  restoreQaOriginSession,
  switchQaStaffSession,
  type QaStaffOption,
  type QaState,
} from './service.ts'

export type { QaStaffOption, QaState }

const impersonateInput = z.object({
  staffId: z.string().uuid(),
})

export const loadQaStateFn = createServerFn({ method: 'GET' }).handler(async (): Promise<QaState> => {
  try {
    return await readQaState({
      currentToken: getCookie(SESSION_COOKIE) ?? null,
      originToken: getCookie(QA_ORIGIN_COOKIE) ?? null,
    })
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
