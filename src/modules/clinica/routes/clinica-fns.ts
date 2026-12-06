import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { readResidentPharmacyForTenant } from '../../financeiro/service.ts'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import {
  addClinicalAddendum,
  administerMed,
  approveHandover,
  listAlerts,
  listResidents,
  prepareHandover,
  prescribeMed,
  publishClinicalNote,
  readHandoverView,
  readNursing,
  recordVitals,
  refuseMed,
  removeMed,
  resolveAlert,
  saveClinicalNote,
  saveHandover,
  saveResident,
  setResidentWatch,
  signClinicalNote,
  validateClinicalNote,
} from '../service.ts'
import {
  addendumSchema,
  handoverLookupSchema,
  medActionSchema,
  noteIdSchema,
  prescribeMedSchema,
  recordVitalsSchema,
  resolveAlertSchema,
  saveHandoverSchema,
  saveNoteSchema,
  saveResidentSchema,
  setWatchSchema,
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

export const loadClinicaRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const context = await loadWorkContext(token())
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('clinica.'))) {
    // ADR-0003: sem permissão clínica a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  return { access: 'allowed' as const, context }
})

const residentLookupSchema = z.strictObject({
  residentId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
})

export const loadResidentPharmacyFn = createServerFn({ method: 'GET' })
  .validator(residentLookupSchema)
  .handler(async ({ data }) => {
    try {
      const context = await loadWorkContext(token())
      if (!context.authenticated) {
        setResponseStatus(401)
        return { ok: false as const, status: 401 as const, message: 'sessão em falta' }
      }
      const lines = await readResidentPharmacyForTenant({ facilityId: context.facility.id }, data.residentId)
      return { ok: true as const, lines }
    } catch (error) {
      return failure(error)
    }
  })

export const loadResidentsFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await listResidents(token())
    return { ok: true as const, board }
  } catch (error) {
    return failure(error)
  }
})

export const saveResidentFn = createServerFn({ method: 'POST' })
  .validator(saveResidentSchema)
  .handler(async ({ data }) => {
    try {
      const board = await saveResident(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const setWatchFn = createServerFn({ method: 'POST' })
  .validator(setWatchSchema)
  .handler(async ({ data }) => {
    try {
      const board = await setResidentWatch(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const loadNursingFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await readNursing(token())
    return { ok: true as const, board }
  } catch (error) {
    return failure(error)
  }
})

export const prescribeMedFn = createServerFn({ method: 'POST' })
  .validator(prescribeMedSchema)
  .handler(async ({ data }) => {
    try {
      const board = await prescribeMed(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const administerMedFn = createServerFn({ method: 'POST' })
  .validator(medActionSchema)
  .handler(async ({ data }) => {
    try {
      const board = await administerMed(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const refuseMedFn = createServerFn({ method: 'POST' })
  .validator(medActionSchema)
  .handler(async ({ data }) => {
    try {
      const board = await refuseMed(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const removeMedFn = createServerFn({ method: 'POST' })
  .validator(medActionSchema)
  .handler(async ({ data }) => {
    try {
      const board = await removeMed(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const recordVitalsFn = createServerFn({ method: 'POST' })
  .validator(recordVitalsSchema)
  .handler(async ({ data }) => {
    try {
      const board = await recordVitals(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const saveNoteFn = createServerFn({ method: 'POST' })
  .validator(saveNoteSchema)
  .handler(async ({ data }) => {
    try {
      const board = await saveClinicalNote(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const signNoteFn = createServerFn({ method: 'POST' })
  .validator(noteIdSchema)
  .handler(async ({ data }) => {
    try {
      const board = await signClinicalNote(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const validateNoteFn = createServerFn({ method: 'POST' })
  .validator(noteIdSchema)
  .handler(async ({ data }) => {
    try {
      const board = await validateClinicalNote(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const publishNoteFn = createServerFn({ method: 'POST' })
  .validator(noteIdSchema)
  .handler(async ({ data }) => {
    try {
      const board = await publishClinicalNote(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const addAddendumFn = createServerFn({ method: 'POST' })
  .validator(addendumSchema)
  .handler(async ({ data }) => {
    try {
      const board = await addClinicalAddendum(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const loadAlertsFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const board = await listAlerts(token())
    return { ok: true as const, board }
  } catch (error) {
    return failure(error)
  }
})

export const resolveAlertFn = createServerFn({ method: 'POST' })
  .validator(resolveAlertSchema)
  .handler(async ({ data }) => {
    try {
      const board = await resolveAlert(token(), data)
      return { ok: true as const, board }
    } catch (error) {
      return failure(error)
    }
  })

export const loadHandoverFn = createServerFn({ method: 'POST' })
  .validator(handoverLookupSchema)
  .handler(async ({ data }) => {
    try {
      const handover = await readHandoverView(token(), data)
      return { ok: true as const, handover }
    } catch (error) {
      return failure(error)
    }
  })

export const prepareHandoverFn = createServerFn({ method: 'POST' })
  .validator(handoverLookupSchema)
  .handler(async ({ data }) => {
    try {
      const handover = await prepareHandover(token(), data)
      return { ok: true as const, handover }
    } catch (error) {
      return failure(error)
    }
  })

export const saveHandoverFn = createServerFn({ method: 'POST' })
  .validator(saveHandoverSchema)
  .handler(async ({ data }) => {
    try {
      const handover = await saveHandover(token(), data)
      return { ok: true as const, handover }
    } catch (error) {
      return failure(error)
    }
  })

export const approveHandoverFn = createServerFn({ method: 'POST' })
  .validator(saveHandoverSchema)
  .handler(async ({ data }) => {
    try {
      const handover = await approveHandover(token(), data)
      return { ok: true as const, handover }
    } catch (error) {
      return failure(error)
    }
  })
