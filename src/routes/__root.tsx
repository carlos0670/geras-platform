import { lazy, Suspense, type ReactNode } from 'react'
import {
  HeadContent,
  Outlet,
  Scripts,
  createRootRoute,
} from '@tanstack/react-router'
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-sans/700.css'
import tokensCss from '../ui/tokens.css?url'

const DevNotice = __BUILD_QA_LAYER__ ? lazy(() => import('../core/qa/DevNotice.tsx')) : null

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'G.E.R.A.S.' },
    ],
    links: [{ rel: 'stylesheet', href: tokensCss }],
  }),
  component: RootComponent,
})

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  )
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="pt">
      <head>
        <HeadContent />
      </head>
      <body>
        {__BUILD_QA_LAYER__ && DevNotice ? (
          <Suspense fallback={null}>
            <DevNotice />
          </Suspense>
        ) : null}
        {children}
        <Scripts />
      </body>
    </html>
  )
}
