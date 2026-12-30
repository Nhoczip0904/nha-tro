import { createHashHistory, createRouter, Navigate } from '@tanstack/react-router'
import { routeTree } from '@/routeTree.gen'

// URLs stay #/tong-quan, #/hoa-don ... so old bookmarks keep working.
export const router = createRouter({
  routeTree,
  history: createHashHistory(),
  defaultNotFoundComponent: () => <Navigate to='/' replace />
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
