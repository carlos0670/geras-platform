import { writeAudit } from '../../core/audit/write-audit.ts'
import { HttpError } from '../../core/auth/http-error.ts'
import { withTransaction } from '../../core/db/transaction.ts'
import { type ResidentFile } from '../clinica/service.ts'
import { type FinanceReference } from '../gestao/service.ts'
import {
  findActiveContract,
  insertContract,
  insertTemplate,
  listContractRows,
  listTemplateRows,
  lockContract,
  updateContract,
  updateTemplate,
} from './repo.ts'
import { assertIsoDate, assertTaxRateBps, blankToNull, centsFromDb } from './rules.ts'
import {
  saveContractSchema,
  saveTemplateSchema,
  type ContractBoard,
  type ContractLine,
  type TemplateLine,
} from './schemas.ts'
import {
  parseInput,
  authorize,
  rethrow,
  asTiming,
  asExtras,
  asMid,
  asContractStatus,
  presentResident,
  directory,
} from './service-comum.ts'

function suggestion(resident: ResidentFile, reference: FinanceReference): { cents: number; bps: number } | null {
  if (!resident.roomId || !resident.residentTypeId) return null
  const room = reference.rooms.find((item) => item.id === resident.roomId)
  if (!room) return null
  const price = reference.prices.find(
    (item) => item.roomTypeId === room.roomTypeId && item.residentTypeId === resident.residentTypeId,
  )
  if (!price) return null
  return { cents: price.monthlyCents, bps: price.taxRateBps }
}

function toTemplate(row: { 
  id: string
  name: string
  billing_timing: string
  extras_billing_mode: string
  mid_month_rule: string
  default_due_day: number
  default_tax_rate_bps: number
  default_exemption_code: string | null
  active: boolean
}): TemplateLine {
  return {
    id: row.id,
    name: row.name,
    billingTiming: asTiming(row.billing_timing),
    extrasBillingMode: asExtras(row.extras_billing_mode),
    midMonthRule: asMid(row.mid_month_rule),
    defaultDueDay: row.default_due_day,
    defaultTaxRateBps: assertTaxRateBps(row.default_tax_rate_bps),
    defaultExemptionCode: row.default_exemption_code,
    active: row.active === true,
  }
}

function familyOf(resident: ResidentFile | undefined, familyId: string): string {
  return resident?.families.find((family) => family.id === familyId)?.fullName ?? 'Familiar'
}

async function loadTemplates(facilityId: string): Promise<TemplateLine[]> {
  return (await listTemplateRows(facilityId)).map(toTemplate)
}

async function loadContracts(facilityId: string): Promise<ContractBoard> {
  const [{ residents, reference }, templates, rows] = await Promise.all([
    directory(facilityId),
    loadTemplates(facilityId),
    listContractRows(facilityId),
  ])
  const byId = new Map(residents.map((resident) => [resident.id, resident]))
  const templateName = new Map(templates.map((template) => [template.id, template.name]))
  const contracts: ContractLine[] = rows.map((row) => {
    const resident = byId.get(row.resident_id)
    return {
      id: row.id,
      residentName: resident?.fullName ?? 'Utente',
      familyName: familyOf(resident, row.financial_family_id),
      templateName: row.template_id ? (templateName.get(row.template_id) ?? null) : null,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      monthlyCents: centsFromDb(row.monthly_cents),
      manualOverride: row.is_manual_override === true,
      billingTiming: asTiming(row.billing_timing),
      extrasBillingMode: asExtras(row.extras_billing_mode),
      midMonthRule: asMid(row.mid_month_rule),
      dueDay: row.due_day,
      taxRateBps: assertTaxRateBps(row.tax_rate_bps),
      status: asContractStatus(row.status),
    }
  })
  return {
    templates,
    contracts,
    residents: residents.filter(presentResident).map((resident) => {
      const price = suggestion(resident, reference)
      const family = resident.families.find((item) => item.financialResponsible)
      return {
        id: resident.id,
        name: resident.fullName,
        stayRegime: resident.stayRegime,
        roomLabel: resident.roomLabel,
        typeName: resident.typeName,
        familyName: family?.fullName ?? null,
        suggestedCents: price?.cents ?? null,
        suggestedBps: price?.bps ?? null,
      }
    }),
  }
}

export async function readTemplates(token: string | null): Promise<TemplateLine[]> {
  const principal = await authorize(token, 'financeiro.contract_template.manage')
  return loadTemplates(principal.facilityId)
}

