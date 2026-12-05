import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { readPricing, saveExtra, savePrice, saveResidentType } from '../service.ts'
import { saveExtraSchema, savePriceSchema, saveResidentTypeSchema, type Pricing } from '../schemas.ts'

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

export const loadPricingFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const pricing: Pricing = await readPricing(token())
    return { ok: true as const, pricing }
  } catch (error) {
    return failure(error)
  }
})

export const saveResidentTypeFn = createServerFn({ method: 'POST' })
  .validator(saveResidentTypeSchema)
  .handler(async ({ data }) => {
    try {
      const pricing = await saveResidentType(token(), data)
      return { ok: true as const, pricing }
    } catch (error) {
      return failure(error)
    }
  })

export const savePriceFn = createServerFn({ method: 'POST' })
  .validator(savePriceSchema)
  .handler(async ({ data }) => {
    try {
      const pricing = await savePrice(token(), data)
      return { ok: true as const, pricing }
    } catch (error) {
      return failure(error)
    }
  })

export const saveExtraFn = createServerFn({ method: 'POST' })
  .validator(saveExtraSchema)
  .handler(async ({ data }) => {
    try {
      const pricing = await saveExtra(token(), data)
      return { ok: true as const, pricing }
    } catch (error) {
      return failure(error)
    }
  })
