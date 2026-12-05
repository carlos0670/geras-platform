import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import {
  readAccessProfiles,
  readAuditTrail,
  readDevices,
  readIntegrations,
  registerDevice,
  removeAccessProfile,
  saveAccessProfile,
  saveIntegration,
  setDeviceStatus,
} from '../service.ts'
import {
  registerDeviceSchema,
  removeAccessProfileSchema,
  saveAccessProfileSchema,
  saveIntegrationSchema,
  setDeviceStatusSchema,
  type AccessProfiles,
  type AuditTrail,
  type DeviceList,
  type DeviceRegistration,
  type IntegrationList,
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

export const loadAccessProfilesFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const profiles: AccessProfiles = await readAccessProfiles(token())
    return { ok: true as const, profiles }
  } catch (error) {
    return failure(error)
  }
})

export const saveAccessProfileFn = createServerFn({ method: 'POST' })
  .validator(saveAccessProfileSchema)
  .handler(async ({ data }) => {
    try {
      const profiles = await saveAccessProfile(token(), data)
      return { ok: true as const, profiles }
    } catch (error) {
      return failure(error)
    }
  })

export const removeAccessProfileFn = createServerFn({ method: 'POST' })
  .validator(removeAccessProfileSchema)
  .handler(async ({ data }) => {
    try {
      const profiles = await removeAccessProfile(token(), data)
      return { ok: true as const, profiles }
    } catch (error) {
      return failure(error)
    }
  })

export const loadDevicesFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const devices: DeviceList = await readDevices(token())
    return { ok: true as const, devices }
  } catch (error) {
    return failure(error)
  }
})

export const registerDeviceFn = createServerFn({ method: 'POST' })
  .validator(registerDeviceSchema)
  .handler(async ({ data }) => {
    try {
      const registration: DeviceRegistration = await registerDevice(token(), data)
      return { ok: true as const, registration }
    } catch (error) {
      return failure(error)
    }
  })

export const setDeviceStatusFn = createServerFn({ method: 'POST' })
  .validator(setDeviceStatusSchema)
  .handler(async ({ data }) => {
    try {
      const devices = await setDeviceStatus(token(), data)
      return { ok: true as const, devices }
    } catch (error) {
      return failure(error)
    }
  })

export const loadIntegrationsFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const integrations: IntegrationList = await readIntegrations(token())
    return { ok: true as const, integrations }
  } catch (error) {
    return failure(error)
  }
})

export const saveIntegrationFn = createServerFn({ method: 'POST' })
  .validator(saveIntegrationSchema)
  .handler(async ({ data }) => {
    try {
      const integrations = await saveIntegration(token(), data)
      return { ok: true as const, integrations }
    } catch (error) {
      return failure(error)
    }
  })

export const loadAuditTrailFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const trail: AuditTrail = await readAuditTrail(token())
    return { ok: true as const, trail }
  } catch (error) {
    return failure(error)
  }
})
