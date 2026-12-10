import {
  createCsrfMiddleware,
  createMiddleware,
  createStart,
} from '@tanstack/react-start'
import { setResponseHeader } from '@tanstack/react-start/server'
import { loadEnv } from './config/env.ts'

const requireEnv = createMiddleware().server(async ({ next }) => {
  loadEnv()
  return next()
})

const securityHeaders = createMiddleware().server(async ({ next }) => {
  const env = loadEnv()
  setResponseHeader('x-content-type-options', 'nosniff')
  setResponseHeader('x-frame-options', 'DENY')
  setResponseHeader('referrer-policy', 'strict-origin-when-cross-origin')
  setResponseHeader('permissions-policy', 'geolocation=(), microphone=(), camera=(self)')
  setResponseHeader('content-security-policy', "frame-ancestors 'none'; object-src 'none'; base-uri 'self'")
  if (env.appEnv === 'production') {
    setResponseHeader('strict-transport-security', 'max-age=300; includeSubDomains')
  }
  return next()
})

// TanStack Start: CSRF só nas server functions. Rotas HTTP e webhooks saltam o filtro.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [requireEnv, securityHeaders, csrfMiddleware],
}))
