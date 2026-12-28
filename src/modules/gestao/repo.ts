import { getPool } from '../../core/db/pool.ts'
import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'
import type { HolidayScope } from './schemas.ts'

export type FacilityIdentityRow = {
  id: string
  name: string
  legal_name: string | null
  tax_id: string | null
  address: string | null
  postal_code: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  invoice_series_prefix: string
  launch_on: string | null
  visit_hours_start: string
  visit_hours_end: string
  brand_primary_hex: string
  brand_primary_deep_hex: string
  brand_subtle_hex: string
  brand_paper_hex: string
  brand_logo_attachment_id: string | null
  logo_storage_key: string | null
  logo_original_name: string | null
}

export type HolidayRow = {
  id: string
  holiday_date: string
  name: string
  scope: string
}

const identityColumns = `
  f.id, f.name, f.legal_name, f.tax_id, f.address, f.postal_code, f.city, f.municipality,
  f.phone, f.email, f.invoice_series_prefix,
  to_char(f.launch_on, 'YYYY-MM-DD') AS launch_on,
  to_char(f.visit_hours_start, 'HH24:MI') AS visit_hours_start,
  to_char(f.visit_hours_end, 'HH24:MI') AS visit_hours_end,
  f.brand_primary_hex, f.brand_primary_deep_hex, f.brand_subtle_hex, f.brand_paper_hex,
  f.brand_logo_attachment_id,
  a.storage_key AS logo_storage_key,
  a.original_name AS logo_original_name
`

const identityFrom = `
  FROM facilities f
  LEFT JOIN attachments a
    ON a.id = f.brand_logo_attachment_id
   AND a.facility_id = f.id
  WHERE f.id = $1
`

export async function readFacilityIdentityRow(facilityId: string): Promise<FacilityIdentityRow | null> {
  // ADR-0002: a leitura fica presa ao id da sessão. Sem varrimento da tabela.
  const rows = await query<FacilityIdentityRow>({ facilityId }, `SELECT ${identityColumns} ${identityFrom}`)
  return rows.length === 1 ? rows[0]! : null
}

export async function lockFacilityIdentityRow(tx: Transaction, facilityId: string): Promise<FacilityIdentityRow | null> {
  // ADR-0002: o bloqueio e a escrita usam o mesmo facility_id.
  const rows = await queryInTransaction<FacilityIdentityRow>(
    tx,
    { facilityId },
    `SELECT ${identityColumns} ${identityFrom} FOR UPDATE OF f`,
  )
  return rows.length === 1 ? rows[0]! : null
}

export type FacilityIdentityUpdate = {
  name: string
  legalName: string | null
  taxId: string | null
  address: string | null
  postalCode: string | null
  city: string | null
  municipality: string | null
  phone: string | null
  email: string | null
  invoiceSeriesPrefix: string
  launchOn: string | null
  visitHoursStart: string
  visitHoursEnd: string
  primary: string
  primaryDeep: string
  subtle: string
  paper: string
  logoAttachmentId: string | null
}

export async function updateFacilityIdentity(
  tx: Transaction,
  facilityId: string,
  input: FacilityIdentityUpdate,
): Promise<void> {
  // ADR-0002: não grava a coluna active. O predicado é a facility da sessão.
  await queryInTransaction(
    tx,
    { facilityId },
    `UPDATE facilities
     SET name = $2,
         legal_name = $3,
         tax_id = $4,
         address = $5,
         postal_code = $6,
         city = $7,
         municipality = $8,
         phone = $9,
         email = $10,
         invoice_series_prefix = $11,
         launch_on = $12::date,
         visit_hours_start = $13::time,
         visit_hours_end = $14::time,
         brand_primary_hex = $15,
         brand_primary_deep_hex = $16,
         brand_subtle_hex = $17,
         brand_paper_hex = $18,
         brand_logo_attachment_id = $19,
         updated_at = now()
     WHERE id = $1`,
    [
      input.name,
      input.legalName,
      input.taxId,
      input.address,
      input.postalCode,
      input.city,
      input.municipality,
      input.phone,
      input.email,
      input.invoiceSeriesPrefix,
      input.launchOn,
      input.visitHoursStart,
      input.visitHoursEnd,
      input.primary,
      input.primaryDeep,
      input.subtle,
      input.paper,
      input.logoAttachmentId,
    ],
  )
}

export async function insertOwnedAttachment(
  tx: Transaction,
  input: {
    facilityId: string
    attachmentId: string
    storageDriver: string
    storageKey: string
    originalName: string
    mimeType: string
    sizeBytes: number
    staffId: string
    entityType: string
    entityId: string
  },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId: input.facilityId },
    `INSERT INTO attachments (
       id, facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes,
       entity_type, entity_id, uploaded_by
     ) VALUES ($2, $1, $3, $4, $5, $6, $7, $8, $9::uuid, $10::uuid)`,
    [
      input.attachmentId,
      input.storageDriver,
      input.storageKey,
      input.originalName,
      input.mimeType,
      input.sizeBytes,
      input.entityType,
      input.entityId,
      input.staffId,
    ],
  )
}

