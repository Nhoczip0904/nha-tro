import { Page } from '@/app/Page'
import { useSession } from '@/app/session'
import { EmailCard, PasswordCard, PhoneCard } from './Account'

// The account and this computer, not one branch.
export function AccountPage() {
  const user = useSession((s) => (s.session.kind === 'in' ? s.session.user : null))
  return (
    <Page title='Tài khoản'>
      <div className='grid items-start gap-4 lg:grid-cols-2'>
        <PasswordCard />
        {user?.canMail && <EmailCard />}
        {/* this computer's addresses: the server answers 404 to anyone else */}
        {user?.isAdmin && <PhoneCard />}
      </div>
    </Page>
  )
}
