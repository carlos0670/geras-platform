import { createServerFn } from '@tanstack/react-start'
import { getCookie, setCookie, setResponseStatus } from '@tanstack/react-start/server'
import { loadEnv } from '../../../config/env.ts'
import { HttpError } from '../../../core/auth/http-error.ts'
import { loadSessionContext } from '../../../core/auth/work-context.ts'
import { readSession, SESSION_COOKIE, sessionCookie, type SessionArea } from '../../../core/auth/session-middleware.ts'
import {
  acceptPersonalSwap,
  askPersonalVacation,
  enterKiosk,
  proposePersonalSwap,
  readFieldBoard,
  readKioskBoard,
  readPersonalDesk,
  recordFieldEvent,
  refusePersonalSwap,
  reportFieldFault,
  savePersonalPin,
  submitPersonalAbsence,
} from '../service.ts'
import { ownDeskSchema, ownProposeSwapSchema, submitOwnAbsenceSchema, swapIdSchema } from '../../rh/schemas.ts'
import {
  enterKioskSchema,
  pairKioskSchema,
  personalPinSchema,
  personalVacationSchema,
  recordCareSchema,
  reportFaultSchema,
} from '../schemas.ts'

export const KIOSK_COOKIE = 'geras_kiosk'

type Failure = { ok: false; status: 400 | 401 | 403; message: string }

function failure(error: unknown): Failure {
  if (error instanceof HttpError) {
    setResponseStatus(error.status)
    return { ok: false, status: error.status, message: error.message }
  }
  throw error
}

function sessionToken(): string | null {
  return getCookie(SESSION_COOKIE) ?? null
}

function deviceToken(): string | null {
  return getCookie(KIOSK_COOKIE) ?? null
}

function pinMessage(result: {
  lockedUntil: string | null
  reason: 'locked' | 'missing' | 'rejected' | 'must_change'
}): string {
  if (result.reason === 'missing')
    return 'Este PIN ainda não está definido. Peça a quem gere os acessos para completar a ficha (data de nascimento).'
  if (result.reason === 'must_change')
    return 'É a primeira entrada: escolha o seu PIN antes de registar cuidados.'
  if (result.reason === 'locked' || result.lockedUntil) return 'PIN bloqueado durante 15 minutos.'
  return 'PIN incorreto.'
}

async function sessionArea(token: string | null): Promise<SessionArea | null> {
  if (!token) return null
  try {
    return (await readSession(token)).area
  } catch (error) {
    if (error instanceof HttpError) return null
    throw error
  }
}

export const loadKioskFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await readKioskBoard(deviceToken())
    return { ok: true as const, paired: true as const, board }
  } catch (error) {
    if (error instanceof HttpError && error.status === 401) {
      return { ok: true as const, paired: false as const, board: null }
    }
    return failure(error)
  }
})

export const pairKioskFn = createServerFn({ method: 'POST' })
  .validator(pairKioskSchema)
  .handler(async ({ data }) => {
    try {
      const board = await readKioskBoard(data.deviceCode)
      const cookie = sessionCookie(data.deviceCode, loadEnv().appEnv)
      setCookie(KIOSK_COOKIE, data.deviceCode, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        secure: cookie.secure,
      })
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const enterKioskFn = createServerFn({ method: 'POST' })
  .validator(enterKioskSchema)
  .handler(async ({ data }) => {
    try {
      const result = await enterKiosk(deviceToken(), data)
      if (!result.ok) {
        return {
          ok: false as const,
          status: 401 as const,
          mustChangePin: result.reason === 'must_change',
          message: pinMessage(result),
        }
      }
      const cookie = sessionCookie(result.token, loadEnv().appEnv)
      setCookie(cookie.name, cookie.value, {
        httpOnly: cookie.httpOnly,
        sameSite: cookie.sameSite,
        path: cookie.path,
        secure: cookie.secure,
      })
      return { ok: true as const, mustChangePin: false as const }
    } catch (error) {
      const failed = failure(error)
      return { ...failed, mustChangePin: false as const }
    }
  })

export const loadFieldRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const token = sessionToken()
  const context = await loadSessionContext(token, ['work', 'pda'])
  if (!context.authenticated) return { access: 'anonymous' as const }
  const area = await sessionArea(token)
  if (!context.permissions.includes('pda.record.create')) {
    setResponseStatus(403)
    return { access: 'forbidden' as const, context, area }
  }
  return { access: 'allowed' as const, context, area }
})

export const loadFieldFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await readFieldBoard(sessionToken())
    return { ok: true as const, board }
  } catch (error) {
    return failure(error)
  }
})

export const recordCareFn = createServerFn({ method: 'POST' })
  .validator(recordCareSchema)
  .handler(async ({ data }) => {
    try {
      const result = await recordFieldEvent(sessionToken(), data)
      return { ok: true as const, ...result }
    } catch (error) {
      return failure(error)
    }
  })

export const reportFaultFn = createServerFn({ method: 'POST' })
  .validator(reportFaultSchema)
  .handler(async ({ data }) => {
    try {
      await reportFieldFault(sessionToken(), data)
      return { ok: true as const }
    } catch (error) {
      return failure(error)
    }
  })

export const loadPersonalRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const token = sessionToken()
  const area = await sessionArea(token)
  if (area === 'work') {
    // Sessão de trabalho não abre a página pessoal: pede confirmação da
    // palavra-passe para trocar de área (sessões separadas).
    const context = await loadSessionContext(token, ['work'])
    if (!context.authenticated) return { access: 'anonymous' as const }
    return { access: 'switch' as const, context, area }
  }
  const context = await loadSessionContext(token, ['personal', 'pda'])
  if (!context.authenticated) return { access: 'anonymous' as const }
  return { access: 'allowed' as const, context, area }
})

export const loadPersonalFn = createServerFn({ method: 'POST' })
  .validator(ownDeskSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await readPersonalDesk(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const submitPersonalAbsenceFn = createServerFn({ method: 'POST' })
  .validator(submitOwnAbsenceSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await submitPersonalAbsence(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const savePersonalPinFn = createServerFn({ method: 'POST' })
  .validator(personalPinSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await savePersonalPin(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const askVacationFn = createServerFn({ method: 'POST' })
  .validator(personalVacationSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await askPersonalVacation(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const proposePersonalSwapFn = createServerFn({ method: 'POST' })
  .validator(ownProposeSwapSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await proposePersonalSwap(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const acceptPersonalSwapFn = createServerFn({ method: 'POST' })
  .validator(swapIdSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await acceptPersonalSwap(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })

export const refusePersonalSwapFn = createServerFn({ method: 'POST' })
  .validator(swapIdSchema)
  .handler(async ({ data }) => {
    try {
      const desk = await refusePersonalSwap(sessionToken(), data)
      return { ok: true as const, desk }
    } catch (error) {
      return failure(error)
    }
  })
