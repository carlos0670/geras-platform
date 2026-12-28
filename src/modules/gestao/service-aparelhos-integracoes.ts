import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { requirePermission } from '../../core/auth/require-permission.ts'
import { hashToken, newOpaqueToken } from '../../core/auth/token.ts'
import { sealSecret, secretForUi } from '../../core/crypto/secrets.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  insertDevice,
  listDeviceRows,
  listIntegrationRows,
  lockDevice,
  lockIntegration,
  updateDeviceStatus,
  upsertIntegration,
  type DeviceRow,
  type IntegrationRow,
} from './repo.ts'
import {
  assertDeviceKind,
  assertDeviceStatus,
  assertDeviceTransition,
  assertIntegrationCategory,
  assertIntegrationSecret,
  assertProvider,
  assertPublicConfig,
} from './rules.ts'
import {
  deviceKindSchema,
  deviceStatusSchema,
  integrationCategorySchema,
  integrationEnvironmentSchema,
  registerDeviceSchema,
  saveIntegrationSchema,
  setDeviceStatusSchema,
  type DeviceKind,
  type DeviceList,
  type KioskDevice,
  type DeviceRegistration,
  type DeviceStatus,
  type IntegrationCategory,
  type IntegrationEnvironment,
  type IntegrationList,
  type IntegrationSlot,
} from './schemas.ts'
import { parseInput, rethrowAccess } from './service-comum.ts'

const DEVICES_PERMISSION = 'config.devices.manage'

const INTEGRATIONS_PERMISSION = 'config.integrations.manage'

async function authorizeDevices(token: string | null) {
  // ADR-0003: config.devices.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: DEVICES_PERMISSION,
  })
}

async function authorizeIntegrations(token: string | null) {
  // ADR-0003: config.integrations.manage valida-se antes de qualquer escrita.
  return requirePermission({
    token,
    area: 'work',
    permission: INTEGRATIONS_PERMISSION,
  })
}

function asDeviceKind(value: string): DeviceKind {
  const parsed = deviceKindSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'tipo de aparelho inválido')
  return parsed.data
}

function asDeviceStatus(value: string): DeviceStatus {
  const parsed = deviceStatusSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'estado do aparelho inválido')
  return parsed.data
}

function toDevice(row: DeviceRow): KioskDevice {
  return {
    id: row.id,
    deviceKind: assertDeviceKind(asDeviceKind(row.device_kind)),
    label: row.label,
    status: assertDeviceStatus(asDeviceStatus(row.status)),
    lastSeenAt: row.last_seen_at,
  }
}

function deviceAudit(row: DeviceRow) {
  return { deviceKind: row.device_kind, label: row.label, status: row.status }
}

function asCategory(value: string): IntegrationCategory {
  const parsed = integrationCategorySchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'integração inválida')
  return parsed.data
}

function asEnvironment(value: string): IntegrationEnvironment {
  const parsed = integrationEnvironmentSchema.safeParse(value)
  if (!parsed.success) throw new HttpError(400, 'dados inválidos')
  return parsed.data
}

function asPublicRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const record: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') record[key] = item
  }
  return record
}

function integrationAudit(row: Pick<IntegrationRow, 'category' | 'provider' | 'environment' | 'enabled' | 'config_public_json' | 'secrets_hint'>) {
  const hint = row.secrets_hint ? secretForUi({ secrets_hint: row.secrets_hint }).secrets_hint : null
  return {
    category: row.category,
    provider: row.provider,
    environment: row.environment,
    enabled: row.enabled === true,
    configPublic: asPublicRecord(row.config_public_json),
    secretsHint: hint,
  }
}

function toIntegrationSlot(category: IntegrationCategory, row: IntegrationRow | undefined): IntegrationSlot {
  if (!row) {
    return {
      category,
      provider: null,
      environment: 'sandbox',
      enabled: false,
      configPublic: {},
      secretsHint: null,
      configured: false,
    }
  }
  const audit = integrationAudit(row)
  return {
    category: assertIntegrationCategory(asCategory(audit.category)),
    provider: audit.provider,
    environment: asEnvironment(audit.environment),
    enabled: audit.enabled,
    configPublic: audit.configPublic,
    secretsHint: audit.secretsHint,
    configured: true,
  }
}

