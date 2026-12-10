import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { loadEnv } from '../../config/env.ts'
import { hasConfigAccess } from '../rbac/permissions.ts'
import { authenticate } from './authenticate.ts'
import { HttpError } from './http-error.ts'
import { readSession, revokeSession, SESSION_COOKIE, sessionCookie } from './session-middleware.ts'
import { loadWorkContext } from './work-context.ts'

const loginInput = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
})

export const getWorkContext = createServerFn({ method: 'GET' }).handler(async () => {
  return loadWorkContext(getCookie(SESSION_COOKIE) ?? null)
})

export const getWorkSession = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(getCookie(SESSION_COOKIE) ?? null)
  if (!context.authenticated) return { authenticated: false as const }
  return { authenticated: true as const }
})

export const loadConfigRoute = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(getCookie(SESSION_COOKIE) ?? null)
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!hasConfigAccess(context.permissions)) {
    // ADR-0003: sem permissão config.* a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const logoutWork = createServerFn({ method: 'POST' }).handler(async () => {
  const token = getCookie(SESSION_COOKIE) ?? null
  if (token) {
    try {
      const session = await readSession(token)
      await revokeSession(session)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
    }
  }
  const cookie = sessionCookie('', loadEnv().appEnv)
  deleteCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: cookie.path,
    secure: cookie.secure,
  })
  if (typeof __BUILD_QA_LAYER__ !== 'undefined' && __BUILD_QA_LAYER__) {
    const qaOriginToken = getCookie('geras_qa_origin') ?? null
    if (qaOriginToken) {
      try {
        const originSession = await readSession(qaOriginToken)
        await revokeSession(originSession)
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
      }
    }
    deleteCookie('geras_qa_origin', {
      httpOnly: true,
      sameSite: 'lax',
      path: cookie.path,
      secure: cookie.secure,
    })
  }
  return { ok: true as const }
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
