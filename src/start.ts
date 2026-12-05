import { createMiddleware, createStart } from '@tanstack/react-start'
import { loadEnv } from './config/env.ts'

const requireEnv = createMiddleware().server(async ({ next }) => {
  loadEnv()
  return next()
})

export const startInstance = createStart(() => ({
  requestMiddleware: [requireEnv],
}))
