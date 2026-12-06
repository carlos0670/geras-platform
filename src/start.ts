import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { loadEnv } from './config/env.ts'

const requireEnv = createMiddleware().server(async ({ next }) => {
  loadEnv()
  return next()
})

// TanStack Start: CSRF só nas server functions. Rotas HTTP e webhooks saltam o filtro.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [requireEnv, csrfMiddleware],
}))
