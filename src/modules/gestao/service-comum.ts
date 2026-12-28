import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export const RBAC_PERMISSION = 'config.rbac.manage'

export async function authorizeRbac(token: string | null) {
  // ADR-0003: config.rbac.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: RBAC_PERMISSION,
  })
}

export function rethrowAccess(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code: unknown }).code
    if (code === '23503') throw new HttpError(400, 'perfil com colaboradores')
    if (code === '23505' || code === '23514' || code === '22P02' || code === '22007') {
      throw new HttpError(400, 'dados inválidos')
    }
  }
  throw error
}

export function permissionList(value: string[] | null): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item) => item.length > 0)
}
