import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { hashPassword } from '../../src/core/auth/password.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import { eurosToCents, formatEuros, formatPercent, percentToBps } from '../../src/modules/financeiro/routes/display-units.ts'
import {
  approvePurchase,
  closeAccounting,
  consumeStock,
  createPurchase,
  createResidentInvoice,
  exportAccountingClosings,
  issueCreditNote,
  issueFromContract,
  notifyInvoice,
  openPayableForTenant,
  previewResidentInvoice,
  readBilling,
  readCashflow,
  readContracts,
  readPurchases,
  readStock,
  recordStockIssueForTenant,
  registerDirectBill,
  registerPayment,
  reopenAccounting,
  registerSupplierBill,
  saveCharge,
  saveContract,
  saveItem,
  saveRecurringCharge,
  saveSupplier,
  saveTemplate,
  submitPurchase,
  toggleRecurringCharge,
} from '../../src/modules/financeiro/service.ts'
import {
  assertInvoiceTransition,
  assertPurchaseTransition,
  lineNetCents,
  monthChargeCents,
  taxCents,
  weightedAverageCents,
} from '../../src/modules/financeiro/rules.ts'
import { firstAccessiblePath } from '../../src/ui/nav.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'
const OTHER_ID = '00000000-0000-4000-8000-0000000000f5'

function source(path: string): string {
  return readFileSync(path, 'utf8')
}

function sliceFn(text: string, name: string): string {
  const start = text.indexOf(`export async function ${name}`)
  const next = text.indexOf('\nexport async function ', start + 10)
  const nextSync = text.indexOf('\nexport function ', start + 10)
  const end = [next, nextSync].filter((index) => index >= 0).sort((a, b) => a - b)[0]
  return text.slice(start, end === undefined ? undefined : end)
}

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

test('ADR-0005: financeiro guarda cêntimos, respeita a fronteira e mostra euros', () => {
  const service = ['service', 'service-comum', 'service-contratos', 'service-faturacao', 'service-stock-compras', 'service-caixa'].map((name) => source(`src/modules/financeiro/${name}.ts`)).join('\n')
  const repo = ['repo', 'repo-contratos', 'repo-faturacao', 'repo-stock-compras'].map((name) => source(`src/modules/financeiro/${name}.ts`)).join('\n')
  assert.match(service, /from '\.\.\/clinica\/service\.ts'/)
  assert.match(service, /from '\.\.\/gestao\/service\.ts'/)
  assert.equal(service.includes("from '../rececao/service.ts'"), false)
  assert.match(service, /listResidentsForTenant/)
  assert.match(service, /readResidentFileForTenant/)
  assert.match(service, /readFinanceReference/)
  assert.equal(service.includes('enqueueInvoiceNotice'), false)
  assert.match(service, /emissão fiscal desativada/)
  assert.match(service, /verifySecondAuthorizer/)
  assert.match(service, /recordStockIssueForTenant/)
  assert.match(service, /openPayableForTenant/)
  assert.equal(/clinica\/repo|gestao\/repo|rececao\/repo/.test(service), false)
  assert.equal(service.includes('readPricing'), false)
  assert.equal(service.includes('readSpaces'), false)
  assert.equal(service.includes('readFacilityIdentity'), false)
  assert.equal(/\bDELETE\b/.test(repo), false)
  assert.equal(/role\s*===|job_function\s*===/.test(service + repo), false)
  assert.equal(/parseFloat|Number\.parseFloat|\bFLOAT\b|\bDOUBLE\b/.test(service + repo), false)
  for (const table of ['residents', 'families', 'pricing_matrix', 'extra_service_catalog', 'facilities', 'floors', 'rooms', 'whatsapp_outbox']) {
    assert.equal(new RegExp(`\\b${table}\\b`).test(repo), false, table)
  }
  assert.match(repo, /facility_id = \$1/)
  for (const name of ['saveContract', 'closeAccounting', 'reopenAccounting', 'exportAccountingClosings', 'registerPayment', 'registerSupplierBill', 'consumeStock']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('await authorize') < body.indexOf('withTransaction'), name)
  }
  for (const name of ['saveContract', 'closeAccounting', 'reopenAccounting', 'exportAccountingClosings', 'registerPayment', 'registerSupplierBill']) {
    const body = sliceFn(service, name)
    assert.ok(body.indexOf('withTransaction') < body.indexOf('writeAudit'), name)
  }
  assert.match(service, /accounting_close\.close/)
  assert.match(service, /accounting_close\.reopen/)
  assert.match(service, /accounting_close\.export/)
  assert.match(source('db/migrations/0005_accounting_closings.sql'), /accounting_closings/)
  assert.match(service.slice(service.indexOf('async function issueStock')), /writeAudit/)
  const stockIssue = sliceFn(service, 'recordStockIssueForTenant')
  assert.match(stockIssue, /readFinanceReference/)
  assert.equal(stockIssue.includes('requirePermission'), false)
  const payable = sliceFn(service, 'openPayableForTenant')
  assert.match(payable, /insertBill/)
  assert.equal(payable.includes('maintenance_orders'), false)

  assert.equal(taxCents(185_000, 2_300), 42_550)
  assert.equal(taxCents(100, 2_300), 23)
  assert.equal(lineNetCents(2_000, 450), 900)
  assert.equal(weightedAverageCents(0, 0, 2_000, 450), 450)
  assert.equal(monthChargeCents(185_000, 2026, 12, '2026-12-01', null, 'mes_inteiro'), 185_000)
  assert.equal(monthChargeCents(185_000, 2026, 12, '2026-12-20', null, 'quinzenal'), 92_500)
  assert.equal(monthChargeCents(31_000, 2026, 12, '2026-12-02', '2026-12-02', 'pro_rata_diario'), 1_000)
  assert.equal(assertInvoiceTransition('rascunho', 'emitida'), 'emitida')
  assert.equal(assertInvoiceTransition('emitida', 'anulada'), 'anulada')
  assert.equal(assertPurchaseTransition('rascunho', 'pendente_aprovacao'), 'pendente_aprovacao')
  assert.equal(assertPurchaseTransition('aprovado', 'faturado'), 'faturado')
  assert.throws(() => assertInvoiceTransition('paga', 'anulada'), rejected(400))
  assert.throws(() => assertInvoiceTransition('rascunho', 'paga'), rejected(400))
  assert.throws(() => assertPurchaseTransition('rejeitado', 'aprovado'), rejected(400))

  assert.equal(eurosToCents('1 850,00 €'), 185_000)
  assert.equal(formatEuros(185_000), '1 850,00 €')
  assert.equal(formatEuros(227_550), '2 275,50 €')
  assert.equal(percentToBps('23%'), 2_300)
  assert.equal(percentToBps('23,00'), 2_300)
  assert.equal(formatPercent(2_300), '23%')
  assert.equal(Number.isInteger(eurosToCents('1 850,00 €')), true)

  for (const file of ['ContratosPanel.tsx', 'FaturacaoPanel.tsx', 'StockPanel.tsx', 'ComprasPanel.tsx', 'CaixaPanel.tsx']) {
    const panel = source(`src/modules/financeiro/routes/${file}`)
    assert.match(panel, /<Notice/)
    assert.match(panel, /DataTable/)
    assert.match(panel, /formatEuros/)
    assert.equal(panel.includes('financeiro.'), false, file)
    assert.equal(/role\s*===|job_function\s*===/.test(panel), false, file)
    assert.equal(panel.includes('parseFloat'), false, file)
  }
  assert.match(source('src/modules/financeiro/routes/ContratosPanel.tsx'), /formatPercent/)
  assert.match(source('src/modules/financeiro/routes/FaturacaoPanel.tsx'), /formatPercent/)
  assert.match(source('src/modules/financeiro/routes/ContratosPanel.tsx'), /<Sheet/)
  assert.match(source('src/modules/financeiro/routes/FaturacaoPanel.tsx'), /<Btn/)
  assert.match(source('src/modules/financeiro/routes/StockPanel.tsx'), /StatusBadge/)
  assert.match(source('src/routes/financeiro.tsx'), /FinanceiroPage/)
  assert.match(source('src/ui/nav.ts'), /to: '\/financeiro'[\s\S]*routed: true/)
  assert.match(source('src/routes/login.tsx'), /firstAccessiblePath/)
  assert.equal(firstAccessiblePath(['financeiro.invoice.view']), '/financeiro')
  assert.equal(firstAccessiblePath(['clinica.resident.view', 'financeiro.cashflow.view']), '/clinica')
  assert.equal(firstAccessiblePath(['financeiro.stock.view', 'config.pricing.manage']), '/financeiro')
})

