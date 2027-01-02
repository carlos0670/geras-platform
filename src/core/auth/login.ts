import { createServerFn } from '@tanstack/react-start'
import { deleteCookie, getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { z } from 'zod'
import { loadEnv } from '../../config/env.ts'
import { hasConfigAccess } from '../rbac/permissions.ts'
import { authenticate } from './authenticate.ts'
import { HttpError } from './http-error.ts'
import { performWorkLogout } from './logout.ts'
import { revokeSession, SESSION_COOKIE, sessionCookie } from './session-middleware.ts'
import { changeTemporaryPassword } from './temporary-password.ts'
import { switchSessionArea } from './switch-area.ts'
import { loadSessionContext, loadWorkContext } from './work-context.ts'

const loginInput = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  area: z.enum(['work', 'personal']).optional().default('work'),
})

export const getWorkContext = createServerFn({ method: 'GET' }).handler(async () => {
  return loadWorkContext(getCookie(SESSION_COOKIE) ?? null)
})

export const getSessionContext = createServerFn({ method: 'GET' }).handler(async () => {
  return loadSessionContext(getCookie(SESSION_COOKIE) ?? null, ['work', 'personal'])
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
  return performWorkLogout({
    getCookie,
    deleteCookie,
    revokeSessionFn: revokeSession,
  })
})

export const loginWork = createServerFn({ method: 'POST' })
  .validator(loginInput)
  .handler(async ({ data }) => {
    try {
      const result = await authenticate(data.username, data.password, data.area)
      if (result.mustChangePassword) {
        // Sem cookie nem sessão utilizável até trocar a temporária.
        return {
          ok: false as const,
          status: 200 as const,
          mustChangePassword: true as const,
          area: data.area,
          message: 'É o primeiro acesso: escolha a sua palavra-passe para continuar.',
        }
      }
      const cookie = sessionCookie(result.token, loadEnv().appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      return {
        ok: true as const,
        status: 200 as const,
        mustChangePassword: false as const,
        area: data.area,
        message: '',
      }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return {
          ok: false as const,
          status: error.status,
          mustChangePassword: false as const,
          area: data.area,
          message: error.message,
        }
      }
      throw error
    }
  })

const changeTemporaryInput = z.object({
  username: z.string().min(1),
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
  confirmPassword: z.string().min(1),
  area: z.enum(['work', 'personal']).optional().default('work'),
})

export const changeTemporaryPasswordWork = createServerFn({ method: 'POST' })
  .validator(changeTemporaryInput)
  .handler(async ({ data }) => {
    try {
      if (data.newPassword !== data.confirmPassword) {
        throw new HttpError(400, 'as palavras-passe novas não coincidem')
      }
      const result = await changeTemporaryPassword(data)
      const cookie = sessionCookie(result.token, loadEnv().appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      return { ok: true as const, status: 200 as const, area: result.area, message: '' }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return { ok: false as const, status: error.status, area: data.area, message: error.message }
      }
      throw error
    }
  })

const switchAreaInput = z.object({
  password: z.string().min(1),
  targetArea: z.enum(['work', 'personal']),
})

export const switchAreaWork = createServerFn({ method: 'POST' })
  .validator(switchAreaInput)
  .handler(async ({ data }) => {
    try {
      const result = await switchSessionArea({
        token: getCookie(SESSION_COOKIE) ?? null,
        password: data.password,
        targetArea: data.targetArea,
      })
      const cookie = sessionCookie(result.token, loadEnv().appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      const context = await loadSessionContext(result.token, ['work', 'personal'])
      return { ok: true as const, status: 200 as const, area: result.area, context, message: '' }
    } catch (error) {
      if (error instanceof HttpError) {
        setResponseStatus(error.status)
        return { ok: false as const, status: error.status, area: data.targetArea, context: null, message: error.message }
      }
      throw error
    }
  })
