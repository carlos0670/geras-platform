import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import {
  deleteAccessRole,
  insertAccessRole,
  listAccessRoleRows,
  lockAccessRole,
  lockAdminRoleIds,
  replaceRolePermissions,
  updateAccessRole,
  type AccessRoleRow,
} from './repo.ts'
import { assertAdminProfileRemains, assertLastAdminKeepsRbac, assertEditablePermissions, assertRoleCode } from './rules.ts'
import { removeAccessProfileSchema, saveAccessProfileSchema, type AccessProfiles, type AccessRole } from './schemas.ts'
import { parseInput, authorizeRbac, rethrowAccess, permissionList } from './service-comum.ts'

function toAccessRole(row: AccessRoleRow): AccessRole {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    system: row.is_system === true,
    permissions: permissionList(row.permissions),
  }
}

function roleAudit(role: { code: string; name: string }, permissions: readonly string[]) {
  return { code: role.code, name: role.name, permissions: [...permissions] }
}

async function loadAccess(facilityId: string): Promise<AccessProfiles> {
  const rows = await listAccessRoleRows(facilityId)
  return { roles: rows.map(toAccessRole) }
}

export async function readAccessProfiles(token: string | null): Promise<AccessProfiles> {
  const principal = await authorizeRbac(token)
  return loadAccess(principal.facilityId)
}

export async function saveAccessProfile(token: string | null, input: unknown): Promise<AccessProfiles> {
  const principal = await authorizeRbac(token)
  const data = parseInput(saveAccessProfileSchema, input)
  const code = assertRoleCode(data.code)
  const permissions = assertEditablePermissions(data.permissions)
  try {
    await withTransaction(async (tx) => {
      const adminIds = await lockAdminRoleIds(tx, principal.facilityId)
      if (data.id) {
        const current = await lockAccessRole(tx, principal.facilityId, data.id)
        if (!current) throw new HttpError(400, 'perfil não encontrado')
        assertAdminProfileRemains({
          roleCode: current.code,
          adminRoleCount: adminIds.length,
          nextCode: code,
          removing: false,
        })
        assertLastAdminKeepsRbac({
          roleCode: current.code,
          nextCode: code,
          adminRoleCount: adminIds.length,
          permissions,
        })
        if (current.is_system === true && current.code !== code) {
          throw new HttpError(400, 'código do perfil de sistema não muda')
        }
        const saved = await updateAccessRole(tx, principal.facilityId, current.id, { code, name: data.name })
        if (!saved) throw new HttpError(400, 'perfil não encontrado')
        const grants = await replaceRolePermissions(tx, principal.facilityId, saved.id, permissions)
        // ADR-0004: o perfil, as permissões e a auditoria gravam-se juntos.
        await writeAudit(tx, {
          facilityId: principal.facilityId,
          actorStaffId: principal.staffId,
          action: 'access_role.update',
          entityType: 'role',
          entityId: saved.id,
          before: roleAudit(current, grants.before),
          after: roleAudit(saved, grants.after),
        })
        return
      }
      const saved = await insertAccessRole(tx, principal.facilityId, { code, name: data.name })
      if (!saved) throw new HttpError(400, 'dados inválidos')
      const grants = await replaceRolePermissions(tx, principal.facilityId, saved.id, permissions)
      // ADR-0004: o perfil, as permissões e a auditoria gravam-se juntos.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'access_role.create',
        entityType: 'role',
        entityId: saved.id,
        after: roleAudit(saved, grants.after),
      })
    })
  } catch (error) {
    rethrowAccess(error)
  }
  return readAccessProfiles(token)
}

export async function removeAccessProfile(token: string | null, input: unknown): Promise<AccessProfiles> {
  const principal = await authorizeRbac(token)
  const data = parseInput(removeAccessProfileSchema, input)
  try {
    await withTransaction(async (tx) => {
      const adminIds = await lockAdminRoleIds(tx, principal.facilityId)
      const current = await lockAccessRole(tx, principal.facilityId, data.roleId)
      if (!current) throw new HttpError(400, 'perfil não encontrado')
      // ADR-0003: o último admin é recusado antes de qualquer apagamento.
      assertAdminProfileRemains({
        roleCode: current.code,
        adminRoleCount: adminIds.length,
        nextCode: current.code,
        removing: true,
      })
      if (current.is_system === true) throw new HttpError(400, 'perfil de sistema não pode ser removido')
      const removed = await deleteAccessRole(tx, principal.facilityId, current.id)
      if (!removed) throw new HttpError(400, 'perfil de sistema não pode ser removido')
      // ADR-0004: a remoção e a auditoria gravam-se juntas.
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'access_role.remove',
        entityType: 'role',
        entityId: current.id,
        before: { code: current.code, name: current.name },
      })
    })
  } catch (error) {
    rethrowAccess(error)
  }
  return readAccessProfiles(token)
}
