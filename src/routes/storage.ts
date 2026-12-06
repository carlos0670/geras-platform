import { createFileRoute } from '@tanstack/react-router'
import { requireSecretsKey } from '../core/crypto/secrets.ts'
import { createStorage, verifyStorageUrl } from '../core/storage/index.ts'

function mimeForKey(key: string): string {
  const extension = key.split('.').pop()?.toLowerCase()
  if (extension === 'png') return 'image/png'
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg'
  if (extension === 'webp') return 'image/webp'
  if (extension === 'pdf') return 'application/pdf'
  return 'application/octet-stream'
}

export const Route = createFileRoute('/storage')({
  server: {
    handlers: {
      GET: async ({ request }) => {
        let key = ''
        try {
          const signingKey = requireSecretsKey()
          if (!verifyStorageUrl(request.url, signingKey)) return new Response(null, { status: 401 })
          key = new URL(request.url).searchParams.get('key') ?? ''
          if (!key) return new Response(null, { status: 401 })
          const body = await createStorage().get(key)
          return new Response(new Uint8Array(body), {
            status: 200,
            headers: {
              'content-type': mimeForKey(key),
              'cache-control': 'private, max-age=60',
              'x-content-type-options': 'nosniff',
            },
          })
        } catch {
          return new Response(null, { status: key ? 404 : 401 })
        }
      },
    },
  },
})
