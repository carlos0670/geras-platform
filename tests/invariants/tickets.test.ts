import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { HttpError } from '../../src/core/auth/http-error.ts'
import { createSession } from '../../src/core/auth/session-middleware.ts'
import { closePool, getPool } from '../../src/core/db/index.ts'
import {
  assertTicketTransition,
  closureModeForSource,
  formatResidentSafeLabel,
  sectorsForPermissions,
} from '../../src/modules/tickets/rules.ts'
import {
  addTicketComment,
  cancelTicket,
  confirmTicketClosure,
  createCoordinationTicketForTenant,
  createTicket,
  readTicketDetail,
  readTicketsBoard,
  reopenTicket,
  transitionTicket,
  updateSubtaskStatus,
} from '../../src/modules/tickets/service.ts'

const FACILITY_ID = '00000000-0000-4000-8000-000000000001'

function rejected(status: 400 | 401 | 403) {
  return (error: unknown) => error instanceof HttpError && error.status === status
}

after(async () => {
  await closePool()
})

test('ADR-0009: fronteiras, privacidade segura e regras de domínio', () => {
  const service = readFileSync('src/modules/tickets/service.ts', 'utf8')
  const repo = readFileSync('src/modules/tickets/repo.ts', 'utf8')
  const rules = readFileSync('src/modules/tickets/rules.ts', 'utf8')
  const page = readFileSync('src/modules/tickets/routes/TicketsPage.tsx', 'utf8')

  assert.equal(/role\s*===|job_function\s*===/.test(service + repo + rules + page), false)
  assert.equal(/clinica\/service|clinica\/repo|estrutura\/repo|rh\/repo|financeiro\/repo/.test(service + repo), false)
  assert.match(repo, /facility_id = \$1/)
  assert.match(repo, /INTERVAL '90 days'/)
  assert.match(page, /DataTable/)
  assert.match(page, /<Sheet/)
  assert.match(page, /StatusBadge/)
  assert.match(page, /<Btn/)
  assert.match(page, /<Notice/)

  assert.equal(formatResidentSafeLabel('Sr.', 'Manuel António Ferreira'), 'Sr. Ferreira')
  assert.equal(formatResidentSafeLabel('D.ª', 'Maria Clara Costa'), 'D.ª Costa')
  assert.equal(formatResidentSafeLabel(null, 'João Silva'), 'Utente Silva')

  assert.equal(closureModeForSource('pda'), 'internal')
  assert.equal(closureModeForSource('system'), 'internal')
  assert.equal(closureModeForSource('panel'), 'requester_confirmation')

  assert.deepEqual(
    sectorsForPermissions(['dashboard.view', 'pda.record.create', 'tickets.own_sector.view']),
    ['cuidados'],
  )
  assert.deepEqual(
    sectorsForPermissions(['clinica.nursing.view', 'pda.record.create', 'tickets.own_sector.view']),
    ['enfermagem'],
  )
  assert.deepEqual(
    sectorsForPermissions(['maintenance.order.manage', 'tickets.own_sector.view']),
    ['manutencao'],
  )
  assert.equal(sectorsForPermissions(['tickets.all.view']).length, 7)

  assert.throws(
    () =>
      assertTicketTransition({
        current: 'em_curso',
        next: 'concluido',
        closureMode: 'requester_confirmation',
        requiredTotal: 1,
        requiredDone: 1,
      }),
    rejected(400),
  )
  assert.throws(
    () =>
      assertTicketTransition({
        current: 'em_curso',
        next: 'aguardando_confirmacao',
        closureMode: 'requester_confirmation',
        requiredTotal: 2,
        requiredDone: 1,
      }),
    rejected(400),
  )
})

