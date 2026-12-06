import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import {
  addCommentSchema,
  cancelTicketSchema,
  confirmClosureSchema,
  createTicketSchema,
  listTicketsFilterSchema,
  reopenTicketSchema,
  ticketIdSchema,
  transitionTicketSchema,
  updateSubtaskSchema,
} from '../schemas.ts'
import {
  addTicketComment,
  cancelTicket,
  confirmTicketClosure,
  countOpenTickets,
  createTicket,
  readTicketDetail,
  readTicketsBoard,
  reopenTicket,
  transitionTicket,
  updateSubtaskStatus,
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
    return { ok: true as const, data: await work() }
  } catch (error) {
    return failure(error)
  }
}

export const loadTicketsRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  const allowed =
    context.permissions.includes('tickets.own_sector.view') || context.permissions.includes('tickets.all.view')
  if (!allowed) {
    // ADR-0003: sem permissão de consulta de tickets a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

export const loadOpenTicketsCountFn = createServerFn({ method: 'GET' }).handler(async () => {
  const count = await countOpenTickets(token())
  return { count }
})

export const loadTicketsBoardFn = createServerFn({ method: 'POST' })
  .validator(listTicketsFilterSchema)
  .handler(async ({ data }) => run(() => readTicketsBoard(token(), data)))

export const loadTicketDetailFn = createServerFn({ method: 'POST' })
  .validator(ticketIdSchema)
  .handler(async ({ data }) => run(() => readTicketDetail(token(), data)))

export const createTicketFn = createServerFn({ method: 'POST' })
  .validator(createTicketSchema)
  .handler(async ({ data }) => run(() => createTicket(token(), data)))

export const updateSubtaskStatusFn = createServerFn({ method: 'POST' })
  .validator(updateSubtaskSchema)
  .handler(async ({ data }) => run(() => updateSubtaskStatus(token(), data)))

export const transitionTicketFn = createServerFn({ method: 'POST' })
  .validator(transitionTicketSchema)
  .handler(async ({ data }) => run(() => transitionTicket(token(), data)))

export const confirmTicketClosureFn = createServerFn({ method: 'POST' })
  .validator(confirmClosureSchema)
  .handler(async ({ data }) => run(() => confirmTicketClosure(token(), data)))

export const reopenTicketFn = createServerFn({ method: 'POST' })
  .validator(reopenTicketSchema)
  .handler(async ({ data }) => run(() => reopenTicket(token(), data)))

export const cancelTicketFn = createServerFn({ method: 'POST' })
  .validator(cancelTicketSchema)
  .handler(async ({ data }) => run(() => cancelTicket(token(), data)))

export const addTicketCommentFn = createServerFn({ method: 'POST' })
  .validator(addCommentSchema)
  .handler(async ({ data }) => run(() => addTicketComment(token(), data)))
