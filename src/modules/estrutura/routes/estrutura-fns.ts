import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import { issueOrderStockSchema, openOrderPayableSchema, openOrderSchema, orderIdSchema, saveEquipmentSchema } from '../schemas.ts'
import {
  cancelOrder,
  completeOrder,
  escalateOrderToTicket,
  issueOrderStock,
  openOrder,
  openOrderPayable,
  readEquipment,
  readMap,
  readOrders,
  saveEquipment,
  startOrder,
} from '../service.ts'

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

export const loadEstruturaRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('estrutura.') || permission.startsWith('maintenance.'))) {
    // ADR-0003: sem permissão de instalações a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const loadMapFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readMap(token())))
export const loadOrdersFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readOrders(token())))
export const openOrderFn = createServerFn({ method: 'POST' })
  .validator(openOrderSchema)
  .handler(async ({ data }) => run(() => openOrder(token(), data)))
export const startOrderFn = createServerFn({ method: 'POST' })
  .validator(orderIdSchema)
  .handler(async ({ data }) => run(() => startOrder(token(), data)))
export const cancelOrderFn = createServerFn({ method: 'POST' })
  .validator(orderIdSchema)
  .handler(async ({ data }) => run(() => cancelOrder(token(), data)))
export const issueOrderStockFn = createServerFn({ method: 'POST' })
  .validator(issueOrderStockSchema)
  .handler(async ({ data }) => run(() => issueOrderStock(token(), data)))
export const openOrderPayableFn = createServerFn({ method: 'POST' })
  .validator(openOrderPayableSchema)
  .handler(async ({ data }) => run(() => openOrderPayable(token(), data)))
export const completeOrderFn = createServerFn({ method: 'POST' })
  .validator(orderIdSchema)
  .handler(async ({ data }) => run(() => completeOrder(token(), data)))
export const loadEquipmentFn = createServerFn({ method: 'GET' }).handler(async () => run(() => readEquipment(token())))
export const saveEquipmentFn = createServerFn({ method: 'POST' })
  .validator(saveEquipmentSchema)
  .handler(async ({ data }) => run(() => saveEquipment(token(), data)))
export const escalateOrderToTicketFn = createServerFn({ method: 'POST' })
  .validator(orderIdSchema)
  .handler(async ({ data }) => run(() => escalateOrderToTicket(token(), data)))
