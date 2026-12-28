import { lazy, Suspense } from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'

const QaLoginPage = __BUILD_QA_LAYER__ ? lazy(() => import('../core/qa/QaLoginPage.tsx')) : null

export const Route = createFileRoute('/qa')({
  head: () => ({ meta: [{ title: 'Acesso QA · G.E.R.A.S.' }] }),
  beforeLoad: () => {
    if (!__BUILD_QA_LAYER__) throw redirect({ to: '/login' })
  },
  component: QaRoute,
})

function QaRoute() {
  if (!__BUILD_QA_LAYER__ || !QaLoginPage) return null
  return (
    <Suspense fallback={null}>
      <QaLoginPage />
    </Suspense>
  )
}
