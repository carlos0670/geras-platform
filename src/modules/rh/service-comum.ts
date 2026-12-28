import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { type RhReference } from '../gestao/service.ts'

export const WORK_CODES = new Set(['M', 'T', 'N', 'D', 'G'])

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export async function authorize(token: string | null, permission: Permission) {
  return requirePermission({ token, area: 'work', permission })
}

export async function allowed(token: string | null, permission: Permission): Promise<boolean> {
  try {
    await authorize(token, permission)
    return true
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) return false
    throw error
  }
}

export function rethrow(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23505') throw new HttpError(400, 'já existe um registo igual')
    if (code === '23503' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

export function enumValue<T extends string>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: string | null): T | null {
  if (value === null) return null
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export function roleName(reference: RhReference, roleId: string): string {
  return reference.roles.find((role) => role.id === roleId)?.name ?? 'Perfil'
}

export async function authorizeAny(token: string | null, permissions: readonly Permission[]) {
  let denied: unknown = new HttpError(403, 'permissão recusada')
  for (const permission of permissions) {
    try {
      return await authorize(token, permission)
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 403) throw error
      denied = error
    }
  }
  throw denied
}

export function holidayDates(reference: RhReference): string[] {
  return reference.holidays.map((holiday) => holiday.date)
}
