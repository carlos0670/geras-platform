import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { loadWorkContext } from '../../../core/auth/work-context.ts'
import {
  acceptShiftSwap,
  addTimesheetAdjustment,
  approveAttendance,
  approveVacation,
  cancelVacation,
  closeTimesheet,
  confirmMissedShift,
  confirmMissedShiftsBulk,
  reopenTimesheet,
  confirmShiftSwap,
  countPendingRhRequests,
  deactivateStaff,
  decideOvertime,
  editScaleCell,
  issueStaffAccess,
  listStaff,
  proposeShiftSwap,
  publishScale,
  readAttendance,
  readScale,
  readStaffAttendanceSheet,
  readVacations,
  recordAbsence,
  recordManualAttendance,
  resetStaffPdaPin,
  reviewAbsence,
  rectifyAttendance,
  refuseShiftSwap,
  refuseVacation,
  requestVacation,
  rescheduleVacation,
  saveStaff,
} from '../service.ts'
import {
  adjustmentSchema,
  approveAttendanceSchema,
  attendanceLookupSchema,
  closeTimesheetSchema,
  deactivateStaffSchema,
  decideOvertimeSchema,
  editScaleCellSchema,
  manualAttendanceSchema,
  proposeSwapSchema,
  publishScaleSchema,
  confirmMissedSchema,
  confirmMissedBulkSchema,
  reopenTimesheetSchema,
  recordAbsenceSchema,
  reviewAbsenceSchema,
  rectifyAttendanceSchema,
  requestVacationSchema,
  rescheduleVacationSchema,
  saveStaffSchema,
  staffAccessSchema,
  scaleLookupSchema,
  staffAttendanceSheetLookupSchema,
  swapIdSchema,
  vacationDecisionSchema,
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

export const loadRhRouteFn = createServerFn({ method: 'GET' }).handler(async () => {
  const session = token()
  const context = await loadWorkContext(session)
  if (!context.authenticated) return { access: 'anonymous' as const }
  if (!context.permissions.some((permission) => permission.startsWith('rh.'))) {
    // ADR-0003: sem permissão de RH a resposta é 403.
    setResponseStatus(403)
    return { access: 'forbidden' as const, context }
  }
  const pendingRequests = await countPendingRhRequests(session)
  return { access: 'allowed' as const, context, pendingRequests }
})

export const loadStaffFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    return { ok: true as const, board: await listStaff(token()) }
  } catch (error) {
    return failure(error)
  }
})

export const saveStaffFn = createServerFn({ method: 'POST' })
  .validator(saveStaffSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await saveStaff(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const issueStaffAccessFn = createServerFn({ method: 'POST' })
  .validator(staffAccessSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await issueStaffAccess(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const resetStaffPdaPinFn = createServerFn({ method: 'POST' })
  .validator(staffAccessSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await resetStaffPdaPin(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const deactivateStaffFn = createServerFn({ method: 'POST' })
  .validator(deactivateStaffSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await deactivateStaff(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const loadScaleFn = createServerFn({ method: 'GET' })
  .validator(scaleLookupSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await readScale(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const editScaleCellFn = createServerFn({ method: 'POST' })
  .validator(editScaleCellSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await editScaleCell(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const publishScaleFn = createServerFn({ method: 'POST' })
  .validator(publishScaleSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await publishScale(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const proposeSwapFn = createServerFn({ method: 'POST' })
  .validator(proposeSwapSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await proposeShiftSwap(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const acceptSwapFn = createServerFn({ method: 'POST' })
  .validator(swapIdSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await acceptShiftSwap(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const refuseSwapFn = createServerFn({ method: 'POST' })
  .validator(swapIdSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await refuseShiftSwap(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const confirmSwapFn = createServerFn({ method: 'POST' })
  .validator(swapIdSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await confirmShiftSwap(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const loadVacationsFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    return { ok: true as const, board: await readVacations(token()) }
  } catch (error) {
    return failure(error)
  }
})

export const requestVacationFn = createServerFn({ method: 'POST' })
  .validator(requestVacationSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await requestVacation(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const approveVacationFn = createServerFn({ method: 'POST' })
  .validator(vacationDecisionSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await approveVacation(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const refuseVacationFn = createServerFn({ method: 'POST' })
  .validator(vacationDecisionSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await refuseVacation(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const cancelVacationFn = createServerFn({ method: 'POST' })
  .validator(vacationDecisionSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await cancelVacation(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const rescheduleVacationFn = createServerFn({ method: 'POST' })
  .validator(rescheduleVacationSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await rescheduleVacation(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const loadAttendanceFn = createServerFn({ method: 'GET' })
  .validator(attendanceLookupSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await readAttendance(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const recordAttendanceFn = createServerFn({ method: 'POST' })
  .validator(manualAttendanceSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await recordManualAttendance(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const rectifyAttendanceFn = createServerFn({ method: 'POST' })
  .validator(rectifyAttendanceSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await rectifyAttendance(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const recordAbsenceFn = createServerFn({ method: 'POST' })
  .validator(recordAbsenceSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await recordAbsence(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const reviewAbsenceFn = createServerFn({ method: 'POST' })
  .validator(reviewAbsenceSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await reviewAbsence(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const confirmMissedFn = createServerFn({ method: 'POST' })
  .validator(confirmMissedSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await confirmMissedShift(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const decideOvertimeFn = createServerFn({ method: 'POST' })
  .validator(decideOvertimeSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await decideOvertime(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const closeTimesheetFn = createServerFn({ method: 'POST' })
  .validator(closeTimesheetSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await closeTimesheet(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const adjustTimesheetFn = createServerFn({ method: 'POST' })
  .validator(adjustmentSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await addTimesheetAdjustment(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const approveAttendanceFn = createServerFn({ method: 'POST' })
  .validator(approveAttendanceSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await approveAttendance(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const loadStaffAttendanceSheetFn = createServerFn({ method: 'GET' })
  .validator(staffAttendanceSheetLookupSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, sheet: await readStaffAttendanceSheet(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })


export const confirmMissedBulkFn = createServerFn({ method: 'POST' })
  .validator(confirmMissedBulkSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await confirmMissedShiftsBulk(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })

export const reopenTimesheetFn = createServerFn({ method: 'POST' })
  .validator(reopenTimesheetSchema)
  .handler(async ({ data }) => {
    try {
      return { ok: true as const, board: await reopenTimesheet(token(), data) }
    } catch (error) {
      return failure(error)
    }
  })
