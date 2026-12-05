import { createFileRoute } from '@tanstack/react-router'
import { PdaKioskPage } from '../modules/pda/routes/PdaKioskPage.tsx'

export const Route = createFileRoute('/pda-kiosk')({
  component: PdaKioskRoute,
})

function PdaKioskRoute() {
  return <PdaKioskPage />
}