function presentIntegrations(rows: IntegrationRow[]): IntegrationList {
  const byCategory = new Map(rows.map((row) => [row.category, row]))
  return {
    integrations: integrationCategorySchema.options.map((category) => toIntegrationSlot(category, byCategory.get(category))),
  }
}

async function loadDeviceList(facilityId: string): Promise<DeviceList> {
  const rows = await listDeviceRows(facilityId)
  return { devices: rows.map(toDevice) }
}

async function loadIntegrations(facilityId: string): Promise<IntegrationList> {
  return presentIntegrations(await listIntegrationRows(facilityId))
}

export async function readDevices(token: string | null): Promise<DeviceList> {
  const principal = await authorizeDevices(token)
  return loadDeviceList(principal.facilityId)
}

export async function registerDevice(token: string | null, input: unknown): Promise<DeviceRegistration> {
  const principal = await authorizeDevices(token)
  const data = parseInput(registerDeviceSchema, input)
  const deviceKind = assertDeviceKind(data.deviceKind)
  const pairingToken = newOpaqueToken()
  const tokenHash = hashToken(pairingToken)
  try {
    await withTransaction(async (tx) => {
      const saved = await insertDevice(tx, principal.facilityId, { deviceKind, label: data.label, tokenHash })
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: o aparelho e a auditoria gravam-se juntos. O token não entra na auditoria.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'kiosk_device.register',
        entityType: 'kiosk_device',
        entityId: saved.id,
        after: deviceAudit(saved),
      })
    })
  } catch (error) {
    rethrowAccess(error)
  }
  const devices = await readDevices(token)
  return { devices: devices.devices, pairingToken }
}

export async function setDeviceStatus(token: string | null, input: unknown): Promise<DeviceList> {
  const principal = await authorizeDevices(token)
  const data = parseInput(setDeviceStatusSchema, input)
  try {
    await withTransaction(async (tx) => {
      const current = await lockDevice(tx, principal.facilityId, data.deviceId)
      if (!current) throw new HttpError(400, 'aparelho não encontrado')
      const status = assertDeviceTransition(current.status, data.status)
      const saved = await updateDeviceStatus(tx, principal.facilityId, current.id, status)
      if (!saved) throw new HttpError(400, 'aparelho não encontrado')
      // ADR-0006: autorizar, recusar ou revogar o aparelho. O PIN continua preso ao colaborador.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'kiosk_device.status',
        entityType: 'kiosk_device',
        entityId: saved.id,
        before: deviceAudit(current),
        after: deviceAudit(saved),
      })
    })
  } catch (error) {
    rethrowAccess(error)
  }
  return readDevices(token)
}

export async function readIntegrations(token: string | null): Promise<IntegrationList> {
  const principal = await authorizeIntegrations(token)
  return loadIntegrations(principal.facilityId)
}

export async function saveIntegration(token: string | null, input: unknown): Promise<IntegrationList> {
  const principal = await authorizeIntegrations(token)
  const data = parseInput(saveIntegrationSchema, input)
  const category = assertIntegrationCategory(data.category)
  const provider = assertProvider(data.provider)
  const environment = asEnvironment(data.environment)
  const secret = assertIntegrationSecret(data.secret)
  const configPublic = assertPublicConfig(data.configPublic, secret)
  // ADR-0005: a chave é cifrada com AES-256-GCM antes de entrar na transação.
  const sealed = secret ? sealSecret(secret) : null
  try {
    await withTransaction(async (tx) => {
      const current = await lockIntegration(tx, principal.facilityId, category)
      const saved = await upsertIntegration(tx, principal.facilityId, {
        category,
        provider,
        environment,
        enabled: data.enabled,
        configPublic,
        ciphertext: sealed?.secrets_ciphertext ?? null,
        iv: sealed?.secrets_iv ?? null,
        authTag: sealed?.secrets_auth_tag ?? null,
        hint: sealed ? secretForUi(sealed).secrets_hint : null,
      })
      if (!saved) throw new HttpError(400, 'dados inválidos')
      // ADR-0004: a integração e a auditoria gravam-se juntas, sem a chave em claro.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'facility_integration.update',
        entityType: 'facility_integration',
        entityId: saved.id,
        before: current ? integrationAudit(current) : null,
        after: integrationAudit(saved),
      })
    })
  } catch (error) {
    rethrowAccess(error)
  }
  return readIntegrations(token)
}
