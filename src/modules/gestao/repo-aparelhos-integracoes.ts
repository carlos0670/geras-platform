import { getPool } from '../../core/db/pool.ts'
import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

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
