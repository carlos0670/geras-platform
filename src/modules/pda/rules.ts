import { HttpError } from '../../core/auth/http-error.ts'

const CAREGIVER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function assertCaregiverSelected(staffId: string): string {
  // ADR-0006: o PIN só se introduz depois de escolher o cuidador.
  if (!CAREGIVER.test(staffId)) throw new HttpError(400, 'escolha o cuidador antes do PIN')
  return staffId
}
