import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import {
  approveVisit,
  cancelVisit,
  closeGate,
  openResidentGate,
  openStaffGate,
  openVisitGate,
  readFamilyChannel,
  readGate,
  readVisits,
  refuseVisit,
  registerWalkIn,
  requestVisit,
  sendFamilyMessage,
} from '../service.ts'
import {
  closeGateSchema,
  gateLookupSchema,
  openResidentGateSchema,
  openStaffGateSchema,
  openVisitGateSchema,
  registerWalkInSchema,
  requestVisitSchema,
  sendFamilyMessageSchema,
  visitDecisionSchema,
} from '../schemas.ts'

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

async function run<T>(work: () => Promise<T>) {
  try {
    return { ok: true as const, board: await work() }
  } catch (error) {
    return failure(error)
  }
}

export const loadRececaoRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('rececao.'))) {
    // ADR-0003: sem permissão de receção a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const loadGateFn = createServerFn({ method: 'GET' })
  .validator(gateLookupSchema)
  .handler(async ({ data }) => run(() => readGate(token(), data.day)))

export const openStaffGateFn = createServerFn({ method: 'POST' })
  .validator(openStaffGateSchema)
  .handler(async ({ data }) => run(() => openStaffGate(token(), data)))

export const openResidentGateFn = createServerFn({ method: 'POST' })
  .validator(openResidentGateSchema)
  .handler(async ({ data }) => run(() => openResidentGate(token(), data)))

export const openVisitGateFn = createServerFn({ method: 'POST' })
  .validator(openVisitGateSchema)
  .handler(async ({ data }) => run(() => openVisitGate(token(), data)))

export const closeGateFn = createServerFn({ method: 'POST' })
  .validator(closeGateSchema)
  .handler(async ({ data }) => run(() => closeGate(token(), data)))

export const loadVisitsFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readVisits(token())))

export const requestVisitFn = createServerFn({ method: 'POST' })
  .validator(requestVisitSchema)
  .handler(async ({ data }) => run(() => requestVisit(token(), data)))

export const approveVisitFn = createServerFn({ method: 'POST' })
  .validator(visitDecisionSchema)
  .handler(async ({ data }) => run(() => approveVisit(token(), data)))

export const refuseVisitFn = createServerFn({ method: 'POST' })
  .validator(visitDecisionSchema)
  .handler(async ({ data }) => run(() => refuseVisit(token(), data)))

export const cancelVisitFn = createServerFn({ method: 'POST' })
  .validator(visitDecisionSchema)
  .handler(async ({ data }) => run(() => cancelVisit(token(), data)))

export const registerWalkInFn = createServerFn({ method: 'POST' })
  .validator(registerWalkInSchema)
  .handler(async ({ data }) => run(() => registerWalkIn(token(), data)))

export const loadFamiliesFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readFamilyChannel(token())))

export const sendFamilyMessageFn = createServerFn({ method: 'POST' })
  .validator(sendFamilyMessageSchema)
  .handler(async ({ data }) => run(() => sendFamilyMessage(token(), data)))
