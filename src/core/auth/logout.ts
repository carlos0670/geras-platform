import { loadEnv } from '../../config/env.ts'
import { HttpError } from './http-error.ts'
import { readSession, revokeSession, SESSION_COOKIE, sessionCookie, type SessionRecord } from './session-middleware.ts'

export type CookieDeleteOptions = {
  httpOnly?: boolean
  sameSite?: 'lax' | 'strict' | 'none' | boolean
  path?: string
  secure?: boolean
  maxAge?: number
}

async function revokeTokenIfValid(
  token: string | null,
  readSessionFn: (value: string | null) => Promise<SessionRecord>,
  revokeSessionFn: (session: Pick<SessionRecord, 'id' | 'facilityId'>) => Promise<void>,
): Promise<void> {
  if (!token) return
  try {
    const session = await readSessionFn(token)
    await revokeSessionFn(session)
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
  }
}

export async function performWorkLogout(input: {
  getCookie: (name: string) => string | undefined
  deleteCookie: (name: string, options?: CookieDeleteOptions) => void
  qaOriginCookieName?: string
  readSessionFn?: (value: string | null) => Promise<SessionRecord>
  revokeSessionFn?: (session: Pick<SessionRecord, 'id' | 'facilityId'>) => Promise<void>
}): Promise<{ ok: true }> {
  const readFn = input.readSessionFn ?? readSession
  const revokeFn = input.revokeSessionFn ?? revokeSession

  await revokeTokenIfValid(input.getCookie(SESSION_COOKIE) ?? null, readFn, revokeFn)
  const cookie = sessionCookie('', loadEnv().appEnv)
  const deleteOptions: CookieDeleteOptions = {
    httpOnly: true,
    sameSite: 'lax',
    path: cookie.path,
    secure: cookie.secure,
    maxAge: 0,
  }
  input.deleteCookie(SESSION_COOKIE, deleteOptions)

  if (input.qaOriginCookieName) {
    await revokeTokenIfValid(input.getCookie(input.qaOriginCookieName) ?? null, readFn, revokeFn)
    input.deleteCookie(input.qaOriginCookieName, deleteOptions)
  }

  return { ok: true as const }
}
