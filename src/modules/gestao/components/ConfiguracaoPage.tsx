import { useEffect, useState } from 'react'
import type { FacilityThemeConfig } from '../../../config/theme.config.ts'
import { AppShell } from '../../../ui/AppShell.tsx'
import { Notice } from '../../../ui/Notice.tsx'
import { FacilityIdentityTab } from './FacilityIdentityTab.tsx'
import { facilityBrand, type FacilityIdentity } from '../types.ts'

const LATER_TABS = [
  'Espaços & Alojamento',
  'Tipos de Utente & Preçário',
  'Clínica & RH',
  'Acessos, PDA & Integrações',
] as const

export function ConfiguracaoPage({ identity, canManage }: { identity: FacilityIdentity; canManage: boolean }) {
  const [colors, setColors] = useState<FacilityThemeConfig['colors']>(() => facilityBrand(identity).colors)
  const savedColors = `${identity.brandPrimaryHex}|${identity.brandPrimaryDeepHex}|${identity.brandSubtleHex}|${identity.brandPaperHex}`

  useEffect(() => {
    setColors(facilityBrand(identity).colors)
  }, [savedColors])

  return (
    <AppShell brand={facilityBrand(identity, colors)}>
      <div className="flex flex-col gap-6">
        <header>
          <h1 className="text-2xl">Configuração do Lar</h1>
          <p className="mt-1 text-sm text-mist">Dados do lar, identidade visual e feriados.</p>
        </header>
        <div role="tablist" aria-label="Configuração do lar" className="flex flex-wrap gap-2">
          <button type="button" role="tab" aria-selected="true" className="h-10 rounded-lg bg-pine px-4 text-sm font-medium text-sand">
            Dados do Lar & Identidade
          </button>
          {LATER_TABS.map((label) => (
            <button
              key={label}
              type="button"
              role="tab"
              aria-selected="false"
              disabled
              className="h-10 rounded-lg border border-line bg-sand px-4 text-sm font-medium text-mist disabled:opacity-60"
            >
              {label}
            </button>
          ))}
        </div>
        {canManage ? (
          <FacilityIdentityTab identity={identity} colors={colors} onColors={setColors} />
        ) : (
          <Notice tone="warn">Não tem permissão para editar os dados do lar.</Notice>
        )}
      </div>
    </AppShell>
  )
}
