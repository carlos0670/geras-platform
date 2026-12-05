import { createServerFn } from '@tanstack/react-start'
import { getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { loadEnv } from '../../config/env.ts'
import { authenticate } from './authenticate.ts'
import { HttpError } from './http-error.ts'
import { readSession, SESSION_COOKIE, sessionCookie } from './session-middleware.ts'

const loginInput = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
})

export const getWorkSession = createServerFn({ method: 'GET' }).handler(async () => {
  const token = getCookie(SESSION_COOKIE) ?? null
  if (!token) return { authenticated: false as const }
  try {
    const session = await readSession(token)
    if (session.area !== 'work') return { authenticated: false as const }
    return { authenticated: true as const }
  } catch {
    return { authenticated: false as const }
  }
})

export const loginWork = createServerFn({ method: 'POST' })
  .validator(loginInput)
  .handler(async ({ data }) => {
    try {
      const result = await authenticate(data.username, data.password, 'work')
      const cookie = sessionCookie(result.token, loadEnv().appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      return { ok: true as const, status: 200 as const, message: '' }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return { ok: false as const, status: error.status, message: error.message }
      }
      throw error
    }
  })
