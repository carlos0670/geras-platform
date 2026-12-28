import { query, queryInTransaction } from '../../core/db/query.ts'
import type { Transaction } from '../../core/db/transaction.ts'

export type AccessRoleRow = {
  id: string
  code: string
  name: string
  is_system: boolean
  permissions: string[] | null
}

export async function listAccessRoleRows(facilityId: string): Promise<AccessRoleRow[]> {
  // ADR-0002: perfis e permissões do lar da sessão.
  return query<AccessRoleRow>(
    { facilityId },
    `SELECT r.id, r.code, r.name, r.is_system,
            COALESCE(array_agg(rp.permission ORDER BY rp.permission) FILTER (WHERE rp.permission IS NOT NULL), '{}') AS permissions
     FROM roles r
     LEFT JOIN role_permissions rp
       ON rp.facility_id = r.facility_id
      AND rp.role_id = r.id
     WHERE r.facility_id = $1
     GROUP BY r.id, r.code, r.name, r.is_system
     ORDER BY r.name`,
  )
}

export async function lockAccessRole(
  tx: Transaction,
  facilityId: string,
  roleId: string,
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `SELECT id, code, name, is_system
     FROM roles
     WHERE facility_id = $1 AND id = $2
     FOR UPDATE`,
    [roleId],
  )
  return rows.length === 1 ? rows[0]! : null
}

export async function lockAdminRoleIds(tx: Transaction, facilityId: string): Promise<string[]> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `SELECT id
     FROM roles
     WHERE facility_id = $1 AND code = 'admin'
     FOR UPDATE`,
  )
  return rows.map((row) => row.id)
}

export async function insertAccessRole(
  tx: Transaction,
  facilityId: string,
  input: { code: string; name: string },
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `INSERT INTO roles (facility_id, code, name, is_system)
     VALUES ($1, $2, $3, FALSE)
     RETURNING id, code, name, is_system`,
    [input.code, input.name],
  )
  return rows[0] ?? null
}

export async function updateAccessRole(
  tx: Transaction,
  facilityId: string,
  roleId: string,
  input: { code: string; name: string },
): Promise<Omit<AccessRoleRow, 'permissions'> | null> {
  const rows = await queryInTransaction<Omit<AccessRoleRow, 'permissions'>>(
    tx,
    { facilityId },
    `UPDATE roles
     SET code = $3, name = $4
     WHERE facility_id = $1 AND id = $2
     RETURNING id, code, name, is_system`,
    [roleId, input.code, input.name],
  )
  return rows[0] ?? null
}

export async function deleteAccessRole(tx: Transaction, facilityId: string, roleId: string): Promise<boolean> {
  const rows = await queryInTransaction<{ id: string }>(
    tx,
    { facilityId },
    `DELETE FROM roles
     WHERE facility_id = $1 AND id = $2 AND is_system = FALSE
     RETURNING id`,
    [roleId],
  )
  return rows.length === 1
}

export async function replaceRolePermissions(
  tx: Transaction,
  facilityId: string,
  roleId: string,
  permissions: readonly string[],
): Promise<{ before: string[]; after: string[] }> {
  // ADR-0007: rh.overtime.approve e rh.swap.view_all não se alteram neste ecrã.
  const beforeRows = await queryInTransaction<{ permission: string }>(
    tx,
    { facilityId },
    `SELECT permission
     FROM role_permissions
     WHERE facility_id = $1 AND role_id = $2
     ORDER BY permission
     FOR UPDATE`,
    [roleId],
  )
  await queryInTransaction(
    tx,
    { facilityId },
    `DELETE FROM role_permissions
     WHERE facility_id = $1
       AND role_id = $2
       AND permission <> 'rh.overtime.approve'
       AND permission <> 'rh.swap.view_all'`,
    [roleId],
  )
  if (permissions.length > 0) {
    await queryInTransaction(
      tx,
      { facilityId },
      `INSERT INTO role_permissions (facility_id, role_id, permission)
       SELECT $1, $2, item.permission
       FROM unnest($3::text[]) AS item(permission)
       WHERE item.permission <> 'rh.overtime.approve'
         AND item.permission <> 'rh.swap.view_all'`,
      [roleId, permissions],
    )
  }
  const afterRows = await queryInTransaction<{ permission: string }>(
    tx,
    { facilityId },
    `SELECT permission
     FROM role_permissions
     WHERE facility_id = $1 AND role_id = $2
     ORDER BY permission`,
    [roleId],
  )
  return {
    before: beforeRows.map((row) => row.permission),
    after: afterRows.map((row) => row.permission),
  }
}
