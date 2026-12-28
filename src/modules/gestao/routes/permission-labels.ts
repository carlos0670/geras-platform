import { PERMISSIONS, isPermission, type Permission } from '../../../core/rbac/permissions.ts'

const OVERTIME: Permission = 'rh.overtime.approve'
const SWAP_VIEW_ALL: Permission = 'rh.swap.view_all'

const PERMISSION_LABEL: Record<Permission, string> = {
  'dashboard.view': 'Ver o painel de visão geral do turno',
  'clinica.resident.view': 'Consultar a ficha de utentes e familiares',
  'clinica.resident.write': 'Admitir e editar utentes e familiares',
  'clinica.resident.watch': 'Ativar ou desativar a vigilância do utente',
  'clinica.nursing.view': 'Consultar a enfermaria, medicação, sinais vitais e notas',
  'clinica.meds.write': 'Prescrever, administrar, recusar ou mover medicação',
  'clinica.vitals.write': 'Registar sinais vitais',
  'clinica.note.write': 'Criar e editar rascunhos de notas e publicar no modo simplificado',
  'clinica.note.sign': 'Assinar a nota e criar adendas',
  'clinica.note.validate': 'Validar a nota assinada no modo formal',
  'clinica.alert.view': 'Ver alertas clínicos',
  'clinica.alert.resolve': 'Marcar alertas como vistos ou resolvidos',
  'clinica.handover.write': 'Rever e aprovar a passagem de turno',
  'pda.record.create': 'Aceder ao modo de campo e registar cuidados ou fotos',
  'rececao.portaria.manage': 'Abrir e fechar passagens na folha do dia',
  'rececao.visit.view': 'Ver visitas e a lista de pendentes',
  'rececao.visit.manage': 'Aprovar, recusar e registar visitas sem marcação',
  'rececao.family.communicate': 'Enviar mensagens e relatórios à família',
  'estrutura.floors.view': 'Ver o mapa de pisos, quartos e ocupação',
  'estrutura.equipment.manage': 'Criar e editar equipamentos do lar',
  'maintenance.order.create': 'Reportar uma avaria e abrir uma ordem de manutenção',
  'maintenance.order.manage': 'Assumir, executar e concluir ordens de manutenção',
  'rh.staff.view': 'Consultar a lista e as fichas de colaboradores',
  'rh.staff.manage': 'Admitir, editar e desativar colaboradores',
  'rh.staff.salary_view': 'Ver e editar o vencimento base',
  'rh.scale.view': 'Consultar a escala mensal da equipa',
  'rh.scale.manage': 'Editar o mês seguinte, publicar e corrigir até 3 dias atrás',
  'rh.scale.edit_past': 'Retificar a escala com mais de 3 dias, no ciclo aberto',
  'rh.vacation.approve': 'Aprovar, recusar e alterar férias futuras',
  'rh.swap.view_all': 'Ver todas as trocas de turno do lar',
  'rh.swap.confirm': 'Confirmar trocas de turno aceites',
  'rh.attendance.manage': 'Consultar as presenças e fazer retificações manuais',
  'rh.overtime.approve': 'Aprovar ou recusar horas extra pendentes',
  'rh.timesheet.close': 'Rever, fechar a folha mensal e exportar',
  'financeiro.contract_template.manage': 'Criar e editar modelos de contrato',
  'financeiro.contract.manage': 'Criar e editar contratos e mensalidades',
  'financeiro.charge.manage': 'Lançar e editar extras pendentes na conta do utente',
  'financeiro.invoice.view': 'Consultar faturas e a conta corrente',
  'financeiro.invoice.issue': 'Emitir faturas, estornar e registar pagamentos',
  'financeiro.whatsapp.notify': 'Enviar aviso de fatura ou atraso',
  'financeiro.stock.view': 'Consultar o catálogo e os saldos de stock',
  'financeiro.stock.consume': 'Registar a saída de insumos',
  'financeiro.stock.manage': 'Registar itens de stock, mínimos e acertos',
  'financeiro.purchase.request': 'Criar pedidos de compra de insumos',
  'financeiro.purchase.approve': 'Aprovar ou recusar pedidos de compra',
  'financeiro.bill.manage': 'Registar faturas de fornecedores, entrada de stock e pagamentos',
  'financeiro.cashflow.view': 'Ver o fluxo de caixa e os custos por área',
  'config.facility.manage': 'Editar os dados do lar, a identidade visual e os feriados',
  'config.spaces.manage': 'Gerir pisos, tipos de quarto e quartos',
  'config.pricing.manage': 'Gerir tipos de utente, mensalidades e extras',
  'config.clinical_mode.manage': 'Escolher o modo das notas e os limiares clínicos',
  'config.rbac.manage': 'Gerir perfis, quem aprova horas extra e quem vê todas as trocas',
  'config.devices.manage': 'Autorizar ou recusar aparelhos de campo e de ponto',
  'config.integrations.manage': 'Configurar pagamentos, faturação fiscal e mensagens',
  'config.audit.view': 'Consultar o registo de auditoria',
  'tickets.create': 'Abrir novos tickets internos e de coordenação',
  'tickets.own_sector.view': 'Ver a fila de tickets e sub-tarefas do próprio setor',
  'tickets.own_sector.manage': 'Assumir, comentar e concluir sub-tarefas do próprio setor',
  'tickets.all.view': 'Ver todos os tickets, setores e indicações do lar',
  'tickets.admin': 'Gerir modelos, cancelar ou confirmar fecho em substituição',
}

export function permissionLabel(permission: string): string {
  if (!isPermission(permission)) return 'Ação do perfil'
  return PERMISSION_LABEL[permission]
}

export function isProfilePermission(permission: string): permission is Permission {
  return isPermission(permission) && permission !== OVERTIME && permission !== SWAP_VIEW_ALL
}

export function profilePermissions(): Permission[] {
  return PERMISSIONS.filter(isProfilePermission)
}