export async function readAttachmentKey(facilityId: string, attachmentId: string): Promise<{ storage_key: string } | null> {
  const rows = await query<{ storage_key: string }>(
    { facilityId },
    `SELECT storage_key FROM attachments WHERE facility_id = $1 AND id = $2::uuid`,
    [attachmentId],
  )
  return rows[0] ?? null
}

export async function insertLogoAttachment(
  tx: Transaction,
  input: {
    facilityId: string
    attachmentId: string
    storageDriver: string
    storageKey: string
    originalName: string
    mimeType: string
    sizeBytes: number
    staffId: string
  },
): Promise<void> {
  await queryInTransaction(
    tx,
    { facilityId: input.facilityId },
    `INSERT INTO attachments (
       id, facility_id, storage_driver, storage_key, original_name, mime_type, size_bytes,
       entity_type, entity_id, uploaded_by
     ) VALUES ($2, $1, $3, $4, $5, $6, $7, 'facility_logo', $1, $8)`,
    [
      input.attachmentId,
      input.storageDriver,
      input.storageKey,
      input.originalName,
      input.mimeType,
      input.sizeBytes,
      input.staffId,
    ],
  )
}

export async function listHolidayRows(facilityId: string): Promise<HolidayRow[]> {
  return query<HolidayRow>(
    { facilityId },
    `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope
     FROM facility_holidays
     WHERE facility_id = $1
     ORDER BY holiday_date, name`,
  )
}

export async function listHolidayRowsInTransaction(tx: Transaction, facilityId: string): Promise<HolidayRow[]> {
  return queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `SELECT id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope
     FROM facility_holidays
     WHERE facility_id = $1
     ORDER BY holiday_date, name`,
  )
}

export async function insertHoliday(
  tx: Transaction,
  facilityId: string,
  input: { holidayDate: string; name: string; scope: HolidayScope },
): Promise<HolidayRow | null> {
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `INSERT INTO facility_holidays (facility_id, holiday_date, name, scope)
     VALUES ($1, $2::date, $3, $4)
     RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope`,
    [input.holidayDate, input.name, input.scope],
  )
  return rows[0] ?? null
}

export async function deleteHoliday(tx: Transaction, facilityId: string, holidayId: string): Promise<HolidayRow | null> {
  const rows = await queryInTransaction<HolidayRow>(
    tx,
    { facilityId },
    `DELETE FROM facility_holidays
     WHERE facility_id = $1 AND id = $2::uuid
     RETURNING id, to_char(holiday_date, 'YYYY-MM-DD') AS holiday_date, name, scope`,
    [holidayId],
  )
  return rows[0] ?? null
}

export type DeviceRow = {
  id: string
  device_kind: string
  label: string
  status: string
  last_seen_at: string | null
}

export type IntegrationRow = {
  id: string
  category: string
  provider: string
  environment: string
  enabled: boolean
  config_public_json: unknown
  secrets_hint: string | null
  has_secret: boolean
}

export type AuditRow = {
  id: string
  action: string
  entity_type: string
  entity_id: string | null
  reason: string | null
  created_at: string
}

const integrationPublicColumns = `
  id, category, provider, environment, enabled, config_public_json, secrets_hint,
  (secrets_ciphertext IS NOT NULL) AS has_secret
`

export async function listDeviceRows(facilityId: string): Promise<DeviceRow[]> {
  // ADR-0002: aparelhos do lar da sessão. O token fica só como hash.
  return query<DeviceRow>(
    { facilityId },
    `SELECT id, device_kind, label, status,
            to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at
     FROM kiosk_devices
     WHERE facility_id = $1
     ORDER BY label, id`,
  )
}

export async function insertDevice(
  tx: Transaction,
  facilityId: string,
  input: { deviceKind: string; label: string; tokenHash: string },
): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `INSERT INTO kiosk_devices (facility_id, device_kind, label, token_hash, status)
     VALUES ($1, $2, $3, $4, 'pending')
     RETURNING id, device_kind, label, status,
               to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at`,
    [input.deviceKind, input.label, input.tokenHash],
  )
  return rows[0] ?? null
}