export async function saveTemplate(token: string | null, input: unknown): Promise<TemplateLine[]> {
  const principal = await authorize(token, 'financeiro.contract_template.manage')
  const data = parseInput(saveTemplateSchema, input)
  const exemption = blankToNull(data.defaultExemptionCode)
  const payload = {
    name: data.name,
    billingTiming: data.billingTiming,
    extrasBillingMode: data.extrasBillingMode,
    midMonthRule: data.midMonthRule,
    defaultDueDay: data.defaultDueDay,
    defaultTaxRateBps: data.defaultTaxRateBps,
    defaultExemptionCode: exemption,
    active: data.active,
  }
  try {
    await withTransaction(async (tx) => {
      const id = data.id
        ? (await updateTemplate(tx, principal.facilityId, data.id, payload)) ? data.id : null
        : await insertTemplate(tx, principal.facilityId, payload)
      if (!id) throw new HttpError(400, 'modelo não encontrado')
      await writeAudit(tx, {
        facilityId: principal.facilityId,
        actorStaffId: principal.staffId,
        action: 'contract_template.save',
        entityType: 'contract_template',
        entityId: id,
        after: payload,
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadTemplates(principal.facilityId)
}

export async function readContracts(token: string | null): Promise<ContractBoard> {
  const principal = await authorize(token, 'financeiro.contract.manage')
  return loadContracts(principal.facilityId)
}

export async function saveContract(token: string | null, input: unknown): Promise<ContractBoard> {
  const principal = await authorize(token, 'financeiro.contract.manage')
  const data = parseInput(saveContractSchema, input)
  const facilityId = principal.facilityId
  const { residents, reference } = await directory(facilityId)
  const resident = residents.find((item) => item.id === data.residentId)
  if (!resident || !presentResident(resident)) throw new HttpError(400, 'utente não encontrado')
  const family = resident.families.find((item) => item.financialResponsible)
  if (!family) throw new HttpError(400, 'falta o responsável financeiro')
  const templates = await loadTemplates(facilityId)
  if (data.templateId && !templates.some((template) => template.id === data.templateId)) {
    throw new HttpError(400, 'modelo não encontrado')
  }
  const endsOn = blankToNull(data.endsOn)
  const startsOn = assertIsoDate(data.startsOn)
  if (endsOn) assertIsoDate(endsOn)
  if (endsOn && endsOn < startsOn) throw new HttpError(400, 'a data de fim é anterior ao início')
  if (data.status === 'encerrado' && !endsOn) throw new HttpError(400, 'indique a data de fim')
  let monthlyCents = data.monthlyCents
  let taxRateBps = data.taxRateBps
  let exemption = blankToNull(data.exemptionReason)
  const directStay = resident.stayRegime === 'centro_dia' || resident.stayRegime === 'fim_de_semana'
  if (data.manualOverride) {
    if (!blankToNull(data.overrideReason)) throw new HttpError(400, 'indique o motivo do valor manual')
  } else if (!directStay) {
    const price = suggestion(resident, reference)
    if (!price) throw new HttpError(400, 'não há preço na matriz para este quarto e tipo')
    monthlyCents = price.cents
    taxRateBps = price.bps
    const room = reference.rooms.find((item) => item.id === resident.roomId)
    const cell = reference.prices.find(
      (item) => item.roomTypeId === room?.roomTypeId && item.residentTypeId === resident.residentTypeId,
    )
    exemption = cell?.exemptionReason ?? null
  }
  if (data.status === 'ativo' && (await findActiveContract(facilityId, resident.id, data.id))) {
    throw new HttpError(400, 'o utente já tem um contrato ativo')
  }
  const payload = {
    templateId: data.templateId,
    financialFamilyId: family.id,
    startsOn,
    endsOn,
    monthlyCents,
    manualOverride: data.manualOverride,
    overrideReason: data.manualOverride ? data.overrideReason.trim() : null,
    billingTiming: data.billingTiming,
    extrasBillingMode: data.extrasBillingMode,
    midMonthRule: data.midMonthRule,
    dueDay: data.dueDay,
    taxRateBps,
    exemptionReason: exemption,
    status: data.status,
  }
  try {
    await withTransaction(async (tx) => {
      let id = data.id
      if (id) {
        const current = await lockContract(tx, facilityId, id)
        if (!current || current.resident_id !== resident.id) throw new HttpError(400, 'contrato não encontrado')
        const saved = await updateContract(tx, facilityId, id, payload)
        if (!saved) throw new HttpError(400, 'contrato não encontrado')
      } else {
        id = await insertContract(tx, facilityId, { residentId: resident.id, ...payload })
      }
      await writeAudit(tx, {
        facilityId,
        actorStaffId: principal.staffId,
        action: 'contract.save',
        entityType: 'resident_contract',
        entityId: id,
        after: { residentId: resident.id, monthlyCents, status: data.status, manualOverride: data.manualOverride },
      })
    })
  } catch (error) {
    rethrow(error)
  }
  return loadContracts(facilityId)
}
