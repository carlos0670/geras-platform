import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import { readShiftPanel } from '../service.ts'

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

export const loadVisaoGeralRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('dashboard.'))) {
    // ADR-0003: sem a visão geral a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const loadShiftPanelFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await readShiftPanel(token())
    return { ok: true as const, board }
  } catch (error) {
    return failure(error)
  }
})
