import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import type { Permission } from '../../core/rbac/permissions.ts'
import { residentStatusSchema, type ResidentStatus } from './schemas.ts'

export function parseInput<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

export async function authorize(token: string | null, permission: Permission) {
  // ADR-0003: uma permissão atómica, antes de ler ou escrever.
  return requirePermission({ token, area: 'work', permission })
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

export function asResidentStatus(value: string): ResidentStatus {
  const parsed = residentStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}
