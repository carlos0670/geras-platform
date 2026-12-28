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
    impact: 'Afeta cabeçalhos, visitas, feriados e documentos impressos.',
    permissions: ['config.facility.manage'],
  },
  {
    id: 'espacos',
    title: 'Espaços & Alojamento',
    impact: 'Afeta mapa por piso, ocupação, admissões e ordens de manutenção.',
    permissions: ['config.spaces.manage'],
  },
  {
    id: 'precario',
    title: 'Tipos de Utente & Preçário',
    impact: 'Afeta contratos novos e fechos de contabilidade futuros; não reescreve fechos fechados.',
    permissions: ['config.pricing.manage'],
  },
  {
    id: 'clinica-rh',
    title: 'Clínica & RH',
    impact: 'Afeta SOAP, limiares de vitais/alertas, corte da folha, presenças e aprovação de horas extra.',
    permissions: ['config.clinical_mode.manage', 'config.rbac.manage'],
  },
  {
    id: 'acessos',
    title: 'Acessos, PDA & Integrações',
    impact: 'Afeta quem entra, aparelhos PDA/ponto, integrações e leitura da auditoria.',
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
    <div className="flex flex-col gap-4 sm:gap-6">
      <div className="flex items-center gap-2">
        <Settings className="size-5 text-pine" aria-hidden="true" />
        <div><p className="text-xs font-semibold tracking-wider text-mist uppercase">Configuração do Lar</p><h1 className="text-2xl sm:text-3xl">{currentTab.title}</h1></div>
      </div>
      <div role="tablist" aria-label="Configuração do lar" className="flex gap-1 overflow-x-auto border-b border-line">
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
              className={`-mb-px min-h-12 shrink-0 border-b-[3px] px-3 text-sm font-medium whitespace-nowrap ${current ? 'border-pine text-pine' : 'border-transparent text-mist hover:text-ink'}`}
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
      <p className="rounded-xl border border-warn/40 bg-warn/5 px-4 py-3 text-sm"><strong>Impacto noutros ecrãs:</strong> {currentTab.impact}</p>
      <section
        role="tabpanel"
        id={`config-panel-${currentTab.id}`}
        aria-labelledby={`config-tab-${currentTab.id}`}
        className="rounded-xl border border-line bg-sand p-4 sm:p-6"
      >
        {currentTab.id === 'identidade' ? <FacilityIdentityPanel /> : null}
        {currentTab.id === 'espacos' ? <SpacesPanel /> : null}
        {currentTab.id === 'precario' ? <PricingPanel /> : null}
        {currentTab.id === 'clinica-rh' ? <ClinicalRhPanel permissions={permissions} /> : null}
        {currentTab.id === 'acessos' ? <AccessPanel permissions={permissions} /> : null}
      </section>
    </div>
  )
}