test('ADR-0009: fecho duplo, isolamento por setor, substituição auditada e 401/403', async () => {
  const pool = getPool()
  const probe = randomBytes(4).toString('hex')
  const createdStaffIds: string[] = []
  const createdRoleIds: string[] = []
  const createdTicketIds: string[] = []

  const makeActor = async (code: string, perms: string[]) => {
    const role = await pool.query<{ id: string }>(
      `INSERT INTO roles (facility_id, code, name, is_system) VALUES ($1, $2, $3, FALSE) RETURNING id`,
      [FACILITY_ID, `${code}_${probe}`, `Teste ${code}`],
    )
    const roleId = role.rows[0]!.id
    createdRoleIds.push(roleId)
    for (const perm of perms) {
      await pool.query(
        `INSERT INTO role_permissions (facility_id, role_id, permission) VALUES ($1, $2, $3)`,
        [FACILITY_ID, roleId, perm],
      )
    }
    const staff = await pool.query<{ id: string }>(
      `INSERT INTO staff (facility_id, role_id, badge_code, full_name, hired_on)
       VALUES ($1, $2, $3, $4, DATE '2026-12-06') RETURNING id`,
      [FACILITY_ID, roleId, `TK-${code}-${probe}`, `Colaborador ${code}`],
    )
    const staffId = staff.rows[0]!.id
    createdStaffIds.push(staffId)
    const session = await createSession({ facilityId: FACILITY_ID, staffId, area: 'work' })
    return { staffId, token: session.token }
  }

  try {
    // 401 sem sessão
    await assert.rejects(() => readTicketsBoard(null), rejected(401))

    const semPerm = await makeActor('noperm', ['dashboard.view'])
    await assert.rejects(() => readTicketsBoard(semPerm.token), rejected(403))

    const direcao = await makeActor('dir', [
      'tickets.create',
      'tickets.own_sector.view',
      'tickets.own_sector.manage',
      'tickets.all.view',
      'tickets.admin',
    ])
    const enf = await makeActor('enf', [
      'clinica.nursing.view',
      'tickets.create',
      'tickets.own_sector.view',
      'tickets.own_sector.manage',
    ])
    const manut = await makeActor('man', [
      'maintenance.order.manage',
      'tickets.create',
      'tickets.own_sector.view',
      'tickets.own_sector.manage',
    ])

    // 1. Criar ticket multi-setor aberto por Enfermagem (closure_mode = requester_confirmation)
    const ticket = await createTicket(enf.token, {
      templateCode: 'admissao',
      title: 'Admissão Sr. Ferreira · Q-104',
      description: 'Admissão agendada para 15/12 no Quarto 104 — Sr. Ferreira',
      sectors: ['enfermagem', 'manutencao'],
      sectorInstructions: {
        enfermagem: 'Alergia a penicilina; medicação crítica às 08h.',
        manutencao: 'Instalar grades laterais e colchão anti-escaras.',
      },
      residentSafeLabel: 'Sr. Ferreira',
      roomCode: 'Q-104',
    })
    createdTicketIds.push(ticket.id)
    assert.equal(ticket.closureMode, 'requester_confirmation')
    assert.equal(ticket.status, 'aberto')

    // Comentário privado de Enfermagem
    await addTicketComment(enf.token, {
      ticketId: ticket.id,
      visibility: 'sector_only',
      sector: 'enfermagem',
      body: 'Confirmar receitas na chegada da família.',
    })

    // Manutenção vê apenas as suas instruções; as de Enfermagem vêm ocultadas (redacted)
    const manutView = await readTicketDetail(manut.token, { ticketId: ticket.id })
    const enfSubtaskForManut = manutView.subtasks.find((s) => s.sector === 'enfermagem')!
    const manSubtaskForManut = manutView.subtasks.find((s) => s.sector === 'manutencao')!
    assert.equal(enfSubtaskForManut.sectorInstructions, null)
    assert.equal(enfSubtaskForManut.instructionsRedacted, true)
    // Título da sub-tarefa restrita também não escapa para outro setor.
    assert.equal(enfSubtaskForManut.titleRedacted, true)
    assert.doesNotMatch(enfSubtaskForManut.title, /medicação|plano terapêutico/i)
    assert.equal(manSubtaskForManut.titleRedacted, false)
    assert.match(manSubtaskForManut.title, /Preparar e inspecionar quarto/)
    assert.match(manSubtaskForManut.sectorInstructions ?? '', /grades laterais/)
    assert.equal(
      manutView.comments.some((c) => c.body.includes('Confirmar receitas')),
      false,
    )

    // Direção (tickets.all.view) vê tudo
    const dirView = await readTicketDetail(direcao.token, { ticketId: ticket.id })
    assert.match(
      dirView.subtasks.find((s) => s.sector === 'enfermagem')?.sectorInstructions ?? '',
      /penicilina/,
    )
    assert.equal(dirView.subtasks.find((s) => s.sector === 'enfermagem')?.titleRedacted, false)
    assert.match(dirView.subtasks.find((s) => s.sector === 'enfermagem')?.title ?? '', /medicação inicial/)
    assert.equal(
      dirView.comments.some((c) => c.body.includes('Confirmar receitas')),
      true,
    )

    // Manutenção conclui a sua sub-tarefa -> ticket passa a em_curso
    await updateSubtaskStatus(manut.token, {
      ticketId: ticket.id,
      subtaskId: manSubtaskForManut.id,
      status: 'concluida',
    })

    // Ainda falta sub-tarefa obrigatória de Enfermagem -> não pode enviar para confirmação
    await assert.rejects(
      () => transitionTicket(manut.token, { ticketId: ticket.id, nextStatus: 'aguardando_confirmacao' }),
      rejected(400),
    )

    // Enfermagem conclui a sua sub-tarefa e envia para confirmação
    await updateSubtaskStatus(enf.token, {
      ticketId: ticket.id,
      subtaskId: enfSubtaskForManut.id,
      status: 'concluida',
    })
    const awaiting = await transitionTicket(manut.token, {
      ticketId: ticket.id,
      nextStatus: 'aguardando_confirmacao',
    })
    assert.equal(awaiting.status, 'aguardando_confirmacao')

    // Manutenção não pode confirmar nem devolver (não é requester nem tickets.admin) -> 403
    await assert.rejects(
      () => confirmTicketClosure(manut.token, { ticketId: ticket.id }),
      rejected(403),
    )

    // Enfermagem (requester) devolve com motivo obrigatório -> volta a em_curso
    const reopened = await reopenTicket(enf.token, {
      ticketId: ticket.id,
      reason: 'Falta confirmar se a campainha do quarto está operacional.',
    })
    assert.equal(reopened.status, 'em_curso')
    assert.equal(
      reopened.comments.some((c) => c.kind === 'reopen' && c.body.includes('campainha')),
      true,
    )

    // Volta para aguardando_confirmacao
    await transitionTicket(manut.token, {
      ticketId: ticket.id,
      nextStatus: 'aguardando_confirmacao',
    })

    // Direção (tickets.admin) em substituição sem motivo -> 400
    await assert.rejects(
      () => confirmTicketClosure(direcao.token, { ticketId: ticket.id }),
      rejected(400),
    )

    // Direção (tickets.admin) em substituição COM motivo -> concluido + audit_log
    const closed = await confirmTicketClosure(direcao.token, {
      ticketId: ticket.id,
      substitutionReason: 'Enfermeira solicitante em folga; validado pela Direção.',
    })
    assert.equal(closed.status, 'concluido')
    const audit = await pool.query<{ action: string; reason: string | null }>(
      `SELECT action, reason FROM audit_log WHERE facility_id = $1 AND entity_id = $2 AND action = 'tickets.closed_substitution'`,
      [FACILITY_ID, ticket.id],
    )
    assert.equal(audit.rows.length, 1)
    assert.match(audit.rows[0]?.reason ?? '', /folga/)

    // 2. Ticket PDA (source = 'pda' => closure_mode = 'internal') fecha direto sem aguardando_confirmacao
    const pdaTicket = await createCoordinationTicketForTenant(null, {
      facilityId: FACILITY_ID,
      actorStaffId: enf.staffId,
      source: 'pda',
      templateCode: 'vistoria',
      title: 'Vistoria rápida reportada no PDA',
      sectors: ['manutencao'],
    })
    createdTicketIds.push(pdaTicket.id)
    const pdaDetail = await readTicketDetail(manut.token, { ticketId: pdaTicket.id })
    assert.equal(pdaDetail.closureMode, 'internal')
    await updateSubtaskStatus(manut.token, {
      ticketId: pdaTicket.id,
      subtaskId: pdaDetail.subtasks[0]!.id,
      status: 'concluida',
    })
    const pdaDone = await transitionTicket(manut.token, {
      ticketId: pdaTicket.id,
      nextStatus: 'concluido',
    })
    assert.equal(pdaDone.status, 'concluido')

    // 3. Cancelamento exige motivo e grava em audit_log
    const toCancel = await createTicket(direcao.token, {
      templateCode: 'vistoria',
      title: 'Vistoria duplicada para teste de cancelamento',
      sectors: ['manutencao'],
    })
    createdTicketIds.push(toCancel.id)
    const cancelled = await cancelTicket(direcao.token, {
      ticketId: toCancel.id,
      reason: 'Pedido aberto em duplicado.',
    })
    assert.equal(cancelled.status, 'cancelado')

    // 4. Ordenação de templates por uso nos últimos 90 dias (vistoria teve 2 tickets agora)
    const board = await readTicketsBoard(direcao.token)
    assert.ok(board.templates.length >= 5)
    assert.equal(board.templates[0]?.code, 'vistoria')
  } finally {
    for (const id of createdTicketIds) {
      await pool.query(`DELETE FROM tickets WHERE id = $1 AND facility_id = $2`, [id, FACILITY_ID])
    }
    for (const id of createdStaffIds) {
      await pool.query(`DELETE FROM audit_log WHERE actor_staff_id = $1 AND facility_id = $2`, [id, FACILITY_ID])
      await pool.query(`DELETE FROM staff WHERE id = $1 AND facility_id = $2`, [id, FACILITY_ID])
    }
    for (const id of createdRoleIds) {
      await pool.query(`DELETE FROM roles WHERE id = $1 AND facility_id = $2`, [id, FACILITY_ID])
    }
  }
})