after(async () => {
  await closePool()
})

test('ADR-0002: fecho de contabilidade isola o lar, exporta e não apaga histórico nem stock', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const ids = {
    role: '',
    viewRole: '',
    noneRole: '',
    clerk: '',
    secondClerk: '',
    viewer: '',
    outsider: '',
    floorType: '',
    floor: '',
    roomType: '',
    room: '',
    residentType: '',
    resident: '',
    family: '',
    foreignResident: '',
  }

  try {
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
    await pool.query(`INSERT INTO facilities (id, name, invoice_series_prefix) VALUES ($1, 'Outro Lar Financeiro', 'ZZ')`, [OTHER_ID])
    await pool.query(`INSERT INTO facility_settings (facility_id) VALUES ($1)`, [OTHER_ID])
    const foreignResident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name) VALUES ($1, $2) RETURNING id`,
      [OTHER_ID, `Alheio ${probe}`],
    )
    ids.foreignResident = foreignResident.rows[0]!.id

    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Financeiro de prova', FALSE) RETURNING id`,
      [FACILITY_ID, `fn${probe}`],
    )
    ids.role = role.rows[0]!.id
    const viewRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Consulta de faturas', FALSE) RETURNING id`,
      [FACILITY_ID, `fv${probe}`],
    )
    ids.viewRole = viewRole.rows[0]!.id
    const noneRole = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Sem financeiro', FALSE) RETURNING id`,
      [FACILITY_ID, `fx${probe}`],
    )
    ids.noneRole = noneRole.rows[0]!.id
    for (const permission of [
      'financeiro.contract_template.manage',
      'financeiro.contract.manage',
      'financeiro.charge.manage',
      'financeiro.invoice.view',
      'financeiro.invoice.issue',
      'financeiro.whatsapp.notify',
      'financeiro.stock.view',
      'financeiro.stock.consume',
      'financeiro.stock.manage',
      'financeiro.purchase.request',
      'financeiro.purchase.approve',
      'financeiro.bill.manage',
      'financeiro.cashflow.view',
    ]) {
      await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`, [
        FACILITY_ID,
        ids.role,
        permission,
      ])
    }
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'financeiro.invoice.view')`, [
      FACILITY_ID,
      ids.viewRole,
    ])
    await pool.query(`INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, 'dashboard.view')`, [
      FACILITY_ID,
      ids.noneRole,
    ])

    const clerk = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.role, `FN${probe}`, `Tesoureiro ${probe}`],
    )
    ids.clerk = clerk.rows[0]!.id
    const secondClerk = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.role, `FS${probe}`, `Segunda Tesoureira ${probe}`],
    )
    ids.secondClerk = secondClerk.rows[0]!.id
    const secondPassword = await hashPassword('Segunda!2026')
    await pool.query(
      `INSERT INTO staff_logins (staff_id, facility_id, username, password_hash, password_salt, work_access)
       VALUES ($1, $2, $3, $4, $5, TRUE)`,
      [ids.secondClerk, FACILITY_ID, `segunda_${probe}`, secondPassword.password_hash, secondPassword.password_salt],
    )
    const viewer = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.viewRole, `FW${probe}`, `Consulta ${probe}`],
    )
    ids.viewer = viewer.rows[0]!.id
    const outsider = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-01') RETURNING id`,
      [FACILITY_ID, ids.noneRole, `FO${probe}`, `Externo ${probe}`],
    )
    ids.outsider = outsider.rows[0]!.id

    const floorType = await pool.query<{ id: string }>(
      `INSERT INTO floor_types (facility_id, name, allows_residents) VALUES ($1, $2, TRUE) RETURNING id`,
      [FACILITY_ID, `Alojamento ${probe}`],
    )
    ids.floorType = floorType.rows[0]!.id
    const floor = await pool.query<{ id: string }>(
      `INSERT INTO floors (facility_id, floor_type_id, code, name) VALUES ($1, $2, $3, 'Piso prova') RETURNING id`,
      [FACILITY_ID, ids.floorType, `P${probe.slice(0, 4)}`],
    )
    ids.floor = floor.rows[0]!.id
    const roomType = await pool.query<{ id: string }>(
      `INSERT INTO room_types (facility_id, name) VALUES ($1, $2) RETURNING id`,
      [FACILITY_ID, `Individual ${probe}`],
    )
    ids.roomType = roomType.rows[0]!.id
    const room = await pool.query<{ id: string }>(
      `INSERT INTO rooms (facility_id, floor_id, room_type_id, code) VALUES ($1, $2, $3, $4) RETURNING id`,
      [FACILITY_ID, ids.floor, ids.roomType, `Q${probe.slice(0, 4)}`],
    )
    ids.room = room.rows[0]!.id
    const residentType = await pool.query<{ id: string }>(
      `INSERT INTO resident_types (facility_id, name) VALUES ($1, $2) RETURNING id`,
      [FACILITY_ID, `Dependente ${probe}`],
    )
    ids.residentType = residentType.rows[0]!.id
    await pool.query(
      `INSERT INTO pricing_matrix (facility_id, room_type_id, resident_type_id, monthly_cents, tax_rate_bps)
       VALUES ($1, $2, $3, 185000, 2300)`,
      [FACILITY_ID, ids.roomType, ids.residentType],
    )
    const resident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, room_id, resident_type_id, full_name, status)
       VALUES ($1, $2, $3, $4, 'ativo') RETURNING id`,
      [FACILITY_ID, ids.room, ids.residentType, `Utente ${probe}`],
    )
    ids.resident = resident.rows[0]!.id
    const family = await pool.query<{ id: string }>(
      `INSERT INTO families (facility_id, resident_id, full_name, relation, phone, is_financial_responsible)
       VALUES ($1, $2, $3, 'filha', '910000222', TRUE) RETURNING id`,
      [FACILITY_ID, ids.resident, `Familiar ${probe}`],
    )
    ids.family = family.rows[0]!.id

    const clerkSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.clerk, area: 'work' })
    const viewerSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.viewer, area: 'work' })
    const outsiderSession = await createSession({ facilityId: FACILITY_ID, staffId: ids.outsider, area: 'work' })

    await assert.rejects(() => readContracts(null), rejected(401))
    await assert.rejects(() => readContracts(outsiderSession.token), rejected(403))
    await assert.rejects(
      () => saveContract(viewerSession.token, {
        id: null,
        residentId: ids.resident,
        templateId: null,
        startsOn: '2026-12-01',
        endsOn: '',
        monthlyCents: 185_000,
        manualOverride: false,
        overrideReason: '',
        billingTiming: 'antecipada',
        extrasBillingMode: 'mes_seguinte',
        midMonthRule: 'mes_inteiro',
        dueDay: 8,
        taxRateBps: 2_300,
        exemptionReason: '',
        status: 'ativo',
      }),
      rejected(403),
    )

    const templates = await saveTemplate(clerkSession.token, {
      id: null,
      name: `Mensal ${probe}`,
      billingTiming: 'antecipada',
      extrasBillingMode: 'mes_seguinte',
      midMonthRule: 'mes_inteiro',
      defaultDueDay: 8,
      defaultTaxRateBps: 2_300,
      defaultExemptionCode: '',
      active: true,
    })
    const template = templates.find((item) => item.name === `Mensal ${probe}`)
    assert.ok(template)
    assert.equal(template.defaultTaxRateBps, 2_300)

    await assert.rejects(
      () => saveContract(clerkSession.token, {
        id: null,
        residentId: ids.foreignResident,
        templateId: template.id,
        startsOn: '2026-12-01',
        endsOn: '',
        monthlyCents: 1,
        manualOverride: false,
        overrideReason: '',
        billingTiming: 'antecipada',
        extrasBillingMode: 'mes_seguinte',
        midMonthRule: 'mes_inteiro',
        dueDay: 8,
        taxRateBps: 0,
        exemptionReason: '',
        status: 'ativo',
      }),
      rejected(400),
    )

    const contracts = await saveContract(clerkSession.token, {
      id: null,
      residentId: ids.resident,
      templateId: template.id,
      startsOn: '2026-12-01',
      endsOn: '',
      monthlyCents: 1,
      manualOverride: false,
      overrideReason: '',
      billingTiming: 'antecipada',
      extrasBillingMode: 'mes_seguinte',
      midMonthRule: 'mes_inteiro',
      dueDay: 8,
      taxRateBps: 0,
      exemptionReason: '',
      status: 'ativo',
    })
    const contract = contracts.contracts.find((item) => item.residentName === `Utente ${probe}`)
    assert.ok(contract)
    assert.equal(contract.monthlyCents, 185_000)
    assert.equal(contract.taxRateBps, 2_300)
    assert.equal(contract.familyName, `Familiar ${probe}`)
    assert.equal(contracts.contracts.some((item) => item.residentName === `Alheio ${probe}`), false)
    const contractId = contracts.contracts.find((item) => item.residentName === `Utente ${probe}`)!.id

    const closedBoard = await closeAccounting(clerkSession.token, {
      residentId: ids.resident,
      refYear: 2026,
      refMonth: 12,
      includeBase: true,
      recurringChargeIds: [],
      chargeIds: [],
    })
    const closing = closedBoard.closings.find((item) => item.residentId === ids.resident && item.refYear === 2026 && item.refMonth === 12)
    assert.ok(closing)
    assert.equal(closing.status, 'fechado')
    assert.equal(closing.subtotalCents, 185_000)
    assert.equal(closing.taxCents, 42_550)
    assert.equal(closing.totalCents, 227_550)
    assert.equal(closing.baseCents, 227_550)
    assert.equal(closing.lines.length, 1)
    assert.equal(formatEuros(closing.subtotalCents), '1 850,00 €')
    assert.equal(formatEuros(closing.totalCents), '2 275,50 €')
    assert.equal(closedBoard.invoices.some((item) => item.residentId === ids.resident), false)
    await assert.rejects(() => closeAccounting(viewerSession.token, {
      residentId: ids.resident,
      refYear: 2026,
      refMonth: 12,
      includeBase: true,
      recurringChargeIds: [],
      chargeIds: [],
    }), rejected(403))
    await assert.rejects(() => closeAccounting(clerkSession.token, {
      residentId: ids.resident,
      refYear: 2026,
      refMonth: 12,
      includeBase: true,
      recurringChargeIds: [],
      chargeIds: [],
    }), rejected(400))
    await assert.rejects(() => issueFromContract(clerkSession.token, {
      contractId,
      refYear: 2026,
      refMonth: 12,
      kind: 'mensalidade',
    }), rejected(400))
    await assert.rejects(() => notifyInvoice(clerkSession.token, { invoiceId: closing.id }), rejected(400))
    await assert.rejects(() => issueCreditNote(clerkSession.token, { invoiceId: closing.id, reason: `Acerto ${probe}` }), rejected(400))

    const visible = await readBilling(viewerSession.token)
    assert.equal(visible.closings.some((item) => item.id === closing.id), true)

    const exported = await exportAccountingClosings(clerkSession.token, { closingIds: [closing.id] })
    assert.equal(exported.totalCents, 227_550)
    assert.match(exported.csv, new RegExp(`Utente ${probe}`))
    assert.match(exported.csv, /2275,50/)
    assert.equal(exported.board.closings.find((item) => item.id === closing.id)?.status, 'exportado')
    await assert.rejects(() => exportAccountingClosings(clerkSession.token, { closingIds: [closing.id] }), rejected(400))

    const paid = await registerPayment(clerkSession.token, {
      closingId: closing.id,
      amountCents: 100_000,
      method: 'transferencia',
      notes: '',
    })
    assert.equal(paid.closings.find((item) => item.id === closing.id)?.paidCents, 100_000)
    assert.equal(paid.closings.find((item) => item.id === closing.id)?.openCents, 127_550)
    const payment = await pool.query<{ id: string }>(
      `SELECT id FROM payments WHERE facility_id = $1 AND accounting_closing_id = $2`,
      [FACILITY_ID, closing.id],
    )
    assert.equal(payment.rows.length, 1)

    await assert.rejects(() => reopenAccounting(clerkSession.token, {
      closingId: closing.id,
      reason: `Correção ${probe}`,
      authorizerStaffId: ids.clerk,
      authorizerPassword: 'Segunda!2026',
    }), rejected(403))
    await assert.rejects(() => reopenAccounting(clerkSession.token, {
      closingId: closing.id,
      reason: `Correção ${probe}`,
      authorizerStaffId: ids.secondClerk,
      authorizerPassword: 'errada',
    }), rejected(403))
    const reopened = await reopenAccounting(clerkSession.token, {
      closingId: closing.id,
      reason: `Correção ${probe}`,
      authorizerStaffId: ids.secondClerk,
      authorizerPassword: 'Segunda!2026',
    })
    const reopenedClosing = reopened.closings.find((item) => item.id === closing.id)
    assert.equal(reopenedClosing?.status, 'em_revisao')
    assert.equal(reopenedClosing?.lines.length, 0)
    assert.equal(reopenedClosing?.reopenedCount, 1)
    assert.equal(reopenedClosing?.lastReopenReason, `Correção ${probe}`)
    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE facility_id = $1 AND entity_id = $2 AND action = 'accounting_close.reopen'`,
      [FACILITY_ID, closing.id],
    )
    assert.equal(audit.rows.length, 1)

    const reclosed = await closeAccounting(clerkSession.token, {
      residentId: ids.resident,
      refYear: 2026,
      refMonth: 12,
      includeBase: true,
      recurringChargeIds: [],
      chargeIds: [],
    })
    assert.equal(reclosed.closings.find((item) => item.id === closing.id)?.status, 'fechado')
    assert.equal(reclosed.closings.find((item) => item.id === closing.id)?.paidCents, 100_000)
    assert.equal(reclosed.closings.find((item) => item.id === closing.id)?.openCents, 127_550)
    const paymentRemains = await pool.query<{ id: string }>(
      `SELECT id FROM payments WHERE facility_id = $1 AND accounting_closing_id = $2`,
      [FACILITY_ID, closing.id],
    )
    assert.equal(paymentRemains.rows.length, 1)

    const items = await saveItem(clerkSession.token, {
      id: null,
      sku: '',
      name: `Luvas ${probe}`,
      category: 'higiene',
      unit: 'cx',
      minMilli: 1_000,
      active: true,
    })
    const item = items.items.find((row) => row.name === `Luvas ${probe}`)
    assert.ok(item)
    assert.equal(item.low, true)

    const suppliers = await saveSupplier(clerkSession.token, {
      name: `Fornecedor ${probe}`,
      taxId: '',
      phone: '',
      email: '',
      category: 'higiene',
    })
    const supplier = suppliers.suppliers.find((row) => row.name === `Fornecedor ${probe}`)
    assert.ok(supplier)
    const draft = await createPurchase(clerkSession.token, {
      supplierId: supplier.id,
      notes: '',
      items: [{ supplyItemId: item.id, description: `Luvas ${probe}`, quantityMilli: 2_000, estUnitCents: 450 }],
    })
    const request = draft.requests.find((row) => row.supplierName === `Fornecedor ${probe}`)
    assert.equal(request?.status, 'rascunho')
    assert.equal(request?.estimatedCents, 900)
    const submitted = await submitPurchase(clerkSession.token, { requestId: request!.id, note: '' })
    assert.equal(submitted.requests.find((row) => row.id === request!.id)?.status, 'pendente_aprovacao')
    const approved = await approvePurchase(clerkSession.token, { requestId: request!.id, note: '' })
    assert.equal(approved.requests.find((row) => row.id === request!.id)?.status, 'aprovado')
    const billed = await registerSupplierBill(clerkSession.token, {
      requestId: request!.id,
      invoiceNumber: `FR ${probe}`,
      issuedOn: '2026-12-05',
      dueOn: '2026-12-20',
    })
    assert.equal(billed.requests.find((row) => row.id === request!.id)?.status, 'faturado')
    const bill = billed.bills.find((row) => row.invoiceNumber === `FR ${probe}`)
    assert.equal(bill?.totalCents, 900)
    assert.equal(bill?.status, 'aberta')
    const stock = await readStock(clerkSession.token)
    const stored = stock.items.find((row) => row.id === item.id)
    assert.equal(stored?.quantityMilli, 2_000)
    assert.equal(stored?.avgUnitCents, 450)
    const movement = await pool.query<{ id: string }>(
      `SELECT id FROM stock_movements WHERE facility_id = $1 AND supply_item_id = $2 AND movement_type = 'entrada_compra'`,
      [FACILITY_ID, item.id],
    )
    assert.equal(movement.rows.length, 1)

    const consumed = await consumeStock(clerkSession.token, {
      supplyItemId: item.id,
      quantityMilli: 500,
      floorId: ids.floor,
      reason: `Piso ${probe}`,
    })
    assert.equal(consumed.items.find((row) => row.id === item.id)?.quantityMilli, 1_500)
    const issuedStock = await recordStockIssueForTenant(
      { facilityId: FACILITY_ID, actorStaffId: ids.clerk },
      {
        supplyItemId: item.id,
        quantityMilli: 500,
        movementType: 'saida_operacao',
        floorId: ids.floor,
        maintenanceOrderId: null,
        reason: `Baixa ${probe}`,
      },
    )
    assert.equal(issuedStock.quantityMilli, 1_000)
    const movementsRemain = await pool.query<{ n: string }>(
      `SELECT COUNT(*)::text AS n FROM stock_movements WHERE facility_id = $1 AND supply_item_id = $2`,
      [FACILITY_ID, item.id],
    )
    assert.equal(Number(movementsRemain.rows[0]!.n), 3)

    const payable = await openPayableForTenant(
      { facilityId: FACILITY_ID, actorStaffId: ids.clerk },
      {
        supplierId: supplier.id,
        maintenanceOrderId: null,
        category: 'manutencao',
        invoiceNumber: `OM ${probe}`,
        issuedOn: '2026-12-05',
        dueOn: '2026-12-28',
        totalCents: 5_000,
      },
    )
    const purchases = await readPurchases(clerkSession.token)
    assert.equal(purchases.bills.some((row) => row.id === payable.billId && row.totalCents === 5_000), true)

    const cash = await readCashflow(clerkSession.token)
    assert.equal(cash.closingReceivableCents, 127_550)
    assert.equal(cash.legacyReceivableCents, 0)
    assert.equal(cash.receivableCents, 127_550)
    assert.equal(cash.payableCents, 5_900)
    assert.equal(cash.netOpenCents, 121_650)
    assert.equal(cash.stockCents, 450)
    assert.equal(formatEuros(cash.payableCents), '59,00 €')
    assert.equal(formatEuros(cash.stockCents), '4,50 €')
    assert.equal(cash.invoices.some((row) => row.residentName === `Alheio ${probe}`), false)
  } finally {
    const staffIds = [ids.clerk, ids.secondClerk, ids.viewer, ids.outsider].filter(Boolean)
    if (ids.resident) {
      await pool.query(`DELETE FROM payments WHERE facility_id = $1 AND (invoice_id IN (SELECT id FROM invoices WHERE facility_id = $1 AND resident_id = $2) OR accounting_closing_id IN (SELECT id FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2))`, [FACILITY_ID, ids.resident])
      await pool.query(`UPDATE resident_charges SET accounting_closing_line_id = NULL WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM accounting_closing_lines WHERE facility_id = $1 AND closing_id IN (SELECT id FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2)`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM resident_charges WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM invoice_lines WHERE facility_id = $1 AND invoice_id IN (SELECT id FROM invoices WHERE facility_id = $1 AND resident_id = $2)`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM invoices WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM resident_contracts WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM families WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, ids.resident])
      await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.resident])
    }
    await pool.query(`DELETE FROM contract_templates WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Mensal ${probe}`])
    await pool.query(`DELETE FROM stock_movements WHERE facility_id = $1 AND supply_item_id IN (SELECT id FROM supply_items WHERE facility_id = $1 AND name = $2)`, [FACILITY_ID, `Luvas ${probe}`])
    await pool.query(`DELETE FROM supplier_bills WHERE facility_id = $1 AND invoice_number IN ($2, $3)`, [FACILITY_ID, `FR ${probe}`, `OM ${probe}`])
    await pool.query(
      `DELETE FROM purchase_request_items WHERE facility_id = $1 AND purchase_request_id IN (
         SELECT id FROM purchase_requests WHERE facility_id = $1 AND supplier_id IN (SELECT id FROM suppliers WHERE facility_id = $1 AND name = $2)
       )`,
      [FACILITY_ID, `Fornecedor ${probe}`],
    )
    await pool.query(
      `DELETE FROM purchase_requests WHERE facility_id = $1 AND supplier_id IN (SELECT id FROM suppliers WHERE facility_id = $1 AND name = $2)`,
      [FACILITY_ID, `Fornecedor ${probe}`],
    )
    await pool.query(`DELETE FROM supply_items WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Luvas ${probe}`])
    await pool.query(`DELETE FROM suppliers WHERE facility_id = $1 AND name = $2`, [FACILITY_ID, `Fornecedor ${probe}`])
    await pool.query(`DELETE FROM pricing_matrix WHERE facility_id = $1 AND room_type_id = $2`, [FACILITY_ID, ids.roomType || '00000000-0000-4000-8000-000000000000'])
    if (ids.room) await pool.query(`DELETE FROM rooms WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.room])
    if (ids.roomType) await pool.query(`DELETE FROM room_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.roomType])
    if (ids.residentType) await pool.query(`DELETE FROM resident_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.residentType])
    if (ids.floor) await pool.query(`DELETE FROM floors WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floor])
    if (ids.floorType) await pool.query(`DELETE FROM floor_types WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, ids.floorType])
    await pool.query(`DELETE FROM whatsapp_outbox WHERE facility_id = $1 AND phone_to = '910000222'`, [FACILITY_ID])
    if (staffIds.length > 0) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff_logins WHERE facility_id = $1 AND staff_id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, staffIds])
    }
    const roleIds = [ids.role, ids.viewRole, ids.noneRole].filter(Boolean)
    if (roleIds.length > 0) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = ANY($2::uuid[])`, [FACILITY_ID, roleIds])
    }
    await pool.query(`DELETE FROM residents WHERE facility_id = $1`, [OTHER_ID])
    await pool.query(`DELETE FROM facility_settings WHERE facility_id = $1`, [OTHER_ID])
    await pool.query(`DELETE FROM facilities WHERE id = $1`, [OTHER_ID])
  }
})

test('ADR-0001 §6: recorrentes, pré-visualização agrupada, categoria de compras e despesa direta sem DELETE', async () => {
  const financeiroPage = source('src/modules/financeiro/routes/FinanceiroPage.tsx')
  const comprasPanel = source('src/modules/financeiro/routes/ComprasPanel.tsx')
  const faturacaoPanel = source('src/modules/financeiro/routes/FaturacaoPanel.tsx')
  assert.match(financeiroPage, /Compras & Serviços/)
  assert.match(comprasPanel, /Registar serviço \/ despesa/)
  assert.match(comprasPanel, /Categoria \/ Origem/)
  assert.match(faturacaoPanel, /A fechar/)
  assert.match(faturacaoPanel, /Fechos e exportação/)
  assert.match(faturacaoPanel, /Extras e recorrentes/)
  assert.match(faturacaoPanel, /Fechar contabilidade/)
  assert.match(faturacaoPanel, /Exportar selecionados/)
  assert.equal(faturacaoPanel.includes('Emitir fatura'), false)
  assert.match(faturacaoPanel, /formatPercent/)
  assert.match(faturacaoPanel, /<Btn/)

  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  let roleId = ''
  let clerkId = ''
  let residentId = ''
  let supplierId = ''

  try {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, 'Fin Recorrente', FALSE) RETURNING id`,
      [FACILITY_ID, `fr${probe}`],
    )
    roleId = role.rows[0]!.id
    for (const permission of [
      'financeiro.contract.manage',
      'financeiro.charge.manage',
      'financeiro.invoice.view',
      'financeiro.invoice.issue',
      'financeiro.purchase.request',
      'financeiro.purchase.approve',
      'financeiro.bill.manage',
      'financeiro.stock.manage',
    ]) {
      await pool.query(
        `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
        [FACILITY_ID, roleId, permission],
      )
    }
    const clerk = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on) VALUES ($1, $2, $3, $4, DATE '2026-12-05') RETURNING id`,
      [FACILITY_ID, roleId, `FC${probe}`, `FinanceiroR ${probe}`],
    )
    clerkId = clerk.rows[0]!.id
    const clerkSession = await createSession({ facilityId: FACILITY_ID, staffId: clerkId, area: 'work' })

    const resident = await pool.query<{ id: string }>(
      `INSERT INTO residents (facility_id, full_name, stay_regime, status) VALUES ($1, $2, 'centro_dia', 'ativo') RETURNING id`,
      [FACILITY_ID, `RecUtente ${probe}`],
    )
    residentId = resident.rows[0]!.id
    await pool.query(
      `INSERT INTO families (facility_id, resident_id, full_name, relation, is_financial_responsible) VALUES ($1, $2, $3, 'filho', TRUE)`,
      [FACILITY_ID, residentId, `RecFam ${probe}`],
    )
    await saveContract(clerkSession.token, {
      id: null,
      residentId,
      templateId: null,
      startsOn: '2028-06-01',
      endsOn: '',
      monthlyCents: 50_000,
      manualOverride: true,
      overrideReason: 'Centro de dia teste',
      billingTiming: 'antecipada',
      extrasBillingMode: 'mes_seguinte',
      midMonthRule: 'mes_inteiro',
      dueDay: 8,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
      status: 'ativo',
    })

    // Cobrança recorrente: criar, pausar (sem DELETE) e reativar.
    const withRec = await saveRecurringCharge(clerkSession.token, {
      id: null,
      residentId,
      catalogItemId: null,
      description: `Lavandaria ${probe}`,
      quantityMilli: 1_000,
      unitCents: 4_500,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
      startsOn: '2028-06-01',
      endsOn: '',
    })
    const rec = withRec.recurringCharges.find((row) => row.description === `Lavandaria ${probe}`)
    assert.ok(rec)
    assert.equal(rec.active, true)

    const paused = await toggleRecurringCharge(clerkSession.token, { recurringChargeId: rec.id, active: false })
    assert.equal(paused.recurringCharges.find((row) => row.id === rec.id)?.active, false)
    const persisted = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM resident_recurring_charges WHERE facility_id = $1 AND id = $2`,
      [FACILITY_ID, rec.id],
    )
    assert.equal(persisted.rows[0]?.n, '1')

    const resumed = await toggleRecurringCharge(clerkSession.token, { recurringChargeId: rec.id, active: true })
    assert.equal(resumed.recurringCharges.find((row) => row.id === rec.id)?.active, true)

    // Dois extras pendentes para selecionar apenas um na fatura agrupada.
    await saveCharge(clerkSession.token, {
      residentId,
      catalogItemId: null,
      chargeDate: '2028-06-02',
      description: `ExtraA ${probe}`,
      quantityMilli: 1_000,
      unitCents: 1_500,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
    })
    const afterExtras = await saveCharge(clerkSession.token, {
      residentId,
      catalogItemId: null,
      chargeDate: '2028-06-03',
      description: `ExtraB ${probe}`,
      quantityMilli: 1_000,
      unitCents: 2_000,
      taxRateBps: 0,
      exemptionReason: 'Apoio social',
    })
    const extraA = afterExtras.charges.find((row) => row.description === `ExtraA ${probe}`)!
    const extraB = afterExtras.charges.find((row) => row.description === `ExtraB ${probe}`)!

    const preview = await previewResidentInvoice(clerkSession.token, { residentId, refYear: 2028, refMonth: 6 })
    assert.equal(preview.hasActiveContract, true)
    assert.equal(preview.alreadyInvoicedBase, false)
    assert.equal(preview.baseItem?.unitCents, 50_000)
    assert.equal(preview.recurringItems.some((item) => item.id === rec.id), true)
    assert.equal(preview.extraItems.length, 2)

    const closed = await closeAccounting(clerkSession.token, {
      residentId,
      refYear: 2028,
      refMonth: 6,
      includeBase: true,
      recurringChargeIds: [rec.id],
      chargeIds: [extraA.id],
    })
    const closing = closed.closings.find((row) => row.residentId === residentId && row.refYear === 2028 && row.refMonth === 6)
    assert.ok(closing)
    assert.equal(closing.status, 'fechado')
    assert.equal(closing.totalCents, 56_000)
    assert.equal(closing.baseCents, 50_000)
    assert.equal(closing.recurringCents, 4_500)
    assert.equal(closing.extrasCents, 1_500)
    assert.equal(closed.charges.find((row) => row.id === extraA.id)?.status, 'fechado')
    assert.equal(closed.charges.find((row) => row.id === extraB.id)?.status, 'pendente')
    assert.equal(closed.invoices.some((row) => row.residentId === residentId), false)

    await assert.rejects(
      () => closeAccounting(clerkSession.token, {
        residentId,
        refYear: 2028,
        refMonth: 6,
        includeBase: true,
        recurringChargeIds: [],
        chargeIds: [],
      }),
      rejected(400),
    )
    await assert.rejects(
      () => createResidentInvoice(clerkSession.token, {
        residentId,
        refYear: 2028,
        refMonth: 6,
        includeBase: true,
        recurringChargeIds: [],
        chargeIds: [],
        mode: 'emitida',
      }),
      rejected(400),
    )

    // Compra com categoria explícita + despesa direta (energia) sem pedido prévio.
    const supBoard = await saveSupplier(clerkSession.token, {
      name: `Energia ${probe}`,
      taxId: '509999111',
      phone: '219999111',
      email: 'apoio@energia.example',
      category: 'energia',
    })
    supplierId = supBoard.suppliers.find((row) => row.name === `Energia ${probe}`)!.id

    const reqDraft = await createPurchase(clerkSession.token, {
      supplierId,
      notes: `Limpeza ${probe}`,
      items: [{ supplyItemId: null, description: 'Serviço de desinfeção', quantityMilli: 1_000, estUnitCents: 3_000 }],
    })
    const reqId = reqDraft.requests.find((row) => row.notes === `Limpeza ${probe}`)!.id
    await submitPurchase(clerkSession.token, { requestId: reqId, note: '' })
    await approvePurchase(clerkSession.token, { requestId: reqId, note: '' })
    const catBilled = await registerSupplierBill(clerkSession.token, {
      requestId: reqId,
      invoiceNumber: `LM-${probe}`,
      issuedOn: '2028-06-05',
      dueOn: '2028-06-20',
      category: 'servicos',
    })
    assert.equal(catBilled.bills.find((row) => row.invoiceNumber === `LM-${probe}`)?.category, 'servicos')

    const directBoard = await registerDirectBill(clerkSession.token, {
      supplierId,
      category: 'energia',
      invoiceNumber: `EN-${probe}`,
      issuedOn: '2028-06-05',
      dueOn: '2028-06-25',
      totalCents: 12_500,
      notes: 'Fatura elétrica direta',
    })
    const directBill = directBoard.bills.find((row) => row.invoiceNumber === `EN-${probe}`)
    assert.ok(directBill)
    assert.equal(directBill.category, 'energia')
    assert.equal(directBill.purchaseRequestId, null)
    assert.equal(directBill.maintenanceOrderId, null)
    assert.equal(directBill.totalCents, 12_500)
  } finally {
    if (residentId) {
      await pool.query(`DELETE FROM payments WHERE facility_id = $1 AND accounting_closing_id IN (SELECT id FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2)`, [FACILITY_ID, residentId])
      await pool.query(`UPDATE resident_charges SET accounting_closing_line_id = NULL WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM accounting_closing_lines WHERE facility_id = $1 AND closing_id IN (SELECT id FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2)`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM accounting_closings WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM resident_recurring_charges WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM resident_charges WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM invoice_lines WHERE facility_id = $1 AND invoice_id IN (SELECT id FROM invoices WHERE facility_id = $1 AND resident_id = $2)`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM invoices WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM resident_contracts WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM families WHERE facility_id = $1 AND resident_id = $2`, [FACILITY_ID, residentId])
      await pool.query(`DELETE FROM residents WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, residentId])
    }
    if (supplierId) {
      await pool.query(`DELETE FROM supplier_bills WHERE facility_id = $1 AND supplier_id = $2`, [FACILITY_ID, supplierId])
      await pool.query(`DELETE FROM purchase_request_items WHERE facility_id = $1 AND purchase_request_id IN (SELECT id FROM purchase_requests WHERE facility_id = $1 AND supplier_id = $2)`, [FACILITY_ID, supplierId])
      await pool.query(`DELETE FROM purchase_requests WHERE facility_id = $1 AND supplier_id = $2`, [FACILITY_ID, supplierId])
      await pool.query(`DELETE FROM suppliers WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, supplierId])
    }
    if (clerkId) {
      await pool.query(`DELETE FROM audit_log WHERE facility_id = $1 AND actor_staff_id = $2`, [FACILITY_ID, clerkId])
      await pool.query(`DELETE FROM staff_sessions WHERE facility_id = $1 AND staff_id = $2`, [FACILITY_ID, clerkId])
      await pool.query(`DELETE FROM staff WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, clerkId])
    }
    if (roleId) {
      await pool.query(`DELETE FROM roles WHERE facility_id = $1 AND id = $2`, [FACILITY_ID, roleId])
    }
  }
})