export async function lockDevice(tx: Transaction, facilityId: string, deviceId: string): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `SELECT id, device_kind, label, status,
            to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at
     FROM kiosk_devices
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [deviceId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function updateDeviceStatus(
  tx: Transaction,
  facilityId: string,
  deviceId: string,
  status: string,
): Promise<DeviceRow | null> {
  const rows = await queryInTransaction<DeviceRow>(
    tx,
    { facilityId },
    `UPDATE kiosk_devices
     SET status = $3
     WHERE facility_id = $1 AND id = $2
     RETURNING id, device_kind, label, status,
               to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_seen_at`,
    [deviceId, status],
  )
  return rows[0] ?? null
}

export async function findDevicesByTokenHash(tokenHash: string): Promise<
  Array<{ id: string; facility_id: string; device_kind: string; label: string; status: string }>
> {
  // ADR-0006: o código do aparelho identifica o lar. A consulta não usa LIMIT.
  const result = await getPool().query<{
    id: string
    facility_id: string
    device_kind: string
    label: string
    status: string
  }>(
    `SELECT id, facility_id, device_kind, label, status
     FROM kiosk_devices
     WHERE token_hash = $1`,
    [tokenHash],
  )
  return result.rows
}

export async function listIntegrationRows(facilityId: string): Promise<IntegrationRow[]> {
  // ADR-0005: a leitura não traz ciphertext, iv nem auth tag.
  return query<IntegrationRow>(
    { facilityId },
    `SELECT ${integrationPublicColumns}
     FROM facility_integrations
     WHERE facility_id = $1
     ORDER BY category`,
  )
}

export async function lockIntegration(
  tx: Transaction,
  facilityId: string,
  category: string,
): Promise<IntegrationRow | null> {
  const rows = await queryInTransaction<IntegrationRow>(
    tx,
    { facilityId },
    `SELECT ${integrationPublicColumns}
     FROM facility_integrations
     WHERE facility_id = $1 AND category = $2
     FOR UPDATE`,
    [category],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function upsertIntegration(
  tx: Transaction,
  facilityId: string,
  input: {
    category: string
    provider: string
    environment: string
    enabled: boolean
    configPublic: Record<string, string>
    ciphertext: Buffer | null
    iv: Buffer | null
    authTag: Buffer | null
    hint: string | null
  },
): Promise<IntegrationRow | null> {
  // ADR-0005: grava o segredo já cifrado com AES-256-GCM. Sem chave nova, mantém a anterior.
  const rows = await queryInTransaction<IntegrationRow>(
    tx,
    { facilityId },
    `INSERT INTO facility_integrations (
       facility_id, category, provider, environment, enabled, config_public_json,
       secrets_ciphertext, secrets_iv, secrets_auth_tag, secrets_hint, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, now())
     ON CONFLICT (facility_id, category) DO UPDATE SET
       provider = EXCLUDED.provider,
       environment = EXCLUDED.environment,
       enabled = EXCLUDED.enabled,
       config_public_json = EXCLUDED.config_public_json,
       secrets_ciphertext = COALESCE(EXCLUDED.secrets_ciphertext, facility_integrations.secrets_ciphertext),
       secrets_iv = COALESCE(EXCLUDED.secrets_iv, facility_integrations.secrets_iv),
       secrets_auth_tag = COALESCE(EXCLUDED.secrets_auth_tag, facility_integrations.secrets_auth_tag),
       secrets_hint = COALESCE(EXCLUDED.secrets_hint, facility_integrations.secrets_hint),
       updated_at = now()
     RETURNING ${integrationPublicColumns}`,
    [
      input.category,
      input.provider,
      input.environment,
      input.enabled,
      JSON.stringify(input.configPublic),
      input.ciphertext,
      input.iv,
      input.authTag,
      input.hint,
    ],
  )
  return rows[0] ?? null
}

export async function listAuditRows(facilityId: string): Promise<AuditRow[]> {
  // ADR-0002: a trilha lida é a do lar da sessão. Sem o JSON, para não ecoar segredos.
  return query<AuditRow>(
    { facilityId },
    `SELECT id, action, entity_type, entity_id::text, reason,
            to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS created_at
     FROM audit_log
     WHERE facility_id = $1
     ORDER BY created_at DESC, id DESC
     LIMIT 40`,
  )
}

export type { AccessRoleRow } from './repo-acessos.ts'
export { deleteAccessRole, insertAccessRole, listAccessRoleRows, lockAccessRole, lockAdminRoleIds, replaceRolePermissions, updateAccessRole } from './repo-acessos.ts'

export type { FloorLodgingRow, FloorRow, FloorTypeRow, FloorWriteRow, RoomLodgingRow, RoomRow, RoomTypeRow, RoomWriteRow } from './repo-espacos.ts'
export { insertFloor, insertFloorType, insertRoom, insertRoomType, listFloorRows, listFloorTypeRows, listRoomRows, listRoomTypeRows, lockFloor, lockFloorLodging, lockFloorType, lockRoom, lockRoomType, lockRoomsOnFloor, lockRoomsOnFloorType, updateFloor, updateFloorType, updateRoom, updateRoomType } from './repo-espacos.ts'

export type { ExtraRow, PriceRow, PriceWriteRow, ResidentTypeRow } from './repo-precario.ts'
export { insertExtra, insertPrice, insertResidentType, listExtraRows, listPriceRows, listResidentTypeRows, lockExtra, lockPrice, lockResidentType, updateExtra, updatePrice, updateResidentType } from './repo-precario.ts'

export type { ClinicalSettingsRow, OvertimeRoleRow, RhSettingsRow } from './repo-config-clinica-rh.ts'
export { listOvertimeRoleRows, lockClinicalSettings, lockRhSettings, readClinicalSettingsRow, readRhSettingsRow, replaceOvertimeApprovers, replaceSwapViewers, updateClinicalSettings, updateRhSettings } from './repo-config-clinica-rh.ts'
