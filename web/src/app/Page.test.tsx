import { act, render, screen } from '@testing-library/react'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import { Page } from './Page'

it('focuses the heading and sets the title on every navigation, even with the same title', async () => {
  const root = createRootRoute({ component: Outlet })
  const room = createRoute({
    getParentRoute: () => root,
    path: '/phong/$roomId',
    component: () => <Page title='Lịch sử phòng' />
  })
  const router = createRouter({
    routeTree: root.addChildren([room]),
    history: createMemoryHistory({ initialEntries: ['/phong/1'] })
  })
  render(<RouterProvider router={router} />)
  const h1 = await screen.findByRole('heading', { level: 1 })
  expect(h1).toHaveFocus()
  expect(document.title).toBe('Lịch sử phòng · Nhà trọ')
  ;(document.activeElement as HTMLElement).blur()
  await act(() => router.navigate({ to: '/phong/$roomId', params: { roomId: '2' } }))
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
})
