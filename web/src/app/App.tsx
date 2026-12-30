import { useEffect } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { queryClient } from '@/lib/query-client'
import { router } from './router'
import { useSession } from './session'
import { Button } from '@/components/ui/button'
import { AuthScreen } from './AuthScreen'

export function App() {
  const { session, boot } = useSession()
  useEffect(() => {
    void boot()
  }, [boot])

  if (session.kind === 'error') {
    return (
      <main className='auth grid min-h-dvh place-content-center justify-items-center gap-4 p-4'>
        <p className='error text-destructive' role='alert'>
          {session.message}
        </p>
        <Button
          variant='outline'
          onClick={() => {
            void boot()
          }}
        >
          Thử lại
        </Button>
      </main>
    )
  }
  if (session.kind === 'setup') return <AuthScreen mode='setup' />
  if (session.kind === 'login') return <AuthScreen mode='login' canMail={session.canMail} />
  if (session.kind === 'loading') return null
  return (
    // keyed: another account draws everything anew
    <QueryClientProvider key={session.user.id} client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}
