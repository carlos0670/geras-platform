import { createFileRoute } from '@tanstack/react-router'
import { handleStorageGet } from '../core/storage/serve.ts'

export const Route = createFileRoute('/storage')({
  server: {
    handlers: {
      GET: async ({ request }) => handleStorageGet(request),
    },
  },
})
