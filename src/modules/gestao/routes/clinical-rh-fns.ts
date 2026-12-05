import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { readClinicalSettings, readRhConfig, saveClinicalSettings, saveRhConfig } from '../service.ts'
import {
  saveClinicalSettingsSchema,
  saveRhConfigSchema,
  type ClinicalSettings,
  type RhConfig,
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

export const loadClinicalSettingsFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const settings: ClinicalSettings = await readClinicalSettings(token())
    return { ok: true as const, settings }
  } catch (error) {
    return failure(error)
  }
})

export const saveClinicalSettingsFn = createServerFn({ method: 'POST' })
  .validator(saveClinicalSettingsSchema)
  .handler(async ({ data }) => {
    try {
      const settings = await saveClinicalSettings(token(), data)
      return { ok: true as const, settings }
    } catch (error) {
      return failure(error)
    }
  })

export const loadRhConfigFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const config: RhConfig = await readRhConfig(token())
    return { ok: true as const, config }
  } catch (error) {
    return failure(error)
  }
})

export const saveRhConfigFn = createServerFn({ method: 'POST' })
  .validator(saveRhConfigSchema)
  .handler(async ({ data }) => {
    try {
      const config = await saveRhConfig(token(), data)
      return { ok: true as const, config }
    } catch (error) {
      return failure(error)
    }
  })
