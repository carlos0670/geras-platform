import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import {
  changeResidentStock,
  issueResidentStock,
  receiveResidentGoods,
  saveItem,
  saveSupplier,
} from '../../src/modules/financeiro/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const ADMIN_ID = '00000000-0000-4000-8000-000000000020'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  const next = text.indexOf('export async function', start + 10)
  return text.slice(start, next === -1 ? undefined : next)
}

test('ADR-0008: stock de utentes não atravessa módulos nem apaga movimentos', () => {
  const service = ['service', 'service-caixa', 'service-comum', 'service-stock-compras'].map((name) => source(`src/modules/financeiro/${name}.ts`)).join('\n')
  const repo = ['repo', 'repo-stock-compras'].map((name) => source(`src/modules/financeiro/${name}.ts`)).join('\n')
  const panel = source('src/modules/financeiro/routes/StockPanel.tsx')
  assert.equal(/clinica\/repo|gestao\/repo/.test(service), false)
  assert.equal(/\bresidents\b/.test(repo), false)
  assert.equal(/\bDELETE\b/.test(repo), false)
  assert.match(service, /saida_utente/)
  assert.match(service, /entrada_familia/)
  assert.match(service, /reembolso_utente/)
  assert.match(service, /fatura_lar/)
  assert.match(service, /readResidentPharmacyForTenant/)
  assert.match(panel, /Consumível de utentes/)
  assert.match(panel, /Lançar na conta do utente/)
  assert.match(panel, /Stock e farmácia por utente/)
  assert.equal(/bg-red-|text-emerald-|role ===|job_function ===/.test(panel), false)
  const issue = sliceFn(service, 'issueResidentStock')
  assert.ok(issue.indexOf("await authorize(token, 'financeiro.charge.manage')") < issue.indexOf('withTransaction'))
  const receive = sliceFn(service, 'receiveResidentGoods')
  assert.ok(receive.indexOf("await authorize(token, 'financeiro.bill.manage')") < receive.indexOf('withTransaction'))
  assert.ok(receive.indexOf("await authorize(token, 'financeiro.charge.manage')") < receive.indexOf('withTransaction'))
  assert.equal(/role\s*===|job_function\s*===/.test(service), false)
})

