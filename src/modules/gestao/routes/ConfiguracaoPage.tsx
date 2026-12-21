import { useEffect, useState } from 'react'
import { Settings } from 'lucide-react'
import type { Permission } from '../../../core/rbac/permissions.ts'
import { AccessPanel } from './AccessPanel.tsx'
import { ClinicalRhPanel } from './ClinicalRhPanel.tsx'
import { FacilityIdentityPanel } from './FacilityIdentityPanel.tsx'
import { PricingPanel } from './PricingPanel.tsx'
import { SpacesPanel } from './SpacesPanel.tsx'

const CONFIG_TABS = [
  {
    id: 'identidade',
    title: 'Dados do Lar & Identidade',
    permissions: ['config.facility.manage'],
  },
  {
    id: 'espacos',
    title: 'Espaços & Alojamento',
    permissions: ['config.spaces.manage'],
  },
  {
    id: 'precario',
    title: 'Tipos de Utente & Preçário',
    permissions: ['config.pricing.manage'],
  },
  {
    id: 'clinica-rh',
    title: 'Clínica & RH',
    permissions: ['config.clinical_mode.manage', 'config.rbac.manage'],
  },
  {
    id: 'acessos',
    title: 'Acessos, PDA & Integrações',
    permissions: ['config.rbac.manage', 'config.devices.manage', 'config.integrations.manage', 'config.audit.view'],
  },
] as const

export function ConfiguracaoPage({
  permissions,
  tab,
  onTabChange,
}: {
  permissions: readonly Permission[]
  tab?: 'identidade' | 'espacos' | 'precario' | 'clinica-rh' | 'acessos'
  onTabChange?: (tab: 'identidade' | 'espacos' | 'precario' | 'clinica-rh' | 'acessos') => void
}) {
  const tabs = CONFIG_TABS.filter((tab) => tab.permissions.some((permission) => permissions.includes(permission)))
  const [selected, setSelected] = useState<(typeof CONFIG_TABS)[number]['id'] | null>(null)
  useEffect(() => {
    if (tab && tabs.some((item) => item.id === tab)) setSelected(tab)
  }, [tab, permissions])
  const currentTab = tabs.find((tab) => tab.id === selected) ?? tabs[0]
  if (!currentTab) return null

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-2">
        <Settings className="size-5 text-pine" aria-hidden="true" />
        <h1 className="text-2xl">Configuração do Lar</h1>
      </div>
      <div role="tablist" aria-label="Configuração do lar" className="flex flex-wrap gap-2">
        {tabs.map((tab) => {
          const current = tab.id === currentTab.id
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`config-tab-${tab.id}`}
              aria-selected={current}
              aria-controls={`config-panel-${tab.id}`}
              className={`h-10 rounded-lg px-3 text-sm font-medium ${current ? 'bg-pine text-sand' : 'border border-line bg-sand text-ink'}`}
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
      <section
        role="tabpanel"
        id={`config-panel-${currentTab.id}`}
        aria-labelledby={`config-tab-${currentTab.id}`}
        className="rounded-xl border border-line bg-sand p-6"
      >
        <h2 className="text-xl">{currentTab.title}</h2>
        {currentTab.id === 'identidade' ? <FacilityIdentityPanel /> : null}
        {currentTab.id === 'espacos' ? <SpacesPanel /> : null}
        {currentTab.id === 'precario' ? <PricingPanel /> : null}
        {currentTab.id === 'clinica-rh' ? <ClinicalRhPanel permissions={permissions} /> : null}
        {currentTab.id === 'acessos' ? <AccessPanel permissions={permissions} /> : null}
      </section>
    </div>
  )
}
