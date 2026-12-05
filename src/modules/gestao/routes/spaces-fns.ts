import { createServerFn } from '@tanstack/react-start'
import { getCookie, setResponseStatus } from '@tanstack/react-start/server'
import { HttpError } from '../../../core/auth/http-error.ts'
import { SESSION_COOKIE } from '../../../core/auth/session-middleware.ts'
import { readSpaces, saveFloor, saveFloorType, saveRoom, saveRoomType } from '../service.ts'
import { saveFloorSchema, saveFloorTypeSchema, saveRoomSchema, saveRoomTypeSchema, type Spaces } from '../schemas.ts'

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

export const loadSpacesFn = createServerFn({ method: 'GET' }).handler(async () => {
  try {
    const spaces: Spaces = await readSpaces(token())
    return { ok: true as const, spaces }
  } catch (error) {
    return failure(error)
  }
})

export const saveFloorTypeFn = createServerFn({ method: 'POST' })
  .validator(saveFloorTypeSchema)
  .handler(async ({ data }) => {
    try {
      const spaces = await saveFloorType(token(), data)
      return { ok: true as const, spaces }
    } catch (error) {
      return failure(error)
    }
  })

export const saveFloorFn = createServerFn({ method: 'POST' })
  .validator(saveFloorSchema)
  .handler(async ({ data }) => {
    try {
      const spaces = await saveFloor(token(), data)
      return { ok: true as const, spaces }
    } catch (error) {
      return failure(error)
    }
  })

export const saveRoomTypeFn = createServerFn({ method: 'POST' })
  .validator(saveRoomTypeSchema)
  .handler(async ({ data }) => {
    try {
      const spaces = await saveRoomType(token(), data)
      return { ok: true as const, spaces }
    } catch (error) {
      return failure(error)
    }
  })

export const saveRoomFn = createServerFn({ method: 'POST' })
  .validator(saveRoomSchema)
  .handler(async ({ data }) => {
    try {
      const spaces = await saveRoom(token(), data)
      return { ok: true as const, spaces }
    } catch (error) {
      return failure(error)
    }
  })
