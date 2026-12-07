import { createFileRoute } from '@tanstack/react-router'
import { PdaKioskPage } from '../modules/pda/routes/PdaKioskPage.tsx'

export const Route = createFileRoute('/pda-kiosk')({
  head: () => ({ meta: [{ title: 'Quiosque PDA · G.E.R.A.S.' }] }),
  component: PdaKioskRoute,
})

function PdaKioskRoute() {
  return <PdaKioskPage />
}
