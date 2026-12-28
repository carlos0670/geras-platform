import { createServerFn } from '@tanstack/react-start'
import { getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { HttpError } from '../auth/http-error.ts'
import { readSession, revokeSession, SESSION_COOKIE, sessionCookie } from '../auth/session-middleware.ts'
import { createQaSessionForStaff, listQaLoginUsers, type QaLoginUser } from './service.ts'

const qaLoginInput = z.object({
  staffId: z.string().uuid(),
})

type QaListResult =
  | { ok: true; enabled: true; users: QaLoginUser[] }
  | { ok: false; enabled: false; message: string }

type QaLoginResult =
  | { ok: true }
  | { ok: false; status: 400 | 401 | 403; message: string }

export const loadQaLoginListFn = createServerFn({ method: 'GET' }).handler(async (): Promise<QaListResult> => {
  try {
    const users = await listQaLoginUsers()
    return { ok: true as const, enabled: true as const, users }
  } catch (error) {
    if (error instanceof HttpError) {
      setResponseStatus(error.status)
      return { ok: false as const, enabled: false as const, message: error.message }
    }
    throw error
  }
})

export const qaLoginAsStaffFn = createServerFn({ method: 'POST' })
  .validator(qaLoginInput)
  .handler(async ({ data }): Promise<QaLoginResult> => {
    try {
      const previousToken = getCookie(SESSION_COOKIE) ?? null
      const result = await createQaSessionForStaff({ staffId: data.staffId })

      if (previousToken) {
        try {
          const prev = await readSession(previousToken)
          await revokeSession(prev)
        } catch (error) {
          if (!(error instanceof HttpError)) throw error
        }
      }

      const cookie = sessionCookie(result.token, result.appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      return { ok: true as const }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return { ok: false as const, status: error.status, message: error.message }
      }
      throw error
    }
  })
