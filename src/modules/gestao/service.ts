import { randomUUID } from 'node:crypto'
import { HttpError } from '../../core/auth/http-error.ts'
import { hashToken } from '../../core/auth/token.ts'
import { requireFacilityId, type TenantContext } from '../../core/db/query.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { loadEnv } from '../../config/env.ts'
import { createStorage } from '../../core/storage/index.ts'
import { findDevicesByTokenHash, insertOwnedAttachment, readAttachmentKey } from './repo.ts'

export type AuthorizedKiosk = {
  facilityId: string
  deviceId: string
  label: string
}

export async function readAuthorizedKiosk(rawToken: string): Promise<AuthorizedKiosk | null> {
  // ADR-0006: só um aparelho PDA autorizado abre o quiosque. O bloqueio não fica no aparelho.
  // ADR-0002: o lar sai da linha do aparelho, nunca de um identificador no corpo.
  const token = rawToken.trim()
  if (token.length < 20 || token.length > 200) return null
  const rows = await findDevicesByTokenHash(hashToken(token))
  if (rows.length !== 1) return null
  const row = rows[0]!
  if (row.status !== 'authorized' || row.device_kind !== 'pda') return null
  return { facilityId: requireFacilityId({ facilityId: row.facility_id }), deviceId: row.id, label: row.label }
}

const DOCUMENT_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
} as const

export async function storeOwnedDocument(
  ctx: TenantContext & { actorStaffId: string },
  input: { originalName: string; mimeType: string; contentBase64: string; ownerId: string; entityType: string },
): Promise<{ attachmentId: string; url: string }> {
  const facilityId = requireFacilityId(ctx)
  const extension = DOCUMENT_MIME[input.mimeType as keyof typeof DOCUMENT_MIME]
  if (!extension) throw new HttpError(400, 'ficheiro não aceite')
  const bytes = Buffer.from(input.contentBase64, 'base64')
  if (bytes.length < 1 || bytes.length > 1_500_000) throw new HttpError(400, 'ficheiro não aceite')
  const attachmentId = randomUUID()
  const storageKey = `${facilityId}/documents/${attachmentId}.${extension}`
  await createStorage().put(storageKey, bytes)
  await withTransaction(async (tx) => {
    await insertOwnedAttachment(tx, {
      facilityId,
      attachmentId,
      storageDriver: loadEnv().storageDriver,
      storageKey,
      originalName: input.originalName.replace(/[/\\]/g, '').trim() || 'comprovativo',
      mimeType: input.mimeType,
      sizeBytes: bytes.length,
      staffId: ctx.actorStaffId,
      entityType: input.entityType,
      entityId: input.ownerId,
    })
  })
  return { attachmentId, url: await createStorage().getSignedUrl(storageKey, 20 * 60) }
}

export async function readOwnedDocumentUrl(ctx: TenantContext, attachmentId: string): Promise<string | null> {
  const facilityId = requireFacilityId(ctx)
  const row = await readAttachmentKey(facilityId, attachmentId)
  if (!row) return null
  try {
    return await createStorage().getSignedUrl(row.storage_key, 20 * 60)
  } catch {
    return null
  }
}

export type { ClinicalReference, FinanceReference, RhReference, StructureReference } from './schemas.ts'
export { readAccessProfiles, removeAccessProfile, saveAccessProfile } from './service-acessos.ts'
export { readSpaces, saveFloor, saveFloorType, saveRoom, saveRoomType } from './service-espacos.ts'
export { readPricing, saveExtra, savePrice, saveResidentType } from './service-precario.ts'
export { readClinicalSettings, readRhConfig, saveClinicalSettings, saveRhConfig } from './service-config-clinica-rh.ts'
export { readDevices, readIntegrations, registerDevice, saveIntegration, setDeviceStatus } from './service-aparelhos-integracoes.ts'
export { addFacilityHoliday, readAuditTrail, readFacilityIdentity, removeFacilityHoliday, saveFacilityIdentity } from './service-identidade.ts'
export { readClinicalReference, readFinanceReference, readRhReference, readStaffNamesReference, readStructureReference } from './service-referencias.ts'