test('ADR-0008: saída, família, farmácia do utente e farmácia do lar', async () => {
  const pool = getPool()
  const probe = randomBytes(3).toString('hex')
  const session = await createSession({ facilityId: FACILITY_ID, staffId: ADMIN_ID, area: 'work' })
  const resident = await pool.query<{ id: string }>(
    `INSERT INTO residents (facility_id, full_name, status)
     VALUES ($1, $2, 'ativo')
     RETURNING id`,
    [FACILITY_ID, `Utente ${probe}`],
  )
  const residentId = resident.rows[0]?.id
  assert.ok(residentId)
  const item = await saveItem(session.token, {
    id: null,
    sku: '',
    name: `Fralda ${probe}`,
    category: 'higiene',
    unit: 'un',
    minMilli: 0,
    active: true,
    usageScope: 'utente',
    defaultChargeCents: 50,
  })
  const supply = item.items.find((row) => row.name === `Fralda ${probe}`)
  assert.ok(supply)
  assert.equal(supply.usageScope, 'utente')
  await pool.query(
    `UPDATE supply_items SET current_qty = 10, avg_unit_cost_cents = 35 WHERE facility_id = $1 AND id = $2`,
    [FACILITY_ID, supply.id],
  )
  const issued = await issueResidentStock(session.token, {
    supplyItemId: supply.id,
    residentId,
    quantityMilli: 2_000,
    reason: 'Troca da manhã',
    chargeAccount: true,
  })
  assert.equal(issued.items.find((row) => row.id === supply.id)?.quantityMilli, 8_000)
  const charge = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM resident_charges WHERE facility_id = $1 AND resident_id = $2 AND description = $3`,
    [FACILITY_ID, residentId, `Fralda ${probe}`],
  )
  assert.equal(charge.rows[0]?.n, '1')

  const family = await receiveResidentGoods(session.token, {
    residentId,
    itemName: `Creme ${probe}`,
    itemKind: 'higiene',
    ownership: 'familia',
    unit: 'un',
    quantityMilli: 1_000,
    minMilli: 2_000,
    expiryDate: '',
    notes: 'Trazido pela família',
    unitCostCents: 0,
    chargeAccount: false,
    supplierId: null,
    invoiceNumber: '',
  })
  const cream = family.pharmacy.find((row) => row.itemName === `Creme ${probe}`)
  assert.ok(cream)
  assert.equal(cream.low, true)
  assert.equal(cream.ownership, 'familia')

  const supplier = await saveSupplier(session.token, {
    name: `Farmácia ${probe}`,
    taxId: '',
    phone: '',
    email: '',
    category: 'clinico',
  })
  const supplierId = supplier.suppliers.find((row) => row.name === `Farmácia ${probe}`)?.id
  assert.ok(supplierId)
  const reimbursed = await receiveResidentGoods(session.token, {
    residentId,
    itemName: `Pomada ${probe}`,
    itemKind: 'medicacao',
    ownership: 'farmacia_utente',
    unit: 'un',
    quantityMilli: 1_000,
    minMilli: 0,
    expiryDate: '',
    notes: '',
    unitCostCents: 250,
    chargeAccount: true,
    supplierId: null,
    invoiceNumber: '',
  })
  assert.equal(reimbursed.pharmacy.find((row) => row.itemName === `Pomada ${probe}`)?.ownership, 'farmacia_utente')

  const home = await receiveResidentGoods(session.token, {
    residentId,
    itemName: `Xarope ${probe}`,
    itemKind: 'medicacao',
    ownership: 'farmacia_lar',
    unit: 'un',
    quantityMilli: 1_000,
    minMilli: 0,
    expiryDate: '',
    notes: '',
    unitCostCents: 400,
    chargeAccount: true,
    supplierId,
    invoiceNumber: `SIM-${probe}`,
  })
  const syrup = home.pharmacy.find((row) => row.itemName === `Xarope ${probe}`)
  assert.ok(syrup)
  const bill = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM supplier_bills WHERE facility_id = $1 AND invoice_number = $2`,
    [FACILITY_ID, `SIM-${probe}`],
  )
  assert.equal(bill.rows[0]?.n, '1')
  const consumed = await changeResidentStock(session.token, {
    inventoryId: syrup.id,
    quantityMilli: 1_000,
    reason: 'Toma',
    kind: 'consumo_utente',
  })
  assert.equal(consumed.pharmacy.find((row) => row.id === syrup.id)?.quantityMilli, 0)
  const movements = await pool.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM resident_inventory_movements WHERE facility_id = $1 AND resident_inventory_id = $2`,
    [FACILITY_ID, syrup.id],
  )
  assert.equal(Number(movements.rows[0]?.n), 2)

  await pool.query(`DELETE FROM resident_inventory_movements WHERE facility_id = $1 AND resident_inventory_id IN (SELECT id FROM resident_inventory WHERE facility_id = $1 AND item_name LIKE $2)`, [FACILITY_ID, `%${probe}`])
  await pool.query(`DELETE FROM resident_inventory WHERE facility_id = $1 AND item_name LIKE $2`, [FACILITY_ID, `%${probe}`])
  await pool.query(`DELETE FROM stock_movements WHERE facility_id = $1 AND supply_item_id = $2`, [FACILITY_ID, supply.id])
  await pool.query(`DELETE FROM resident_charges WHERE facility_id = $1 AND description LIKE $2`, [FACILITY_ID, `%${probe}%`])
  await pool.query(`DELETE FROM supplier_bills WHERE facility_id = $1 AND invoice_number = $2`, [FACILITY_ID, `SIM-${probe}`])
  await pool.query(`DELETE FROM supply_items WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, supply.id])
  await pool.query(`DELETE FROM suppliers WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Farmácia ${probe}`])
  await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, residentId])
})

after(async () => {
  await closePool()
})

test('ADR-0008: perfil só com saída de stock não lança na conta do utente', async () => {
  const pool = getPool()
  const probe = randomBytes(3).toString('hex')
  let roleId: string | null = null
  let staffId: string | null = null
  try {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Só saída', FALSE) RETURNING id`,
      [FACILITY_ID, `stk_${probe}`],
    )
    roleId = role.rows[0]?.id ?? null
    assert.ok(roleId)
    await pool.query(
      `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'financeiro.stock.consume')`,
      [FACILITY_ID, roleId],
    )
    const staff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, $3, 'Só saída', DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, `STK-${probe}`],
    )
    staffId = staff.rows[0]?.id ?? null
    assert.ok(staffId)
    const session = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
    await assert.rejects(
      () =>
        issueResidentStock(session.token, {
          supplyItemId: '00000000-0000-4000-8000-000000000099',
          residentId: '00000000-0000-4000-8000-000000000099',
          quantityMilli: 1_000,
          reason: 'conta',
          chargeAccount: true,
        }),
      (error: unknown) => error instanceof HttpError && error.status === 403,
    )
  } finally {
    if (staffId) {
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, staffId])
    }
    if (roleId) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, roleId])
    }
  }
})

test('ADR-0008: sessão em falta não escreve stock de utente', async () => {
  await assert.rejects(
    () => issueResidentStock(null, {
      supplyItemId: '00000000-0000-4000-8000-000000000099',
      residentId: '00000000-0000-4000-8000-000000000099',
      quantityMilli: 1_000,
      reason: 'não',
      chargeAccount: false,
    }),
    (error: unknown) => error instanceof HttpError && error.status === 401,
  )
})
