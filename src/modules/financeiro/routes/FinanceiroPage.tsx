import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { CaixaPanel } from './CaixaPanel.tsx'
import { ComprasPanel } from './ComprasPanel.tsx'
import { ContratosPanel } from './ContratosPanel.tsx'
import { FaturacaoPanel } from './FaturacaoPanel.tsx'
import { StockPanel } from './StockPanel.tsx'

const TABS = [
  { id: 'contratos', title: 'Contratos', permissions: ['financeiro.contract_template.manage', 'financeiro.contract.manage'] },
  {
    id: 'faturacao',
    title: 'Faturação',
    permissions: ['financeiro.invoice.view', 'financeiro.invoice.issue', 'financeiro.charge.manage', 'financeiro.whatsapp.notify'],
  },
  { id: 'stock', title: 'Stock', permissions: ['financeiro.stock.view', 'financeiro.stock.consume', 'financeiro.stock.manage'] },
  {
    id: 'compras',
    title: 'Compras & Serviços',
    permissions: ['financeiro.purchase.request', 'financeiro.purchase.approve', 'financeiro.bill.manage'],
  },
  { id: 'caixa', title: 'Caixa', permissions: ['financeiro.cashflow.view'] },
] as const

export function FinanceiroPage({
  permissions,
  tab,
  onTabChange,
}: {
  permissions: readonly Permission[]
  tab?: 'contratos' | 'faturacao' | 'stock' | 'compras' | 'caixa'
  onTabChange?: (tab: 'contratos' | 'faturacao' | 'stock' | 'compras' | 'caixa') => void
}) {
  const tabs = TABS.filter((tab) => tab.permissions.some((permission) => permissions.includes(permission)))
  const [selected, setSelected] = useState<(typeof TABS)[number]['id'] | null>(null)
  useEffect(() => {
    if (tab && tabs.some((item) => item.id === tab)) setSelected(tab)
  }, [tab, permissions])
  const current = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  if (!current) return null
  const can = (permission: Permission) => permissions.includes(permission)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Wallet className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Financeiro</h1>
      </div>
      <div role="tablist" aria-label="Financeiro" className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const active = tab.id === current.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`financeiro-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`financeiro-panel-${tab.id}`}
              className={`h-10 rounded-lg px-3 text-sm font-medium ${active ? 'bg-pine text-sand' : 'border border-line bg-sand text-ink'}`}
              onClick={() => {
                setSelected(tab.id)
                onTabChange?.(tab.id)
              }}
            >
              {tab.title}
            </button>
          )
        })}
      </div>
      <section role="tabpanel" id={`financeiro-panel-${current.id}`} aria-labelledby={`financeiro-tab-${current.id}`} className="rounded-xl border border-line bg-sand p-6">
        <h2 className="mb-4 text-xl">{current.title}</h2>
        {current.id === 'contratos' ? (
          <ContratosPanel templates={can('financeiro.contract_template.manage')} contracts={can('financeiro.contract.manage')} />
        ) : null}
        {current.id === 'faturacao' ? (
          <FaturacaoPanel
            issue={can('financeiro.invoice.issue')}
            charges={can('financeiro.charge.manage')}
            notify={can('financeiro.whatsapp.notify')}
            manageCatalog={can('config.pricing.manage')}
          />
        ) : null}
        {current.id === 'stock' ? (
          <StockPanel consume={can('financeiro.stock.consume')} manage={can('financeiro.stock.manage')} />
        ) : null}
        {current.id === 'compras' ? (
          <ComprasPanel
            request={can('financeiro.purchase.request')}
            approve={can('financeiro.purchase.approve')}
            bills={can('financeiro.bill.manage')}
          />
        ) : null}
        {current.id === 'caixa' ? <CaixaPanel /> : null}
      </section>
    </div>
  )
}
